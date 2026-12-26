// JSONL: one JSON record per line, its top-level keys as the columns.
import { Offsets, records, toUTF8 } from "./lines.js";

const NONE = Object.freeze({ text: "", value: "", absent: true });

export function cellOf(value) {
  if (value === undefined) return NONE;
  if (value === null) return { text: "null", value: "", missing: true };
  if (typeof value === "object") { const text = JSON.stringify(value); return { text, value: text, nested: true }; }
  return { text: String(value), value, right: typeof value === "number", center: typeof value === "boolean" };
}

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export function parseLine(line) {
  try { return { value: JSON.parse(line) }; } catch (error) { return { broken: line, problem: error.message }; }
}
export const isEmptyLine = (line) => !line.trim();

/** Where every line with something in it starts. */
export function indexLines(bytes) {
  const starts = new Offsets();
  for (let at = 0; at < bytes.length;) {
    let end = bytes.indexOf(10, at);
    if (end < 0) end = bytes.length;
    let first = at;
    while (first < end && (bytes[first] === 32 || bytes[first] === 9 || bytes[first] === 13)) first++;
    if (first < end) starts.push(at);
    at = end + 1;
  }
  return starts;
}

/**
 * The columns: the keys of the records looked at, in the order they appear. Lines that are
 * not records, or not JSON, need one of their own, number `value`. `settle` puts it first;
 * what shows up later goes to the end, so that the columns on screen stay where they are.
 */
export function createColumns() {
  const titles = [];
  const known = new Set();
  let plain = false;
  const columns = {
    titles, known, value: -1,
    look({ value, broken }) {
      if (isRecord(value)) { for (const key of Object.keys(value)) if (!known.has(key) && known.size < 500) { known.add(key); titles.push(key); } } else if (broken === undefined) plain = true;
      if (plain && columns.settled && columns.value < 0) columns.value = titles.push("value") - 1;
    },
    settle() {
      columns.settled = true;
      if (plain || !titles.length) { titles.unshift("value"); columns.value = 0; }
    },
  };
  return columns;
}

export function cellIn({ titles, value: own }, { value, broken, problem }, column) {
  if (broken !== undefined) return column === Math.max(own, 0) ? { text: broken, value: broken, broken: problem } : NONE;
  if (!isRecord(value)) return column === own ? cellOf(value) : NONE;
  if (column === own) return NONE;
  const key = titles[column];
  return Object.hasOwn(value, key) ? cellOf(value[key]) : NONE;
}

/** Text of the values whose keys have no column, so that find reaches them too. */
function othersIn({ known }, { value }) {
  if (!isRecord(value)) return "";
  let text = "";
  for (const key of Object.keys(value)) if (!known.has(key)) text += `${cellOf(value[key]).text}\n`;
  return text;
}

/** Whether a piece of a file can have the text in it. Python writes other alphabets as \u0456, so those are looked for in the values. */
export function canHave(query) {
  if (!query) return null;
  const simple = /^[ -~]*$/.test(query) && !/["\\/]/.test(query);
  return (text) => text.toLowerCase().includes(query) || (!simple && text.includes("\\"));
}
/** The cells of parsed lines, for a scan. */
export const cellsOf = (columns, list, from) => ({ cell: (row, column) => cellIn(columns, list[row - from], column), others: (row) => othersIn(columns, list[row - from]) });
export const parseLines = (text) => text.split("\n").filter((line) => !isEmptyLine(line)).map(parseLine);

export function readJSONL(file) {
  const { bytes, encoding } = toUTF8(file);
  const lines = records(bytes, indexLines(bytes), parseLines);
  // The keys of the first records and of some all through the file.
  const columns = createColumns();
  const step = Math.max(Math.floor(lines.length / 1000), 1);
  for (let row = 0; row < Math.min(lines.length, 1000); row++) columns.look(lines.get(row));
  for (let row = 1000; row < lines.length; row += step) columns.look(lines.get(row));
  columns.settle();
  const { titles } = columns;

  return {
    note: encoding === "UTF-8" ? "" : encoding,
    sheets: [{
      name: "", width: lines.length ? titles.length : 0, height: lines.length, titles, base: 1,
      cell: (row, column) => cellIn(columns, lines.get(row), column),
      record: (row) => lines.get(row),
      * scan({ query }) {
        for (const { from, list, to } of lines.pieces(canHave(query))) yield list ? { from, to, ...cellsOf(columns, list, from) } : { from, to, cell: null };
      },
    }],
  };
}
