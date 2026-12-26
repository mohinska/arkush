// The table page: CSV, TSV, XLSX and Parquet in one grid. Only the cells in view are in the
// page, so a file with a million rows scrolls like a small one.
import { $, $$, button, createChrome, post, remember, saved } from "./chrome.js";
import { readCSV } from "./tables/csv.js";
import { readParquet } from "./tables/parquet.js";
import { columnName, readXLSX } from "./tables/xlsx.js";

const escapeHTML = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const count = (number) => number.toLocaleString("en-US");
// Browsers stop at about 33 million pixels; a taller table scrolls in proportion.
const MAX_HEIGHT = 15_000_000;

let sheets = [];
let current = 0;
let sheet = null; // The sheet on screen, with its view state in `view`.
let view = null;
let note = "";

const chrome = createChrome({
  tools: `${button("sortColumn", "sort", "Sort by this column")}${button("toggleHeader", "header", "First row as header")}`,
  options: `
    <div class="mdp-row"><span>Text size</span>
      <div class="mdp-stepper"><button data-run="zoomOut" data-key="zoomOut" title="Smaller">A</button><button data-run="zoomReset" class="mdp-level" data-key="zoomReset" title="Reset"></button><button data-run="zoomIn" data-key="zoomIn" title="Larger">A</button></div>
    </div>`,
  main: `<div class="tbl"><div class="tbl-scroll" tabindex="0" role="grid" aria-label="Table"><div class="tbl-size"></div><div class="tbl-view"></div></div>
    <div class="tbl-cell" hidden><span class="tbl-at"></span><output></output></div>
    <footer class="tbl-foot"><div class="tbl-tabs" role="tablist"></div><span class="tbl-sum"></span><span class="tbl-count"></span></footer></div><p class="mdp-message" hidden></p>`,
  groups: {
    "Table": ["sortColumn", "toggleHeader", "expandCell", "fitColumns", ["Copy the selected cells", "ctrl+c"], ["Select everything", "ctrl+a"]],
    "Move and find": [["Move between cells", "Arrows"], ["To the edge", "Ctrl+Arrows"], ["Select a range", "Shift+Arrows"], ["Screen up, down", "PgUp, PgDn"], "nextSheet", "previousSheet", "find", "findNext", "findPrevious"],
    "View": ["openAsText", "zoomIn", "zoomOut", "zoomReset", "toggleTheme", "showShortcuts"],
  },
  commands: {
    sortColumn: () => view && sortBy(view.column),
    toggleHeader, expandCell, fitColumns,
    nextSheet: () => showSheet((current + 1) % sheets.length),
    previousSheet: () => showSheet((current - 1 + sheets.length) % sheets.length),
    zoomIn: () => chrome.save("zoom", STOPS.find((stop) => stop > chrome.settings.zoom) ?? 300),
    zoomOut: () => chrome.save("zoom", STOPS.findLast((stop) => stop < chrome.settings.zoom) ?? 50),
    zoomReset: () => chrome.save("zoom", 100),
  },
  find, closeFind: () => { finding = { query: "", list: [], at: -1, run: finding.run + 1 }; draw(); },
  focus: () => scroller.focus({ preventScroll: true }),
  onSettings({ zoom }) {
    $(".mdp-level").textContent = `${zoom}%`;
    const next = zoom / 100;
    if (view && next !== scale) { const row = topRow(); scale = next; resize(); scrollToRow(row, true); } else scale = next;
    draw();
  },
  onMessage,
});
const STOPS = [50, 75, 85, 100, 115, 125, 150, 175, 200, 250, 300];

const scroller = $(".tbl-scroll");
const size = $(".tbl-size");
const viewport = $(".tbl-view");
let scale = 1;
const rowHeight = () => Math.round(30 * scale);
const width = (column) => Math.round((view.widths[column] ?? 120) * scale);

// MARK: - Sheets

function showSheet(index, keep) {
  if (!sheets[index]) return;
  if (view) sheets[current].view = view;
  current = index;
  const entry = sheets[index];
  sheet = entry.load ? entry.load() : entry;
  view = keep ?? entry.view ?? { row: 0, column: 0, fromRow: 0, fromColumn: 0, header: Boolean(sheet.header), sort: null, order: null, widths: [], top: 0, left: 0 };
  $(".tbl-tabs").replaceChildren(...(sheets.length > 1 || entry.name ? sheets : []).map(({ name }, at) => {
    const tab = Object.assign(document.createElement("button"), { textContent: name, role: "tab" });
    tab.setAttribute("aria-selected", String(at === index));
    tab.addEventListener("click", () => showSheet(at));
    return tab;
  }));
  $('.tbl-tabs [aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  $('[data-run="toggleHeader"]').hidden = Boolean(sheet.titles);
  if (!view.widths.length) measure();
  resize();
  scroller.scrollTop = view.top;
  scroller.scrollLeft = view.left;
  draw();
  if (chrome.isFinding) find(finding.query, 0);
  remember({ sheet: index });
}

/** Rows above the ones that scroll and sort: a header row, or what Excel keeps in view. */
const pinned = () => (view.header ? 1 : sheet.frozen ?? 0);
const bodyRows = () => Math.max(sheet.height - pinned(), 0);
/** The row of the file behind a row of the table; pinned rows count from the start. */
const rowAt = (row) => (row < pinned() ? row : view.order ? view.order[row - pinned()] : row);
const titleOf = (column) => sheet.titles?.[column] ?? (view.header ? sheet.cell(0, column)?.text ?? "" : columnName(column));

const ruler = document.createElement("canvas").getContext("2d");
function measure(columns = Array.from({ length: Math.min(sheet.width, 2000) }, (_, column) => column)) {
  ruler.font = `13px ${getComputedStyle(viewport).fontFamily}`;
  const from = Math.max(topRow(), pinned());
  for (const column of columns) {
    let widest = ruler.measureText(titleOf(column)).width * 1.08 + 22;
    if (sheet.types) widest = Math.max(widest, ruler.measureText(sheet.types[column]).width + 8);
    for (let row = from; row < Math.min(from + 200, sheet.height); row++) {
      const text = sheet.cell(rowAt(row), column)?.text;
      // The digits of the table are all as wide as the widest one.
      if (text) widest = Math.max(widest, ruler.measureText(text.slice(0, 80).replace(/[\d-]/g, "0")).width * 1.02);
    }
    view.widths[column] = sheet.widths?.[column] ?? Math.round(Math.min(Math.max(widest + 26, 64), 380));
  }
}

let edges = [0]; // Where each column starts, and the end of the last.
const gutter = () => Math.round((22 + 8 * String(sheet.height).length) * scale);
const headHeight = () => rowHeight() + (sheet.types ? Math.round(14 * scale) : 0);
const frozenHeight = () => (view.header ? 0 : pinned() * rowHeight());
const fullHeight = () => bodyRows() * rowHeight() + headHeight() + frozenHeight() + 40;
function resize() {
  edges = [0];
  for (let column = 0; column < sheet.width; column++) edges.push(edges[column] + width(column));
  size.style.width = `${edges.at(-1) + gutter() + 40}px`;
  size.style.height = `${Math.min(fullHeight(), MAX_HEIGHT)}px`;
}
const ratio = () => {
  const visible = scroller.clientHeight;
  const drawn = Math.min(fullHeight(), MAX_HEIGHT);
  return drawn > visible ? (fullHeight() - visible) / (drawn - visible) : 1;
};
const offset = () => scroller.scrollTop * ratio();
const topRow = () => (view && sheet ? pinned() + Math.floor(offset() / rowHeight()) : 0);
const scrollToRow = (row, exact) => {
  const at = (row - pinned()) * rowHeight();
  const room = scroller.clientHeight - headHeight() - frozenHeight() - 14;
  if (exact || at < offset()) scroller.scrollTop = at / ratio();
  else if (at + rowHeight() > offset() + room) scroller.scrollTop = (at + rowHeight() - room) / ratio();
};
function reveal(row, column) {
  if (row >= pinned()) scrollToRow(row);
  const room = scroller.clientWidth - gutter() - 14;
  if (edges[column] < scroller.scrollLeft) scroller.scrollLeft = edges[column];
  else if (edges[column + 1] > scroller.scrollLeft + room) scroller.scrollLeft = Math.min(edges[column], edges[column + 1] - room);
}

// MARK: - Drawing

let frame = 0;
function draw() { frame ||= requestAnimationFrame(() => { frame = 0; paint(); }); }
scroller.addEventListener("scroll", () => { if (view) { view.top = scroller.scrollTop; view.left = scroller.scrollLeft; } cancelAnimationFrame(frame); frame = 0; paint(); }, { passive: true });
new ResizeObserver(draw).observe(scroller);

function columnAt(x) { let low = 0; let high = sheet.width - 1; while (low < high) { const middle = (low + high) >> 1; if (x < edges[middle + 1]) high = middle; else low = middle + 1; } return Math.max(low, 0); }

function paint() {
  if (!sheet || !view) return;
  const height = rowHeight();
  const side = gutter();
  const head = headHeight();
  const top = offset();
  const left = scroller.scrollLeft;
  const { clientWidth, clientHeight } = scroller;
  viewport.style.cssText = `width:${clientWidth}px;height:${clientHeight}px;font-size:${13 * scale}px`;
  const firstColumn = sheet.width ? columnAt(left) : 0;
  const lastColumn = sheet.width ? columnAt(left + clientWidth - side) : -1;
  const first = pinned() + Math.floor(top / height);
  const last = Math.min(first + Math.ceil((clientHeight - head - frozenHeight()) / height) + 1, sheet.height);
  const [rowA, rowB] = [Math.min(view.row, view.fromRow), Math.max(view.row, view.fromRow)];
  const [columnA, columnB] = [Math.min(view.column, view.fromColumn), Math.max(view.column, view.fromColumn)];
  const isMatch = matcher();
  const match = finding.list[finding.at];
  const html = [];
  const merges = view.sort ? [] : sheet.merges ?? [];
  const cellHTML = (row, column, y, w = width(column), h = height) => {
    const real = rowAt(row);
    const cell = sheet.cell(real, column);
    const style = cell?.style;
    const names = ["tbl-c"];
    if (row >= rowA && row <= rowB && column >= columnA && column <= columnB) names.push("is-in");
    if (row === view.row && column === view.column) names.push("is-at");
    if (cell === undefined) names.push("is-loading");
    else if (cell?.missing) names.push("is-missing");
    if (cell && isMatch?.(cell.text)) names.push(match && match[0] === real && match[1] === column ? "is-current" : "is-match");
    const align = style?.align ?? (cell?.center ? "center" : cell?.right ? "right" : "");
    // A filled cell keeps the dark or light text its color needs, whatever the theme.
    const css = `left:${side + edges[column] - left}px;top:${y}px;width:${w}px;height:${h}px;line-height:${h - 1}px;${align ? `text-align:${align};` : ""}${style?.bold ? "font-weight:600;" : ""}${style?.italic ? "font-style:italic;" : ""}${style?.fill ? `--fill:${style.fill};color:${style.color ?? (isDark(style.fill) ? "#fff" : "#1f2328")};` : ""}`;
    html.push(`<div class="${names.join(" ")}" data-r="${row}" data-c="${column}" style="${css}">${cell ? cell.missing ? "null" : escapeHTML(cell.text.slice(0, 500)).replace(/\r?\n/g, " ↵ ") : ""}</div>`);
  };
  const covered = (row, column) => merges.some((merge) => row >= merge.top && row <= merge.bottom && column >= merge.left && column <= merge.right);
  const block = (from, to, yOf) => {
    for (let row = from; row < to; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) if (!merges.length || !covered(row, column)) cellHTML(row, column, yOf(row));
    }
    for (const merge of merges) {
      if (merge.bottom < from || merge.top >= to || merge.right < firstColumn || merge.left > lastColumn) continue;
      cellHTML(merge.top, merge.left, yOf(merge.top), edges[merge.right + 1] - edges[merge.left], (Math.min(merge.bottom, sheet.height) - merge.top + 1) * height);
    }
  };
  const bodyTop = head + frozenHeight();
  html.push(`<div class="tbl-body" style="top:${bodyTop}px;height:${clientHeight - bodyTop}px">`);
  const yOf = (row) => (row - pinned()) * height - top;
  block(first, last, yOf);
  for (let row = first; row < last; row++) html.push(`<div class="tbl-n${row >= rowA && row <= rowB ? " is-in" : ""}" data-n="${row}" style="top:${yOf(row)}px;width:${side}px;height:${height}px;line-height:${height - 1}px">${rowAt(row) + (sheet.titles ? 0 : 1)}</div>`);
  html.push("</div>");
  if (!view.header && pinned()) {
    html.push(`<div class="tbl-body tbl-pinned" style="top:${head}px;height:${frozenHeight()}px">`);
    block(0, pinned(), (row) => row * height);
    for (let row = 0; row < pinned(); row++) html.push(`<div class="tbl-n" data-n="${row}" style="top:${row * height}px;width:${side}px;height:${height}px;line-height:${height - 1}px">${row + 1}</div>`);
    html.push("</div>");
  }
  html.push(`<div class="tbl-head" style="height:${head}px">`);
  for (let column = firstColumn; column <= lastColumn; column++) {
    const sorted = view.sort?.column === column ? (view.sort.down ? " ↓" : " ↑") : "";
    const centered = !sheet.titles && !view.header;
    html.push(`<div class="tbl-h${column >= columnA && column <= columnB ? " is-in" : ""}${centered ? " is-letter" : ""}" data-h="${column}" title="${escapeHTML(titleOf(column))}" style="left:${side + edges[column] - left}px;width:${width(column)}px"><b>${escapeHTML(titleOf(column))}${sorted}</b>${sheet.types ? `<small>${escapeHTML(sheet.types[column])}</small>` : ""}<i data-w="${column}"></i></div>`);
  }
  html.push(`<div class="tbl-corner" style="width:${side}px"></div></div>`);
  viewport.innerHTML = html.join("");
  if (sheet.need) sheet.need(rowAt(first), rowAt(Math.max(last - 1, first)) + 1).then((loaded) => { if (loaded) { if (!view.measured) { view.measured = true; measure(); resize(); } draw(); } }).catch(fail);
  describe();
}
const isDark = (color) => { const hex = /#([0-9a-f]{6})/i.exec(color)?.[1]; if (!hex) return false; const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 < 140; };

/** The line under the table: the whole text of a cell, or the sum of a range. */
function describe() {
  const cell = sheet.height && sheet.width ? sheet.cell(rowAt(view.row), view.column) : null;
  $(".tbl-cell").hidden = !cell?.text || !view.touched;
  if (cell) {
    $(".tbl-at").textContent = sheets[current].letters ? `${columnName(view.column)}${rowAt(view.row) + 1}` : titleOf(view.column);
    const text = cell.formula ? `=${cell.formula}\n${cell.text}` : cell.text;
    const output = $(".tbl-cell output");
    if (output.textContent !== text) output.textContent = text;
  }
  $(".tbl-count").textContent = `${count(bodyRows())} row${bodyRows() === 1 ? "" : "s"}, ${count(sheet.width)} column${sheet.width === 1 ? "" : "s"}${note ? ` · ${note}` : ""}`;
  const { row, fromRow, column, fromColumn } = view;
  const cells = (Math.abs(row - fromRow) + 1) * (Math.abs(column - fromColumn) + 1);
  let summary = "";
  if (cells > 1) {
    let sum = 0;
    let numbers = 0;
    if (cells <= 200_000) eachSelected((cell) => { if (cell?.right && typeof cell.value === "number") { sum += cell.value; numbers++; } });
    const tidy = (number) => Number(number.toPrecision(12)).toLocaleString("en-US", { maximumFractionDigits: 6 });
    summary = numbers > 1 ? `Sum ${tidy(sum)} · Average ${tidy(sum / numbers)} · ${count(cells)} cells` : `${count(cells)} cells`;
  }
  $(".tbl-sum").textContent = summary;
}

function eachSelected(visit, endOfRow) {
  const [a, b] = [Math.min(view.row, view.fromRow), Math.max(view.row, view.fromRow)];
  const [c, d] = [Math.min(view.column, view.fromColumn), Math.max(view.column, view.fromColumn)];
  for (let row = a; row <= b; row++) {
    for (let column = c; column <= d; column++) visit(sheet.cell(rowAt(row), column));
    endOfRow?.();
  }
}

// MARK: - Moving and selecting

function go(row, column, extend) {
  const least = view.header ? 1 : 0;
  view.touched = true;
  view.row = Math.max(Math.min(row, sheet.height - 1), Math.min(least, sheet.height - 1));
  view.column = Math.max(Math.min(column, sheet.width - 1), 0);
  if (!extend) { view.fromRow = view.row; view.fromColumn = view.column; }
  reveal(view.row, view.column);
  draw();
}

scroller.addEventListener("keydown", (event) => {
  if (!sheet?.width || event.altKey) return;
  const main = event.metaKey || event.ctrlKey;
  const page = Math.max(Math.floor((scroller.clientHeight - headHeight()) / rowHeight()) - 1, 1);
  const { row, column } = view;
  const moves = {
    ArrowDown: [main ? sheet.height : row + 1, column], ArrowUp: [main ? 0 : row - 1, column],
    ArrowRight: [row, main ? sheet.width : column + 1], ArrowLeft: [row, main ? 0 : column - 1],
    PageDown: [row + page, column], PageUp: [row - page, column],
    Home: [main ? 0 : row, 0], End: [main ? sheet.height : row, sheet.width],
    Tab: [row, column + (event.shiftKey ? -1 : 1)],
  };
  // The first move shows where the cell is.
  if (moves[event.key]) {
    event.preventDefault();
    if (!view.touched && !main) go(Math.max(row, topRow()), column);
    else go(...moves[event.key], event.shiftKey && event.key !== "Tab");
  } else if (main && event.key.toLowerCase() === "a") {
    event.preventDefault();
    Object.assign(view, { touched: true, fromRow: view.header ? 1 : 0, fromColumn: 0, row: sheet.height - 1, column: sheet.width - 1 });
    draw();
  } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); expandCell(); }
});

let dragging = null;
viewport.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  const { target } = event;
  if (target.dataset.w) { dragging = { column: Number(target.dataset.w), x: event.clientX, width: view.widths[target.dataset.w] }; event.preventDefault(); } else if (target.dataset.c) {
    dragging = { cells: true };
    go(Number(target.dataset.r), Number(target.dataset.c), event.shiftKey);
  } else if (target.dataset.n) {
    go(Number(target.dataset.n), sheet.width - 1, event.shiftKey);
    view.fromColumn = 0;
    draw();
  }
});
window.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  if (dragging.cells) {
    const over = document.elementFromPoint(event.clientX, event.clientY)?.dataset ?? {};
    if (over.c && (Number(over.r) !== view.row || Number(over.c) !== view.column)) go(Number(over.r), Number(over.c), true);
  } else {
    dragging.moved = true;
    view.widths[dragging.column] = Math.max(dragging.width + (event.clientX - dragging.x) / scale, 40);
    resize();
    draw();
  }
});
window.addEventListener("pointerup", () => { const was = dragging; dragging = null; if (was?.moved) justResized = performance.now(); });
let justResized = -1000;
viewport.addEventListener("click", (event) => {
  const heading = event.target.closest("[data-h]");
  if (heading && !event.target.dataset.w && performance.now() - justResized > 50) sortBy(Number(heading.dataset.h));
});
viewport.addEventListener("dblclick", (event) => {
  if (event.target.dataset.w) { const column = Number(event.target.dataset.w); if (sheet.widths) sheet.widths[column] = undefined; measure([column]); resize(); draw(); } else if (event.target.dataset.c) expandCell();
});

document.addEventListener("copy", (event) => {
  if (!view?.touched || event.target.closest?.("input, output, dialog") || String(getSelection())) return;
  const quote = (text) => (/[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const single = view.row === view.fromRow && view.column === view.fromColumn;
  const lines = [];
  let line = [];
  eachSelected((cell) => line.push(single ? cell?.text ?? "" : quote(cell?.text ?? "")), () => { lines.push(line.join("\t")); line = []; });
  event.preventDefault();
  event.clipboardData.setData("text/plain", lines.join("\n"));
  chrome.setStatus("Copied");
});

function expandCell() {
  if (!view) return;
  view.touched = true;
  document.documentElement.classList.toggle("tbl-expanded");
  draw();
}
function fitColumns() {
  sheet.widths = undefined;
  view.widths = [];
  measure();
  resize();
  draw();
}
function toggleHeader() {
  if (!sheet || sheet.titles) return;
  view.header = !view.header;
  $('[data-run="toggleHeader"]').setAttribute("aria-pressed", String(view.header));
  view.sort = view.order = null;
  measure();
  resize();
  go(Math.max(view.row, 0), view.column);
}

// MARK: - Sorting

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
let sorting = 0;
async function sortBy(column, down) {
  if (!sheet?.width) return;
  const run = ++sorting;
  const same = view.sort?.column === column;
  if (down === undefined && same && view.sort.down) { view.sort = view.order = null; draw(); return; }
  const next = { column, down: down ?? same };
  const [sorted, its] = [sheet, view];
  if (sheet.need) { chrome.setStatus("Sorting…", { hold: true }); await sheet.need(0, sheet.height); if (run !== sorting) return; }
  const start = pinned();
  const length = sorted.height - start;
  // Numbers, then text, then empty cells, which stay last in both directions.
  const keys = new Array(length);
  for (let i = 0; i < length; i++) { const cell = sorted.cell(i + start, column); keys[i] = !cell || cell.text === "" ? null : cell.value; }
  const order = Uint32Array.from({ length }, (_, i) => i);
  const turn = next.down ? -1 : 1;
  order.sort((a, b) => {
    const [x, y] = [keys[a], keys[b]];
    if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
    const [numberX, numberY] = [typeof x === "number", typeof y === "number"];
    if (numberX !== numberY) return numberX ? -turn : turn;
    return (numberX ? x - y : collator.compare(String(x), String(y))) * turn || a - b;
  });
  for (let i = 0; i < length; i++) order[i] += start;
  Object.assign(its, { sort: next, order, column, fromColumn: column });
  chrome.setStatus("");
  if (its !== view) return;
  scroller.scrollTop = 0;
  if (chrome.isFinding && finding.query) find(finding.query, 0);
  draw();
}

// MARK: - Find

let finding = { query: "", list: [], at: -1, run: 0 };
const matcher = () => { const query = finding.query.toLowerCase(); return query ? (text) => text.toLowerCase().includes(query) : null; };
async function find(query, step) {
  if (step && query === finding.query && finding.list.length) {
    finding.at = (finding.at + step + finding.list.length) % finding.list.length;
    showMatch();
    return;
  }
  const run = finding.run + 1;
  finding = { query, list: [], at: -1, run };
  if (!query || !sheet) { chrome.setCount(0, 0); draw(); return; }
  const isMatch = matcher();
  if (sheet.need) await sheet.need(0, sheet.height);
  let since = performance.now();
  for (let row = view.header ? 1 : 0; row < sheet.height && finding.list.length < 100_000; row++) {
    const real = rowAt(row);
    for (let column = 0; column < sheet.width; column++) if (isMatch(sheet.cell(real, column)?.text ?? "")) finding.list.push([real, column, row]);
    // A long search lets the page breathe, and stops when another one starts.
    if (row % 500 === 0 && performance.now() - since > 40) { chrome.setCount(finding.at + 1, finding.list.length); await new Promise((resolve) => setTimeout(resolve)); if (finding.run !== run) return; since = performance.now(); }
  }
  if (finding.run !== run) return;
  const from = topRow();
  finding.at = Math.max(finding.list.findIndex(([, , row]) => row >= from), finding.list.length ? 0 : -1);
  showMatch();
}
function showMatch() {
  chrome.setCount(finding.at + 1, finding.list.length);
  const match = finding.list[finding.at];
  if (match) go(match[2], match[1]);
  else draw();
}

// MARK: - VS Code

function fail(error) {
  $(".mdp-message").textContent = error.message;
  $(".mdp-message").hidden = false;
  $(".tbl").hidden = true;
  post({ type: "error", message: String(error.stack ?? error) });
}

async function onMessage({ type, data, name, message }) {
  if (type === "failed") { fail(new Error(message)); document.documentElement.dataset.ready = "true"; return; }
  if (type !== "init" && type !== "file") return;
  const bytes = new Uint8Array(data);
  let book;
  try {
    book = /\.parquet$/i.test(name) ? await readParquet(bytes) : /\.xls[xm]$/i.test(name) ? readXLSX(bytes) : readCSV(bytes, name);
  } catch (error) {
    // A file being written by another program is broken for a moment; the shown one stays.
    if (type === "init" || !sheets.length) fail(error);
    return;
  }
  $(".tbl").hidden = false;
  $(".mdp-message").hidden = true;
  // The same sheet, place and order as before the change.
  const old = type === "file" ? sheets[current] && { name: sheets[current].name, view } : null;
  sheets = book.sheets;
  note = book.note ?? "";
  view = null;
  const again = old ? sheets.findIndex((entry) => entry.name === old.name) : -1;
  const sort = old?.view?.sort;
  if (again >= 0) Object.assign(old.view, { sort: null, order: null });
  showSheet(again >= 0 ? again : Math.min(type === "init" ? saved.sheet ?? 0 : 0, sheets.length - 1), again >= 0 ? old.view : undefined);
  $('[data-run="toggleHeader"]').setAttribute("aria-pressed", String(view.header));
  if (view.row >= sheet.height || view.column >= sheet.width) go(view.row, view.column);
  if (sort) sortBy(sort.column, sort.down);
  if (type === "init" && document.hasFocus()) scroller.focus({ preventScroll: true });
}
post({ type: "ready" });
