// The PDF page: Mozilla's pdf.js for the document, and Arkush's own chrome around it.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import { $, $$, button, createChrome, post, remember, saved } from "./chrome.js";

const { AnnotationEditorType, AnnotationEditorParamsType, AnnotationMode } = pdfjs;
const assets = window.ArkushAssets;
const COLORS = [["Yellow", "#FFE066"], ["Green", "#8CE99A"], ["Blue", "#8FD3FF"], ["Pink", "#FFA8D9"], ["Red", "#FF8A80"]];
const ZOOM_STOPS = [25, 50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];

let documentProxy = null;
let original = null; // The bytes the page was opened from; every save adds to these.
let writable = true;
let ui = null; // pdf.js's editor, which owns the highlights and their undo history.
let pen = false;
let color = saved.color ?? 0;

const chrome = createChrome({
  outline: "Contents",
  tools: `
    ${button("previousPage", "up", "Previous page")}${button("nextPage", "down", "Next page")}
    <label class="mdp-page"><input type="text" inputmode="numeric" aria-label="Page" data-key="goToPage" title="Go to page"> <span></span></label>
    <i class="mdp-gap"></i>
    ${button("undo", "undo", "Undo")}${button("redo", "redo", "Redo")}
    ${button("highlight", "highlight", "Highlight the selection, or turn the highlighter on")}
    <span class="mdp-colors" role="radiogroup" aria-label="Highlight color">${COLORS.map(([name, value], index) =>
      `<button data-run="color${index + 1}" data-key="color${index + 1}" data-color="${index}" role="radio" title="${name}" style="--ink:${value}"></button>`).join("")}</span>
    ${button("deleteHighlight", "trash", "Delete the highlight")}`,
  options: `
    <div class="mdp-row"><span>Zoom</span>
      <div class="mdp-stepper"><button data-run="zoomOut" data-key="zoomOut" title="Smaller">A</button><button data-run="zoomReset" class="mdp-level" data-key="zoomReset" title="Fit the width"></button><button data-run="zoomIn" data-key="zoomIn" title="Larger">A</button></div>
    </div>
    <div class="mdp-row"><span>Pages</span>
      <div class="mdp-segmented" role="radiogroup"><button data-run="pagesOriginal" role="radio">Original</button><button data-run="pagesTheme" role="radio">Theme</button></div>
    </div>`,
  main: '<div id="pdf" tabindex="0"><div class="pdfViewer"></div></div><form class="mdp-password" hidden><p></p><input type="password" aria-label="Password" autocomplete="off"><button>Open</button></form><p class="mdp-message" hidden></p>',
  groups: {
    "Highlight": ["highlight", ...COLORS.map((_, index) => `color${index + 1}`), "deleteHighlight", "undo", "redo"],
    "Move and find": ["nextPage", "previousPage", "goToPage", ["First page", "Home"], ["Last page", "End"], "find", "findNext", "findPrevious"],
    "View": ["toggleOutline", "zoomIn", "zoomOut", "zoomReset", "togglePageColors", "toggleTheme", "showShortcuts"],
  },
  commands: {
    previousPage: () => viewer.previousPage(),
    nextPage: () => viewer.nextPage(),
    goToPage: () => { pageInput.focus(); pageInput.select(); },
    undo: () => step("undo"),
    redo: () => step("redo"),
    highlight,
    deleteHighlight: () => { if (ui?.hasSelection) ui.delete(); },
    ...Object.fromEntries(COLORS.map((_, index) => [`color${index + 1}`, () => setColor(index)])),
    zoomIn: () => zoomTo(ZOOM_STOPS.find((stop) => stop > zoom() + 1) ?? 400),
    zoomOut: () => zoomTo(ZOOM_STOPS.findLast((stop) => stop < zoom() - 1) ?? 25),
    zoomReset: () => { viewer.currentScaleValue = "page-width"; },
    pagesOriginal: () => chrome.save("pdfPageColors", "original"),
    pagesTheme: () => chrome.save("pdfPageColors", "theme"),
    togglePageColors: () => chrome.save("pdfPageColors", chrome.settings.pdfPageColors === "theme" ? "original" : "theme"),
  },
  find(query, direction) {
    if (!query) { eventBus.dispatch("findbarclose", { source: window }); chrome.setCount(0, 0); return; }
    eventBus.dispatch("find", {
      source: window, type: direction ? "again" : "", query, caseSensitive: false, entireWord: false,
      highlightAll: true, findPrevious: direction < 0, matchDiacritics: false,
    });
  },
  closeFind: () => eventBus.dispatch("findbarclose", { source: window }),
  focus: () => container.focus({ preventScroll: true }),
  onSettings({ pdfPageColors }) {
    document.documentElement.dataset.pages = pdfPageColors;
    for (const [name, value] of [["pagesOriginal", "original"], ["pagesTheme", "theme"]]) {
      $(`[data-run="${name}"]`).setAttribute("aria-checked", String(pdfPageColors === value));
    }
  },
  onMessage,
});

// MARK: - The viewer

const container = $("#pdf");
const pageInput = $(".mdp-page input");
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({
  container, eventBus, linkService, findController,
  annotationMode: AnnotationMode.ENABLE,
  // The editor stays on, so that a click on any highlight selects it. The selected text
  // turns into a highlight by itself only while the highlighter is on (`pen`).
  annotationEditorMode: AnnotationEditorType.HIGHLIGHT,
  annotationEditorHighlightColors: COLORS.map(([name, value]) => `${name.toLowerCase()}=${value}`).join(","),
  imageResourcesPath: "",
  supportsPinchToZoom: true,
});
linkService.setViewer(viewer);

const zoom = () => Math.round(viewer.currentScale * 100);
const zoomTo = (percent) => { viewer.currentScale = percent / 100; };
const place = () => ({ page: viewer.currentPageNumber, top: viewer._location?.top, left: viewer._location?.left, scale: viewer.currentScaleValue });

eventBus.on("pagesinit", () => {
  // The editor draws the highlights of the file, so the page picture leaves them out;
  // else a deleted one would stay visible. pdf.js turns the editor off for every new document.
  if (viewer.annotationEditorMode !== AnnotationEditorType.HIGHLIGHT) viewer.annotationEditorMode = { mode: AnnotationEditorType.HIGHLIGHT };
  for (let index = 0; index < viewer.pagesCount; index++) viewer.getPageView(index).toggleEditingMode(true);
  const { page, top, left, scale } = pending ?? {};
  viewer.currentScaleValue = scale || "page-width";
  if (page && page <= viewer.pagesCount) {
    viewer.scrollPageIntoView({ pageNumber: page, destArray: Number.isFinite(top) ? [null, { name: "XYZ" }, left, top, null] : null, allowNegativeOffset: true });
  }
  pending = null;
  showPage();
});
eventBus.on("pagechanging", showPage);
eventBus.on("scalechanging", () => { $(".mdp-level").textContent = `${zoom()}%`; });
eventBus.on("updateviewarea", () => { if (!pending) remember({ place: place() }); });

function showPage() {
  if (document.activeElement !== pageInput) pageInput.value = viewer.currentPageNumber;
  $(".mdp-page span").textContent = `of ${viewer.pagesCount}`;
  markSection();
}
pageInput.addEventListener("focus", () => pageInput.select());
pageInput.addEventListener("blur", showPage);
pageInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  const page = Number(pageInput.value);
  if (event.key === "Enter" && page >= 1) viewer.currentPageNumber = Math.min(Math.round(page), viewer.pagesCount);
  container.focus({ preventScroll: true });
});

// Addresses in a PDF open outside VS Code; places in the document are pdf.js's to follow.
container.addEventListener("click", (event) => {
  const link = event.target.closest?.("a[href]");
  if (!link || !/^(https?|mailto):/i.test(link.href) || link.classList.contains("internalLink")) return;
  event.preventDefault();
  post({ type: "openLink", href: link.href });
}, true);

// MARK: - Opening

let worker = null;
async function getWorker() {
  if (worker) return worker;
  // A worker must come from the page's own origin, which the extension's files do not have.
  const source = await (await fetch(`${assets}pdf.worker.min.mjs`)).blob();
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  worker = pdfjs.PDFWorker.create({ port: new Worker(url, { type: "module" }) });
  return worker;
}

let pending = saved.place ?? null;
let opening = 0;
async function open(data) {
  const run = ++opening;
  showMessage("");
  const task = pdfjs.getDocument({
    data: data.slice(), worker: await getWorker(), isEvalSupported: false, enableXfa: false, useWorkerFetch: false,
    cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`, iccUrl: `${assets}iccs/`,
  });
  task.onPassword = askPassword;
  let next;
  try {
    next = await task.promise;
  } catch (error) {
    // A file being written by another program is broken for a moment; the shown one stays.
    if (run === opening && !documentProxy) showMessage(error.name === "InvalidPDFException" ? "This file is not a valid PDF." : `The PDF did not open: ${error.message}`);
    return;
  }
  if (run !== opening) { next.loadingTask.destroy(); return; }
  if (documentProxy) pending = place();
  const old = documentProxy;
  documentProxy = next;
  original = data;
  viewer.setDocument(next);
  linkService.setDocument(next, null);
  if (old) old.loadingTask.destroy();
  showUndo();
  buildOutline(next);
}

function showMessage(text) {
  $(".mdp-message").textContent = text;
  $(".mdp-message").hidden = !text;
}

function askPassword(answer, reason) {
  const form = $(".mdp-password");
  const input = form.querySelector("input");
  form.querySelector("p").textContent = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? "Wrong password. Try again." : "This PDF is protected with a password.";
  form.hidden = false;
  input.value = "";
  input.focus();
  form.onsubmit = (event) => { event.preventDefault(); form.hidden = true; answer(input.value); input.value = ""; container.focus(); };
}

// MARK: - Contents

let sectionPages = [];
async function buildOutline(proxy) {
  const items = [];
  const walk = (list, level) => {
    for (const entry of list) {
      items.push({ title: entry.title.trim() || "Untitled", level, dest: entry.dest, url: entry.url });
      walk(entry.items ?? [], level + 1);
    }
  };
  walk((await proxy.getOutline()) ?? [], 0);
  if (proxy !== documentProxy) return;
  sectionPages = [];
  chrome.setOutline(items.map(({ title, level, dest, url }) => ({
    title, level, go: () => { if (dest) linkService.goToDestination(dest); else if (url) post({ type: "openLink", href: url }); },
  })));
  const pages = await Promise.all(items.map(async ({ dest }) => {
    try {
      const target = typeof dest === "string" ? await proxy.getDestination(dest) : dest;
      return typeof target?.[0] === "object" ? await proxy.getPageIndex(target[0]) + 1 : Number.isInteger(target?.[0]) ? target[0] + 1 : Infinity;
    } catch { return Infinity; }
  }));
  if (proxy !== documentProxy) return;
  sectionPages = pages;
  markSection();
}
function markSection() {
  let current = -1;
  sectionPages.forEach((page, index) => { if (page <= viewer.currentPageNumber) current = index; });
  chrome.markOutline(current);
}

// MARK: - Highlights

const HIGHLIGHTER = "main_toolbar"; // pdf.js's name for "made by selecting with the tool on"
eventBus.on("annotationeditoruimanager", ({ uiManager }) => {
  ui = uiManager;
  const { highlightSelection, addCommands } = uiManager;
  uiManager.highlightSelection = (method, ...rest) => {
    if (method === HIGHLIGHTER && !pen) return;
    highlightSelection.call(uiManager, method, ...rest);
  };
  // Every change to a highlight comes through here, except undo and redo (`step`).
  uiManager.addCommands = (change) => { addCommands.call(uiManager, change); changed(); };
  setColor(color, { select: false });
});
const undoState = {};
eventBus.on("editingstateschanged", ({ details }) => { Object.assign(undoState, details); showUndo(); showHighlightMenu(); });

/** The menu under a selected highlight: the same dots and buttons as the toolbar, in the place of pdf.js's own. */
const inks = () => COLORS.map(([name, value], index) =>
  `<button data-run="color${index + 1}" data-color="${index}" role="radio" title="${name}" style="--ink:${value}"></button>`).join("");
function showHighlightMenu() {
  requestAnimationFrame(() => {
    const bar = container.querySelector(".highlightEditor.selectedEditor .editToolbar");
    if (!bar) return;
    if (!bar.querySelector(".mdp-ink-menu")) {
      const menu = document.createElement("div");
      menu.className = "mdp-ink-menu";
      menu.innerHTML = `<span class="mdp-colors" role="radiogroup" aria-label="Highlight color">${inks()}</span><i class="mdp-gap"></i>${button("deleteHighlight", "trash", "Delete the highlight")}`;
      // pdf.js takes a press here for one on the page.
      menu.addEventListener("pointerdown", (event) => event.stopPropagation());
      bar.append(menu);
      markInk(marked);
    }
  });
  if (!undoState.hasSelectedEditor) markInk(color);
}
// Selecting a highlight tells its color; a saved one can come back slightly off.
eventBus.on("annotationeditorparamschanged", ({ details }) => {
  const [, value] = [...details].find(([type]) => type === AnnotationEditorParamsType.HIGHLIGHT_COLOR) ?? [];
  if (!value) return;
  const parts = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [r, g, b] = parts(value);
  const far = COLORS.map(([, hex]) => { const [x, y, z] = parts(hex); return Math.abs(x - r) + Math.abs(y - g) + Math.abs(z - b); });
  markInk(far.indexOf(Math.min(...far)));
});
let marked = color;
const markInk = (index) => {
  marked = index;
  for (const element of $$("[data-color]")) element.setAttribute("aria-checked", String(Number(element.dataset.color) === index));
};

function showUndo() {
  $('[data-run="undo"]').disabled = !undoState.hasSomethingToUndo;
  $('[data-run="redo"]').disabled = !undoState.hasSomethingToRedo;
  $('[data-run="deleteHighlight"]').disabled = !undoState.hasSelectedEditor;
}

function step(name) {
  if (!ui || !undoState[name === "undo" ? "hasSomethingToUndo" : "hasSomethingToRedo"]) return;
  ui[name]();
  showUndo();
  changed();
}

function setColor(index, { select = true } = {}) {
  color = index;
  remember({ color });
  markInk(index);
  document.documentElement.style.setProperty("--ink", COLORS[index][1]);
  // With a highlight selected this recolors it, else it is the color of the next one.
  if (select || !ui.hasSelection) ui?.updateParams(AnnotationEditorParamsType.HIGHLIGHT_COLOR, COLORS[index][1]);
}

function setPen(on) {
  pen = on;
  document.documentElement.dataset.pen = on ? "on" : "off";
  $('[data-run="highlight"]').setAttribute("aria-pressed", String(on));
}

/** Highlights the selected text or, while finding, the current match. Without either, the highlighter turns on or off. */
function highlight() {
  if (!ui) return;
  if (!writable) { chrome.setStatus("This file cannot be changed"); return; }
  const selection = getSelection();
  if (selection.isCollapsed || !container.contains(selection.anchorNode)) {
    const match = chrome.isFinding && $$(".textLayer .highlight.selected");
    if (!match?.length) { setPen(!pen); return; }
    selection.setBaseAndExtent(match[0].firstChild, 0, match.at(-1).firstChild, match.at(-1).textContent.length);
  }
  // pdf.js highlights within one page, so a selection over several is taken page by page.
  const range = selection.getRangeAt(0);
  const parts = [...container.querySelectorAll(".textLayer")].filter((layer) => range.intersectsNode(layer)).map((layer) => {
    const part = document.createRange();
    part.selectNodeContents(layer);
    if (layer.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
    if (layer.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
    return part;
  }).filter((part) => String(part).trim());
  for (const part of parts) {
    // The ends must be in text, or pdf.js looks for the page in the wrong place.
    const texts = [];
    const walker = document.createTreeWalker(part.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    if (part.commonAncestorContainer.nodeType === Node.TEXT_NODE) texts.push(part.commonAncestorContainer);
    while (walker.nextNode()) if (part.intersectsNode(walker.currentNode)) texts.push(walker.currentNode);
    if (!texts.length) continue;
    const [first, last] = [texts[0], texts.at(-1)];
    selection.setBaseAndExtent(first, first === part.startContainer ? part.startOffset : 0, last, last === part.endContainer ? part.endOffset : last.length);
    ui.highlightSelection("context_menu");
  }
  selection.removeAllRanges();
  ui.unselectAll();
}

const BLANK = ".endOfContent, .textLayerImages, .textLayerImagePlaceholder, [role=img]";
container.addEventListener("pointerdown", (event) => {
  // Beside the text pdf.js starts to draw a freehand highlight; that is for the highlighter only.
  if (pen || !event.target.closest(".textLayer") || !(event.target.matches(".textLayer") || event.target.closest(BLANK))) return;
  ui?.unselectAll();
  event.stopPropagation();
}, true);

// Runs before pdf.js's own keys, which are for its editor and would take Space and ⌘A.
window.addEventListener("keydown", (event) => {
  const typing = event.target.matches?.("input, textarea");
  const main = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (main && !event.altKey && !typing && (key === "z" || (key === "y" && event.ctrlKey))) {
    event.preventDefault();
    event.stopImmediatePropagation();
    step(key === "y" || event.shiftKey ? "redo" : "undo");
  } else if (event.key === "Escape" && pen && !ui?.hasSelection && !chrome.isFinding) setPen(false);
  else if (!typing && !main && !event.altKey && (event.key === "Home" || event.key === "End")) {
    event.preventDefault();
    viewer.currentPageNumber = event.key === "Home" ? 1 : viewer.pagesCount;
  } else if ((event.key === " " || event.key === "Enter" || (main && key === "a")) && !event.target.closest?.("button, .annotationEditorLayer, input, dialog")) event.stopPropagation();
}, true);

// MARK: - Saving, straight after every change

let dirty = false;
let saving = false;
let saveId = 0;
const answers = new Map();

function changed() {
  if (!writable) return;
  dirty = true;
  if (!saving) queueMicrotask(saveNow);
}

async function saveNow() {
  if (saving || !dirty) return;
  saving = true;
  const proxy = documentProxy;
  chrome.setStatus("Saving…", { hold: true });
  try {
    while (dirty && proxy === documentProxy) {
      dirty = false;
      const data = proxy.annotationStorage.size ? await proxy.saveDocument() : original.slice();
      if (proxy !== documentProxy) break;
      // pdf.js only appends to a PDF. Anything else means something went wrong: keep the file.
      if (data.length < original.length || !startsWith(data, original)) throw new Error("the new file does not continue the old one");
      const problem = await new Promise((resolve) => { answers.set(++saveId, resolve); post({ type: "save", id: saveId, data }); });
      if (problem) { chrome.setStatus(problem === "changed" ? "Changed by another program" : "Not saved", { hold: problem !== "changed" }); return; }
    }
    chrome.setStatus("Saved");
  } catch (error) {
    chrome.setStatus("Not saved", { hold: true });
    post({ type: "error", message: `Saving failed: ${error.message}` });
  } finally {
    saving = false;
    if (dirty) saveNow();
  }
}

function startsWith(data, start) {
  for (let i = 0; i < start.length; i++) if (data[i] !== start[i]) return false;
  return true;
}

// MARK: - Find

const showCount = ({ matchesCount: { current, total } }) => chrome.setCount(current, total);
eventBus.on("updatefindmatchescount", showCount);
eventBus.on("updatefindcontrolstate", (event) => { if (event.state !== FindState.PENDING) showCount(event); });

// MARK: - VS Code

function onMessage(message) {
  switch (message.type) {
    case "init":
    case "file":
      writable = message.writable;
      open(new Uint8Array(message.data));
      break;
    case "failed":
      showMessage(message.message);
      document.documentElement.dataset.ready = "true";
      break;
    case "saved":
      answers.get(message.id)?.(message.problem);
      answers.delete(message.id);
      break;
  }
}
setPen(false);
showUndo();
post({ type: "ready" });
