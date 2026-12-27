// The page inside the VS Code editor tab: Read Mode, Edit Mode and the chrome around them.
import { editorExtras, rich } from "./editorExtras.js";
import { icon } from "./icons.js";
import { INLINE } from "./rich.js";
import { outline, render, toggleTask } from "./render.js";
import { keyLabel, matches as matchesKey } from "./keys.js";
import { applyTheme, markTheme, otherTheme, themeRow } from "./theme.js";

const vscode = acquireVsCodeApi();
const post = (message) => vscode.postMessage(message);
const saved = vscode.getState() ?? {};
const { MdpRenderers, MdpEditorHost, MDEditor, MdpVendor, DOMPurify } = window;

window.addEventListener("error", (event) => post({ type: "error", message: String(event.message) }));

/** The Markdown both modes show. In Edit Mode the editor's buffer is ahead of it by a frame. */
let text = "";
let mode = "read";
let settings = {};
let editor = null;
let renderedText = null;
let headings = [];

/** What stays of the HTML in a document: no scripts, styles, forms or frames. */
const clean = (html) => DOMPurify.sanitize(html, { ADD_ATTR: ["align", "target"], FORBID_TAGS: ["style", "form"] });

// MARK: - Page

document.body.insertAdjacentHTML("beforeend", `
<header class="mdp-bar">
  <div class="mdp-group">
    <button class="mdp-button" data-act="outline" data-key="toggleOutline" title="Outline">${icon("outline")}</button>
    <div class="mdp-segmented" role="radiogroup" aria-label="Mode">
      <button data-mode="read" data-key="toggleMode" role="radio" title="Read Mode">${icon("read")}<span>Read</span></button>
      <button data-mode="edit" data-key="toggleMode" role="radio" title="Edit Mode: the finished page, without Markdown marks">${icon("edit")}<span>Edit</span></button>
      <button data-mode="plain" data-key="toggleSource" role="radio" title="Plain Markdown">${icon("source")}<span>Plain</span></button>
    </div>
  </div>
  <div class="mdp-group mdp-format" role="toolbar" aria-label="Formatting">
    <select class="mdp-heading" title="Text style">
      <option value="h0">Body</option>
      ${[1, 2, 3, 4, 5, 6].map((level) => `<option value="h${level}">Heading ${level}</option>`).join("")}
    </select>
    ${[
      ["bold", "Bold"], ["italic", "Italic"],
      ["strikethrough", "Strikethrough"], ["highlight", "Highlight"], ["code", "Inline code"], ["link", "Link"],
      ["bulletList", "Bulleted list"], ["orderedList", "Numbered list"], ["taskList", "Task list"],
      ["quote", "Quote"], ["codeBlock", "Code block"], ["table", "Table"],
    ].map(([name, title]) => `<button class="mdp-button" data-exec="${name}" data-key="${name}" title="${title}">${icon(name)}</button>`).join("")}
  </div>
  <div class="mdp-group">
    <button class="mdp-button" data-act="find" data-key="find" title="Find">${icon("search")}</button>
    <button class="mdp-button mdp-aa" data-act="reading" title="Reading options" aria-expanded="false">Aa</button>
  </div>
  <div class="mdp-panel" hidden>
    <div class="mdp-row"><span>Text size</span>
      <div class="mdp-stepper"><button data-zoom="-1" data-key="zoomOut" title="Smaller">A</button><button data-zoom="0" class="mdp-level" data-key="zoomReset" title="Reset"></button><button data-zoom="1" data-key="zoomIn" title="Larger">A</button></div>
    </div>
    <div class="mdp-row"><span>Width</span>
      <div class="mdp-segmented" role="radiogroup"><button data-width="fixed" role="radio">Fixed</button><button data-width="full" role="radio">Full</button></div>
    </div>
    ${themeRow}
    <button class="mdp-all-keys" data-act="shortcuts"><span>Keyboard shortcuts</span><kbd data-label="showShortcuts"></kbd></button>
  </div>
</header>
<div class="mdp-find" hidden>
  ${icon("search")}<input type="text" placeholder="Find" aria-label="Find" spellcheck="false"><span class="mdp-count"></span>
  <button class="mdp-button" data-find="-1" data-key="findPrevious" title="Previous">${icon("up")}</button>
  <button class="mdp-button" data-find="1" data-key="findNext" title="Next">${icon("down")}</button>
  <button class="mdp-button" data-find="close" title="Close">${icon("close")}</button>
</div>
<div class="mdp-find mdp-link" hidden>
  ${icon("link")}<input type="text" placeholder="Address" aria-label="Address" spellcheck="false">
  <button class="mdp-button" data-link="remove" title="Remove the link">${icon("trash")}</button>
</div>
<div class="mdp-workspace">
  <div class="mdp-scrim"></div>
  <nav class="mdp-outline" aria-label="Outline"><ol></ol><p>No headings</p></nav>
  <main>
    <div id="reader" data-mdp-scroller><article class="markdown-body"></article></div>
    <div id="editor" hidden></div>
  </main>
</div>
<div class="mdp-menu" role="menu" hidden></div>
<dialog class="mdp-table-dialog"><form method="dialog"><button class="mdp-button" title="Close">${icon("close")}</button></form><div></div></dialog>
<dialog class="mdp-keys"><form method="dialog"><input type="text" placeholder="Search shortcuts" aria-label="Search shortcuts" spellcheck="false"><button class="mdp-button" title="Close">${icon("close")}</button></form><div class="mdp-key-groups"></div></dialog>`);

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const reader = $("#reader");
const article = $("article.markdown-body");
const editorHost = $("#editor");
const panel = $(".mdp-panel");
const readerCSS = $("#reader-css");
const editorCSS = $("#editor-css");

// MARK: - Bundles that load only when a document needs them

const loaded = new Map();
function load(name) {
  if (!loaded.has(name)) {
    loaded.set(name, new Promise((resolve, reject) => {
      const isStyle = name.endsWith(".css");
      const element = document.createElement(isStyle ? "link" : "script");
      if (isStyle) element.rel = "stylesheet";
      element[isStyle ? "href" : "src"] = MdpVendor[name];
      element.onload = resolve;
      element.onerror = () => { loaded.delete(name); reject(new Error(`${name} did not load`)); };
      document.head.append(element);
    }));
  }
  return loaded.get(name);
}
const loadMath = () => Promise.all([load("katex.min.css"), load("katex.min.js")]);

async function copyText(value) {
  post({ type: "copy", text: value });
  return true;
}

// MARK: - Read Mode

const decorateCodeBlocks = MdpRenderers.enableCodeBlocks(MdpRenderers.codeBlockMessages.en, copyText);
const TABLE_PARENTS = ".md-table-wrap, .md-table-scroll";
MdpRenderers.enableTableColumnResize(TABLE_PARENTS);
let diagrams = null;
let renderRun = 0;

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "INPUT" && node.getAttribute("type") !== "checkbox") node.remove();
});

async function renderReader() {
  if (renderedText === text) return;
  renderedText = text;
  const run = ++renderRun;
  window.MdPreview = Object.assign(window.MdPreview ?? {}, { source: text.replace(/\r\n?/g, "\n") });
  article.innerHTML = clean(render(text, settings));
  // Root-relative pictures start at the workspace folder.
  for (const image of article.querySelectorAll('img[src^="/"]:not([src^="//"])')) {
    image.src = MdpVendor.root + image.getAttribute("src");
  }
  decorateCodeBlocks(article);
  MdpRenderers.wrapTables(article, TABLE_PARENTS);
  const math = article.querySelectorAll(".math");
  const figures = article.querySelector(".mermaid-figure");
  await Promise.all([
    math.length && loadMath(),
    article.querySelector("pre > code") && load("highlight.min.js"),
    figures && load("pele.global.js").then(() => load("diagrams.js")),
  ].map((entry) => Promise.resolve(entry).catch((error) => post({ type: "error", message: error.message }))));
  if (run !== renderRun) return;
  if (window.katex) {
    for (const element of math) MdpRenderers.renderMathElement(element, element.textContent, element.classList.contains("math-display"));
  }
  MdpRenderers.highlightAll();
  if (figures && window.MdpDiagrams) {
    diagrams ??= window.MdpDiagrams.wiring(window.MdpDiagrams.messages.en, copyText);
    diagrams.bootstrap();
  }
  if (!findBar.hidden) find(0);
}

/** The place at the top of the reader, as the editor gives it: a fractional source line. */
function readerAnchor() {
  const top = reader.getBoundingClientRect().top;
  if (reader.scrollTop <= 0) return { position: 1, gap: 0 };
  for (const block of article.querySelectorAll("[data-source-start]")) {
    const rect = block.getBoundingClientRect();
    if (rect.bottom <= top || rect.height === 0) continue;
    // The innermost block, so a long list does not count as one.
    const inner = [...block.querySelectorAll("[data-source-start]")].find((child) => child.getBoundingClientRect().bottom > top);
    if (inner && inner.getBoundingClientRect().top <= top) continue;
    const start = Number(block.dataset.sourceStart);
    const end = Number(block.dataset.sourceEnd) + 1;
    const progress = Math.min(Math.max((top - rect.top) / rect.height, 0), 1);
    return { position: start + progress * (end - start), gap: Math.max(rect.top - top, 0) };
  }
  return { position: 1, gap: 0 };
}

function scrollReader({ position, gap = 0 }) {
  if (position <= 1) { reader.scrollTop = 0; return; }
  let best = null;
  for (const block of article.querySelectorAll("[data-source-start]")) {
    if (Number(block.dataset.sourceStart) > position) break;
    best = block;
  }
  if (!best) return;
  const start = Number(best.dataset.sourceStart);
  const end = Number(best.dataset.sourceEnd) + 1;
  const rect = best.getBoundingClientRect();
  const progress = Math.min((position - start) / (end - start), 1);
  reader.scrollTop += rect.top - reader.getBoundingClientRect().top + progress * rect.height - gap;
}

/** The element a #fragment names: an id, then a GitHub-style heading slug. */
function fragmentTarget(id) {
  const byId = document.getElementById(id);
  if (byId && article.contains(byId)) return byId;
  const wanted = id.toLowerCase();
  const slugify = (value) => value.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
  const seen = new Map();
  for (const heading of article.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    const base = slugify(heading.textContent);
    let slug = base;
    if (seen.has(slug)) {
      let count = seen.get(base);
      do { count += 1; slug = `${base}-${count}`; } while (seen.has(slug));
      seen.set(base, count);
    }
    seen.set(slug, 0);
    if (slug === wanted) return heading;
  }
  return wanted === "" || wanted === "top" ? article : null;
}

const XLINK = "http://www.w3.org/1999/xlink";
document.addEventListener("click", (event) => {
  const link = event.target.closest?.("a");
  const href = link?.getAttribute("href") ?? link?.getAttributeNS(XLINK, "href");
  if (!href) return;
  // Always handled here: VS Code would open any link itself.
  event.preventDefault();
  event.stopPropagation();
  if (!href.startsWith("#")) { post({ type: "openLink", href }); return; }
  let id = href.slice(1);
  try { id = decodeURIComponent(id); } catch { /* Keep the text as written. */ }
  fragmentTarget(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}, true);

article.addEventListener("change", (event) => {
  if (!event.target.matches(".task-list-item-checkbox")) return;
  const item = event.target.closest("[data-source-start]");
  const next = toggleTask(text, Number(item?.dataset.sourceStart), event.target.checked);
  if (next === null) { event.target.checked = !event.target.checked; return; }
  // The box already shows the change, so the page is not drawn again.
  text = renderedText = next;
  window.MdPreview.source = text.replace(/\r\n?/g, "\n");
  post({ type: "edit", text });
});

// Copying whole blocks copies their Markdown, as the app does.
document.addEventListener("copy", (event) => {
  if (mode !== "read" || !event.clipboardData || event.target.closest?.("input")) return;
  const selection = getSelection();
  const markdown = MdpRenderers.markdownForSelection(selection);
  if (markdown === null) return;
  const html = document.createElement("div");
  for (let i = 0; i < selection.rangeCount; i++) html.append(selection.getRangeAt(i).cloneContents());
  html.querySelectorAll(".md-code-header").forEach((header) => header.remove());
  event.clipboardData.setData("text/plain", markdown);
  event.clipboardData.setData("text/html", html.innerHTML);
  event.preventDefault();
});

// MARK: - Edit Mode

window.__mdRenderMathElement = MdpRenderers.renderMathElement;
window.__mdLoadMath = loadMath;
window.__mdDiagramRenderOptions = MdpEditorHost.diagramRenderOptions;
window.__mdDiagramMessages = MdpEditorHost.diagramMessages;
window.__mdTableExpandLabel = "Expand Table";
window.__mdMathEditLabel = "Math formula. Click to edit source.";
window.__mdRequestTableContextMenu = showTableMenu;
window.__mdOpenTablePopup = (markdown) => {
  const dialog = $(".mdp-table-dialog");
  dialog.querySelector("div").innerHTML = clean(render(markdown, settings));
  dialog.showModal();
};

let sourceMode = false; // Edit Mode shows the plain Markdown: the mode "plain" on the outside.
let sendFrame = 0;
let pastedImage = null;

function editorText() {
  return editor ? editor.getMarkdown() : text;
}

/** Sends the buffer to VS Code, at most once a frame. */
function changed() {
  if (sendFrame) return;
  sendFrame = requestAnimationFrame(() => {
    sendFrame = 0;
    const next = editorText();
    if (next === text) return;
    text = next;
    post({ type: "edit", text });
    scheduleOutline();
  });
}

async function openEditor() {
  if (!editor) {
    // Pele draws diagrams synchronously, so it has to be here first.
    await load("pele.global.js").catch(() => {});
    if (editor) return;
    editor = MDEditor.create(editorHost, text, {
      pageScrolling: false,
      sourceMode,
      onDirty: changed,
      onCopyCode: copyText,
      onFormattingChange: showFormatting,
      onSearchChange: showFindCount,
      onPasteImage: async (from, to) => {
        const file = pastedImage;
        if (!file) return;
        const url = await new Promise((resolve) => {
          const fileReader = new FileReader();
          fileReader.onload = () => resolve(fileReader.result);
          fileReader.readAsDataURL(file);
        });
        post({ type: "pasteImage", data: url.slice(url.indexOf(",") + 1), from, to });
      },
      // Heights of the blank lines before each kind of block, as in media/github.css.
      spacing: { line: 24, blankGap: 0, paragraph: 16, math: 16, quote: 16, alert: 16, table: 16, hr: 24 },
      extensions: editorExtras,
    });
    editorHost.querySelector(".cm-scroller").addEventListener("scroll", markCurrentHeading, { passive: true });
  } else if (editorText() !== text) {
    editor.replaceMarkdown(text);
  }
}

editorHost.addEventListener("paste", (event) => {
  pastedImage = [...(event.clipboardData?.items ?? [])].find((item) => item.type.startsWith("image/"))?.getAsFile() ?? null;
}, true);

// A key the editor used (undo, bold, indent) must not run a VS Code command too:
// Cmd+B would also close the side bar, and undo would run twice.
// The other way round for the shortcuts of package.json: they belong to VS Code, where
// they can be changed, so the editor must leave them alone. CodeMirror skips an event
// that is already prevented.
const forHost = new WeakSet();
let shortcuts = [];
const inTable = () => Boolean(document.activeElement?.closest?.(".cm-md-table-cell"));
const NATIVE = new Set(["bold", "italic"]);
editorHost.addEventListener("keydown", (event) => {
  const found = shortcuts.find(({ name, key }) => !NATIVE.has(name) && name !== "open"
    && (!TABLE_ACTIONS[name] || inTable()) && matchesKey(key, event));
  if (!found) return;
  event.preventDefault();
  // VS Code takes any key with X, C or V for cut, copy or paste, so those run here.
  if (/^Key[XCV]$/.test(event.code)) {
    event.stopPropagation();
    runCommand(found.name);
  } else forHost.add(event);
}, true);
editorHost.addEventListener("keydown", (event) => {
  if (event.defaultPrevented && !forHost.has(event)) event.stopPropagation();
});

/** Tells VS Code the mode and whether a table cell has the cursor, for its keybindings. */
let sentState = "";
function sendState() {
  const state = { type: "state", mode, inTable: mode === "edit" && inTable() };
  const key = `${state.mode} ${state.inTable}`;
  if (key !== sentState) { sentState = key; post(state); }
}
document.addEventListener("focusin", sendState);

function showFormatting({ heading, commands }) {
  $(".mdp-heading").value = `h${heading}`;
  const active = new Set(commands);
  if (!sourceMode && !inTable()) { for (const name of INLINE) active.delete(name); for (const name of rich.styles()) active.add(name); }
  const list = editor?.getListStyle?.();
  for (const button of $$("[data-exec]")) {
    const name = button.dataset.exec;
    const on = name === "codeBlock" ? active.has("fenced")
      : name.endsWith("List") ? { bulletList: "bullet", orderedList: "ordered", taskList: "task" }[name] === list
        : active.has(name);
    button.setAttribute("aria-pressed", String(on));
  }
}

$(".mdp-format").addEventListener("mousedown", (event) => {
  // The editor keeps its selection while a button is pressed.
  if (event.target.closest("button")) event.preventDefault();
});
/** Runs a formatting command by its name in package.json. */
function format(name) {
  if (mode !== "edit" || !editor) return;
  if (name === "codeBlock") editor.setBlockStyle(editor.getBlockStyle() === "fenced" ? "none" : "fenced", "");
  else if (name === "table") editor.setBlockStyle("table");
  else if (name === "link" && !sourceMode) askLink();
  else if (INLINE.includes(name) && !sourceMode && !inTable()) { editor.focus(); rich.toggle(name); }
  else editor.exec(name);
}
$(".mdp-format").addEventListener("click", (event) => {
  const name = event.target.closest("[data-exec]")?.dataset.exec;
  if (name) format(name);
});
$(".mdp-heading").addEventListener("change", (event) => format(event.target.value));

/** Checks or unchecks the task on the cursor's line. */
function toggleTaskAtCursor() {
  const selection = editor?.getLinkSelection();
  if (!selection) return;
  // Positions count a line break as one character, whatever the file uses.
  const source = editorText().replace(/\r\n?/g, "\n");
  const line = source.slice(0, selection.from).split("\n").length;
  const content = source.split("\n")[line - 1];
  const at = /^(?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)+\[(?=[ xX]\])/.exec(content)?.[0].length;
  if (at === undefined) return;
  const start = source.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
  editor.insertTextAt(content[at] === " " ? "x" : " ", start + at, start + at + 1);
  editor.select(selection.from, selection.to);
}

// The editor hands out what a cell allows only for its context menu, so the
// shortcuts ask for that menu and pick from it without showing it.
let tableAction = null;
const TABLE_ACTIONS = {
  rowBelow: "insertRowAfter", rowAbove: "insertRowBefore", deleteRow: "deleteRow",
  columnAfter: "insertColumnAfter", columnBefore: "insertColumnBefore", deleteColumn: "deleteColumn",
};
function runTableAction(name) {
  const cell = document.activeElement?.closest?.(".cm-md-table-cell");
  if (!cell) return;
  tableAction = TABLE_ACTIONS[name];
  cell.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  tableAction = null;
}

let menuPoint = { x: 0, y: 0 };
document.addEventListener("contextmenu", (event) => { menuPoint = { x: event.clientX, y: event.clientY }; }, true);
const menu = $(".mdp-menu");

function showTableMenu(details) {
  if (tableAction) {
    const allowed = { insertRowBefore: details.canInsertRowAbove, deleteRow: details.canDeleteRow, deleteColumn: details.canDeleteColumn };
    if (allowed[tableAction] ?? true) editor.performTableContextAction(details.token, tableAction);
    return;
  }
  const items = [
    details.canInsertRowAbove && ["insertRowBefore", "Insert Row Above"],
    ["insertRowAfter", "Insert Row Below"],
    details.showsDuplicateRow && details.canDuplicateRow && ["duplicateRow", "Duplicate Row"],
    details.canDeleteRow && ["deleteRow", "Delete Row"],
    null,
    ["insertColumnBefore", "Insert Column Before"],
    ["insertColumnAfter", "Insert Column After"],
    details.canDeleteColumn && ["deleteColumn", "Delete Column"],
  ].filter((item) => item !== false && item !== undefined);
  menu.replaceChildren(...items.map((item) => {
    if (!item) return document.createElement("hr");
    const button = document.createElement("button");
    button.role = "menuitem";
    button.textContent = item[1];
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      menu.hidden = true;
      editor.performTableContextAction(details.token, item[0]);
    });
    return button;
  }));
  menu.hidden = false;
  menu.style.left = `${Math.min(menuPoint.x, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(menuPoint.y, innerHeight - menu.offsetHeight - 8)}px`;
}

// MARK: - Modes

const anchor = () => (mode === "edit" && editor ? editor.getScrollAnchor() : readerAnchor());

const shownMode = () => (mode === "edit" && sourceMode ? "plain" : mode);

/** `next`: read, edit or plain; the last two are one editor in two styles. */
async function setMode(next, { place = anchor(), focus = true } = {}) {
  closeLink();
  if (next !== "read") {
    const plain = next === "plain";
    next = "edit";
    if (editor && plain !== sourceMode) {
      const seen = mode === "edit";
      sourceMode = plain;
      await editor.setSourceMode(plain);
      if (seen) { finishMode(); if (focus) editor.focus(); return; }
    }
    sourceMode = plain;
  }
  if (mode === "edit" && editor) { text = editorText(); }
  if (next === "edit") await openEditor();
  mode = next;
  const editing = next === "edit";
  document.documentElement.dataset.mode = next;
  // Each mode has its own upstream stylesheet; both style the page itself.
  readerCSS.media = editing ? "not all" : "all";
  editorCSS.media = editing ? "all" : "not all";
  reader.hidden = editing;
  editorHost.hidden = !editing;
  if (editing) {
    // Line 1 means the very top, page padding included.
    await (place.position <= 1 ? editor.setScrollPosition(0) : editor.setScrollPosition(0, place.position, place.gap));
    if (focus) editor.focus();
  } else {
    await renderReader();
    scrollReader(place);
    if (focus) reader.focus({ preventScroll: true });
  }
  if (!findBar.hidden) find(0);
  finishMode();
}
function finishMode() {
  for (const button of $$("[data-mode]")) button.setAttribute("aria-checked", String(button.dataset.mode === shownMode()));
  vscode.setState({ mode, sourceMode });
  sendState();
  updateOutline();
}

// MARK: - Links

// An address is not on the page in Edit Mode, so it has a field of its own.
const linkBar = $(".mdp-link");
const linkInput = linkBar.querySelector("input");
let linkRange = null;
function askLink() {
  const link = editor.getLinkSelection(true);
  if (!link) return;
  const source = editorText().replace(/\r\n?/g, "\n").slice(link.from, link.to);
  const address = /^\[[\s\S]*\]\(\s*(?:<([^>]*)>|([^\s)]*))/.exec(source);
  linkRange = link;
  linkInput.value = address?.[1] ?? address?.[2] ?? "";
  linkBar.querySelector("[data-link=remove]").hidden = !address;
  const selection = getSelection();
  const box = selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
  linkBar.hidden = false;
  const known = box && (box.left || box.top);
  linkBar.style.left = `${Math.max(Math.min(known ? box.left : innerWidth / 2 - 160, innerWidth - linkBar.offsetWidth - 12), 12)}px`;
  linkBar.style.top = `${Math.min(known ? box.bottom + 8 : 60, innerHeight - linkBar.offsetHeight - 12)}px`;
  linkInput.focus();
  linkInput.select();
}
function closeLink(act) {
  if (linkBar.hidden) return;
  linkBar.hidden = true;
  const { text: label, from, to } = linkRange;
  const address = linkInput.value.trim();
  if (act === "remove" || (act === "apply" && !address && to > from)) editor.insertTextAt(label, from, to);
  else if (act === "apply" && address) editor.insertLinkFromPopover(label || address, /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(address) ? `https://${address}` : address, from, to);
  if (act) editor.focus();
}
linkBar.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter") { event.preventDefault(); closeLink("apply"); }
  if (event.key === "Escape") { event.stopPropagation(); closeLink("cancel"); }
});
linkBar.addEventListener("click", (event) => { const act = event.target.closest("[data-link]")?.dataset.link; if (act) closeLink(act); });
document.addEventListener("pointerdown", (event) => { if (!event.target.closest(".mdp-link")) closeLink(); }, true);

// MARK: - Outline

let outlineTimer = 0;
function scheduleOutline() {
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(updateOutline, 250);
}

function updateOutline() {
  const next = outline(text);
  const same = next.length === headings.length
    && next.every((heading, index) => heading.text === headings[index].text && heading.level === headings[index].level);
  headings = next;
  if (!same) {
    const top = Math.min(...headings.map((heading) => heading.level));
    $(".mdp-outline ol").replaceChildren(...headings.map((heading, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.textContent = heading.text || "Untitled";
      button.title = heading.text;
      button.style.paddingInlineStart = `${10 + 12 * Math.min(heading.level - top, 4)}px`;
      button.addEventListener("click", () => {
        if (narrow.matches) closeDrawer();
        goToLine(headings[index].line);
      });
      item.append(button);
      return item;
    }));
    $(".mdp-outline").classList.toggle("is-empty", !headings.length);
  }
  markCurrentHeading();
}

function goToLine(line) {
  if (mode === "edit") editor.setScrollPosition(0, line, 12);
  else article.querySelector(`:is(h1,h2,h3,h4,h5,h6)[data-source-start="${line}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Goes to the heading after (1) or before (-1) the one at the top of the page. */
function stepHeading(step) {
  const { position, gap } = anchor();
  const here = position + (gap < 60 ? 1 : 0);
  const next = step > 0
    ? headings.find((heading) => heading.line > here + 0.5)
    : headings.findLast((heading) => heading.line < Math.floor(here) - 1);
  if (next) goToLine(next.line);
  else if (step < 0) goToLine(headings[0]?.line ?? 1);
}

let markFrame = 0;
function markCurrentHeading() {
  if (markFrame || !outlineVisible()) return;
  markFrame = requestAnimationFrame(() => {
    markFrame = 0;
    const { position, gap } = anchor();
    // A heading just below the top edge is already the one being read.
    const line = position + (gap < 60 ? 1 : 0);
    let current = 0;
    headings.forEach((heading, index) => { if (heading.line <= line) current = index; });
    $$(".mdp-outline button").forEach((button, index) => button.classList.toggle("is-current", index === current));
  });
}
reader.addEventListener("scroll", markCurrentHeading, { passive: true });

// MARK: - Find

const findBar = $(".mdp-find");
const findInput = findBar.querySelector("input");
const MOST_MATCHES = 20_000;
let matches = [];
let matchIndex = -1;
let lastQuery = "";

function showFindCount({ index, total, more }) {
  findBar.querySelector(".mdp-count").textContent = findInput.value ? (total ? `${index} of ${total}${more ? "+" : ""}` : "No results") : "";
}

function clearReaderFind() {
  matches = [];
  matchIndex = -1;
  CSS.highlights?.delete("mdp-find");
  CSS.highlights?.delete("mdp-find-current");
}

/** Finds the query again (0), or moves to the next (1) or previous (-1) match. */
function find(step) {
  const query = findInput.value;
  if (mode === "edit" && editor) {
    clearReaderFind();
    showFindCount(editor.find(query, step < 0));
    return;
  }
  if (step === 0 || query !== lastQuery || !matches.length) {
    clearReaderFind();
    lastQuery = query;
    if (query) {
      const nodes = [];
      let content = "";
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, (node) =>
        (node.parentElement.closest(".md-code-header, .mermaid-hud, .katex-mathml, svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      while (walker.nextNode()) {
        nodes.push({ node: walker.currentNode, start: content.length });
        content += walker.currentNode.data;
      }
      const locate = (offset, isEnd) => {
        let entry = nodes[0];
        for (const candidate of nodes) {
          if (isEnd ? candidate.start >= offset : candidate.start > offset) break;
          entry = candidate;
        }
        return [entry.node, offset - entry.start];
      };
      const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
      for (const match of content.matchAll(pattern)) {
        if (matches.length >= MOST_MATCHES) break;
        const range = document.createRange();
        range.setStart(...locate(match.index, false));
        range.setEnd(...locate(match.index + match[0].length, true));
        matches.push(range);
      }
    }
    if (matches.length) {
      // Start from what is on screen, not from the top of the document.
      const top = reader.getBoundingClientRect().top;
      matchIndex = Math.max(matches.findIndex((range) => range.getBoundingClientRect().top >= top), 0);
      CSS.highlights?.set("mdp-find", new Highlight(...matches));
    }
  } else {
    matchIndex = (matchIndex + step + matches.length) % matches.length;
  }
  const current = matches[matchIndex];
  if (current) {
    const highlight = new Highlight(current);
    highlight.priority = 1;
    CSS.highlights?.set("mdp-find-current", highlight);
    const rect = current.getBoundingClientRect();
    const view = reader.getBoundingClientRect();
    if (rect.top < view.top + 40 || rect.bottom > view.bottom - 40) reader.scrollTop += rect.top - view.top - view.height / 2;
  }
  showFindCount({ index: matchIndex + 1, total: matches.length, more: matches.length >= MOST_MATCHES });
}

function setFindOpen(open) {
  findBar.hidden = !open;
  if (open) {
    const selected = String(getSelection()).trim();
    if (selected && !selected.includes("\n")) findInput.value = selected;
    findInput.focus();
    findInput.select();
    find(0);
  } else {
    clearReaderFind();
    if (editor) editor.find("");
    if (mode === "edit") editor.focus();
    else reader.focus({ preventScroll: true });
  }
}

let findTimer = 0;
findInput.addEventListener("input", () => { clearTimeout(findTimer); findTimer = setTimeout(() => find(0), 80); });
findBar.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter") { event.preventDefault(); find(event.shiftKey ? -1 : 1); }
  if (event.key === "Escape") { event.stopPropagation(); setFindOpen(false); }
});
findBar.addEventListener("click", (event) => {
  const act = event.target.closest("[data-find]")?.dataset.find;
  if (act === "close") setFindOpen(false);
  else if (act) find(Number(act));
});

// MARK: - Reading options

const ZOOM_STOPS = [50, 75, 85, 100, 115, 125, 150, 175, 200, 250, 300];
const save = (key, value) => { applySettings({ ...settings, [key]: value }); post({ type: "setting", key, value }); };

function applySettings(next) {
  const before = settings;
  settings = next;
  const root = document.documentElement;
  applyTheme(settings.theme);
  root.style.setProperty("--mdp-column-width", settings.fullWidth ? "none" : "820px");
  root.style.setProperty("--mdp-zoom", String(settings.zoom / 100));
  root.dataset.align = settings.textAlignment;
  root.dataset.outline = settings.showOutline ? "shown" : "hidden";
  setDrawerOpen(drawerOpen(), { focus: false });
  $(".mdp-level").textContent = `${settings.zoom}%`;
  for (const button of $$("[data-width]")) button.setAttribute("aria-checked", String((button.dataset.width === "full") === settings.fullWidth));
  markTheme(settings.theme);
  if (before.strictLineBreaks !== undefined && before.strictLineBreaks !== settings.strictLineBreaks) {
    renderedText = null;
    if (mode === "read") renderReader();
  }
  if (settings.showOutline && !before.showOutline) updateOutline();
}

function setPanelOpen(open) {
  panel.hidden = !open;
  $('[data-act="reading"]').setAttribute("aria-expanded", String(open));
}

const zoomBy = (step) => save("zoom", step > 0
  ? ZOOM_STOPS.find((stop) => stop > settings.zoom) ?? 300
  : ZOOM_STOPS.findLast((stop) => stop < settings.zoom) ?? 50);

panel.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const { zoom, width, theme } = button.dataset;
  if (theme) save("theme", theme);
  else if (width) save("fullWidth", width === "full");
  else if (zoom === "0") save("zoom", 100);
  else if (zoom) zoomBy(Number(zoom));
});

// The theme "auto" follows the window's color theme.
new MutationObserver(() => { if (settings.theme) applySettings(settings); })
  .observe(document.body, { attributes: true, attributeFilter: ["class"] });

// MARK: - Chrome events

// A narrow tab has no room for the outline beside the page: there it slides over the
// text, starts closed, and is not remembered.
const narrow = matchMedia("(max-width: 860px)");
const drawerOpen = () => document.documentElement.dataset.drawer === "open";
const outlineVisible = () => (narrow.matches ? drawerOpen() : settings.showOutline);

function showOutlineState() {
  $('[data-act="outline"]').setAttribute("aria-pressed", String(Boolean(outlineVisible())));
}

function setDrawerOpen(open, { focus = open } = {}) {
  document.documentElement.dataset.drawer = open ? "open" : "closed";
  $(".mdp-outline").inert = narrow.matches && !open;
  showOutlineState();
  if (open) markCurrentHeading();
  if (focus) requestAnimationFrame(() => ($(".mdp-outline .is-current") ?? $(".mdp-outline button"))?.focus());
}
narrow.addEventListener("change", () => setDrawerOpen(false));

function closeDrawer() {
  setDrawerOpen(false);
  if (mode === "edit") editor?.focus();
  else reader.focus({ preventScroll: true });
}
$(".mdp-scrim").addEventListener("click", closeDrawer);

// Arrow keys walk the outline; Enter goes to the heading.
$(".mdp-outline").addEventListener("keydown", (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const buttons = $$(".mdp-outline button");
  buttons[Math.min(Math.max(buttons.indexOf(document.activeElement) + step, 0), buttons.length - 1)]?.focus();
});

const acts = {
  outline: () => {
    if (!narrow.matches) save("showOutline", !settings.showOutline);
    else if (drawerOpen()) closeDrawer();
    else setDrawerOpen(true);
  },
  find: () => setFindOpen(findBar.hidden),
  reading: () => setPanelOpen(panel.hidden),
  shortcuts: () => { setPanelOpen(false); showShortcuts(); },
};
$(".mdp-bar").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (button?.dataset.mode && button.dataset.mode !== shownMode()) setMode(button.dataset.mode);
  else if (button?.dataset.act) acts[button.dataset.act]();
});
document.addEventListener("pointerdown", (event) => {
  if (!panel.hidden && !event.target.closest('.mdp-panel, [data-act="reading"]')) setPanelOpen(false);
  if (!menu.hidden && !event.target.closest(".mdp-menu")) menu.hidden = true;
}, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!menu.hidden) menu.hidden = true;
    else if (!panel.hidden) setPanelOpen(false);
    else if (narrow.matches && drawerOpen()) closeDrawer();
    else if (!findBar.hidden) setFindOpen(false);
  }
  const selectAll = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "a";
  if (selectAll && mode === "read" && !event.target.closest("input")) {
    event.preventDefault();
    event.stopPropagation();
    getSelection().selectAllChildren(article);
  }
});
window.addEventListener("blur", () => { menu.hidden = true; setPanelOpen(false); });
reader.tabIndex = -1;

// MARK: - VS Code

// Named as in package.json, without "arkush.".
const commands = {
  toggleMode: () => setMode(mode !== "read" ? "read" : sourceMode ? "plain" : "edit"),
  toggleSource: () => setMode(shownMode() === "plain" ? "edit" : "plain"),
  toggleOutline: acts.outline,
  find: () => setFindOpen(true),
  findNext: () => stepFind(1),
  findPrevious: () => stepFind(-1),
  nextHeading: () => stepHeading(1),
  previousHeading: () => stepHeading(-1),
  zoomIn: () => zoomBy(1),
  zoomOut: () => zoomBy(-1),
  zoomReset: () => save("zoom", 100),
  toggleWidth: () => save("fullWidth", !settings.fullWidth),
  toggleTheme: () => save("theme", otherTheme(settings.theme)),
  showShortcuts,
  toggleTask: toggleTaskAtCursor,
};
function runCommand(name) {
  if (commands[name]) commands[name]();
  else if (TABLE_ACTIONS[name]) runTableAction(name);
  else format(name);
}

function stepFind(step) {
  if (findBar.hidden) setFindOpen(true);
  else find(step);
}

// MARK: - Shortcut list

const KEY_GROUPS = {
  "View": ["toggleMode", "toggleSource", "openAsText", "toggleOutline", "showShortcuts"],
  "Move and find": ["nextHeading", "previousHeading", "find", "findNext", "findPrevious"],
  "Reading": ["zoomIn", "zoomOut", "zoomReset", "toggleWidth", "toggleTheme"],
  "Text": ["bold", "italic", "strikethrough", "highlight", "code", "link"],
  "Blocks": ["h0", "h1", "h2", "h3", "h4", "h5", "h6", "bulletList", "orderedList", "taskList", "toggleTask", "quote", "codeBlock", "table"],
  "In a table": ["rowBelow", "rowAbove", "deleteRow", "columnAfter", "columnBefore", "deleteColumn"],
};
const keyDialog = $(".mdp-keys");
const keySearch = keyDialog.querySelector("input");

function setShortcuts(list) {
  shortcuts = list;
  const labels = new Map(list.map(({ name, key }) => [name, keyLabel(key)]));
  for (const element of $$("[data-key]")) {
    const label = labels.get(element.dataset.key);
    if (label) element.title = `${element.title} (${label})`;
  }
  $("[data-label]").textContent = labels.get("showShortcuts") ?? "";
  $(".mdp-key-groups").replaceChildren(...Object.entries(KEY_GROUPS).map(([title, names]) => {
    const section = document.createElement("section");
    section.append(Object.assign(document.createElement("h2"), { textContent: title }));
    for (const name of names) {
      const entry = list.find((candidate) => candidate.name === name);
      if (!entry) continue;
      // Each row also runs its command, so the list is a menu too.
      const row = document.createElement("button");
      row.append(Object.assign(document.createElement("span"), { textContent: entry.title }),
        Object.assign(document.createElement("kbd"), { textContent: labels.get(name) }));
      row.disabled = name === "openAsText";
      row.addEventListener("click", () => { keyDialog.close(); runCommand(name); });
      section.append(row);
    }
    return section;
  }));
}

let focusBefore = null;
function showShortcuts() {
  if (keyDialog.open) { keyDialog.close(); return; }
  focusBefore = document.activeElement;
  keySearch.value = "";
  filterShortcuts();
  keyDialog.showModal();
  keySearch.focus();
}
function filterShortcuts() {
  const query = keySearch.value.trim().toLowerCase();
  for (const section of keyDialog.querySelectorAll("section")) {
    const rows = [...section.querySelectorAll("button")];
    rows.forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(query); });
    section.hidden = rows.every((row) => row.hidden);
  }
}
keySearch.addEventListener("input", filterShortcuts);
keySearch.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  if (keySearch.value.trim()) keyDialog.querySelector("section:not([hidden]) button:not([hidden], :disabled)")?.click();
});
keyDialog.addEventListener("close", () => focusBefore?.focus?.({ preventScroll: true }));
keyDialog.addEventListener("click", (event) => { if (event.target === keyDialog) keyDialog.close(); });

window.addEventListener("message", async ({ data }) => {
  switch (data.type) {
    case "init":
      text = data.text;
      sourceMode = saved.sourceMode ?? data.settings.defaultMode === "plain";
      applySettings(data.settings);
      setShortcuts(data.shortcuts ?? []);
      await setMode((saved.mode === "edit" ? sourceMode ? "plain" : "edit" : saved.mode) ?? data.settings.defaultMode, { place: { position: 1, gap: 0 }, focus: document.hasFocus() });
      document.documentElement.dataset.ready = "true";
      break;
    case "update": {
      if (mode === "edit" ? editorText() === data.text : text === data.text) { text = data.text; break; }
      const place = readerAnchor();
      text = data.text;
      if (mode === "edit") editor.replaceMarkdown(text);
      else { await renderReader(); scrollReader(place); }
      updateOutline();
      break;
    }
    case "flush":
      if (mode === "edit") text = editorText();
      post({ type: "flushed", id: data.id, text });
      break;
    case "insert":
      editor?.insertTextAt(data.text, data.from, data.to);
      break;
    case "settings":
      applySettings(data.settings);
      break;
    case "command":
      runCommand(data.name);
      break;
  }
});
post({ type: "ready" });
