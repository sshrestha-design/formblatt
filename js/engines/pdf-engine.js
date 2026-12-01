// ── PDF.js Rendering & Navigation Pipeline (js/engines/pdf-engine.js) ─
import { state, updateDocumentTitle } from "../core/state.js";

let pdfLibsPromise = null;

export function ensurePdfJsConfigured() {
    const pdfjs = typeof window !== "undefined" ? (window.pdfjsLib || globalThis.pdfjsLib) : null;
    if (pdfjs && pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = typeof window !== "undefined" && window.location ? `${window.location.origin}/vendor/pdf.worker.min.js` : '/vendor/pdf.worker.min.js';
    }
}

export function loadPdfLibraries() {
    const pdfjs = typeof window !== "undefined" ? (window.pdfjsLib || globalThis.pdfjsLib) : null;
    const pdfLib = typeof window !== "undefined" ? (window.PDFLib || globalThis.PDFLib) : null;

    if (pdfjs && pdfLib) {
        ensurePdfJsConfigured();
        return Promise.resolve();
    }

    if (pdfLibsPromise) return pdfLibsPromise;

    const loadScript = (src) => new Promise((resolve, reject) => {
        if (typeof document === "undefined" || typeof document.querySelector !== "function" || !document.createElement || !document.head) return resolve();
        
        const existing = document.querySelector(`script[src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === "true" || (typeof window !== "undefined" && window.pdfjsLib && window.PDFLib)) return resolve();
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", (err) => reject(err), { once: true });
            return;
        }

        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.onload = () => {
            script.dataset.loaded = "true";
            resolve();
        };
        script.onerror = (err) => {
            script.remove();
            reject(err);
        };
        document.head.appendChild(script);
    });

    pdfLibsPromise = Promise.all([
        loadScript("/vendor/pdf.min.js"),
        loadScript("/vendor/pdf-lib.min.js")
    ]).then(async () => {
        ensurePdfJsConfigured();
        try {
            await loadScript("/vendor/fontkit.umd.min.js");
        } catch (e) {
            console.warn("Optional fontkit library could not be loaded:", e);
        }
    }).catch(err => {
        console.warn("Local vendor loading failed, falling back to CDN:", err);
        return Promise.all([
            loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.min.js"),
            loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js")
        ]).then(async () => {
            const pdfjs = typeof window !== "undefined" ? (window.pdfjsLib || globalThis.pdfjsLib) : null;
            if (pdfjs && pdfjs.GlobalWorkerOptions) {
                pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
            }
        });
    });

    return pdfLibsPromise;
}

let renderTask = null;
let currentRenderPage = null;
let lastRasterScale = 1.0;
let rasterDebounceTimer = null;

export async function renderPage(forceRerender = false) {
    await loadPdfLibraries();
    if (!state.pdfDoc) return;
    const canvas = document.getElementById("pdfCanvas");
    const container = document.getElementById("canvasContainer");
    if (!canvas || !container) return;

    if (renderTask) {
        try { renderTask.cancel(); } catch(e) {}
    }

    try {
        currentRenderPage = await state.pdfDoc.getPage(state.currentPageNum);
        const baseViewport = currentRenderPage.getViewport({ scale: 1.0 });
        state.pdfViewport = baseViewport;

        const es = document.getElementById("emptyState");
        if (es) es.style.display = "none";
        container.style.display = "block";

        container.style.width = baseViewport.width + "px";
        container.style.height = baseViewport.height + "px";

        const rasterScale = state.currentScale * (window.devicePixelRatio || 1);
        lastRasterScale = rasterScale;
        const viewport = currentRenderPage.getViewport({ scale: rasterScale });

        // Double-Buffered Offscreen Render to eliminate canvas blanking/flicker
        const offscreenCanvas = document.createElement("canvas");
        offscreenCanvas.width = viewport.width;
        offscreenCanvas.height = viewport.height;
        const offscreenCtx = offscreenCanvas.getContext("2d");

        const disableAnnotationMode = (typeof window !== "undefined" && window.pdfjsLib?.AnnotationMode?.DISABLE !== undefined)
            ? window.pdfjsLib.AnnotationMode.DISABLE
            : 0;
        renderTask = currentRenderPage.render({
            canvasContext: offscreenCtx,
            viewport: viewport,
            annotationMode: disableAnnotationMode
        });
        await renderTask.promise;

        // Atomic swap to visible canvas without any white flash
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = baseViewport.width + "px";
        canvas.style.height = baseViewport.height + "px";
        const ctx = canvas.getContext("2d");
        ctx.drawImage(offscreenCanvas, 0, 0);
    } catch(err) {
        if (err.name !== "RenderingCancelledException") {
            console.error("PDF Render error:", err);
        }
    }
}

let zoomHudTimer = null;
export function showZoomHud(text) {
    if (typeof document === "undefined") return;
    const hud = document.getElementById("canvasZoomHud");
    const hudText = document.getElementById("canvasZoomHudText");
    if (!hud) return;
    if (hudText) hudText.textContent = text;
    hud.classList.add("visible");
    if (zoomHudTimer) clearTimeout(zoomHudTimer);
    zoomHudTimer = setTimeout(() => {
        hud.classList.remove("visible");
    }, 1200);
}

export function clampPanOffset() {
    if (!state.panOffset) state.panOffset = { x: 0, y: 0 };
    if (typeof document === "undefined") return state.panOffset;

    const wrapper = document.getElementById("centerCanvas");
    const container = document.getElementById("canvasContainer");
    if (!wrapper || !container) return state.panOffset;

    const wrapperW = wrapper.clientWidth;
    const wrapperH = wrapper.clientHeight;
    if (!wrapperW || !wrapperH) return state.panOffset;

    const docWidth = (state.pdfViewport && state.pdfViewport.width)
        ? state.pdfViewport.width
        : (container.offsetWidth || 595.28);
    const docHeight = (state.pdfViewport && state.pdfViewport.height)
        ? state.pdfViewport.height
        : (container.offsetHeight || 841.89);

    const scale = state.currentScale || 1.0;
    const scaledW = docWidth * scale;
    const scaledH = docHeight * scale;

    const unscaledW = container.offsetWidth || docWidth;
    const unscaledH = container.offsetHeight || docHeight;
    const containerLeft = (typeof container.offsetLeft === "number" && !isNaN(container.offsetLeft))
        ? container.offsetLeft
        : (wrapperW - unscaledW) / 2;
    const containerTop = (typeof container.offsetTop === "number" && !isNaN(container.offsetTop))
        ? container.offsetTop
        : (wrapperH - unscaledH) / 2;

    const centerOffsetX = (wrapperW / 2) - (containerLeft + unscaledW / 2);
    const centerOffsetY = (wrapperH / 2) - (containerTop + unscaledH / 2);

    // Minimum visible document footprint inside workbench (in px)
    const minVisibleX = Math.min(160, scaledW * 0.4);
    const minVisibleY = Math.min(160, scaledH * 0.4);

    const maxPanX = Math.max(0, (wrapperW / 2) + (scaledW / 2) - minVisibleX);
    const maxPanY = Math.max(0, (wrapperH / 2) + (scaledH / 2) - minVisibleY);

    const minPanX = centerOffsetX - maxPanX;
    const maxPanXBound = centerOffsetX + maxPanX;
    const minPanY = centerOffsetY - maxPanY;
    const maxPanYBound = centerOffsetY + maxPanY;

    state.panOffset.x = Math.min(Math.max(state.panOffset.x, minPanX), maxPanXBound);
    state.panOffset.y = Math.min(Math.max(state.panOffset.y, minPanY), maxPanYBound);

    return state.panOffset;
}

export function updateCanvasTransform() {
    if (typeof document === "undefined") return;
    const container = document.getElementById("canvasContainer");
    const centerCanvas = document.getElementById("centerCanvas");
    clampPanOffset();
    if (container) {
        container.style.transform = `translate3d(${state.panOffset.x}px, ${state.panOffset.y}px, 0) scale(${state.currentScale})`;
    }
    if (centerCanvas) {
        centerCanvas.style.backgroundPosition = `${state.panOffset.x}px ${state.panOffset.y}px`;
    }
}

export function setTransformScale(newScale, onRerender, zoomCenter) {
    const oldScale = state.currentScale;
    state.currentScale = Math.min(Math.max(newScale, 0.25), 4.0);
    const centerCanvas = document.getElementById("centerCanvas");
    centerCanvas?.classList.remove("fit-page-view");
    
    if (!state.panOffset) state.panOffset = { x: 0, y: 0 };
    if (zoomCenter && oldScale !== state.currentScale) {
        const ratio = state.currentScale / oldScale;
        state.panOffset.x = zoomCenter.x - (zoomCenter.x - state.panOffset.x) * ratio;
        state.panOffset.y = zoomCenter.y - (zoomCenter.y - state.panOffset.y) * ratio;
    }
    
    updateCanvasTransform();

    const pctText = Math.round(state.currentScale * 100) + "%";
    const zoomDisplay = document.getElementById("zoomLevelDisplay");
    if (zoomDisplay) zoomDisplay.textContent = pctText;
    showZoomHud(pctText);

    // Hide any active guides during zoom
    document.querySelectorAll(".align-line, .spacing-badge, .snap-point-dot").forEach(el => {
        el.style.display = "none";
    });

    if (onRerender && !zoomCenter) onRerender();

    clearTimeout(rasterDebounceTimer);
    rasterDebounceTimer = setTimeout(() => {
        if (Math.abs(lastRasterScale - (state.currentScale * (window.devicePixelRatio || 1))) > 0.05) {
            renderPage(true).then(() => {
                if (onRerender) onRerender();
            });
        } else {
            if (onRerender) onRerender();
        }
    }, 200);
}

export function fitToWidth(onRerender) {
    const wrapper = document.getElementById("centerCanvas") || document.querySelector(".canvas-workbench") || document.getElementById("canvasContainer")?.parentElement;
    if (!wrapper) return;

    const style = window.getComputedStyle(wrapper);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;

    const innerWidth = wrapper.clientWidth - (padLeft + padRight);
    const availableWidth = Math.max(160, innerWidth - 32);

    const container = document.getElementById("canvasContainer");
    const docWidth = (state.pdfViewport && state.pdfViewport.width)
        ? state.pdfViewport.width
        : (container && container.offsetWidth ? container.offsetWidth : 595.28);
    const docHeight = (state.pdfViewport && state.pdfViewport.height)
        ? state.pdfViewport.height
        : (container && container.offsetHeight ? container.offsetHeight : 841.89);

    const newScale = Math.min(Math.max(availableWidth / docWidth, 0.25), 4.0);

    if (container) {
        const unscaledW = container.offsetWidth || docWidth;
        const unscaledH = container.offsetHeight || docHeight;
        const containerLeft = (typeof container.offsetLeft === "number" && !isNaN(container.offsetLeft))
            ? container.offsetLeft
            : (wrapper.clientWidth - unscaledW) / 2;
        const containerTop = (typeof container.offsetTop === "number" && !isNaN(container.offsetTop))
            ? container.offsetTop
            : (wrapper.clientHeight - unscaledH) / 2;

        const containerCenterX = containerLeft + unscaledW / 2;
        const targetCenterX = wrapper.clientWidth / 2;
        const panX = targetCenterX - containerCenterX;

        const scaledH = docHeight * newScale;
        const containerCenterY = containerTop + unscaledH / 2;
        const targetCenterY = padTop + 16 + (scaledH / 2);
        const panY = targetCenterY - containerCenterY;

        state.panOffset = { x: Math.round(panX), y: Math.round(panY) };
    } else {
        state.panOffset = { x: 0, y: 0 };
    }

    setTransformScale(newScale, onRerender);
}

export function fitToPage(onRerender) {
    const wrapper = document.getElementById("centerCanvas") || document.querySelector(".canvas-workbench") || document.getElementById("canvasContainer")?.parentElement;
    if (!wrapper) return;

    const style = window.getComputedStyle(wrapper);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;

    const dockedFooter = document.querySelector(".canvas-docked-footer") || document.querySelector(".canvas-floating-dock");
    let dockedFooterHeight = 0;
    if (dockedFooter && window.getComputedStyle(dockedFooter).display !== "none") {
        dockedFooterHeight = (dockedFooter.offsetHeight || 44) + 16;
    }
    const effectivePadBottom = Math.max(padBottom, dockedFooterHeight);

    const availableWidth = Math.max(160, wrapper.clientWidth - (padLeft + padRight) - 32);
    const availableHeight = Math.max(160, wrapper.clientHeight - padTop - effectivePadBottom - 24);

    const container = document.getElementById("canvasContainer");
    const docWidth = (state.pdfViewport && state.pdfViewport.width)
        ? state.pdfViewport.width
        : (container && container.offsetWidth ? container.offsetWidth : 595.28);
    const docHeight = (state.pdfViewport && state.pdfViewport.height)
        ? state.pdfViewport.height
        : (container && container.offsetHeight ? container.offsetHeight : 841.89);

    const scaleX = availableWidth / docWidth;
    const scaleY = availableHeight / docHeight;
    const newScale = Math.min(Math.max(Math.min(scaleX, scaleY), 0.25), 4.0);

    if (container) {
        const unscaledW = container.offsetWidth || docWidth;
        const unscaledH = container.offsetHeight || docHeight;
        const containerLeft = (typeof container.offsetLeft === "number" && !isNaN(container.offsetLeft))
            ? container.offsetLeft
            : (wrapper.clientWidth - unscaledW) / 2;
        const containerTop = (typeof container.offsetTop === "number" && !isNaN(container.offsetTop))
            ? container.offsetTop
            : (wrapper.clientHeight - unscaledH) / 2;

        const containerCenterX = containerLeft + unscaledW / 2;
        const targetCenterX = wrapper.clientWidth / 2;
        const panX = targetCenterX - containerCenterX;

        const containerCenterY = containerTop + unscaledH / 2;
        const targetCenterY = padTop + (availableHeight / 2);
        const panY = targetCenterY - containerCenterY;

        state.panOffset = { x: Math.round(panX), y: Math.round(panY) };
    } else {
        state.panOffset = { x: 0, y: 0 };
    }

    setTransformScale(newScale, onRerender);
}

export async function goToPage(pageNum, onPageChange) {
    if (!state.pdfDoc || pageNum < 1 || pageNum > state.totalPages) return;
    state.currentPageNum = pageNum;
    updatePageNavDisplay();
    await renderPage(true);
    if (onPageChange) onPageChange();
}

export function updatePageNavDisplay() {
    const pageNumDisplay = document.getElementById("currentPageNumDisplay");
    const totalDisplay = document.getElementById("totalPagesDisplay");
    const prevBtn = document.getElementById("prevPageBtn");
    const nextBtn = document.getElementById("nextPageBtn");

    if (pageNumDisplay) pageNumDisplay.textContent = state.currentPageNum;
    if (totalDisplay) totalDisplay.textContent = state.totalPages;
    if (prevBtn) prevBtn.disabled = state.currentPageNum <= 1;
    if (nextBtn) nextBtn.disabled = state.currentPageNum >= state.totalPages;
}

export async function getPageTextBlocks(pageNum = state.currentPageNum) {
    if (!state.pdfDoc) return [];
    if (!state.pageTextCache) state.pageTextCache = new Map();
    if (state.pageTextCache.has(pageNum)) {
        return state.pageTextCache.get(pageNum);
    }
    try {
        const page = await state.pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const rawBlocks = textContent.items.map(item => {
            const tx = item.transform[4];
            const ty = item.transform[5];
            const fontHeight = Math.abs(item.transform[3]) || item.height || 12;
            const x = tx;
            const y = viewport.height - ty - fontHeight;
            const width = item.width;
            const height = fontHeight;
            const str = (item.str || "").trim();
            return { x, y, width, height, str };
        }).filter(tb => tb.str.length > 0);
        state.pageTextCache.set(pageNum, rawBlocks);
        return rawBlocks;
    } catch(err) {
        console.error("Failed to load page text blocks:", err);
        return [];
    }
}

export async function analyzePdfDocument() {
    if (!state.pdfDoc || !state.originalPdfBytes) return;

    // 1. SHA-256 Fingerprint
    try {
        const hashBuffer = await crypto.subtle.digest("SHA-256", state.originalPdfBytes);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        state.pdfHash = hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
    } catch(e) {
        state.pdfHash = "pdf_" + Date.now();
    }

    // 2. Metadata Extraction (Title, Author)
    try {
        const metadata = await state.pdfDoc.getMetadata();
        if (metadata && metadata.info && metadata.info.Title && (!state.fileName || state.fileName === "interactive_form.pdf")) {
            const rawTitle = metadata.info.Title.trim();
            if (rawTitle && !rawTitle.toLowerCase().includes("untitled") && rawTitle.length > 2) {
                state.fileName = rawTitle.endsWith(".pdf") ? rawTitle : rawTitle + ".pdf";
            }
        }
    } catch(metaErr) {}

    // 3. Category Auto-Detection via Page 1 Text Search
    let category = "General Form";
    try {
        const page1 = await state.pdfDoc.getPage(1);
        const textContent = await page1.getTextContent();
        const fullText = textContent.items.map(item => item.str).join(" ").toLowerCase();

        if (/w-9|w9|taxpayer|1099|irs|tax id/i.test(fullText)) {
            category = "Tax Form";
        } else if (/nondisclosure|non-disclosure|confidentiality|agreement|contract/i.test(fullText)) {
            category = "NDA & Contract";
        } else if (/tenant|landlord|lease|rental|premises|rent/i.test(fullText)) {
            category = "Lease Agreement";
        } else if (/invoice|bill to|total due|payment|receipt/i.test(fullText)) {
            category = "Invoice & Billing";
        } else if (/application|employment|applicant|resume/i.test(fullText)) {
            category = "Application Form";
        }
    } catch(textErr) {}

    state.docCategory = category;

    // 4. Update UI Elements
    updateTopBarDocInfo();
}

export function updateTopBarDocInfo(saveStatus = null) {
    const toolbarDocTitle = document.getElementById("toolbarDocTitle");
    const toolbarDocStatus = document.getElementById("toolbarDocStatus");
    const titleInline = document.getElementById("docTitleInline");
    const titleInput = document.getElementById("docTitleInlineInput");
    const categoryBadge = document.getElementById("docCategoryBadge");
    const metaDetails = document.getElementById("docMetaDetails");
    const autosaveBadge = document.getElementById("docAutosaveBadge");

    const currentName = state.fileName || "Untitled form";
    const displayName = currentName.replace(/\.pdf$/i, "").trim() || "Untitled form";

    if (toolbarDocTitle) {
        toolbarDocTitle.textContent = displayName;
        toolbarDocTitle.title = currentName;
    }

    if (toolbarDocStatus) {
        if (saveStatus !== null && saveStatus !== undefined) {
            toolbarDocStatus.textContent = saveStatus;
        } else if (state.isDirty) {
            toolbarDocStatus.textContent = "Unsaved changes";
        } else {
            toolbarDocStatus.textContent = "Saved just now";
        }
    }

    if (titleInline) titleInline.textContent = currentName;
    if (titleInput) titleInput.value = currentName;
    updateDocumentTitle(currentName);

    if (categoryBadge) {
        categoryBadge.textContent = state.docCategory || "Document";
    }

    if (metaDetails) {
        const pageText = `${state.totalPages || 1} Page${(state.totalPages || 1) > 1 ? "s" : ""}`;
        const bytes = state.originalPdfBytes ? state.originalPdfBytes.byteLength : 0;
        let sizeText = "0 KB";
        if (bytes >= 1048576) {
            sizeText = (bytes / 1048576).toFixed(1) + " MB";
        } else if (bytes > 0) {
            sizeText = Math.round(bytes / 1024) + " KB";
        }
        metaDetails.textContent = `${pageText} • ${sizeText}`;
    }

    if (autosaveBadge) {
        autosaveBadge.innerHTML = `
            <span style="width: 6px; height: 6px; border-radius: 50%; background: #059669; display: inline-block; box-shadow: 0 0 6px rgba(5, 150, 105, 0.6);"></span>
            <span>Saved to Browser Storage</span>
        `;
    }
}
