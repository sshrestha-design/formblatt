// ── Client-Side Neural Vision Detector (js/engines/onnx-detector.js) ──
// 100% in-browser, zero-upload neural object detector using onnxruntime-web (WASM / WebGPU).
// Evaluates FFDNet / FFDetr models locally on user device.

import { generateFieldId } from "../core/state.js";

// Model configuration constants
export const ONNX_CONFIG = {
    // Local vendor path first, then optional CDN endpoint with fallback
    localOrtPath: "/vendor/ort.all.min.js",
    ortCdn: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.19.2/dist/ort.all.min.js",
    modelUrl: "/models/FFDNet-L.quant.onnx",
    fallbackModelUrl: null,
    inputSize: 640,
    confThreshold: 0.20,
    iouThreshold: 0.45,
    classes: [
        { id: 0, type: "textField", label: "Text Input" },
        { id: 1, type: "checkBox", label: "Choice Button" },
        { id: 2, type: "signature", label: "Signature" }
    ]
};

let ortSession = null;
let isInitializing = false;

/**
 * Retrieve model binary from IndexedDB cache if available.
 */
async function getCachedModelBuffer(modelUrl) {
    if (typeof window === "undefined" || !window.indexedDB) return null;
    return new Promise(resolve => {
        try {
            const req = indexedDB.open("formblatt_model_cache", 1);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains("models")) {
                    db.createObjectStore("models");
                }
            };
            req.onsuccess = (e) => {
                const db = e.target.result;
                const tx = db.transaction("models", "readonly");
                const store = tx.objectStore("models");
                const getReq = store.get(modelUrl);
                getReq.onsuccess = () => resolve(getReq.result || null);
                getReq.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

/**
 * Save model binary into IndexedDB cache.
 */
async function cacheModelBuffer(modelUrl, buffer) {
    if (typeof window === "undefined" || !window.indexedDB || !buffer) return;
    try {
        const req = indexedDB.open("formblatt_model_cache", 1);
        req.onsuccess = (e) => {
            const db = e.target.result;
            const tx = db.transaction("models", "readwrite");
            const store = tx.objectStore("models");
            store.put(buffer, modelUrl);
        };
    } catch {}
}

/**
 * Dynamically load ONNX Runtime Web script if not already present.
 */
export async function loadOnnxRuntime() {
    if (typeof window === "undefined") return null;
    if (window.ort) {
        try {
            window.ort.env.wasm.wasmPaths = "/vendor/";
            const isIsolated = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated;
            window.ort.env.wasm.numThreads = isIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
            window.ort.env.wasm.simd = true;
        } catch {}
        return window.ort;
    }

    // Fast-path offline check: never attempt external CDN requests in Airplane Mode
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        throw new Error("Offline mode active: ONNX runtime CDN is unavailable in Airplane Mode");
    }

    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[src*="onnxruntime"]`);
        if (existing) {
            existing.addEventListener("load", () => {
                if (window.ort) {
                    try {
                        window.ort.env.wasm.wasmPaths = "/vendor/";
                        const isIsolated = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated;
                        window.ort.env.wasm.numThreads = isIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
                        window.ort.env.wasm.simd = true;
                    } catch {}
                }
                resolve(window.ort);
            });
            existing.addEventListener("error", reject);
            return;
        }

        const loadScriptSrc = (src, onFail) => {
            const script = document.createElement("script");
            script.src = src;
            script.async = true;
            script.onload = () => {
                if (window.ort) {
                    try {
                        window.ort.env.wasm.wasmPaths = "/vendor/";
                        const isIsolated = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated;
                        window.ort.env.wasm.numThreads = isIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
                        window.ort.env.wasm.simd = true;
                    } catch {}
                    resolve(window.ort);
                } else {
                    reject(new Error("ONNX Runtime loaded but window.ort is undefined"));
                }
            };
            script.onerror = onFail;
            document.head.appendChild(script);
        };

        // Try local vendor path first if available, then fallback to CDN
        loadScriptSrc(ONNX_CONFIG.localOrtPath, () => {
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
                return reject(new Error("Offline mode active: ONNX runtime unavailable in Airplane Mode"));
            }
            loadScriptSrc(ONNX_CONFIG.ortCdn, () => {
                reject(new Error("Failed to load onnxruntime-web script from local vendor and CDN"));
            });
        });
    });
}

/**
 * Initialize or retrieve the cached ONNX inference session.
 */
export async function getOnnxSession(modelPath = ONNX_CONFIG.modelUrl, onProgress = null) {
    if (ortSession) return ortSession;
    if (isInitializing) {
        while (isInitializing) await new Promise(r => setTimeout(r, 50));
        return ortSession;
    }

    isInitializing = true;
    try {
        const ort = await loadOnnxRuntime();
        if (!ort) throw new Error("ONNX runtime unavailable in this environment");

        const candidateModels = [modelPath, ONNX_CONFIG.fallbackModelUrl].filter(Boolean);
        for (const mPath of candidateModels) {
            try {
                let modelBuffer = await getCachedModelBuffer(mPath);
                if (!modelBuffer) {
                    if (typeof onProgress === "function") {
                        onProgress("Downloading FFDNet-L model weights...", 20);
                    }
                    console.log(`[FFDNet ONNX] Downloading model binary from ${mPath}...`);
                    const resp = await fetch(mPath);
                    if (!resp.ok) {
                        throw new Error(`HTTP ${resp.status} fetching model binary from ${mPath}`);
                    }
                    modelBuffer = await resp.arrayBuffer();
                    cacheModelBuffer(mPath, modelBuffer);
                    console.log(`[FFDNet ONNX] Model loaded & cached (${(modelBuffer.byteLength / 1048576).toFixed(1)} MB).`);
                }

                if (typeof onProgress === "function") {
                    onProgress("Compiling WebAssembly neural session...", 40);
                }

                // Explicitly use WASM execution provider for quantized model compatibility
                const executionProviders = ["wasm"];
                ortSession = await ort.InferenceSession.create(new Uint8Array(modelBuffer), {
                    executionProviders,
                    graphOptimizationLevel: "all"
                });

                console.log("[FFDNet ONNX] Inference session initialized successfully!");
                return ortSession;
            } catch (err) {
                console.warn(`[FFDNet ONNX] Could not load model from ${mPath}:`, err);
            }
        }
        return null;
    } catch (err) {
        console.warn("Could not initialize local ONNX neural model session:", err);
        return null;
    } finally {
        isInitializing = false;
    }
}

/**
 * Preprocess an HTML Canvas into a normalized Float32Array RGB tensor (1, 3, 640, 640).
 */
export function preprocessCanvasToTensor(sourceCanvas, targetSize = ONNX_CONFIG.inputSize) {
    const offscreen = typeof document !== "undefined" ? document.createElement("canvas") : null;
    if (!offscreen) return null;

    offscreen.width = targetSize;
    offscreen.height = targetSize;
    const ctx = offscreen.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Scale and letterbox canvas
    const scale = Math.min(targetSize / sourceCanvas.width, targetSize / sourceCanvas.height);
    const scaledWidth = Math.round(sourceCanvas.width * scale);
    const scaledHeight = Math.round(sourceCanvas.height * scale);
    const dx = Math.round((targetSize - scaledWidth) / 2);
    const dy = Math.round((targetSize - scaledHeight) / 2);

    ctx.fillStyle = "#727272";
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(sourceCanvas, dx, dy, scaledWidth, scaledHeight);

    const imageData = ctx.getImageData(0, 0, targetSize, targetSize);
    const data = imageData.data;
    const floatArray = new Float32Array(3 * targetSize * targetSize);

    const channelSize = targetSize * targetSize;
    for (let i = 0; i < channelSize; i++) {
        const r = data[i * 4] / 255.0;
        const g = data[i * 4 + 1] / 255.0;
        const b = data[i * 4 + 2] / 255.0;

        floatArray[i] = r;
        floatArray[channelSize + i] = g;
        floatArray[2 * channelSize + i] = b;
    }

    return {
        tensorData: floatArray,
        scale,
        dx,
        dy,
        originalWidth: sourceCanvas.width,
        originalHeight: sourceCanvas.height
    };
}

/**
 * Calculate IoU between two bounding boxes [x, y, width, height].
 */
export function calculateBoxIoU(boxA, boxB) {
    const xA = Math.max(boxA.x, boxB.x);
    const yA = Math.max(boxA.y, boxB.y);
    const xB = Math.min(boxA.x + boxA.width, boxB.x + boxB.width);
    const yB = Math.min(boxA.y + boxA.height, boxB.y + boxB.height);

    const interArea = Math.max(0, xB - xA) * Math.max(0, yB - yA);
    if (interArea <= 0) return 0;

    const areaA = boxA.width * boxA.height;
    const areaB = boxB.width * boxB.height;
    const unionArea = areaA + areaB - interArea;
    return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Non-Maximum Suppression (NMS) on raw detected bounding box predictions.
 */
export function nonMaximumSuppression(boxes, iouThreshold = ONNX_CONFIG.iouThreshold) {
    const sorted = [...boxes].sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
    const selected = [];

    for (const box of sorted) {
        let keep = true;
        for (const existing of selected) {
            if (calculateBoxIoU(box, existing) > iouThreshold) {
                keep = false;
                break;
            }
        }
        if (keep) selected.push(box);
    }

    return selected;
}

/**
 * Run client-side neural vision inference on a rendered PDF page canvas.
 * Returns an array of detected form field candidates with bounding coordinates.
 */
export async function detectNeuralFieldsOnCanvas(pageCanvas, pageNum = 1, viewport = null, onProgress = null) {
    if (!pageCanvas) return [];

    try {
        if (typeof onProgress === "function") {
            onProgress("Initializing FFDNet-L neural detector...", 25);
        }
        const session = await getOnnxSession(ONNX_CONFIG.modelUrl, onProgress);
        if (!session || typeof window === "undefined" || !window.ort) {
            return [];
        }

        if (typeof onProgress === "function") {
            onProgress(`Analyzing visual boxes on page ${pageNum}...`, 60);
        }
        const preprocessed = preprocessCanvasToTensor(pageCanvas);
        if (!preprocessed) return [];

        const { tensorData, scale, dx, dy, originalWidth, originalHeight } = preprocessed;
        const inputTensor = new window.ort.Tensor("float32", tensorData, [1, 3, ONNX_CONFIG.inputSize, ONNX_CONFIG.inputSize]);
        const feeds = { [session.inputNames[0]]: inputTensor };
        const results = await session.run(feeds);
        const output = results[session.outputNames[0]];

        if (!output || !output.data) {
            try { inputTensor.dispose?.(); output?.dispose?.(); } catch {}
            return [];
        }

        const candidates = [];
        const [batch, numChannels, numBoxes] = output.dims; // e.g. [1, 7, 8400]
        const data = output.data;

        // Decode YOLO/RT-DETR box format [cx, cy, w, h, classScores...]
        for (let i = 0; i < numBoxes; i++) {
            const cx = data[0 * numBoxes + i];
            const cy = data[1 * numBoxes + i];
            const w = data[2 * numBoxes + i];
            const h = data[3 * numBoxes + i];

            let bestScore = 0;
            let bestClassId = 0;

            for (let c = 4; c < numChannels; c++) {
                const score = data[c * numBoxes + i];
                if (score > bestScore) {
                    bestScore = score;
                    bestClassId = c - 4;
                }
            }

            if (bestScore >= ONNX_CONFIG.confThreshold) {
                // Map coordinates from letterbox space back to original page coordinates
                const canvasScale = (viewport && viewport.width) ? (originalWidth / viewport.width) : 1.0;
                const unscaledX = ((cx - w / 2 - dx) / scale) / canvasScale;
                const unscaledY = ((cy - h / 2 - dy) / scale) / canvasScale;
                const unscaledW = (w / scale) / canvasScale;
                const unscaledH = (h / scale) / canvasScale;

                const classDef = ONNX_CONFIG.classes[bestClassId] || ONNX_CONFIG.classes[0];

                candidates.push({
                    id: generateFieldId(),
                    type: classDef.type,
                    x: Math.max(0, Math.round(unscaledX)),
                    y: Math.max(0, Math.round(unscaledY)),
                    width: Math.max(12, Math.round(unscaledW)),
                    height: Math.max(12, Math.round(unscaledH)),
                    page: pageNum,
                    confidence: bestScore,
                    detectedBy: "ffdnet-l",
                    borderStyle: "none",
                    fillStyle: "transparent",
                    borderWidth: 0
                });
            }
        }

        try { inputTensor.dispose?.(); output.dispose?.(); } catch {}
        return nonMaximumSuppression(candidates);
    } catch (err) {
        console.warn("Neural vision inference encountered an error:", err);
        return [];
    }
}

/**
 * Executes progressive detection: tries ONNX Neural Vision first,
 * falling back gracefully to vector operator & contour rules if unavailable or empty.
 */
export async function detectFieldsWithFallback(page, pageCanvas, rawBlocks = [], viewport = null, usedNames = new Set()) {
    const pageNum = page?.pageNumber || 1;
    // 1. Try ONNX Neural Vision if canvas is provided
    if (pageCanvas) {
        try {
            const rawNeuralFields = await detectNeuralFieldsOnCanvas(pageCanvas, pageNum, viewport);
            if (rawNeuralFields && rawNeuralFields.length > 0) {
                const { enrichNeuralFieldsWithText } = await import("./detection/index.js");
                const enriched = enrichNeuralFieldsWithText(rawNeuralFields, rawBlocks, usedNames, pageNum);
                if (enriched.length > 0) {
                    return enriched;
                }
            }
        } catch (visionErr) {
            console.warn("ONNX neural vision fallback to vector rules:", visionErr);
        }
    }

    // 2. Fallback to vector rules
    const { detectFormFieldsFromDoc } = await import("./detection/index.js");
    const docResult = await detectFormFieldsFromDoc(page, { scope: "currentPage", currentPageNum: pageNum });
    return docResult.fields || [];
}
