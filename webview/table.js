// The table page: CSV, TSV, XLSX, Parquet and JSONL in one grid. Only the cells in view are in the
// page, so a file with a million rows scrolls like a small one.
import { $, $$, button, createChrome, post, remember, saved } from "./chrome.js";
import { icon } from "./icons.js";
import { keyLabel } from "./keys.js";
import { parse, readCSV, sheetOf } from "./tables/csv.js";
import { deleteRows, insertRows, orderWith, orderWithout, pasted, setCells, splice } from "./tables/edit.js";
import { readJSONL } from "./tables/jsonl.js";
import { readParquet } from "./tables/parquet.js";
import { remoteSheet } from "./tables/remote.js";
import { matchesIn, MOST_MATCHES, orderOf, pauses } from "./tables/work.js";
import { columnName, readXLSX } from "./tables/xlsx.js";
import { createTree } from "./tree.js";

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
  tools: `<span class="tbl-pager" hidden>${button("previousPage", "up", "Previous page")}${button("nextPage", "down", "Next page")}
    <label class="mdp-page"><input type="text" inputmode="numeric" aria-label="Page" data-key="goToPage" title="Go to page"> <span></span></label></span>`,
  side: `<span class="tbl-pager tbl-undo" hidden>${button("undo", "undo", "Undo")}${button("redo", "redo", "Redo")}</span><button class="mdp-button" data-run="toggleRecord" data-key="expandCell" title="Show the record as a tree" hidden>${icon("record")}</button>`,
  options: `
    <div class="mdp-row tbl-first"><span>First row</span>
      <div class="mdp-segmented" role="radiogroup"><button data-run="headerOn" data-key="toggleHeader" role="radio" title="The first row names the columns">Header</button><button data-run="headerOff" data-key="toggleHeader" role="radio" title="The first row is data">Data</button></div>
    </div>
    <div class="mdp-row"><span>Text size</span>
      <div class="mdp-stepper"><button data-run="zoomOut" data-key="zoomOut" title="Smaller">A</button><button data-run="zoomReset" class="mdp-level" data-key="zoomReset" title="Reset"></button><button data-run="zoomIn" data-key="zoomIn" title="Larger">A</button></div>
    </div>`,
  main: `<div class="tbl"><div class="tbl-main"><div class="tbl-scroll" tabindex="0" role="grid" aria-label="Table"><div class="tbl-size"></div><div class="tbl-view"></div></div><aside class="tbl-record" hidden></aside><textarea class="tbl-edit" rows="1" spellcheck="false" aria-label="Cell" hidden></textarea></div>
    <div class="tbl-cell" hidden><span class="tbl-at"></span><output></output></div>
    <footer class="tbl-foot"><div class="tbl-tabs" role="tablist"></div><span class="tbl-sum"></span><span class="tbl-count"></span></footer></div><p class="mdp-message" hidden></p><div class="mdp-menu" role="menu" hidden></div>`,
  groups: {
    "Table": ["sortColumn", "toggleHeader", "expandCell", "fitColumns", ["Copy the selected cells", "ctrl+c"], ["Select everything", "ctrl+a"]],
    "Edit CSV and TSV": [["Edit the cell", "Enter"], ["Replace it", "Any letter"], ["Line break in a cell", "Alt+Enter"], ["Next cell; a new row after the last", "Tab"], "rowBelow", "rowAbove", "deleteRow", ["Clear the cells", "Delete"], ["Cut", "ctrl+x"], ["Paste", "ctrl+v"], "undo", "redo"],
    "Move and find": [["Show the whole cell", "Space"], ["Move between cells", "Arrows"], ["To the edge", "Ctrl+Arrows"], ["Select a range", "Shift+Arrows"], ["Screen up, down", "PgUp, PgDn"], ["In a record: open, close", "→, ←"], ["From a record to the table", "Esc"], "nextPage", "previousPage", "goToPage", "nextSheet", "previousSheet", "find", "findNext", "findPrevious"],
    "View": ["openAsText", "zoomIn", "zoomOut", "zoomReset", "toggleTheme", "showShortcuts"],
  },
  commands: {
    sortColumn: () => view && sortBy(view.column),
    toggleHeader, expandCell, fitColumns,
    rowBelow: () => newRow(1),
    rowAbove: () => newRow(0),
    deleteRow: () => removeRows(),
    undo: () => { if (!editing) stepBack(undone, done); }, // In a cell the browser undoes the typing.
    redo: () => { if (!editing) stepBack(done, undone); },
    headerOn: () => view && !view.header && toggleHeader(),
    headerOff: () => view?.header && toggleHeader(),
    toggleRecord: () => { if (record.hidden) expandCell(); else setRecord(false); },
    nextPage: () => view && showPage(view.page + 1),
    previousPage: () => view && showPage(view.page - 1),
    goToPage: () => { if (sheet && pages() > 1) { pageInput.focus(); pageInput.select(); } },
    nextSheet: () => showSheet((current + 1) % sheets.length),
    previousSheet: () => showSheet((current - 1 + sheets.length) % sheets.length),
    zoomIn: () => chrome.save("zoom", STOPS.find((stop) => stop > chrome.settings.zoom) ?? 300),
    zoomOut: () => chrome.save("zoom", STOPS.findLast((stop) => stop < chrome.settings.zoom) ?? 50),
    zoomReset: () => chrome.save("zoom", 100),
  },
  find, closeFind: () => { sheet?.matches?.(null); finding = { query: "", list: [], at: -1, run: finding.run + 1 }; draw(); },
  focus: () => scroller.focus({ preventScroll: true }),
  onSettings({ zoom, rowsPerPage }) {
    const most = Math.min(Math.max(Math.round(rowsPerPage) || 10_000, 100), 1_000_000);
    if (most !== pageRows) {
      const row = topRow();
      pageRows = most;
      if (view) { view.page = pageOf(row); resize(); scrollToRow(row, true); }
    }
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
let pageRows = 10_000; // Rows on one page of the table.
const rowHeight = () => Math.round(30 * scale);
const width = (column) => Math.round((view.widths[column] ?? 120) * scale);

// MARK: - Sheets

function showSheet(index, keep) {
  if (!sheets[index]) return;
  if (view) sheets[current].view = view;
  current = index;
  const entry = sheets[index];
  sheet = entry.load ? entry.load() : entry;
  view = keep ?? entry.view ?? { row: 0, column: 0, fromRow: 0, fromColumn: 0, page: 0, header: Boolean(sheet.header), sort: null, order: null, widths: [], top: 0, left: 0 };
  $(".tbl-tabs").replaceChildren(...(sheets.length > 1 || entry.name ? sheets : []).map(({ name }, at) => {
    const tab = Object.assign(document.createElement("button"), { textContent: name, role: "tab" });
    tab.setAttribute("aria-selected", String(at === index));
    tab.addEventListener("click", () => showSheet(at));
    return tab;
  }));
  $('.tbl-tabs [aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  $(".tbl-first").hidden = Boolean(sheet.titles);
  markHeader();
  $('[data-run="toggleRecord"]').hidden = !sheet.record;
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
const pages = () => Math.max(Math.ceil(bodyRows() / pageRows), 1);
const pageOf = (row) => Math.min(Math.max(Math.floor((row - pinned()) / pageRows), 0), pages() - 1);
/** The rows of the page on screen: from this one, up to but not with that one. */
const pageStart = () => pinned() + view.page * pageRows;
const pageEnd = () => Math.min(pageStart() + pageRows, sheet.height);
/** The row of the file behind a row of the table; pinned rows count from the start. */
const rowAt = (row) => (row < pinned() ? row : view.order ? view.order[row - pinned()] : row);
const titleOf = (column) => sheet.titles?.[column] ?? (view.header ? sheet.cell(0, column)?.text ?? "" : columnName(column));

const ruler = document.createElement("canvas").getContext("2d");
function measure(columns = Array.from({ length: Math.min(sheet.width, 2000) }, (_, column) => column)) {
  ruler.font = `13px ${getComputedStyle(viewport).fontFamily}`;
  const from = Math.max(topRow(), pageStart());
  for (const column of columns) {
    if (view.fixed?.has(column)) continue;
    let widest = ruler.measureText(titleOf(column)).width * 1.08 + 22;
    if (sheet.types) widest = Math.max(widest, ruler.measureText(sheet.types[column]).width + 8);
    for (let row = from; row < Math.min(from + 200, pageEnd()); row++) {
      const text = sheet.cell(rowAt(row), column)?.text;
      // The digits of the table are all as wide as the widest one.
      if (text !== undefined && sheet.need) (view.sized ??= new Set()).add(column);
      if (text) widest = Math.max(widest, ruler.measureText(text.slice(0, 80).replace(/[\d-]/g, "0")).width * 1.02);
    }
    view.widths[column] = sheet.widths?.[column] ?? Math.max(Math.round(Math.min(Math.max(widest + 26, 64), 380)), view.widths[column] ?? 0);
  }
}

let edges = [0]; // Where each column starts, and the end of the last.
const gutter = () => Math.round((22 + 8 * String(sheet.height).length) * scale);
const headHeight = () => rowHeight() + (sheet.types ? Math.round(14 * scale) : 0);
const frozenHeight = () => (view.header ? 0 : pinned() * rowHeight());
const fullHeight = () => Math.max(pageEnd() - pageStart(), 0) * rowHeight() + headHeight() + frozenHeight() + 40;
function resize() {
  view.page = Math.min(view.page, pages() - 1);
  showPager();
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
const topRow = () => (view && sheet ? pageStart() + Math.floor(offset() / rowHeight()) : 0);
const scrollToRow = (row, exact) => {
  const at = (row - pageStart()) * rowHeight();
  const room = scroller.clientHeight - headHeight() - frozenHeight() - 14;
  if (exact || at < offset()) scroller.scrollTop = at / ratio();
  else if (at + rowHeight() > offset() + room) scroller.scrollTop = (at + rowHeight() - room) / ratio();
};
function reveal(row, column) {
  if (row >= pinned()) {
    if (pageOf(row) !== view.page) turnTo(pageOf(row));
    scrollToRow(row);
  }
  const room = scroller.clientWidth - gutter() - 14;
  if (edges[column] < scroller.scrollLeft) scroller.scrollLeft = edges[column];
  else if (edges[column + 1] > scroller.scrollLeft + room) scroller.scrollLeft = Math.min(edges[column], edges[column + 1] - room);
}

// MARK: - Pages

const pageInput = $(".mdp-page input");
function showPager() {
  const total = pages();
  $(".tbl-pager").hidden = total < 2;
  if (document.activeElement !== pageInput) pageInput.value = view.page + 1;
  $(".mdp-page span").textContent = `of ${count(total)}${sheet.growing ? "+" : ""}`;
  $('[data-run="previousPage"]').disabled = view.page === 0;
  $('[data-run="nextPage"]').disabled = view.page === total - 1;
}
function turnTo(page) {
  view.page = page;
  scroller.scrollTop = 0;
  // A page can have longer values than the ones before it.
  view.sized = undefined;
  measure();
  resize();
}
/** Another page from its top, with the same column selected. */
function showPage(page) {
  if (!sheet || page < 0 || page >= pages() || page === view.page) return;
  turnTo(page);
  view.row = view.fromRow = pageStart();
  view.fromColumn = view.column;
  draw();
}
pageInput.addEventListener("focus", () => pageInput.select());
pageInput.addEventListener("blur", () => view && showPager());
pageInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  const page = Math.round(Number(pageInput.value.replace(/[ ,]/g, "")));
  scroller.focus({ preventScroll: true });
  if (event.key === "Enter" && page >= 1) showPage(Math.min(page, pages()) - 1);
});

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
  const first = pageStart() + Math.floor(top / height);
  const last = Math.min(first + Math.ceil((clientHeight - head - frozenHeight()) / height) + 1, pageEnd());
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
    else if (cell?.broken) names.push("is-broken");
    else if (cell?.missing || cell?.nested) names.push("is-missing");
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
  if (editing) placeEditor(side + edges[editing.column] - left, bodyTop + (editing.row - pageStart()) * height - top, bodyTop);
  html.push(`<div class="tbl-body" style="top:${bodyTop}px;height:${clientHeight - bodyTop}px">`);
  const yOf = (row) => (row - pageStart()) * height - top;
  block(first, last, yOf);
  for (let row = first; row < last; row++) html.push(`<div class="tbl-n${row >= rowA && row <= rowB ? " is-in" : ""}" data-n="${row}" style="top:${yOf(row)}px;width:${side}px;height:${height}px;line-height:${height - 1}px">${rowAt(row) + (sheet.base ?? (sheet.titles ? 0 : 1))}</div>`);
  if (writable && view.page === pages() - 1) html.push(`<div class="tbl-add" style="top:${yOf(Math.max(pageEnd(), pinned()))}px;left:${side - left}px;height:${height}px">+ New row</div>`);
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
  if (sheet.need && lastColumn >= firstColumn) {
    const its = view;
    const rows = Array.from({ length: Math.max(last - first, 0) }, (_, at) => rowAt(first + at));
    sheet.need(rows, firstColumn, lastColumn).then((loaded) => {
      if (!loaded || its !== view) return;
      // A column gets its width when its first cells are there.
      view.sized ??= new Set();
      const fresh = [];
      for (let column = firstColumn; column <= lastColumn; column++) if (!view.sized.has(column)) { view.sized.add(column); fresh.push(column); }
      if (fresh.length) { measure(fresh); resize(); }
      draw();
    }).catch(fail);
  }
  describe();
}
const isDark = (color) => { const hex = /#([0-9a-f]{6})/i.exec(color)?.[1]; if (!hex) return false; const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 < 140; };

/** The line under the table: the whole text of a cell, or the sum of a range. */
function describe() {
  const cell = sheet.height && sheet.width ? sheet.cell(rowAt(view.row), view.column) : null;
  showRecord();
  $(".tbl-cell").hidden = !cell?.text || !view.touched || !record.hidden;
  if (cell) {
    $(".tbl-at").textContent = sheets[current].letters ? `${columnName(view.column)}${rowAt(view.row) + 1}` : titleOf(view.column);
    const text = cell.formula ? `=${cell.formula}\n${cell.text}` : cell.broken ? `${cell.broken}\n${cell.text}` : cell.text;
    const output = $(".tbl-cell output");
    if (output.textContent !== text) output.textContent = text;
  }
  const total = `${count(bodyRows())}${sheet.growing ? "+" : ""} row${bodyRows() === 1 ? "" : "s"}`;
  const range = pages() > 1 ? `${count(pageStart() - pinned() + 1)}–${count(pageEnd() - pinned())} of ` : "";
  $(".tbl-count").textContent = `${range}${total}, ${count(sheet.width)} column${sheet.width === 1 ? "" : "s"}${note ? ` · ${note}` : ""}`;
  const { row, fromRow, column, fromColumn } = view;
  const cells = (Math.abs(row - fromRow) + 1) * (Math.abs(column - fromColumn) + 1);
  let summary = "";
  if (cells > 1) {
    let sum = 0;
    let numbers = 0;
    let whole = true;
    if (cells <= 200_000) eachSelected((cell) => { if (cell === undefined) whole = false; else if (cell?.right && typeof cell.value === "number") { sum += cell.value; numbers++; } });
    const tidy = (number) => Number(number.toPrecision(12)).toLocaleString("en-US", { maximumFractionDigits: 6 });
    if (!whole && sheet.need) needSelected().then((loaded) => { if (loaded) draw(); }, () => {});
    summary = whole && numbers > 1 ? `Sum ${tidy(sum)} · Average ${tidy(sum / numbers)} · ${count(cells)} cells` : `${count(cells)} cells`;
  }
  $(".tbl-sum").textContent = summary;
}

/** Loads the selected cells that are not in the page yet. */
function needSelected() {
  const top = Math.min(view.row, view.fromRow);
  const rows = Array.from({ length: Math.abs(view.row - view.fromRow) + 1 }, (_, at) => rowAt(top + at));
  return sheet.need(rows, Math.min(view.column, view.fromColumn), Math.max(view.column, view.fromColumn));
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
  view.row = Math.max(Math.min(row, sheet.height - 1), Math.min(least, sheet.height - 1), 0);
  view.column = Math.max(Math.min(column, sheet.width - 1), 0);
  if (!extend) { view.fromRow = view.row; view.fromColumn = view.column; }
  reveal(view.row, view.column);
  draw();
}

document.addEventListener("keydown", (event) => {
  // VS Code can take the focus for a moment, as for the clipboard, and give it back to the page as a whole.
  if (event.target === document.body) scroller.focus({ preventScroll: true }); else if (event.target !== scroller) return;
  if (!sheet?.width) return;
  const main = event.metaKey || event.ctrlKey;
  if (editKey(event, main)) return;
  if (event.altKey) return;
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
  if (target.className === "tbl-add") { addRow(); return; }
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
    (view.fixed ??= new Set()).add(dragging.column);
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
viewport.addEventListener("dblclick", ({ target }) => {
  if (!target.dataset.w) return;
  const column = Number(target.dataset.w);
  if (sheet.widths) sheet.widths[column] = undefined;
  view.fixed?.delete(column);
  view.widths[column] = undefined;
  measure([column]);
  resize();
  draw();
});
// Cells are drawn anew after the first press, and then no `dblclick` comes.
viewport.addEventListener("mousedown", (event) => {
  if (event.detail !== 2 || event.button !== 0 || !document.elementFromPoint(event.clientX, event.clientY)?.dataset.c) return;
  event.preventDefault();
  dragging = null;
  if (writable) startEdit(); else expandCell();
});

document.addEventListener("copy", (event) => {
  if (!view?.touched || event.target.closest?.("input, output, dialog") || String(getSelection())) return;
  const quote = (text) => (/[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const single = view.row === view.fromRow && view.column === view.fromColumn;
  event.preventDefault();
  const rows = Math.abs(view.row - view.fromRow) + 1;
  if (rows * (Math.abs(view.column - view.fromColumn) + 1) > 5_000_000) { chrome.setStatus("Too much to copy: over 5 million cells"); return; }
  const collect = () => {
    const lines = [];
    let line = [];
    let whole = true;
    eachSelected((cell) => { if (cell === undefined) whole = false; line.push(single ? cell?.text ?? "" : quote(cell?.text ?? "")); }, () => { lines.push(line.join("\t")); line = []; });
    return whole || !sheet.need ? lines.join("\n") : null;
  };
  const text = collect();
  if (text !== null) { event.clipboardData.setData("text/plain", text); chrome.setStatus("Copied"); return; }
  // Not all of it is loaded; the clipboard gets the cells when they are there.
  needSelected()
    .then(() => { post({ type: "copy", text: collect() ?? "" }); chrome.setStatus("Copied"); }).catch(fail);
});

// MARK: - Editing (CSV and TSV)

let writable = false; // The table can be changed, and every change goes to the file at once.
let readOnly = ""; // Why it cannot.
let fileOf = null; // The whole file from its rows.
let editing = null; // The cell being typed in: { row, column, text }.
let done = []; // Changes that can be undone, and the undone ones.
let undone = [];
const field = $(".tbl-edit");

/** The keys that change a table. True when this was one. */
function editKey(event, main) {
  const { key } = event;
  // Alt with a letter types a character on a Mac only; elsewhere it is a shortcut.
  const letter = key.length === 1 && key !== " " && !main && (!event.altKey || navigator.platform.startsWith("Mac"));
  const clears = !main && !event.altKey && (key === "Delete" || key === "Backspace");
  const starts = key === "F2" || (key === "Enter" && !main && !event.altKey && !sheet.record);
  const clip = main && !event.altKey && !event.shiftKey && { KeyX: "cut", KeyV: "paste" }[event.code];
  if (!letter && !clears && !starts && !clip) {
    // Tab goes through the cells of a table that is being filled in, row after row.
    if (key !== "Tab" || !writable || !view.touched) return false;
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
    return true;
  }
  if (!writable) {
    if (key === "Enter") return false;
    if (clip !== "cut") chrome.setStatus(readOnly);
    return true;
  }
  if (!view.touched) go(Math.max(view.row, topRow()), view.column);
  if (letter) { startEdit(""); return true; } // The letter itself lands in the field, which has the focus by then.
  event.preventDefault();
  if (starts) startEdit();
  else if (clears) clearCells();
  else if (clip === "cut") cut();
  else post({ type: "paste" });
  return true;
}

function startEdit(text) {
  if (!writable || view.row < pinned() || view.row >= sheet.height) return;
  const { row, column } = view;
  const before = sheet.cell(rowAt(row), column).text;
  go(row, column);
  editing = { row, column, before };
  field.value = text ?? before;
  field.hidden = false;
  field.style.fontSize = `${13 * scale}px`;
  paint();
  field.focus({ preventScroll: true });
  field.setSelectionRange(field.value.length, field.value.length);
}
function placeEditor(left, top, least) {
  const height = rowHeight();
  const room = scroller.clientWidth - left - 8;
  ruler.font = `13px ${getComputedStyle(field).fontFamily}`;
  const text = Math.max(...field.value.split("\n").map((line) => ruler.measureText(line).width)) * 1.04 * scale + 26;
  const wide = Math.min(Math.max(width(editing.column) + 1, text), Math.max(Math.min(480, room), 80));
  Object.assign(field.style, { left: `${left - 1}px`, top: `${top - 1}px`, width: `${wide}px`, height: `${height}px`, lineHeight: `${Math.round(18 * scale)}px`, padding: `${Math.round(5 * scale)}px 9px` });
  field.style.height = `${Math.min(Math.max(field.scrollHeight, height + 1), 260)}px`;
  field.style.visibility = top < least - 2 || top > scroller.clientHeight ? "hidden" : "";
}
/** Ends typing in a cell; the text is kept unless `cancel`. */
function endEdit(cancel) {
  if (!editing) return;
  const { row, column, before } = editing;
  const text = field.value;
  editing = null;
  const focused = document.activeElement === field;
  field.hidden = true;
  if (focused) scroller.focus({ preventScroll: true });
  if (!cancel && text !== before) change({ changes: setCells(sheet.source, [{ row: rowAt(row), column, text }]), columns: [column], from: { row: rowAt(row), column } });
  draw();
}
field.addEventListener("input", () => draw());
field.addEventListener("blur", () => endEdit());
field.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const { key } = event;
  if (key === "Escape") event.stopPropagation();
  if (key === "Escape") { event.preventDefault(); endEdit(true); } else if (key === "Enter" && event.altKey) { event.preventDefault(); field.setRangeText("\n", field.selectionStart, field.selectionEnd, "end"); draw(); } else if (key === "Tab" || (key === "Enter" && !event.metaKey && !event.ctrlKey)) {
    event.preventDefault();
    const back = event.shiftKey ? -1 : 1;
    endEdit();
    if (key === "Tab") step(back); else go(Math.max(view.row + back, pinned()), view.column);
  }
});

/** The next cell of a row, on to the next row, and a new one after the last. */
function step(by) {
  const column = view.column + by;
  if (column >= 0 && column < sheet.width) go(view.row, column);
  else if (column < 0) { if (view.row > pinned()) go(view.row - 1, sheet.width - 1); } else if (view.row + 1 < sheet.height) go(view.row + 1, 0);
  else addRow();
}

const selectedRows = () => {
  const rows = [];
  for (let row = Math.max(Math.min(view.row, view.fromRow), pinned()); row <= Math.min(Math.max(view.row, view.fromRow), sheet.height - 1); row++) rows.push(row);
  return rows;
};
const selectedColumns = () => { const from = Math.min(view.column, view.fromColumn); return Array.from({ length: Math.abs(view.column - view.fromColumn) + 1 }, (_, at) => from + at); };

/** Asks for a table that can be changed, and ends typing in a cell. */
const ready = () => { if (!sheet) return false; if (!writable) { chrome.setStatus(readOnly); return false; } endEdit(); return true; };
function addRow() {
  if (ready()) addRows(sheet.height, sheet.height, 0);
}
function newRow(after) {
  if (!ready()) return;
  if (!sheet.height || !view.touched) { addRow(); return; }
  const at = Math.max(view.row, pinned() - after);
  addRows(rowAt(at) + after, at + after, view.column);
}
/** One empty row: at a place in the file, and at one in the table, which differ when it is sorted. */
function addRows(row, place, column) {
  change({ changes: insertRows(sheet.source, row, [Array(Math.max(sheet.width, 1)).fill("")]), added: { rows: [row], places: [place - pinned()] }, to: { row, column } });
}
function removeRows() {
  if (!ready() || !view.touched) return;
  const places = selectedRows();
  if (!places.length) return;
  const rows = places.map(rowAt);
  const next = places.at(-1) + 1 < sheet.height ? places[0] : Math.max(places[0] - 1, 0);
  change({ changes: deleteRows(sheet.source, rows), removed: { rows, places: places.map((place) => place - pinned()) }, place: next });
}
function clearCells() {
  const columns = selectedColumns();
  change({ changes: setCells(sheet.source, selectedRows().flatMap((row) => columns.map((column) => ({ row: rowAt(row), column, text: "" })))) });
}
function cut() {
  const columns = selectedColumns();
  const quote = (text) => (/[\t\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  const single = columns.length === 1 && view.row === view.fromRow;
  post({ type: "copy", text: selectedRows().map((row) => columns.map((column) => { const { text } = sheet.cell(rowAt(row), column); return single ? text : quote(text); }).join("\t")).join("\n") });
  clearCells();
}
function paste(text) {
  if (!text || !ready()) return;
  const rows = pasted(text, parse);
  const places = selectedRows();
  const columns = selectedColumns();
  const top = places[0] ?? sheet.height;
  const edits = [];
  const fresh = [];
  // One value fills everything selected; more go from the first selected cell on, into new rows if need be.
  if (rows.length === 1 && rows[0].length === 1) for (const row of places) for (const column of columns) edits.push({ row: rowAt(row), column, text: rows[0][0] });
  else rows.forEach((cells, i) => {
    if (top + i < sheet.height) cells.forEach((value, at) => edits.push({ row: rowAt(top + i), column: columns[0] + at, text: value }));
    else { const record = [...Array(columns[0]).fill(""), ...cells]; while (record.length < sheet.width) record.push(""); fresh.push(record); }
  });
  const { height } = sheet;
  const wide = Math.max(...rows.map((cells) => cells.length));
  change({
    changes: [...setCells(sheet.source, edits), ...(fresh.length ? insertRows(sheet.source, height, fresh) : [])],
    ...(fresh.length && { added: { rows: fresh.map((_, i) => height + i), places: fresh.map((_, i) => height + i - pinned()) } }),
    columns: Array.from({ length: wide }, (_, at) => columns[0] + at),
  });
}

const fileRow = () => (view.row < sheet.height ? rowAt(view.row) : 0);
/** Where a row of the file is in the table. */
const placeOf = (row) => (view.order && row >= pinned() ? view.order.indexOf(row) + pinned() : row);

/**
 * Makes a change, remembers how to take it back, and saves the file. `added` and `removed`:
 * rows of the file with their places in the table; `to`: the cell to go to, by row of the
 * file, or `place`, a row of the table; `columns`: those that may need more width.
 */
function change({ to, place, columns = [], from = { row: fileRow(), column: view.column }, ...edit }) {
  if (!edit.changes.length) return;
  const inverse = perform(edit, columns);
  if (to) go(placeOf(to.row), to.column);
  else if (place !== undefined) go(place, view.column);
  done.push({ edit: inverse, from, columns });
  if (done.length > 1000) done.shift();
  undone = [];
  showUndo();
  save();
}
function perform({ changes, added, removed }, columns) {
  const { source } = sheet;
  const { bytes, inverse } = splice(source.bytes, changes);
  // A sort or a search that still runs is about the table as it was.
  sorting++;
  finding = { ...finding, list: [], at: -1, run: finding.run + 1 };
  if (view.sorting) { view.sorting = null; chrome.setStatus(""); }
  const before = sheet.width;
  sheet = sheets[current] = sheetOf(bytes, source.delimiter);
  if (view.order && removed) view.order = orderWithout(view.order, removed.rows);
  if (view.order && added) { const list = added.rows.map((row, i) => [row, added.places[i]]).sort(([a], [b]) => a - b); view.order = orderWith(view.order, pinned(), list.map(([row]) => row), list.map(([, at]) => at)); }
  const fresh = Array.from({ length: Math.max(sheet.width - before, 0) }, (_, at) => before + at);
  resize();
  measure([...new Set([...columns, ...fresh])].filter((column) => column < sheet.width));
  resize();
  draw();
  return { changes: inverse, added: removed, removed: added };
}
/** Takes the last entry of one list back, and puts what it did on the other. */
function stepBack(other, list) {
  const last = list.pop();
  if (!last || !writable) return;
  const from = { row: fileRow(), column: view.column };
  const inverse = perform(last.edit, last.columns);
  go(placeOf(Math.min(last.edit.added?.rows[0] ?? last.from.row, Math.max(sheet.height - 1, 0))), Math.min(last.from.column, Math.max(sheet.width - 1, 0)));
  other.push({ edit: inverse, from, columns: last.columns });
  showUndo();
  save();
}
function showUndo() {
  $(".tbl-undo").hidden = !done.length && !undone.length;
  $('[data-run="undo"]').disabled = !done.length;
  $('[data-run="redo"]').disabled = !undone.length;
}

// One save at a time; changes made meanwhile go with the next one.
let unsaved = false;
let saves = 0;
let answered = null;
function save() {
  const busy = unsaved || answered;
  unsaved = true;
  if (!busy) queueMicrotask(saveNow);
}
async function saveNow() {
  while (unsaved) {
    unsaved = false;
    let problem;
    try {
      const data = fileOf(sheet.source.bytes);
      problem = await new Promise((resolve) => { answered = resolve; post({ type: "save", id: ++saves, data }); });
    } catch (error) { problem = error.message; }
    answered = null;
    if (problem === "changed") { unsaved = false; chrome.setStatus("Changed by another program"); return; }
    if (problem) { chrome.setStatus(`Not saved. ${problem}`, { hold: true }); if (!unsaved) return; } else if (!unsaved) chrome.setStatus("Saved");
  }
}

// The same menu as on a table in a Markdown document.
const menu = $(".mdp-menu");
viewport.addEventListener("contextmenu", (event) => {
  const { r, c, n } = event.target.dataset;
  if (!writable || (r ?? n) === undefined) return;
  event.preventDefault();
  endEdit();
  const row = Number(r ?? n);
  const inside = row >= Math.min(view.row, view.fromRow) && row <= Math.max(view.row, view.fromRow) && (n !== undefined || selectedColumns().includes(Number(c)));
  if (!inside || !view.touched) go(row, Number(c ?? 0));
  const many = selectedRows().length;
  const items = [["Edit Cell", "Enter", () => startEdit()], null, ["Insert Row Above", "rowAbove"], ["Insert Row Below", "rowBelow"], null,
    ["Cut", "ctrl+x", cut], ["Paste", "ctrl+v", () => post({ type: "paste" })], null, [many > 1 ? `Delete ${count(many)} Rows` : "Delete Row", "deleteRow"]];
  menu.replaceChildren(...items.map((item) => {
    if (!item) return document.createElement("hr");
    const [title, key, act] = item;
    const element = Object.assign(document.createElement("button"), { role: "menuitem" });
    const binding = act ? key : chrome.keyOf(key);
    element.append(title, Object.assign(document.createElement("kbd"), { textContent: binding.includes("+") ? keyLabel(act && navigator.platform.startsWith("Mac") ? binding.replace("ctrl", "cmd") : binding) : binding }));
    element.addEventListener("mousedown", (press) => press.preventDefault());
    element.addEventListener("click", () => { menu.hidden = true; if (act) act(); else chrome.run(key); });
    return element;
  }));
  menu.hidden = false;
  menu.style.left = `${Math.min(event.clientX, innerWidth - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, innerHeight - menu.offsetHeight - 8)}px`;
});
document.addEventListener("pointerdown", (event) => { if (!event.target.closest(".mdp-menu")) menu.hidden = true; }, true);
document.addEventListener("keydown", () => { menu.hidden = true; }, true);
window.addEventListener("blur", () => { menu.hidden = true; });

// MARK: - A record as a tree (JSONL)

const record = $(".tbl-record");
const tree = createTree(record, { copy: (text) => { post({ type: "copy", text }); chrome.setStatus("Copied"); }, leave: () => scroller.focus({ preventScroll: true }), close: () => setRecord(false) });
let shownRecord = null;
function setRecord(open) {
  record.hidden = !open;
  $('[data-run="toggleRecord"]').setAttribute("aria-pressed", String(open));
  shownRecord = null;
  if (!open) scroller.focus({ preventScroll: true });
  draw();
}
function showRecord() {
  if (!sheet.record || record.hidden || !sheet.height) return;
  const row = rowAt(view.row);
  if (shownRecord === row) return;
  shownRecord = row;
  const found = sheet.record(row);
  if (!found) { shownRecord = null; return; } // Shown when its rows are loaded.
  const { value, broken, problem } = found;
  tree.show(`Record ${count(row + 1)}`, value, broken === undefined ? null : { problem, text: broken }, titleOf(view.column));
}

function expandCell() {
  if (!view) return;
  view.touched = true;
  if (sheet.record) {
    if (record.hidden) setRecord(true);
    const loaded = sheet.record(rowAt(view.row)) ? null : needSelected();
    requestAnimationFrame(async () => { await loaded; showRecord(); tree.focus(titleOf(view.column)); });
    return;
  }
  document.documentElement.classList.toggle("tbl-expanded");
  draw();
}
function fitColumns() {
  sheet.widths = undefined;
  view.widths = [];
  view.fixed = undefined;
  measure();
  resize();
  draw();
}
function markHeader() {
  $('[data-run="headerOn"]').setAttribute("aria-checked", String(view.header));
  $('[data-run="headerOff"]').setAttribute("aria-checked", String(!view.header));
}
function toggleHeader() {
  if (!sheet || sheet.titles) return;
  view.header = !view.header;
  markHeader();
  view.sort = view.order = view.sorting = null;
  sorting++;
  sheet.order?.(null);
  chrome.setStatus("");
  resize();
  measure();
  resize();
  go(Math.max(view.row, 0), view.column);
}

// MARK: - Sorting

let sorting = 0;
async function sortBy(column, down) {
  if (!sheet?.width) return;
  const run = ++sorting;
  // A second click while a long sort runs counts from the order that is coming.
  const last = view.sorting ?? view.sort;
  const same = last?.column === column;
  if (down === undefined && same && last.down) { view.sort = view.order = view.sorting = null; sheet.order?.(null); chrome.setStatus(""); draw(); return; }
  const next = { column, down: down ?? same };
  const [sorted, its] = [sheet, view];
  view.sorting = next;
  const alive = pauses(() => run === sorting && its === view);
  if (sorted.height > 200_000) chrome.setStatus("Sorting…", { hold: true });
  const options = { ...next, start: pinned() };
  let order;
  try { order = await (sorted.order ? sorted.order(options) : orderOf(sorted, options, alive)); } catch (error) {
    if (run === sorting) { its.sorting = null; chrome.setStatus(error.message); }
    return;
  }
  if (!order || run !== sorting) return;
  Object.assign(its, { sort: next, sorting: null, order, column, fromColumn: column });
  chrome.setStatus("");
  if (its !== view) return;
  turnTo(0);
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
  const its = view;
  chrome.setCount(0, null);
  const options = { query: query.toLowerCase(), start: view.header ? 1 : 0 };
  const progress = (total) => { if (finding.run === run) chrome.setCount(0, total || null); };
  let list;
  try { list = await (sheet.matches ? sheet.matches(options, progress) : matchesIn(sheet, options, pauses(() => finding.run === run), progress)); } catch (error) {
    if (finding.run === run) { chrome.setCount(0, 0); chrome.setStatus(error.message); }
    return;
  }
  if (!list || finding.run !== run || its !== view) return;
  const found = Array.from({ length: list.length / 2 }, (_, at) => [list[at * 2], list[at * 2 + 1]]);
  // In a sorted table the matches go by the order on screen.
  if (view.order) {
    const places = new Uint32Array(sheet.height);
    view.order.forEach((row, at) => { places[row] = at + pinned(); });
    for (const match of found) match[2] = match[0] < pinned() ? match[0] : places[match[0]];
    found.sort((a, b) => a[2] - b[2] || a[1] - b[1]);
  } else for (const match of found) match[2] = match[0];
  finding.list = found;
  const from = topRow();
  finding.at = Math.max(finding.list.findIndex(([, , row]) => row >= from), finding.list.length ? 0 : -1);
  showMatch();
}
function showMatch() {
  chrome.setCount(finding.at + 1, finding.list.length, finding.list.length >= MOST_MATCHES);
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

// Requests to the worker that reads a large file, by number.
const asked = new Map();
let asks = 0;
function ask(method, args, progress) {
  const id = ++asks;
  post({ type: "ask", id, method, args });
  return new Promise((resolve, reject) => { asked.set(id, { resolve, reject, progress }); });
}
/** Messages of that worker. A file is open when its first rows are known; then it grows. */
let opening = null;
async function onReader(message) {
  if (message.type === "progress") asked.get(message.id)?.progress?.(message.count);
  else if (message.type === "answer") {
    const waiting = asked.get(message.id);
    asked.delete(message.id);
    if (message.problem) waiting?.reject(new Error(message.problem)); else waiting?.resolve(message.result);
  } else if (message.type === "grown" && opening) opening.sheet.then((grown) => {
    const { width } = grown;
    grown.grow(message);
    if (grown !== sheet) return;
    if (sheet.width > width) measure(Array.from({ length: sheet.width - width }, (_, at) => width + at));
    resize();
    draw();
  }, () => {});
}

async function readBook({ data, name, opened }) {
  if (opened && /\.parquet$/i.test(name)) return readParquet({ byteLength: opened.size, slice: async (start, end = opened.size) => { const bytes = await ask("read", [start, end]); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } });
  if (opened) {
    const remote = remoteSheet(opened, ask);
    if (remote.height) await remote.need([0]);
    return { note: opened.note, sheets: [remote] };
  }
  const bytes = new Uint8Array(data);
  if (/\.parquet$/i.test(name)) return readParquet({ byteLength: bytes.length, slice: (start, end) => bytes.slice(start, end).buffer });
  if (/\.xls[xm]$/i.test(name)) return readXLSX(bytes);
  return /\.(jsonl|ndjson)$/i.test(name) ? readJSONL(bytes) : readCSV(bytes, name);
}

async function onMessage(message) {
  const { type } = message;
  if (type === "failed") { fail(new Error(message.message)); document.documentElement.dataset.ready = "true"; return; }
  if (type === "saved") { answered?.(message.problem); return; }
  if (type === "pasted") { paste(message.text); return; }
  if (type !== "init" && type !== "file") { onReader(message); return; }
  // Answers to what was asked of the file before are not coming.
  for (const { resolve } of asked.values()) resolve(null);
  asked.clear();
  const reading = readBook(message);
  const its = opening = { sheet: reading.then((book) => book.sheets[0]) };
  let book;
  try { book = await reading; } catch (error) {
    // A file being written by another program is broken for a moment; the shown one stays.
    if (type === "init" || !sheets.length) fail(error);
    return;
  }
  if (its !== opening) return;
  $(".tbl").hidden = false;
  $(".mdp-message").hidden = true;
  endEdit(true);
  done = [];
  undone = [];
  showUndo();
  writable = Boolean(message.writable && book.fileOf);
  fileOf = book.fileOf;
  readOnly = message.opened && !/\.parquet$/i.test(message.name) ? "Files over 10 MB are read-only" : "Read-only";
  // The same sheet, place and order as before the change.
  const old = type === "file" ? sheets[current] && { name: sheets[current].name, view } : null;
  sheets = book.sheets;
  note = book.note ?? "";
  view = null;
  shownRecord = null;
  const again = old ? sheets.findIndex((entry) => entry.name === old.name) : -1;
  const sort = old?.view?.sort;
  if (again >= 0) Object.assign(old.view, { sort: null, order: null, sorting: null });
  if (old?.view) old.view.sized = undefined;
  showSheet(again >= 0 ? again : Math.min(type === "init" ? saved.sheet ?? 0 : 0, sheets.length - 1), again >= 0 ? old.view : undefined);
  if (view.row >= sheet.height || view.column >= sheet.width) go(view.row, view.column);
  if (sort) sortBy(sort.column, sort.down);
  if (type === "init" && document.hasFocus()) scroller.focus({ preventScroll: true });
}
post({ type: "ready" });
