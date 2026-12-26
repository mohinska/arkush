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

function parseLine(line) {
  try { return { value: JSON.parse(line) }; } catch (error) { return { broken: line, problem: error.message }; }
}

export function readJSONL(file) {
  const { bytes, encoding } = toUTF8(file);
  const starts = new Offsets();
  for (let at = 0; at < bytes.length;) {
    let end = bytes.indexOf(10, at);
    if (end < 0) end = bytes.length;
    let first = at;
    while (first < end && (bytes[first] === 32 || bytes[first] === 9 || bytes[first] === 13)) first++;
    if (first < end) starts.push(at);
    at = end + 1;
  }
  const lines = records(bytes, starts, (text) => text.split("\n").filter((line) => line.trim()).map(parseLine));

  // The keys of the first records and of some all through the file, in the order they appear.
  const keys = new Map();
  const step = Math.max(Math.floor(lines.length / 1000), 1);
  let plain = 0;
  const look = (row) => {
    const { value, broken } = lines.get(row);
    if (isRecord(value)) for (const key of Object.keys(value)) { if (!keys.has(key) && keys.size < 500) keys.set(key, keys.size); } else if (broken === undefined) plain++;
  };
  for (let row = 0; row < Math.min(lines.length, 1000); row++) look(row);
  for (let row = 1000; row < lines.length; row += step) look(row);
  const titles = [...keys.keys()];
  // Lines that are not records, or not JSON, need a column of their own.
  const single = plain > 0 || !titles.length;
  if (single) titles.unshift("value");
  const shift = single ? 1 : 0;

  const cellIn = ({ value, broken, problem }, column) => {
    if (broken !== undefined) return column === 0 ? { text: broken, value: broken, broken: problem } : NONE;
    if (!isRecord(value)) return column === 0 ? cellOf(value) : NONE;
    if (column < shift) return NONE;
    const key = titles[column];
    return Object.hasOwn(value, key) ? cellOf(value[key]) : NONE;
  };
  /** Text of the values whose keys have no column, so that find reaches them too. */
  const others = ({ value }) => {
    if (!isRecord(value)) return "";
    let text = "";
    for (const key of Object.keys(value)) if (!keys.has(key)) text += `${cellOf(value[key]).text}\n`;
    return text;
  };

  return {
    note: encoding === "UTF-8" ? "" : encoding,
    sheets: [{
      name: "", width: lines.length ? titles.length : 0, height: lines.length, titles, base: 1,
      cell: (row, column) => cellIn(lines.get(row), column),
      record: (row) => lines.get(row),
      * scan({ query }) {
        // Python writes other alphabets as \u0456, so those are looked for in the values.
        const simple = query && /^[ -~]*$/.test(query) && !/["\\/]/.test(query);
        const worth = query ? (text) => text.toLowerCase().includes(query) || (!simple && text.includes("\\")) : null;
        for (const { from, list, to } of lines.pieces(worth)) {
          yield { from, to, cell: list && ((row, column) => cellIn(list[row - from], column)), others: list && ((row) => others(list[row - from])) };
        }
      },
    }],
  };
}
