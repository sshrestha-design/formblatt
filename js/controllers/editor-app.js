// ── Formblatt Editor Subsystems & Controller (js/controllers/editor-app.js) ─
import { state, getSelectedField, setSelectedField, setSelectedFields, getFieldsForCurrentPage, copySelectedFields, pasteClipboardFields, duplicateSelectedFields, createGroupForSelected, ungroupSelected, setEditorMode, clearAllTestValues, fillSampleTestValues, toggleGuides, setGuidesEnabled, sortFieldsByReadingOrder, copyFormulaRecipe, pasteFormulaRecipeToFields, evaluateCalculations } from "../core/state.js";
import { renderPage, goToPage, setTransformScale, fitToWidth, fitToPage, updateTopBarDocInfo, loadPdfLibraries } from "../engines/pdf-engine.js";
import { buildPdf, downloadAcroForm } from "../engines/acroform-builder.js";
import { renderLayers, updateLayerSelectionDOM, renderPagesList, initLeftPanelTabs } from "../ui/layers-panel.js";
import { initPropertiesPanel, populateProperties, syncDimensionInputsLive, alignSelectedFields, distributeSelectedFields, initRightPanelTabs, renderFillPanel, initFillFilterEvents } from "../ui/properties-panel.js";
import { renderOverlays, updateOverlayPositionsDirectly } from "../ui/overlay-manager.js";
import { initCanvasController, handleFieldMouseDown, handleResizeStart, showVernierHud } from "../ui/canvas-controller.js";
import { loadTemplate } from "./landing-controller.js";
import { initSignaturePad } from "../ui/signature-pad.js";
import { autoDetectFields } from "../engines/detection/index.js";
import { saveHistory, undo, redo, getUndoActionName, getRedoActionName, exportProjectJson, importProjectJson } from "../core/storage-manager.js";
import { exportFormDataAsJson, exportFormDataAsCsv, importFormData } from "../core/data-exporter.js";
import { createTableGrid } from "../engines/text-engine.js";
import { showToast } from "../utils/toast.js";
import { triggerHaptic } from "../utils/haptics.js";

function safeQuerySelector(selector) {
    if (typeof document === "undefined" || typeof document.querySelector !== "function") return null;
    return document.querySelector(selector);
}

function safeQuerySelectorAll(selector) {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return [];
    return document.querySelectorAll(selector);
}

function safeWindowAddEventListener(type, listener, options) {
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener(type, listener, options);
    }
}

function safeDocumentAddEventListener(type, listener, options) {
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener(type, listener, options);
    }
}

let isEditorInitialized = false;

// Full UI Refresh Handler
export function refreshUI() {
    renderOverlays({
        onFieldMouseDown: (e, field) => handleFieldMouseDown(e, field, canvasHandlers),
        onResizeStart: (e, field, direction) => handleResizeStart(e, field, direction),
        onUpdated: () => refreshUI()
    });
    renderLayers(
        selected => {
            populateProperties(selected);
            renderOverlays(overlayHandlers);
        },
        () => refreshUI()
    );
    renderPagesList(p => goToPage(p, refreshUI));
    if (state.editorMode === "fill") {
        renderFillPanel();
    } else {
        populateProperties(getSelectedField());
    }
    updateToolIndicator();
    updateModeIndicator();
    updateHistoryAndActionButtons();
    if (typeof lucide !== "undefined") lucide.createIcons();
}

export function updateHistoryAndActionButtons() {
    if (typeof document === "undefined") return;
    const canUndo = state.historyIndex > 0;
    const canRedo = state.historyIndex < state.history.length - 1;
    const hasSelection = Boolean(state.selectedFieldIds && state.selectedFieldIds.size > 0);
    const undoName = getUndoActionName();
    const redoName = getRedoActionName();

    const quickUndo = document.getElementById("quickUndoBtn");
    if (quickUndo) {
        quickUndo.classList.toggle("is-disabled", !canUndo);
        quickUndo.setAttribute("aria-disabled", !canUndo ? "true" : "false");
        const tooltip = undoName ? `Undo ${undoName}` : "Undo";
        quickUndo.setAttribute("data-tooltip", tooltip);
        quickUndo.title = `${tooltip} (⌘Z)`;
    }

    const menuUndo = document.getElementById("menuUndoBtn");
    if (menuUndo) {
        menuUndo.classList.toggle("is-disabled", !canUndo);
        menuUndo.setAttribute("aria-disabled", !canUndo ? "true" : "false");
        const label = menuUndo.querySelector(".menu-item-left");
        if (label) {
            label.innerHTML = `<i data-lucide="undo-2" class="menu-item-icon"></i> Undo ${undoName ? undoName : ""}`.trim();
        }
    }

    const quickRedo = document.getElementById("quickRedoBtn");
    if (quickRedo) {
        quickRedo.classList.toggle("is-disabled", !canRedo);
        quickRedo.setAttribute("aria-disabled", !canRedo ? "true" : "false");
        const tooltip = redoName ? `Redo ${redoName}` : "Redo";
        quickRedo.setAttribute("data-tooltip", tooltip);
        quickRedo.title = `${tooltip} (⌘⇧Z)`;
    }

    const menuRedo = document.getElementById("menuRedoBtn");
    if (menuRedo) {
        menuRedo.classList.toggle("is-disabled", !canRedo);
        menuRedo.setAttribute("aria-disabled", !canRedo ? "true" : "false");
        const label = menuRedo.querySelector(".menu-item-left");
        if (label) {
            label.innerHTML = `<i data-lucide="redo-2" class="menu-item-icon"></i> Redo ${redoName ? redoName : ""}`.trim();
        }
    }

    const delBtns = [document.getElementById("quickDeleteBtn"), document.getElementById("menuDeleteBtn")];
    delBtns.forEach(btn => {
        if (btn) {
            btn.classList.toggle("is-disabled", !hasSelection);
            btn.setAttribute("aria-disabled", !hasSelection ? "true" : "false");
        }
    });
}

export function updateToolIndicator() {
    if (typeof document === "undefined") return;
    const indicator = document.getElementById("toolIndicator");
    if (!indicator || !document.body?.classList?.contains("editor-active")) return;
    const activeBtn = safeQuerySelector(".segmented-toolbar .tool-btn.active");
    if (activeBtn) {
        const applyIndicator = () => {
            if (!activeBtn.isConnected) return;
            const toolbar = activeBtn.closest(".segmented-toolbar");
            if (!toolbar) return;
            const btnRect = activeBtn.getBoundingClientRect();
            const barRect = toolbar.getBoundingClientRect();
            const left = btnRect.left - barRect.left + toolbar.scrollLeft;
            const width = btnRect.width;
            if (width > 0) {
                indicator.style.transform = `translateX(${left}px)`;
                indicator.style.width = `${width}px`;
                indicator.style.opacity = "1";
            }
        };
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(applyIndicator);
        } else {
            applyIndicator();
        }
    }
}

export function updateModeIndicator() {
    if (typeof document === "undefined") return;
    const indicator = document.getElementById("modeIndicator");
    if (!indicator || !document.body?.classList?.contains("editor-active")) return;
    const activeBtn = safeQuerySelector(".mode-segmented-toggle .mode-toggle-btn.active");
    if (activeBtn) {
        const applyIndicator = () => {
            if (!activeBtn.isConnected) return;
            const toggle = activeBtn.closest(".mode-segmented-toggle");
            if (!toggle) return;
            const btnRect = activeBtn.getBoundingClientRect();
            const toggleRect = toggle.getBoundingClientRect();
            const left = btnRect.left - toggleRect.left;
            const width = btnRect.width;
            if (width > 0) {
                indicator.style.transform = `translateX(${left}px)`;
                indicator.style.width = `${width}px`;
                indicator.style.opacity = "1";
            }
        };
        if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(applyIndicator);
        } else {
            applyIndicator();
        }
    }
}

export async function deleteSelectedFieldsWithPoof() {
    if (state.selectedFieldIds.size === 0) {
        showToast("Select a field on the canvas to delete", "info");
        return;
    }
    const deletedCount = state.selectedFieldIds.size;
    const targetIds = Array.from(state.selectedFieldIds);

    // Apply smooth poof animation class to selected field DOM elements
    const overlayContainer = document.getElementById("overlayContainer");
    if (overlayContainer) {
        targetIds.forEach(id => {
            const el = overlayContainer.querySelector(`.field-overlay[data-id="${id}"]`);
            if (el) el.classList.add("field-deleting");
        });
    }

    triggerHaptic(10);
    await new Promise(res => setTimeout(res, 120));

    state.fields = state.fields.filter(f => !targetIds.includes(f.id));
    setSelectedField(null);
    saveHistory();
    refreshUI();
    showUndoToast(deletedCount > 1 ? `${deletedCount} fields removed` : "Field removed");
}

export function switchEditorMode(mode = "design") {
    if (mode === "fill" && !state.pdfDoc) {
        showToast("Please upload a PDF document first before testing form fields.", "warning");
        return;
    }
    setEditorMode(mode);
    const isFill = (mode === "fill");
    if (isFill) {
        try { evaluateCalculations(); } catch(e) {}
    }
    document.body.classList.toggle("mode-fill", isFill);

    const modeDesignBtn = document.getElementById("modeDesignBtn");
    const modeFillBtn = document.getElementById("modeFillBtn");

    if (modeDesignBtn) modeDesignBtn.classList.toggle("active", !isFill);
    if (modeFillBtn) {
        modeFillBtn.classList.toggle("active", isFill);
        modeFillBtn.classList.toggle("mode-fill-active", isFill);
    }

    // Synchronize Right Panel Segmented Tabs (Inspector / Fill)
    const rightTabInspector = document.getElementById("rightTabInspector");
    const rightTabFill = document.getElementById("rightTabFill");
    const inspectorSection = document.getElementById("inspectorPanelSection");
    const fillSection = document.getElementById("fillPanelSection");

    if (rightTabInspector && rightTabFill) {
        rightTabInspector.classList.toggle("active", !isFill);
        rightTabInspector.setAttribute("aria-selected", !isFill ? "true" : "false");
        rightTabFill.classList.toggle("active", isFill);
        rightTabFill.setAttribute("aria-selected", isFill ? "true" : "false");
    }

    if (inspectorSection) inspectorSection.style.display = isFill ? "none" : "flex";
    if (fillSection) fillSection.style.display = isFill ? "flex" : "none";

    // Synchronize Top Toolbar Fill elements
    const fillToolbarProgress = document.getElementById("fillToolbarProgress");
    const autoDetectBtn = document.getElementById("autoDetectBtn");
    const previewBtn = document.getElementById("previewBtn");

    if (fillToolbarProgress) fillToolbarProgress.style.display = isFill ? "flex" : "none";
    if (autoDetectBtn) autoDetectBtn.style.display = isFill ? "none" : "";
    if (previewBtn) previewBtn.style.display = isFill ? "none" : "";

    // When entering Fill mode, ensure both left panel (with Pages list) and right panel (with Form data) are expanded
    if (isFill) {
        const leftPanel = document.getElementById("leftPanel") || safeQuerySelector(".left-panel");
        if (leftPanel?.classList.contains("collapsed")) {
            leftPanel.classList.remove("collapsed");
        }
        const tabPages = document.getElementById("leftTabPages");
        const tabLayers = document.getElementById("leftTabLayers");
        const pagesSection = document.getElementById("pagesPanelSection");
        const layersSection = document.getElementById("layersPanelSection");

        if (tabPages && tabLayers) {
            tabPages.classList.add("active");
            tabPages.setAttribute("aria-selected", "true");
            tabLayers.classList.remove("active");
            tabLayers.setAttribute("aria-selected", "false");
        }
        if (pagesSection) pagesSection.style.display = "flex";
        if (layersSection) layersSection.style.display = "none";
        renderPagesList(p => goToPage(p, refreshUI));

        const rightPanel = document.getElementById("rightPanel");
        if (rightPanel?.classList.contains("collapsed")) {
            rightPanel.classList.remove("collapsed");
        }
        renderFillPanel();
    } else {
        populateProperties(getSelectedField());
    }

    // Suppress floating hover banner
    const fillModeBanner = document.getElementById("fillModeBanner");
    if (fillModeBanner) {
        fillModeBanner.style.display = "none";
    }

    updateModeIndicator();
    refreshUI();
}

const overlayHandlers = {
    onFieldMouseDown: (e, field) => handleFieldMouseDown(e, field, canvasHandlers),
    onResizeStart: (e, field, direction) => handleResizeStart(e, field, direction),
    onUpdated: () => refreshUI()
};

const canvasHandlers = {
    onSelectionChange: () => {
        triggerHaptic();
        populateProperties(getSelectedField());
        renderOverlays(overlayHandlers);
        updateLayerSelectionDOM();
    },
    onFieldCreated: field => {
        triggerHaptic(12);
        refreshUI();
    },
    onFieldMoving: () => {
        updateOverlayPositionsDirectly();
        syncDimensionInputsLive(getSelectedField());
    },
    onFieldUpdated: () => {
        refreshUI();
    },
    onRerender: () => {
        refreshUI();
    }
};

function ensureEditorStyles() {
    if (typeof document === "undefined" || typeof document.querySelector !== "function" || !document.createElement || !document.head) return;
    ["styles/editor.css?v=18.0", "styles/canvas.css?v=18.0"].forEach(href => {
        const base = href.split("?")[0];
        if (!document.querySelector(`link[href*="${base}"]`)) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = href;
            document.head.appendChild(link);
        }
    });
}

export function initEditorSubsystems() {
    ensureEditorStyles();
    if (isEditorInitialized) return;
    isEditorInitialized = true;

    // Initialize Editor Subsystems
    initSignaturePad();
    initPropertiesPanel(
        () => refreshUI(),
        () => refreshUI()
    );
    initCanvasController(canvasHandlers);

    let lastMousePos = { clientX: 500, clientY: 400 };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("mousemove", e => {
            lastMousePos = { clientX: e.clientX, clientY: e.clientY };
        }, { passive: true });
    }

    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        document.querySelectorAll(".tool-btn[data-tool]").forEach(btn => {
        btn.addEventListener("click", () => {
            triggerHaptic();
            document.querySelectorAll(".tool-btn[data-tool]").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            updateToolIndicator();
            state.activeTool = btn.dataset.tool;
            document.body.classList.toggle("tool-hand", state.activeTool === "hand");

            state.isDragging = false;
            state.isResizing = false;
            state.isLassoing = false;
            state.isPanning = false;

            if (state.activeTool !== "select" && state.activeTool !== "hand") {
                document.body.classList.add("placing-mode");
                window.dispatchEvent(new MouseEvent("mousemove", {
                    clientX: lastMousePos.clientX,
                    clientY: lastMousePos.clientY
                }));
            } else {
                document.body.classList.remove("placing-mode");
            }
        });
    });

    const tableBtn = document.getElementById("toolBtnTable");
    const tablePopover = document.getElementById("tablePresetPopover");
    if (tableBtn && tablePopover) {
        tableBtn.addEventListener("click", (e) => {
            const isVisible = tablePopover.style.display === "block";
            if (!isVisible) {
                tablePopover.style.display = "block";
                // Adjust popover if it would bleed off-screen horizontally
                const rect = tablePopover.getBoundingClientRect();
                if (rect.right > window.innerWidth - 8) {
                    tablePopover.style.left = "auto";
                    tablePopover.style.right = "0px";
                    tablePopover.style.transform = "none";
                } else if (rect.left < 8) {
                    tablePopover.style.left = "0px";
                    tablePopover.style.right = "auto";
                    tablePopover.style.transform = "none";
                } else {
                    tablePopover.style.left = "50%";
                    tablePopover.style.right = "auto";
                    tablePopover.style.transform = "translateX(-50%)";
                }
            } else {
                tablePopover.style.display = "none";
            }
        });
    }

    const insertTableGridWithConfig = (configOrPreset, title = "Table") => {
        const startX = 54;
        let startY = 120;
        const pageFields = (state.fields || []).filter(f => (f.page || 1) === state.currentPageNum);
        if (pageFields.length > 0) {
            const maxY = Math.max(...pageFields.map(f => f.y + f.height));
            if (maxY < 600) startY = maxY + 20;
        }
        const grid = createTableGrid(configOrPreset, startX, startY, { pageNum: state.currentPageNum });
        state.fields.push(...grid.fields);
        setSelectedFields(grid.fields.map(f => f.id));
        saveHistory(true, `Insert ${title}`);

        if (tablePopover) tablePopover.style.display = "none";
        state.activeTool = "select";
        document.querySelectorAll(".tool-btn[data-tool]").forEach(b => {
            b.classList.toggle("active", b.dataset.tool === "select");
        });
        updateToolIndicator();
        renderOverlays(canvasHandlers);
        if (typeof populateProperties === "function") populateProperties(grid.fields[0]);
    };

    // ── Interactive Word Processor Table Matrix ──────────────────
    const matrixContainer = document.getElementById("tableGridMatrix");
    const dimBadge = document.getElementById("tableGridDimBadge");
    const MATRIX_COLS = 6;
    const MATRIX_ROWS = 5;

    if (matrixContainer) {
        matrixContainer.innerHTML = "";
        for (let r = 1; r <= MATRIX_ROWS; r++) {
            for (let c = 1; c <= MATRIX_COLS; c++) {
                const cell = document.createElement("div");
                cell.className = "table-matrix-cell";
                cell.dataset.row = r;
                cell.dataset.col = c;
                
                cell.addEventListener("mouseenter", () => {
                    if (dimBadge) dimBadge.textContent = `${c} × ${r} Table`;
                    matrixContainer.querySelectorAll(".table-matrix-cell").forEach(el => {
                        const cellR = parseInt(el.dataset.row, 10);
                        const cellC = parseInt(el.dataset.col, 10);
                        el.classList.toggle("highlighted", cellR <= r && cellC <= c);
                    });
                });

                cell.addEventListener("click", (e) => {
                    e.stopPropagation();
                    insertTableGridWithConfig({ cols: c, rows: r }, `${c}×${r} Table`);
                });

                matrixContainer.appendChild(cell);
            }
        }

        matrixContainer.addEventListener("mouseleave", () => {
            if (dimBadge) dimBadge.textContent = "3 × 3 Table";
            matrixContainer.querySelectorAll(".table-matrix-cell").forEach(el => {
                const cellR = parseInt(el.dataset.row, 10);
                const cellC = parseInt(el.dataset.col, 10);
                el.classList.toggle("highlighted", cellR <= 3 && cellC <= 3);
            });
        });

        // Initialize default highlight at 3x3
        matrixContainer.querySelectorAll(".table-matrix-cell").forEach(el => {
            const cellR = parseInt(el.dataset.row, 10);
            const cellC = parseInt(el.dataset.col, 10);
            el.classList.toggle("highlighted", cellR <= 3 && cellC <= 3);
        });
    }

    safeQuerySelectorAll(".table-preset-item, .menu-table-preset").forEach(btn => {
        btn.addEventListener("click", e => {
            e.stopPropagation();
            const presetKey = btn.dataset.preset;
            insertTableGridWithConfig(presetKey, `${presetKey.charAt(0).toUpperCase() + presetKey.slice(1)} Table`);
        });
    });

    safeDocumentAddEventListener("click", e => {
        if (!e.target.closest(".tool-btn-dropdown-wrapper")) {
            if (tablePopover) tablePopover.style.display = "none";
        }
    });
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("resize", () => {
            updateToolIndicator();
            updateModeIndicator();
        });
    }

    // ── Desktop Application Menu Bar Controller ──────────────────
    let isMenuBarActive = false;
    const menuItems = typeof document !== "undefined" && typeof document.querySelectorAll === "function" ? document.querySelectorAll(".menu-bar-item") : [];

    const closeAllMenus = () => {
        menuItems.forEach(mi => {
            mi.classList.remove("active");
            const btn = mi.querySelector(".menu-bar-btn");
            if (btn) btn.setAttribute("aria-expanded", "false");
        });
        if (typeof document !== "undefined") {
            document.querySelectorAll(".menu-submenu.is-open").forEach(s => s.classList.remove("is-open"));
        }
        isMenuBarActive = false;
    };

    menuItems.forEach(mi => {
        const btn = mi.querySelector(".menu-bar-btn");
        if (!btn) return;

        btn.addEventListener("click", e => {
            e.stopPropagation();
            const wasActive = mi.classList.contains("active");
            closeAllMenus();
            if (!wasActive) {
                mi.classList.add("active");
                btn.setAttribute("aria-expanded", "true");
                isMenuBarActive = true;
            }
        });

        mi.addEventListener("mouseenter", () => {
            if (isMenuBarActive) {
                closeAllMenus();
                mi.classList.add("active");
                btn.setAttribute("aria-expanded", "true");
                isMenuBarActive = true;
            }
        });

        mi.querySelectorAll(".menu-bar-dropdown-item:not(.menu-submenu-trigger)").forEach(item => {
            item.addEventListener("click", () => {
                setTimeout(closeAllMenus, 80);
            });
        });
    });

    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        // Submenu trigger toggle on tap/click
        document.querySelectorAll(".menu-submenu-trigger").forEach(trigger => {
            trigger.addEventListener("click", e => {
                e.stopPropagation();
                const submenu = trigger.closest(".menu-submenu");
                if (submenu) {
                    const wasOpen = submenu.classList.contains("is-open");
                    const parentContainer = submenu.parentElement;
                    if (parentContainer) {
                        parentContainer.querySelectorAll(":scope > .menu-submenu").forEach(s => s.classList.remove("is-open"));
                    }
                    if (!wasOpen) {
                        submenu.classList.add("is-open");
                    }
                }
            });
        });

        // Universal proxy click handler for responsive cascaded dropdowns
        document.addEventListener("click", e => {
            const proxyItem = e.target.closest("[data-proxy-click]");
            if (proxyItem) {
                const targetId = proxyItem.getAttribute("data-proxy-click");
                if (targetId) {
                    const targetEl = document.getElementById(targetId);
                    if (targetEl) targetEl.click();
                }
            }
            if (!e.target.closest(".app-menu-bar")) {
                closeAllMenus();
            }
        });
    }

    // ── File Menu Actions ──────────────────────────────────────────
    document.getElementById("newBlankDocMenuBtn")?.addEventListener("click", () => {
        loadTemplate("blank", () => refreshUI());
    });
    safeQuerySelectorAll(".menu-template-item[data-template]").forEach(btn => {
        btn.addEventListener("click", () => {
            const tmpl = btn.dataset.template;
            if (tmpl) loadTemplate(tmpl, () => refreshUI());
        });
    });
    document.getElementById("saveProjectMenuBtn")?.addEventListener("click", exportProjectJson);
    document.getElementById("loadProjectMenuBtn")?.addEventListener("change", e => {
        const file = e.target.files[0];
        if (file) importProjectJson(file, () => refreshUI());
        e.target.value = "";
    });
    document.getElementById("menuExportDataJsonBtn")?.addEventListener("click", () => {
        const baseName = (state.filename ? state.filename.replace(/\.pdf$/i, "") : "form-data");
        exportFormDataAsJson(state.fields, `${baseName}.json`);
    });
    document.getElementById("menuExportDataCsvBtn")?.addEventListener("click", () => {
        const baseName = (state.filename ? state.filename.replace(/\.pdf$/i, "") : "form-data");
        exportFormDataAsCsv(state.fields, `${baseName}.csv`, "row");
    });
    document.getElementById("menuImportDataBtn")?.addEventListener("click", () => {
        document.getElementById("importFormDataInput")?.click();
    });
    document.getElementById("importFormDataInput")?.addEventListener("change", e => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = evt => {
                const text = evt.target.result;
                const result = importFormData(text, "auto", state);
                if (result.success) {
                    refreshUI();
                }
            };
            reader.readAsText(file);
        }
        e.target.value = "";
    });

    document.getElementById("menuFillFormBtn")?.addEventListener("click", () => {
        switchEditorMode("fill");
    });

    document.getElementById("menuExportPdfBtn")?.addEventListener("click", () => {
        document.getElementById("generatePdfBtn")?.click();
    });

    // ── Edit Menu Actions ──────────────────────────────────────────
    const handleUndo = () => {
        const action = undo(refreshUI);
        if (action) {
            showNoticeToast(`↶ Undone: ${action}`);
        }
    };
    const handleRedo = () => {
        const action = redo(refreshUI);
        if (action) {
            showNoticeToast(`↷ Redone: ${action}`);
        }
    };

    document.getElementById("menuUndoBtn")?.addEventListener("click", handleUndo);
    document.getElementById("menuRedoBtn")?.addEventListener("click", handleRedo);
    document.getElementById("menuCutBtn")?.addEventListener("click", () => {
        if (state.selectedFieldIds.size === 0) return;
        copySelectedFields();
        const deletedCount = state.selectedFieldIds.size;
        state.fields = state.fields.filter(f => !state.selectedFieldIds.has(f.id));
        setSelectedField(null);
        saveHistory();
        refreshUI();
        showUndoToast(deletedCount > 1 ? `${deletedCount} fields cut` : "Field cut");
    });
    document.getElementById("menuCopyBtn")?.addEventListener("click", () => {
        if (state.selectedFieldIds.size === 0) return;
        copySelectedFields();
        showToast(state.selectedFieldIds.size > 1 ? `${state.selectedFieldIds.size} fields copied` : "Field copied");
    });
    document.getElementById("menuPasteBtn")?.addEventListener("click", () => {
        const pasted = pasteClipboardFields();
        if (pasted.length > 0) {
            saveHistory();
            refreshUI();
        }
    });
    document.getElementById("menuDuplicateBtn")?.addEventListener("click", () => {
        if (state.selectedFieldIds.size === 0) return;
        const dups = duplicateSelectedFields();
        if (dups.length > 0) {
            saveHistory();
            refreshUI();
        }
    });
    document.getElementById("menuSelectAllBtn")?.addEventListener("click", () => {
        const currentPageFields = getFieldsForCurrentPage();
        if (currentPageFields.length === 0) return;
        state.selectedFieldIds.clear();
        currentPageFields.forEach(f => state.selectedFieldIds.add(f.id));
        state.lastSelectedFieldId = currentPageFields[0]?.id || null;
        refreshUI();
    });
    document.getElementById("menuDeselectAllBtn")?.addEventListener("click", () => {
        state.selectedFieldIds.clear();
        state.lastSelectedFieldId = null;
        refreshUI();
    });
    document.getElementById("menuDeleteBtn")?.addEventListener("click", () => {
        deleteSelectedFieldsWithPoof();
    });
    document.getElementById("quickUndoBtn")?.addEventListener("click", () => {
        document.getElementById("menuUndoBtn")?.click();
    });
    document.getElementById("quickRedoBtn")?.addEventListener("click", () => {
        document.getElementById("menuRedoBtn")?.click();
    });
    document.getElementById("quickDeleteBtn")?.addEventListener("click", () => {
        document.getElementById("menuDeleteBtn")?.click();
    });

    // ── Insert Menu Actions ────────────────────────────────────────
    safeQuerySelectorAll("[data-menu-insert]").forEach(btn => {
        btn.addEventListener("click", () => {
            const tool = btn.dataset.menuInsert;
            if (tool) {
                const toolBtn = safeQuerySelector(`.tool-btn[data-tool="${tool}"]`);
                if (toolBtn) toolBtn.click();
            }
        });
    });
    document.getElementById("menuAutoDetectBtn")?.addEventListener("click", () => {
        document.getElementById("autoDetectBtn")?.click();
    });

    // ── View Menu Actions ──────────────────────────────────────────
    document.getElementById("menuModeDesignBtn")?.addEventListener("click", () => switchEditorMode("design"));
    document.getElementById("menuModeFillBtn")?.addEventListener("click", () => switchEditorMode("fill"));
    document.getElementById("menuZoomInBtn")?.addEventListener("click", () => setTransformScale(state.currentScale + 0.15, refreshUI));
    document.getElementById("menuZoomOutBtn")?.addEventListener("click", () => setTransformScale(state.currentScale - 0.15, refreshUI));
    document.getElementById("menuZoomResetBtn")?.addEventListener("click", () => setTransformScale(1.0, refreshUI));
    document.getElementById("menuZoomFitBtn")?.addEventListener("click", () => fitToPage(refreshUI));
    document.getElementById("menuToggleLayersBtn")?.addEventListener("click", () => toggleLeftSidebar());
    document.getElementById("menuTogglePropsBtn")?.addEventListener("click", () => toggleRightSidebar());

    // ── Arrange Menu Actions ───────────────────────────────────────
    document.getElementById("menuAlignLeftBtn")?.addEventListener("click", () => alignSelectedFields("left", refreshUI));
    document.getElementById("menuAlignCenterBtn")?.addEventListener("click", () => alignSelectedFields("center", refreshUI));
    document.getElementById("menuAlignRightBtn")?.addEventListener("click", () => alignSelectedFields("right", refreshUI));
    document.getElementById("menuAlignTopBtn")?.addEventListener("click", () => alignSelectedFields("top", refreshUI));
    document.getElementById("menuAlignMiddleBtn")?.addEventListener("click", () => alignSelectedFields("middle", refreshUI));
    document.getElementById("menuAlignBottomBtn")?.addEventListener("click", () => alignSelectedFields("bottom", refreshUI));
    document.getElementById("menuDistributeVerticalBtn")?.addEventListener("click", () => distributeSelectedFields("vertical", refreshUI));
    document.getElementById("menuDistributeHorizontalBtn")?.addEventListener("click", () => distributeSelectedFields("horizontal", refreshUI));
    document.getElementById("menuGroupBtn")?.addEventListener("click", () => {
        if (state.selectedFieldIds.size > 0) {
            const grp = createGroupForSelected();
            if (grp) {
                saveHistory();
                refreshUI();
            }
        }
    });
    document.getElementById("menuUngroupBtn")?.addEventListener("click", () => {
        ungroupSelected();
        saveHistory();
        refreshUI();
    });
    document.getElementById("menuSortTabOrderBtn")?.addEventListener("click", () => {
        document.getElementById("autoSortTabOrderBtn")?.click();
    });
    document.getElementById("menuMatchWidthBtn")?.addEventListener("click", () => {
        document.getElementById("multiMatchWidthBtn")?.click();
    });
    document.getElementById("menuMatchHeightBtn")?.addEventListener("click", () => {
        document.getElementById("multiMatchHeightBtn")?.click();
    });

    // ── Help Menu Actions ──────────────────────────────────────────
    document.getElementById("menuAboutBtn")?.addEventListener("click", () => {
        showToast("Formblatt v2.0 - Private Client-Side Interactive PDF Creator", "info");
    });

    // Page Navigation Buttons
    document.getElementById("prevPageBtn")?.addEventListener("click", () => goToPage(state.currentPageNum - 1, refreshUI));
    document.getElementById("nextPageBtn")?.addEventListener("click", () => goToPage(state.currentPageNum + 1, refreshUI));

    // Floating Notice Toast Notification Helper
    function showNoticeToast(msg) {
        const existing = safeQuerySelector(".notice-toast");
        if (existing) existing.remove();

        const toast = document.createElement("div");
        toast.className = "notice-toast";
        toast.innerHTML = `<span>${msg}</span>`;
        if (document.body) document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translate(-50%, 15px) scale(0.94)";
            setTimeout(() => toast.remove(), 350);
        }, 3000);
    }

    // Smart Alignment & Snapping Guides Toggle
    function syncGuidesUI(enabled = state.guidesEnabled) {
        const btn = document.getElementById("toggleGuidesBtn");
        if (btn) {
            btn.classList.toggle("active", enabled);
            btn.title = `Smart Alignment Guides: ${enabled ? "ON" : "OFF"} (Ctrl/Cmd+;)`;
            btn.style.color = enabled ? "#2563eb" : "#94a3b8";
        }
        safeQuerySelectorAll(".toggle-guides-menu-text, #toggleGuidesMenuText").forEach(el => {
            el.textContent = `Smart Guides: ${enabled ? "ON" : "OFF"}`;
        });
        const ctxText = document.getElementById("ctxGuidesText");
        if (ctxText) {
            ctxText.textContent = `Snap Guides: ${enabled ? "ON" : "OFF"}`;
        }
    }

    const toggleGuidesAction = () => {
        const enabled = toggleGuides();
        syncGuidesUI(enabled);
        if (!enabled) {
            const v = document.getElementById("vAlignLine");
            const h = document.getElementById("hAlignLine");
            const dot = document.getElementById("snapPointDot");
            if (v) v.style.display = "none";
            if (h) h.style.display = "none";
            if (dot) dot.style.display = "none";
            safeQuerySelectorAll(".spacing-badge, .align-line").forEach(el => el.style.display = "none");
        }
        showNoticeToast(enabled ? "Smart Alignment Guides: ON" : "Smart Alignment Guides: OFF");
    };

    document.getElementById("toggleGuidesBtn")?.addEventListener("click", toggleGuidesAction);
    document.getElementById("toggleGuidesMenuBtn")?.addEventListener("click", toggleGuidesAction);
    syncGuidesUI(state.guidesEnabled);

    // Auto-Detect Fields Action
    const autoDetectBtn = document.getElementById("autoDetectBtn");
    autoDetectBtn?.addEventListener("mouseenter", () => autoDetectBtn.classList.remove("attention-pulse"), { passive: true });
    autoDetectBtn?.addEventListener("click", async () => {
        autoDetectBtn.classList.remove("attention-pulse");
        if (!state.pdfDoc) {
            showToast("Please load a PDF document first.", "warning");
            return;
        }

        const originalHtml = autoDetectBtn.innerHTML;
        autoDetectBtn.disabled = true;
        autoDetectBtn.innerHTML = `<i data-lucide="loader-2" class="spin" style="width: 13px; height: 13px;"></i> Scanning...`;
        if (typeof lucide !== "undefined") lucide.createIcons();

        const canvasContainer = document.getElementById("canvasContainer");
        let scanHud = null;
        let statusPill = null;

        if (canvasContainer) {
            scanHud = document.createElement("div");
            scanHud.className = "scan-hud";
            scanHud.innerHTML = `
                <div class="scan-overlay"></div>
                <div class="scan-line"></div>
                <div class="scan-status-pill">
                    <i data-lucide="loader-2" class="spin" style="width: 14px; height: 14px; color: #38bdf8;"></i>
                    <span id="scanStatusText">Detecting form fields with FFDNet-L...</span>
                </div>
            `;
            canvasContainer.appendChild(scanHud);
            if (typeof lucide !== "undefined") lucide.createIcons();
            statusPill = document.getElementById("scanStatusText");
        }

        try {
            const onProgress = (msg, percent) => {
                if (statusPill) statusPill.textContent = msg;
            };

            const result = await autoDetectFields("current", {
                mode: "hybrid",
                useNeural: true,
                onProgress
            });

            if (scanHud) {
                scanHud.style.opacity = "0";
                scanHud.style.transition = "opacity 0.2s ease";
                setTimeout(() => scanHud.remove(), 200);
            }

            const count = typeof result === "object" ? result.totalCount : result;
            const omittedCount = typeof result === "object" ? (result.omittedCount || result.reviewCount || 0) : 0;

            // Surface any stage failures so the user knows if a detection layer was skipped
            const stageErrors = result?.telemetry?.stageErrors || {};
            if (stageErrors.ocr) {
                showNoticeToast("OCR unavailable — scanned text was not read. Check your connection or add a vendor file.");
            }
            if (stageErrors.ffdnet_onnx || stageErrors.onnx_neural) {
                showNoticeToast("Neural vision stage skipped (model not loaded). Using geometric detection.");
            }

            if (count > 0) {
                refreshUI();
                
                const overlayContainer = document.getElementById("overlayContainer");
                if (overlayContainer) {
                    overlayContainer.querySelectorAll(".field-overlay").forEach((el, idx) => {
                        el.classList.add("field-scan-wave");
                        el.style.animationDelay = `${idx * 40}ms`;
                        setTimeout(() => {
                            el.classList.remove("field-scan-wave");
                            el.style.animationDelay = "";
                        }, 1200 + (idx * 40));
                    });
                }

                if (omittedCount > 0) {
                    showNoticeToast(`Added ${count} high-confidence field${count > 1 ? "s" : ""} (${omittedCount} low-confidence candidate${omittedCount > 1 ? "s" : ""} omitted)`);
                } else {
                    showNoticeToast(`Detected & added ${count} form field${count > 1 ? "s" : ""}`);
                }
                if (window.va) {
                    window.va("event", { name: "auto_detect_completed", data: { count, omittedCount } });
                }
            } else {
                if (omittedCount > 0) {
                    showNoticeToast(`No high-confidence fields found (${omittedCount} low-confidence candidate${omittedCount > 1 ? "s" : ""} omitted)`);
                } else {
                    showNoticeToast("No new form fields detected on this page");
                }
            }
        } catch(err) {
            if (scanHud) scanHud.remove();
            console.error("Auto detect failed:", err);
            showToast("Auto-detect failed: " + err.message, "error");
        } finally {
            autoDetectBtn.disabled = false;
            autoDetectBtn.innerHTML = originalHtml;
            if (typeof lucide !== "undefined") lucide.createIcons();
        }
    });

    // Export and Preview Buttons
    document.getElementById("generatePdfBtn")?.addEventListener("click", () => {
        triggerHaptic(12);
        openExportModal();
    });

    document.getElementById("previewDownloadBtn")?.addEventListener("click", openExportModal);

    // ── 2-Step Export Modal & Toast Controller ──────────────────────
    const exportModal = document.getElementById("exportModal");
    const exportFilenameInput = document.getElementById("exportFilenameInput");
    const closeExportModalBtn = document.getElementById("closeExportModalBtn");
    const cancelExportBtn = document.getElementById("cancelExportBtn");
    const confirmExportBtn = document.getElementById("confirmExportBtn");
    const exportSuccessToast = document.getElementById("exportSuccessToast");
    const toastFilenameDesc = document.getElementById("toastFilenameDesc");
    const dismissToastBtn = document.getElementById("dismissToastBtn");
    let toastTimeout = null;

    function sanitizeFilename(name) {
        return (name || "").replace(/[/\\?%*:|"<>]/g, "-").trim();
    }

    function openExportModal() {
        if (!state.originalPdfBytes) {
            showToast("Please upload a PDF document before exporting.", "warning");
            return;
        }

        const rawName = (state.pdfFileName || "document.pdf").replace(/\.pdf$/i, "");
        const defaultName = sanitizeFilename(rawName) + "_fillable";
        if (exportFilenameInput) {
            exportFilenameInput.value = defaultName;
        }

        if (exportModal) {
            exportModal.style.display = "flex";
            if (typeof lucide !== "undefined") lucide.createIcons();
            setTimeout(() => {
                exportFilenameInput?.focus();
                exportFilenameInput?.select();
            }, 50);
        }
    }

    function closeExportModal() {
        if (exportModal) exportModal.style.display = "none";
    }

    exportFilenameInput?.addEventListener("input", e => {
        const start = e.target.selectionStart;
        const cleaned = sanitizeFilename(e.target.value);
        if (cleaned !== e.target.value) {
            e.target.value = cleaned;
            try { e.target.setSelectionRange(start, start); } catch(ex){}
        }
    });

    closeExportModalBtn?.addEventListener("click", closeExportModal);
    cancelExportBtn?.addEventListener("click", closeExportModal);

    const acroformRadio = safeQuerySelector('input[name="exportMode"][value="acroform"]');
    const flattenRadio = safeQuerySelector('input[name="exportMode"][value="flatten"]');
    const labelAcroFormOption = document.getElementById("labelAcroFormOption");
    const labelFlattenOption = document.getElementById("labelFlattenOption");

    function updateExportModeStyle() {
        if (acroformRadio && acroformRadio.checked) {
            if (labelAcroFormOption) { labelAcroFormOption.style.border = "1.5px solid #2563eb"; labelAcroFormOption.style.background = "#eff6ff"; }
            if (labelFlattenOption) { labelFlattenOption.style.border = "1px solid #e2e8f0"; labelFlattenOption.style.background = "#ffffff"; }
        } else if (flattenRadio && flattenRadio.checked) {
            if (labelFlattenOption) { labelFlattenOption.style.border = "1.5px solid #2563eb"; labelFlattenOption.style.background = "#eff6ff"; }
            if (labelAcroFormOption) { labelAcroFormOption.style.border = "1px solid #e2e8f0"; labelAcroFormOption.style.background = "#ffffff"; }
        }
    }
    acroformRadio?.addEventListener("change", updateExportModeStyle);
    flattenRadio?.addEventListener("change", updateExportModeStyle);

    document.getElementById("exportModalForm")?.addEventListener("submit", async e => {
        e.preventDefault();
        if (!state.originalPdfBytes) return;

        const rawVal = exportFilenameInput?.value || "";
        const customName = sanitizeFilename(rawVal) || "fillable_document";

        const selectedMode = safeQuerySelector('input[name="exportMode"]:checked')?.value || "acroform";
        const isFlatten = selectedMode === "flatten";
        const includeJsonBackup = document.getElementById("exportIncludeProjectJson")?.checked || false;

        if (confirmExportBtn) confirmExportBtn.disabled = true;
        if (confirmExportBtn) {
            confirmExportBtn.innerHTML = `<i data-lucide="loader-2" class="export-spinner" style="width: 14px; height: 14px;"></i> <span>Generating AcroForm...</span>`;
            if (typeof lucide !== "undefined") lucide.createIcons();
        }

        try {
            const bytes = await buildPdf({ flatten: isFlatten });
            const blob = new Blob([bytes], { type: "application/pdf" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${customName}.pdf`;
            a.click();
            URL.revokeObjectURL(url);

            if (includeJsonBackup) {
                exportProjectJson();
            }

            confirmExportBtn.style.background = "#16a34a";
            confirmExportBtn.style.borderColor = "#15803d";
            confirmExportBtn.innerHTML = `<i data-lucide="check" class="export-check-bounce" style="width: 15px; height: 15px; color: #ffffff;"></i> <span>Exported!</span>`;
            if (typeof lucide !== "undefined") lucide.createIcons();
            triggerHaptic(20);

            setTimeout(() => {
                closeExportModal();
                showExportToast(customName);
                setTimeout(() => {
                    if (confirmExportBtn) {
                        confirmExportBtn.style.background = "";
                        confirmExportBtn.style.borderColor = "";
                        confirmExportBtn.disabled = false;
                        confirmExportBtn.innerHTML = `<i data-lucide="download" style="width: 14px; height: 14px;"></i> <span id="confirmExportBtnText">Download PDF</span>`;
                        if (typeof lucide !== "undefined") lucide.createIcons();
                    }
                }, 400);
            }, 750);
        } catch (err) {
            console.error("Export Error:", err);
            showToast("Failed to export PDF: " + err.message, "error");
            if (confirmExportBtn) {
                confirmExportBtn.disabled = false;
                confirmExportBtn.style.background = "";
                confirmExportBtn.style.borderColor = "";
                confirmExportBtn.innerHTML = `<i data-lucide="download" style="width: 14px; height: 14px;"></i> <span id="confirmExportBtnText">Download PDF</span>`;
                if (typeof lucide !== "undefined") lucide.createIcons();
            }
        }
    });

    function showExportToast(filename) {
        if (!exportSuccessToast) return;
        if (toastFilenameDesc) {
            toastFilenameDesc.textContent = `Saved as ${filename}.pdf to your Downloads folder.`;
        }
        exportSuccessToast.style.display = "flex";
        if (typeof lucide !== "undefined") lucide.createIcons();

        if (toastTimeout) clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            exportSuccessToast.style.display = "none";
        }, 4000);
    }

    dismissToastBtn?.addEventListener("click", () => {
        if (exportSuccessToast) exportSuccessToast.style.display = "none";
        if (toastTimeout) clearTimeout(toastTimeout);
    });

    // ── Save Project (.formblatt) Modal Controller ──────────────────
    const saveProjectModal = document.getElementById("saveProjectModal");
    const closeSaveProjectModalBtn = document.getElementById("closeSaveProjectModalBtn");
    const cancelSaveProjectBtn = document.getElementById("cancelSaveProjectBtn");
    const saveReplaceNameDisplay = document.getElementById("saveReplaceNameDisplay");
    const saveReplaceRadio = safeQuerySelector('input[name="saveProjectAction"][value="replace"]');
    const saveNewCopyRadio = safeQuerySelector('input[name="saveProjectAction"][value="new_copy"]');
    const labelSaveReplaceOption = document.getElementById("labelSaveReplaceOption");
    const labelSaveNewCopyOption = document.getElementById("labelSaveNewCopyOption");
    const saveNewCopyInputContainer = document.getElementById("saveNewCopyInputContainer");
    const saveNewCopyFilenameInput = document.getElementById("saveNewCopyFilenameInput");

    function openSaveProjectModal() {
        if (!saveProjectModal) return;
        const currentBase = (state.fileName || "interactive_form").replace(/\.pdf$/i, "").replace(/\.formblatt$/i, "").replace(/\.fblatt$/i, "").replace(/\.jform$/i, "").replace(/\.justforms$/i, "");
        
        if (saveReplaceNameDisplay) {
            saveReplaceNameDisplay.textContent = `${currentBase}.formblatt`;
        }
        if (saveNewCopyFilenameInput) {
            saveNewCopyFilenameInput.value = `${currentBase}_copy`;
        }

        if (saveReplaceRadio) saveReplaceRadio.checked = true;
        updateSaveActionStyle();

        saveProjectModal.style.display = "flex";
        if (typeof lucide !== "undefined") lucide.createIcons();
    }

    function closeSaveProjectModal() {
        if (saveProjectModal) saveProjectModal.style.display = "none";
    }

    function updateSaveActionStyle() {
        if (saveReplaceRadio && saveReplaceRadio.checked) {
            if (labelSaveReplaceOption) { labelSaveReplaceOption.style.border = "1.5px solid #2563eb"; labelSaveReplaceOption.style.background = "#eff6ff"; }
            if (labelSaveNewCopyOption) { labelSaveNewCopyOption.style.border = "1px solid #e2e8f0"; labelSaveNewCopyOption.style.background = "#ffffff"; }
            if (saveNewCopyInputContainer) saveNewCopyInputContainer.style.display = "none";
        } else if (saveNewCopyRadio && saveNewCopyRadio.checked) {
            if (labelSaveNewCopyOption) { labelSaveNewCopyOption.style.border = "1.5px solid #2563eb"; labelSaveNewCopyOption.style.background = "#eff6ff"; }
            if (labelSaveReplaceOption) { labelSaveReplaceOption.style.border = "1px solid #e2e8f0"; labelSaveReplaceOption.style.background = "#ffffff"; }
            if (saveNewCopyInputContainer) saveNewCopyInputContainer.style.display = "block";
            setTimeout(() => {
                saveNewCopyFilenameInput?.focus();
                saveNewCopyFilenameInput?.select();
            }, 50);
        }
    }

    saveReplaceRadio?.addEventListener("change", updateSaveActionStyle);
    saveNewCopyRadio?.addEventListener("change", updateSaveActionStyle);
    closeSaveProjectModalBtn?.addEventListener("click", closeSaveProjectModal);
    cancelSaveProjectBtn?.addEventListener("click", closeSaveProjectModal);

    document.getElementById("saveProjectMenuBtn")?.addEventListener("click", openSaveProjectModal);

    document.getElementById("saveProjectModalForm")?.addEventListener("submit", e => {
        e.preventDefault();
        const isNewCopy = saveNewCopyRadio && saveNewCopyRadio.checked;
        let targetName = null;
        if (isNewCopy && saveNewCopyFilenameInput) {
            targetName = sanitizeFilename(saveNewCopyFilenameInput.value) || "interactive_form_copy";
        } else {
            targetName = (state.fileName || "interactive_form").replace(/\.pdf$/i, "");
        }

        exportProjectJson(targetName);
        closeSaveProjectModal();
        showExportToast(`${targetName}.jform`);
    });

    // Close Modals on ESC Key or Save Shortcut ⌘S
    safeWindowAddEventListener("keydown", e => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            openSaveProjectModal();
        } else if (e.key === "Escape") {
            if (exportModal && exportModal.style.display !== "none") closeExportModal();
            if (saveProjectModal && saveProjectModal.style.display !== "none") closeSaveProjectModal();
            const leaveModal = document.getElementById("leaveEditorModal");
            if (leaveModal && leaveModal.style.display !== "none") leaveModal.style.display = "none";
        }
    });

    // ── Top Bar Inline Rename Controller ───────────────────────────
    const docTitleInline = document.getElementById("docTitleInline");
    const docTitleInlineInput = document.getElementById("docTitleInlineInput");

    function commitInlineRename() {
        if (!docTitleInlineInput || !docTitleInline) return;
        let val = docTitleInlineInput.value.replace(/[/\\?%*:|"<>]/g, "-").trim();
        if (!val) val = "interactive_form.pdf";
        if (!val.endsWith(".pdf")) val += ".pdf";
        
        state.fileName = val;
        docTitleInlineInput.style.display = "none";
        docTitleInline.style.display = "inline";
        updateTopBarDocInfo();
    }

    docTitleInline?.addEventListener("click", () => {
        if (!docTitleInlineInput) return;
        docTitleInlineInput.value = state.fileName || "interactive_form.pdf";
        docTitleInline.style.display = "none";
        docTitleInlineInput.style.display = "inline-block";
        docTitleInlineInput.focus();
        docTitleInlineInput.select();
    });

    docTitleInlineInput?.addEventListener("keydown", e => {
        if (e.key === "Enter") {
            commitInlineRename();
        } else if (e.key === "Escape") {
            docTitleInlineInput.style.display = "none";
            if (docTitleInline) docTitleInline.style.display = "inline";
        }
    });

    docTitleInlineInput?.addEventListener("blur", commitInlineRename);

    // ── Top Bar Document Title Inline Rename Controller ─────────────
    const toolbarDocTitle = document.getElementById("toolbarDocTitle");
    const toolbarDocTitleInput = document.getElementById("toolbarDocTitleInput");

    function commitToolbarTitleRename() {
        if (!toolbarDocTitleInput || !toolbarDocTitle) return;
        let val = toolbarDocTitleInput.value.replace(/[/\\?%*:|"<>]/g, "-").trim();
        if (!val) val = "Untitled form";
        const fileName = val.endsWith(".pdf") ? val : `${val}.pdf`;
        state.fileName = fileName;
        toolbarDocTitleInput.style.display = "none";
        toolbarDocTitle.style.display = "block";
        updateTopBarDocInfo("Saved just now");
        saveHistory(true, "Rename Document");
    }

    toolbarDocTitle?.addEventListener("click", () => {
        if (!toolbarDocTitleInput) return;
        const current = (state.fileName || "Untitled form").replace(/\.pdf$/i, "");
        toolbarDocTitleInput.value = current;
        toolbarDocTitle.style.display = "none";
        toolbarDocTitleInput.style.display = "inline-block";
        toolbarDocTitleInput.focus();
        toolbarDocTitleInput.select();
    });

    toolbarDocTitleInput?.addEventListener("keydown", e => {
        if (e.key === "Enter") {
            commitToolbarTitleRename();
        } else if (e.key === "Escape") {
            toolbarDocTitleInput.style.display = "none";
            toolbarDocTitle.style.display = "block";
        }
    });

    toolbarDocTitleInput?.addEventListener("blur", commitToolbarTitleRename);

    // ── Mode Switcher & Fill & Test Mode Actions ────────────────────
    document.getElementById("modeDesignBtn")?.addEventListener("click", () => {
        triggerHaptic();
        switchEditorMode("design");
    });
    document.getElementById("modeFillBtn")?.addEventListener("click", () => {
        triggerHaptic();
        switchEditorMode("fill");
    });
    document.getElementById("fillExitBtn")?.addEventListener("click", () => switchEditorMode("design"));
    document.getElementById("fillResetDataBtn")?.addEventListener("click", () => {
        if (confirm("Reset and clear all entered test data?")) {
            clearAllTestValues();
            refreshUI();
            renderFillPanel();
            showToast("Test data cleared", "info");
        }
    });
    document.getElementById("fillSampleDataBtn")?.addEventListener("click", () => {
        fillSampleTestValues();
        refreshUI();
        renderFillPanel();
        showToast("Sample data applied to form fields", "success");
    });
    document.getElementById("fillExportPdfBtn")?.addEventListener("click", async () => {
        await downloadAcroForm();
    });

    // Form data portability & filter controls
    document.getElementById("fillImportDataBtn")?.addEventListener("click", () => {
        document.getElementById("fillImportFileInput")?.click();
    });
    document.getElementById("fillImportFileInput")?.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = evt => {
                const text = evt.target.result;
                const result = importFormData(text, "auto", state);
                if (result.success) {
                    refreshUI();
                    renderFillPanel();
                    showToast("Form data imported successfully", "success");
                } else {
                    showToast("Could not import form data: format not recognized", "warning");
                }
            };
            reader.readAsText(file);
        }
        e.target.value = "";
    });
    document.getElementById("fillExportDataBtn")?.addEventListener("click", () => {
        const baseName = (state.filename ? state.filename.replace(/\.pdf$/i, "") : "form-data");
        exportFormDataAsJson(state.fields, `${baseName}-data.json`);
        showToast("Form data exported as JSON", "success");
    });
    document.getElementById("fillHeaderMoreBtn")?.addEventListener("click", () => {
        const hasValues = (state.fields || []).some(f => (f.value !== undefined && f.value !== null && String(f.value).trim() !== "") || f.defaultChecked || f.signatureImage);
        if (hasValues) {
            if (confirm("Reset and clear all entered form values?")) {
                clearAllTestValues();
                refreshUI();
                renderFillPanel();
                showToast("Form values reset", "info");
            }
        } else {
            fillSampleTestValues();
            refreshUI();
            renderFillPanel();
            showToast("Sample values populated", "success");
        }
    });

    initFillFilterEvents();

    const previewBtn = document.getElementById("previewBtn");
    const previewModal = document.getElementById("previewModal");
    const previewIframe = document.getElementById("previewIframe");
    const closePreviewBtn = document.getElementById("closePreviewBtn");

    previewBtn?.addEventListener("click", async () => {
        if (!state.originalPdfBytes) { showToast("Please upload a PDF first.", "warning"); return; }
        try {
            const bytes = await buildPdf();
            if (state.currentPreviewUrl) URL.revokeObjectURL(state.currentPreviewUrl);
            state.currentPreviewUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
            if (previewModal) previewModal.style.display = "flex";
            if (previewIframe) previewIframe.src = state.currentPreviewUrl;
            if (typeof lucide !== "undefined") lucide.createIcons();
        } catch(e) {
            console.error("Preview failed:", e);
            showToast("Preview failed: " + e.message, "error");
        }
    });

    document.getElementById("previewNewTabBtn")?.addEventListener("click", () => {
        if (state.currentPreviewUrl) window.open(state.currentPreviewUrl, "_blank");
    });

    closePreviewBtn?.addEventListener("click", () => {
        if (previewModal) previewModal.style.display = "none";
        if (previewIframe) previewIframe.src = "";
    });

    // ── Unsaved Changes Protection (Browser Refresh / Close Safety) ────
    safeWindowAddEventListener("beforeunload", e => {
        if (state.fields && state.fields.length > 0) {
            e.preventDefault();
            e.returnValue = "Your form fields are saved in browser storage. Are you sure you want to leave?";
            return e.returnValue;
        }
    });

    // ── Auto-Sort Tab Order Button (Left Layers Header) ──────────────
    document.getElementById("autoSortTabOrderBtn")?.addEventListener("click", () => {
        if (!state.fields || state.fields.length === 0) {
            showToast("No fields to sort.", "info");
            return;
        }
        state.fields = sortFieldsByReadingOrder(state.fields);
        saveHistory(true, "Sort Tab Order");
        refreshUI();
        triggerHaptic("success");
        showToast("Tab flow auto-sorted (Top-to-Bottom, Left-to-Right)", "success");
    });

    // ── Group Selected Button (Left Layers Header) ───────────────────
    document.getElementById("groupSelectedBtn")?.addEventListener("click", () => {
        if (state.selectedFieldIds.size > 0) {
            const grp = createGroupForSelected();
            if (grp) {
                saveHistory();
                refreshUI();
            }
        } else {
            showToast("Please select one or more fields to create a group.", "warning");
        }
    });

    // ── Left Sidebar Segmented Tabs (Pages / Fields & Layers) ───────
    initLeftPanelTabs(p => goToPage(p, refreshUI), () => refreshUI());

    // ── Right Inspector Segmented Tabs (Inspector / Fill) ───────────
    initRightPanelTabs(mode => switchEditorMode(mode), () => refreshUI());

    // Live update Fill Panel requirements whenever inputs change in fill mode
    const overlayContainer = document.getElementById("overlayContainer");
    overlayContainer?.addEventListener("input", () => {
        if (state.editorMode === "fill") {
            renderFillPanel();
        }
    });
    overlayContainer?.addEventListener("change", () => {
        if (state.editorMode === "fill") {
            renderFillPanel();
        }
    });

    // Keyboard Shortcuts
    safeWindowAddEventListener("keydown", e => {
        const editorScreen = document.getElementById("appEditorScreen");
        if (!editorScreen || editorScreen.style.display === "none") {
            return;
        }

        if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT" || e.target.isContentEditable) {
            return;
        }

        // Open Shortcuts Modal on ?, F1, or Cmd+Shift+? / Ctrl+Shift+?
        if (e.key === "?" || e.key === "F1" || (e.shiftKey && (e.key === "/" || e.code === "Slash"))) {
            e.preventDefault();
            const modal = document.getElementById("shortcutsModal");
            if (modal && (modal.classList.contains("active") || modal.style.display === "flex")) {
                if (typeof window.closeShortcutsModal === "function") window.closeShortcutsModal();
                else {
                    modal.style.display = "none";
                    modal.classList.remove("active");
                }
            } else {
                if (typeof window.openShortcutsModal === "function") window.openShortcutsModal();
                else {
                    modal.style.display = "flex";
                    modal.classList.add("active");
                    if (typeof lucide !== "undefined" && lucide.createIcons) lucide.createIcons();
                }
            }
            return;
        }

        // Select All Fields on Current Page (Ctrl+A / Cmd+A)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
            e.preventDefault();
            const pageFields = state.fields.filter(f => (f.page || 1) === state.currentPageNum);
            if (pageFields.length > 0) {
                state.selectedFieldIds.clear();
                pageFields.forEach(f => state.selectedFieldIds.add(f.id));
                refreshUI();
            }
            return;
        }

        // Group / Ungroup (Ctrl+G / Cmd+G)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
            e.preventDefault();
            if (e.shiftKey) {
                ungroupSelected();
                saveHistory();
                refreshUI();
            } else if (state.selectedFieldIds.size > 0) {
                const grp = createGroupForSelected();
                if (grp) {
                    saveHistory();
                    refreshUI();
                }
            }
            return;
        }

        // Copy (Ctrl+C / Cmd+C) & Copy Formula Recipe (Ctrl+Alt+C / Cmd+Option+C)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
            if (e.altKey) {
                e.preventDefault();
                const field = getSelectedField();
                if (field && field.calculationType && field.calculationType !== "none") {
                    copyFormulaRecipe(field);
                    showToast("Calculation recipe copied", "info");
                }
                return;
            }
            e.preventDefault();
            copySelectedFields();
            return;
        }

        // Paste (Ctrl+V / Cmd+V) & Paste Formula Recipe (Ctrl+Alt+V / Cmd+Option+V)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
            if (e.altKey) {
                e.preventDefault();
                const selectedFields = (state.fields || []).filter(f => state.selectedFieldIds && state.selectedFieldIds.has(f.id));
                if (selectedFields.length > 0 && state.formulaClipboard) {
                    const count = pasteFormulaRecipeToFields(selectedFields, state.fields || []);
                    if (count > 0) {
                        saveHistory(true, `Paste Formula Recipe (${count} fields)`);
                        refreshUI();
                        showToast(`Formula pasted to ${count} field${count > 1 ? "s" : ""}`, "success");
                    }
                }
                return;
            }
            e.preventDefault();
            const pasted = pasteClipboardFields();
            if (pasted.length > 0) {
                saveHistory();
                refreshUI();
            }
            return;
        }

        // Duplicate (Ctrl+D / Cmd+D)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
            e.preventDefault();
            const dups = duplicateSelectedFields();
            if (dups.length > 0) {
                saveHistory();
                refreshUI();
            }
            return;
        }

        // Toggle Bold Font Style (Ctrl+B / Cmd+B)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
            const isTextCapableField = f => (f.type === "textField" || f.type === "staticText" || f.type === "label" || f.type === "dropdown" || f.type === "dateField" || f.type === "date" || f.type === "number");
            const selected = (state.fields || []).filter(f => state.selectedFieldIds && state.selectedFieldIds.has(f.id) && isTextCapableField(f));
            if (selected.length > 0) {
                e.preventDefault();
                const anyNonBold = selected.some(f => f.fontWeight !== "bold" && f.fontWeight !== "700" && f.fontWeight !== 700 && f.fontFamily !== "helvetica-bold");
                selected.forEach(f => {
                    f.fontWeight = anyNonBold ? "bold" : "normal";
                });
                saveHistory(true, anyNonBold ? "Apply Bold Font Weight" : "Remove Bold Font Weight");
                refreshUI();
                return;
            }
        }

        // Toggle Italic Font Style (Ctrl+I / Cmd+I)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
            const isTextCapableField = f => (f.type === "textField" || f.type === "staticText" || f.type === "label" || f.type === "dropdown" || f.type === "dateField" || f.type === "date" || f.type === "number");
            const selected = (state.fields || []).filter(f => state.selectedFieldIds && state.selectedFieldIds.has(f.id) && isTextCapableField(f));
            if (selected.length > 0) {
                e.preventDefault();
                const anyNonItalic = selected.some(f => f.fontStyle !== "italic" && f.fontFamily !== "times-italic");
                selected.forEach(f => {
                    f.fontStyle = anyNonItalic ? "italic" : "normal";
                });
                saveHistory(true, anyNonItalic ? "Apply Italic Font Style" : "Remove Italic Font Style");
                refreshUI();
                return;
            }
        }

        // Undo / Redo
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
            e.preventDefault();
            if (e.shiftKey) handleRedo();
            else handleUndo();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
            e.preventDefault();
            handleRedo();
            return;
        }

        // Toggle Smart Guides (Ctrl+; / Cmd+;)
        if ((e.ctrlKey || e.metaKey) && (e.key === ";" || e.key === ":")) {
            e.preventDefault();
            toggleGuidesAction();
            return;
        }

        // Toggle Left Sidebar (Ctrl+\\ / Cmd+\\)
        if ((e.ctrlKey || e.metaKey) && (e.key === "\\" || e.code === "Backslash")) {
            e.preventDefault();
            toggleLeftSidebar();
            return;
        }

        // Toggle Right Properties Sidebar (Ctrl+] / Cmd+] or Ctrl+/ without shift)
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "/" || e.key === "]" || e.code === "BracketRight")) {
            e.preventDefault();
            toggleRightSidebar();
            return;
        }

        // Zoom In (Ctrl++ / Cmd++)
        if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
            e.preventDefault();
            setTransformScale(state.currentScale + 0.15, refreshUI);
            return;
        }

        // Zoom Out (Ctrl+- / Cmd+-)
        if ((e.ctrlKey || e.metaKey) && (e.key === "-" || e.key === "_")) {
            e.preventDefault();
            setTransformScale(state.currentScale - 0.15, refreshUI);
            return;
        }

        // Reset Zoom 100% (Ctrl+0 / Cmd+0)
        if ((e.ctrlKey || e.metaKey) && e.key === "0") {
            e.preventDefault();
            setTransformScale(1.0, refreshUI);
            return;
        }

        // Fit to Width (Ctrl+9 / Cmd+9)
        if ((e.ctrlKey || e.metaKey) && e.key === "9") {
            e.preventDefault();
            fitToWidth(refreshUI);
            return;
        }

        // Escape exits Fill Mode if active
        if (e.key === "Escape" && state.editorMode === "fill") {
            e.preventDefault();
            switchEditorMode("design");
            return;
        }

        // Delete Selected
        if (e.key === "Backspace" || e.key === "Delete") {
            if (state.selectedFieldIds.size > 0) {
                e.preventDefault();
                deleteSelectedFieldsWithPoof();
            }
            return;
        }

        // Page Navigation Shortcuts
        if (e.key === "[" || e.key === "PageUp") {
            e.preventDefault();
            goToPage(state.currentPageNum - 1, refreshUI);
            return;
        }
        if (e.key === "]" || e.key === "PageDown") {
            e.preventDefault();
            goToPage(state.currentPageNum + 1, refreshUI);
            return;
        }

        // Arrow Keys Precision Nudging (Shift = 10px, Normal = 1px)
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
            if (state.selectedFieldIds.size > 0) {
                e.preventDefault();
                const step = e.shiftKey ? 10 : 1;
                const dx = e.key === "ArrowLeft" ? -step : (e.key === "ArrowRight" ? step : 0);
                const dy = e.key === "ArrowUp" ? -step : (e.key === "ArrowDown" ? step : 0);

                let primaryField = null;
                state.selectedFieldIds.forEach(id => {
                    const f = state.fields.find(item => item.id === id);
                    if (f && (f.page || 1) === state.currentPageNum) {
                        f.x = Math.max(0, Math.round(f.x + dx));
                        f.y = Math.max(0, Math.round(f.y + dy));
                        if (!primaryField || id === state.lastSelectedFieldId) primaryField = f;
                    }
                });
                saveHistory();
                refreshUI();

                if (primaryField) {
                    const overlayEl = document.getElementById(`overlay_${primaryField.id}`);
                    const deltaStr = dx !== 0 ? (dx > 0 ? `+${dx}` : `${dx}`) : (dy > 0 ? `+${dy}` : `${dy}`);
                    const countInfo = state.selectedFieldIds.size > 1 ? `<span class="vernier-count">(${state.selectedFieldIds.size} items)</span>` : "";
                    showVernierHud(overlayEl || { x: window.innerWidth / 2, y: window.innerHeight - 80 }, `<span class="vernier-axis">X</span> <span class="vernier-val">${primaryField.x}</span> <span class="vernier-axis">Y</span> <span class="vernier-val">${primaryField.y}</span> <span class="vernier-delta">Δ${deltaStr}px</span> ${countInfo}`, 900);
                }
                return;
            }
        }

        // Tool Shortcuts
        const toolKeys = {
            v: "select",
            h: "hand",
            a: "staticText",
            t: "textField",
            d: "dropdown",
            c: "checkBox",
            r: "radioGroup",
            s: "signature",
            g: "table"
        };
        const key = e.key.toLowerCase();
        if (toolKeys[key]) {
            const btn = safeQuerySelector(`.tool-btn[data-tool="${toolKeys[key]}"]`);
            if (btn) btn.click();
        }
    });

    // Toggle Sidebar & Panels (In-Panel Headers + Toolbar Controls)
    document.getElementById("toggleSidebarBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleLeftSidebar();
    });
    document.getElementById("collapseLeftPanelBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleLeftSidebar();
    });
    document.getElementById("collapseRightPanelBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleRightSidebar();
    });
    document.getElementById("collapseRightEmptyBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleRightSidebar();
    });
    document.getElementById("collapseMultiPropsBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleRightSidebar();
    });
    document.getElementById("toggleRightSidebarBtn")?.addEventListener("click", () => {
        triggerHaptic();
        toggleRightSidebar();
    });

    // Zoom & View Controls
    document.getElementById("zoomInBtn")?.addEventListener("click", () => setTransformScale(state.currentScale + 0.15, refreshUI));
    document.getElementById("zoomOutBtn")?.addEventListener("click", () => setTransformScale(state.currentScale - 0.15, refreshUI));
    document.getElementById("fitWidthQuickBtn")?.addEventListener("click", () => fitToWidth(refreshUI));
    document.getElementById("fitPageQuickBtn")?.addEventListener("click", () => fitToPage(refreshUI));
    document.getElementById("zoomFitWidthBtn")?.addEventListener("click", () => fitToWidth(refreshUI));
    document.getElementById("zoomFitPageBtn")?.addEventListener("click", () => fitToPage(refreshUI));

    safeQuerySelectorAll(".zoom-preset-item").forEach(btn => {
        btn.addEventListener("click", () => {
            const z = parseFloat(btn.dataset.zoom);
            if (!isNaN(z)) setTransformScale(z, refreshUI);
        });
    });

    const zoomLevelDisplay = document.getElementById("zoomLevelDisplay");
    const zoomDropdownMenu = document.getElementById("zoomDropdownMenu");
    if (zoomLevelDisplay && zoomDropdownMenu) {
        zoomLevelDisplay.addEventListener("click", (e) => {
            e.stopPropagation();
            zoomDropdownMenu.classList.toggle("active");
        });
        document.addEventListener("click", (e) => {
            if (!zoomDropdownMenu.contains(e.target)) {
                zoomDropdownMenu.classList.remove("active");
            }
        });
    }

    // Initialize Draggable Panel Resizers & Edge Hover Peek Tabs
    initPanelResizers();
    initEdgePeekTabs();
    initMobileEditorLayout();
}

function initPanelResizers() {
    const leftPanel = safeQuerySelector(".left-panel");
    const leftResizer = document.getElementById("leftPanelResizer");
    const rightPanel = safeQuerySelector(".right-panel");
    const rightResizer = document.getElementById("rightPanelResizer");
    const expandBtn = document.getElementById("expandLeftPanelWidthBtn");

    const applyLeftWidth = (w) => {
        if (!leftPanel) return;
        const clamped = Math.max(200, Math.min(700, Math.round(w)));
        const px = `${clamped}px`;
        leftPanel.style.width = px;
        leftPanel.style.minWidth = px;
        leftPanel.style.maxWidth = px;
        leftPanel.style.setProperty("--left-panel-width", px);
    };

    const applyRightWidth = (w) => {
        if (!rightPanel) return;
        const clamped = Math.max(220, Math.min(700, Math.round(w)));
        const px = `${clamped}px`;
        rightPanel.style.width = px;
        rightPanel.style.minWidth = px;
        rightPanel.style.maxWidth = px;
        rightPanel.style.setProperty("--right-panel-width", px);
    };

    try {
        const savedLeft = localStorage.getItem("justforms_left_panel_width");
        if (savedLeft && leftPanel) {
            const val = parseInt(savedLeft, 10);
            if (!isNaN(val) && val >= 200 && val <= 700) {
                applyLeftWidth(val);
            } else {
                applyLeftWidth(300);
            }
        } else {
            applyLeftWidth(300);
        }

        const savedRight = localStorage.getItem("justforms_right_panel_width");
        if (savedRight && rightPanel) {
            const val = parseInt(savedRight, 10);
            if (!isNaN(val) && val >= 220 && val <= 700) {
                applyRightWidth(val);
            } else {
                applyRightWidth(300);
            }
        } else {
            applyRightWidth(300);
        }
    } catch (e) {}

    if (expandBtn && leftPanel) {
        expandBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const currentW = leftPanel.getBoundingClientRect().width;
            const targetW = currentW < 380 ? 440 : 300;
            applyLeftWidth(targetW);
            try { localStorage.setItem("justforms_left_panel_width", targetW.toString()); } catch (e) {}
        });
    }

    if (leftPanel) {
        let isDragging = false;
        let startX = 0;
        let startWidth = 0;

        const startLeftDrag = (clientX) => {
            isDragging = true;
            startX = clientX;
            startWidth = leftPanel.getBoundingClientRect().width || 300;

            if (leftResizer) leftResizer.classList.add("is-resizing");
            leftPanel.classList.add("is-resizing");
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";

            const onMove = (e) => {
                if (!isDragging) return;
                const currentX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : startX);
                const deltaX = currentX - startX;
                const maxAllowed = Math.min(700, Math.floor(window.innerWidth * 0.6));
                const newWidth = Math.max(200, Math.min(maxAllowed, Math.round(startWidth + deltaX)));
                applyLeftWidth(newWidth);
            };

            const onEnd = () => {
                if (!isDragging) return;
                isDragging = false;
                if (leftResizer) leftResizer.classList.remove("is-resizing");
                leftPanel.classList.remove("is-resizing");
                document.body.style.cursor = "";
                document.body.style.userSelect = "";

                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onEnd);
                window.removeEventListener("pointercancel", onEnd);
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onEnd);
                window.removeEventListener("touchmove", onMove);
                window.removeEventListener("touchend", onEnd);

                const finalW = parseInt(leftPanel.style.width, 10);
                if (!isNaN(finalW)) {
                    try { localStorage.setItem("justforms_left_panel_width", finalW.toString()); } catch (e) {}
                }
            };

            safeWindowAddEventListener("pointermove", onMove, { passive: false });
            safeWindowAddEventListener("pointerup", onEnd);
            safeWindowAddEventListener("pointercancel", onEnd);
            safeWindowAddEventListener("mousemove", onMove, { passive: false });
            safeWindowAddEventListener("mouseup", onEnd);
            safeWindowAddEventListener("touchmove", onMove, { passive: false });
            safeWindowAddEventListener("touchend", onEnd);
        };

        if (leftResizer) {
            leftResizer.addEventListener("pointerdown", (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                startLeftDrag(e.clientX);
            });
            leftResizer.addEventListener("mousedown", (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                startLeftDrag(e.clientX);
            });
            leftResizer.addEventListener("touchstart", (e) => {
                if (e.touches && e.touches[0]) {
                    startLeftDrag(e.touches[0].clientX);
                }
            }, { passive: true });
            leftResizer.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
                applyLeftWidth(300);
                try { localStorage.setItem("justforms_left_panel_width", "300px"); } catch (e) {}
            });
        }

        leftPanel.addEventListener("mousedown", (e) => {
            if (e.button !== 0) return;
            const rect = leftPanel.getBoundingClientRect();
            if (e.clientX >= rect.right - 12 && e.clientX <= rect.right + 6) {
                e.preventDefault();
                e.stopPropagation();
                startLeftDrag(e.clientX);
            }
        });
    }

    if (rightPanel) {
        let isDragging = false;
        let startX = 0;
        let startWidth = 0;

        const startRightDrag = (clientX) => {
            isDragging = true;
            startX = clientX;
            startWidth = rightPanel.getBoundingClientRect().width || 300;

            if (rightResizer) rightResizer.classList.add("is-resizing");
            rightPanel.classList.add("is-resizing");
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";

            const onMove = (e) => {
                if (!isDragging) return;
                const currentX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : startX);
                const deltaX = startX - currentX;
                const maxAllowed = Math.min(700, Math.floor(window.innerWidth * 0.6));
                const newWidth = Math.max(220, Math.min(maxAllowed, Math.round(startWidth + deltaX)));
                applyRightWidth(newWidth);
            };

            const onEnd = () => {
                if (!isDragging) return;
                isDragging = false;
                if (rightResizer) rightResizer.classList.remove("is-resizing");
                rightPanel.classList.remove("is-resizing");
                document.body.style.cursor = "";
                document.body.style.userSelect = "";

                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onEnd);
                window.removeEventListener("pointercancel", onEnd);
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onEnd);
                window.removeEventListener("touchmove", onMove);
                window.removeEventListener("touchend", onEnd);

                const finalW = parseInt(rightPanel.style.width, 10);
                if (!isNaN(finalW)) {
                    try { localStorage.setItem("justforms_right_panel_width", finalW.toString()); } catch (e) {}
                }
            };

            safeWindowAddEventListener("pointermove", onMove, { passive: false });
            safeWindowAddEventListener("pointerup", onEnd);
            safeWindowAddEventListener("pointercancel", onEnd);
            safeWindowAddEventListener("mousemove", onMove, { passive: false });
            safeWindowAddEventListener("mouseup", onEnd);
            safeWindowAddEventListener("touchmove", onMove, { passive: false });
            safeWindowAddEventListener("touchend", onEnd);
        };

        if (rightResizer) {
            rightResizer.addEventListener("pointerdown", (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                startRightDrag(e.clientX);
            });
            rightResizer.addEventListener("mousedown", (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                startRightDrag(e.clientX);
            });
            rightResizer.addEventListener("touchstart", (e) => {
                if (e.touches && e.touches[0]) {
                    startRightDrag(e.touches[0].clientX);
                }
            }, { passive: true });
            rightResizer.addEventListener("dblclick", (e) => {
                e.preventDefault();
                e.stopPropagation();
                applyRightWidth(300);
                try { localStorage.setItem("justforms_right_panel_width", "300px"); } catch (e) {}
            });
        }

        rightPanel.addEventListener("mousedown", (e) => {
            if (e.button !== 0) return;
            const rect = rightPanel.getBoundingClientRect();
            if (e.clientX >= rect.left - 6 && e.clientX <= rect.left + 12) {
                e.preventDefault();
                e.stopPropagation();
                startRightDrag(e.clientX);
            }
        });
    }
}

export function toggleLeftSidebar() {
    const leftPanel = safeQuerySelector(".left-panel");
    const toggleBtn = document.getElementById("toggleSidebarBtn");
    const resizer = document.getElementById("leftPanelResizer");
    if (!leftPanel) return;

    leftPanel.classList.toggle("collapsed");
    const isCollapsed = leftPanel.classList.contains("collapsed");
    if (resizer) resizer.style.display = isCollapsed ? "none" : "flex";

    if (toggleBtn) {
        toggleBtn.setAttribute("data-tooltip", isCollapsed ? "Expand Layers" : "Collapse Layers");
        toggleBtn.setAttribute("data-kbd", "⌘\\");
        toggleBtn.setAttribute("aria-label", isCollapsed ? "Expand Layers" : "Collapse Layers");
        toggleBtn.title = isCollapsed ? "Expand Layers (⌘\\)" : "Collapse Layers (⌘\\)";
        toggleBtn.innerHTML = isCollapsed
            ? `<i data-lucide="panel-left-open" style="width: 14px; height: 14px; color: #2563eb;"></i>`
            : `<i data-lucide="panel-left-close" style="width: 14px; height: 14px; color: #4a505c;"></i>`;
    }
    if (typeof lucide !== "undefined") {
        setTimeout(() => lucide.createIcons(), 10);
    }
}
if (typeof window !== "undefined") {
    window.toggleLeftSidebar = toggleLeftSidebar;
}

export function toggleRightSidebar() {
    const rightPanel = safeQuerySelector(".right-panel");
    const toggleBtn = document.getElementById("toggleRightSidebarBtn");
    const resizer = document.getElementById("rightPanelResizer");
    if (!rightPanel) return;

    rightPanel.classList.toggle("collapsed");
    const isCollapsed = rightPanel.classList.contains("collapsed");
    if (resizer) resizer.style.display = isCollapsed ? "none" : "flex";

    if (toggleBtn) {
        toggleBtn.setAttribute("data-tooltip", isCollapsed ? "Expand Properties" : "Collapse Properties");
        toggleBtn.setAttribute("data-kbd", "⌘/");
        toggleBtn.setAttribute("aria-label", isCollapsed ? "Expand Properties" : "Collapse Properties");
        toggleBtn.title = isCollapsed ? "Expand Properties (⌘/)" : "Collapse Properties (⌘/)";
        toggleBtn.innerHTML = isCollapsed
            ? `<i data-lucide="panel-right-open" style="width: 14px; height: 14px; color: #2563eb;"></i>`
            : `<i data-lucide="panel-right-close" style="width: 14px; height: 14px; color: #4a505c;"></i>`;
    }
    if (typeof lucide !== "undefined") {
        setTimeout(() => lucide.createIcons(), 10);
    }
}
if (typeof window !== "undefined") {
    window.toggleRightSidebar = toggleRightSidebar;
}

function initMobileEditorLayout() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const leftPanel = safeQuerySelector(".left-panel");
    const rightPanel = safeQuerySelector(".right-panel");
    if (!leftPanel || !rightPanel) return;

    document.addEventListener("pointerdown", e => {
        if (!mediaQuery.matches) return;
        if (e.target.closest(".left-panel, .right-panel, #toggleSidebarBtn, #toggleRightSidebarBtn, #leftEdgePeekTab, #rightEdgePeekTab")) return;

        if (!leftPanel.classList.contains("collapsed")) toggleLeftSidebar();
        if (!rightPanel.classList.contains("collapsed")) toggleRightSidebar();
    }, true);

    const applyLayout = (isMobile) => {
        if (isMobile) {
            if (document.body && !document.body.dataset.mobilePanelState) {
                document.body.dataset.mobilePanelState = JSON.stringify({
                    leftOpen: !leftPanel.classList.contains("collapsed"),
                    rightOpen: !rightPanel.classList.contains("collapsed")
                });
            }
            leftPanel.classList.add("collapsed");
            rightPanel.classList.add("collapsed");
        } else {
            const savedState = document.body?.dataset?.mobilePanelState;
            if (!savedState) return;
            const panelState = JSON.parse(savedState);
            leftPanel.classList.toggle("collapsed", !panelState.leftOpen);
            rightPanel.classList.toggle("collapsed", !panelState.rightOpen);
            if (document.body) delete document.body.dataset.mobilePanelState;
        }
    };

    applyLayout(mediaQuery.matches);
    mediaQuery.addEventListener("change", (event) => applyLayout(event.matches));
}

function showUndoToast(msg) {
    let toast = document.getElementById("transientUndoToast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "transientUndoToast";
        toast.className = "transient-undo-toast";
        toast.style.cssText = "position: fixed; bottom: 24px; right: 24px; z-index: 1100; background: #1c1f26; color: #ffffff; padding: 10px 16px; border-radius: 10px; font-size: 12px; font-weight: 600; display: flex; align-items: center; gap: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.25); border: 1px solid rgba(255,255,255,0.15); transition: opacity 0.25s ease;";
        if (document.body) document.body.appendChild(toast);
    }
    toast.innerHTML = `
        <span>${msg}</span>
        <button id="toastUndoBtn" style="background: #2563eb; color: #ffffff; border: none; padding: 4px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 700; cursor: pointer; display: flex; align-items: center; gap: 4px;">
            Undo (Ctrl+Z)
        </button>
    `;
    toast.style.display = "flex";
    toast.style.opacity = "1";

    document.getElementById("toastUndoBtn")?.addEventListener("click", () => {
        undo(refreshUI);
        toast.style.display = "none";
    });

    clearTimeout(window.undoToastTimeout);
    window.undoToastTimeout = setTimeout(() => {
        if (toast) toast.style.display = "none";
    }, 4500);
}

function initEdgePeekTabs() {
    const workspace = safeQuerySelector(".workspace");
    const leftTrigger = document.getElementById("leftEdgeTrigger");
    const rightTrigger = document.getElementById("rightEdgeTrigger");
    const leftPanel = safeQuerySelector(".left-panel");
    const rightPanel = safeQuerySelector(".right-panel");

    leftTrigger?.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerHaptic();
        if (leftPanel?.classList.contains("collapsed")) {
            toggleLeftSidebar();
        }
    });

    rightTrigger?.addEventListener("click", (e) => {
        e.stopPropagation();
        triggerHaptic();
        if (rightPanel?.classList.contains("collapsed")) {
            toggleRightSidebar();
        }
    });

    if (workspace) {
        workspace.addEventListener("pointermove", (e) => {
            const rect = workspace.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            const isNearLeft = x >= 0 && x <= 40 && y <= 200 && leftPanel?.classList.contains("collapsed");
            const isNearRight = (rect.width - x) >= 0 && (rect.width - x) <= 40 && y <= 200 && rightPanel?.classList.contains("collapsed");

            leftTrigger?.classList.toggle("is-peek-active", !!isNearLeft);
            rightTrigger?.classList.toggle("is-peek-active", !!isNearRight);
        });

        workspace.addEventListener("pointerleave", () => {
            leftTrigger?.classList.remove("is-peek-active");
            rightTrigger?.classList.remove("is-peek-active");
        });
    }
}
