// CSV and TSV to rows of text (RFC 4180, with the looseness of real files).
import { join, Offsets, records, toUTF8 } from "./lines.js";

/** The delimiter that splits the first lines most evenly. */
export function delimiterOf(text) {
  let best = ",";
  let score = 0;
  for (const delimiter of [",", ";", "\t", "|"]) {
    const counts = parse(text.slice(0, 20000), delimiter, 20).map((row) => row.length);
    if (counts.length > 1 && text.length > 20000) counts.pop();
    const width = counts[0] ?? 1;
    const even = counts.filter((count) => count === width).length / (counts.length || 1);
    const value = width > 1 ? even * Math.min(width, 20) : 0;
    if (value > score) { best = delimiter; score = value; }
  }
  return best;
}

export function parse(text, delimiter, limit = Infinity) {
  const rows = [];
  let row = [];
  let i = 0;
  const { length } = text;
  while (i <= length && rows.length < limit) {
    let value;
    const quoted = text[i] === '"';
    if (quoted) {
      value = "";
      for (;;) {
        const end = text.indexOf('"', i + 1);
        if (end < 0) { value += text.slice(i + 1); i = length; break; }
        value += text.slice(i + 1, end);
        i = end + 1;
        if (text[i] !== '"') break;
        value += '"';
      }
      // Anything between the closing quote and the delimiter still belongs to the cell.
      const start = i;
      while (i < length && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
      value += text.slice(start, i);
    } else {
      const start = i;
      while (i < length && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
      value = text.slice(start, i);
    }
    row.push(value);
    if (text[i] === delimiter && i < length) { i++; continue; }
    if (row.length > 1 || row[0] !== "" || quoted) rows.push(row);
    row = [];
    if (i >= length) break;
    i += text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1;
    if (i === length) break;
  }
  return rows;
}

const NUMBER = /^[-+]?(?:\d+|\d{1,3}(?:[ ,\u00a0]\d{3})+)?(?:\.\d+)?(?:e[-+]?\d+)?\s*%?$/i;
export const isNumber = (text) => /\d/.test(text) && NUMBER.test(text.trim());
export const toNumber = (text) => Number(text.trim().replace(/[ ,\u00a0%]/g, ""));

/** Whether the first row names the columns: all text, over a column that has other things. */
export function hasHeader(rows) {
  const [first, ...rest] = rows;
  if (!first || !rest.length) return false;
  if (first.some((cell) => !cell.trim() || isNumber(cell)) || new Set(first).size !== first.length) return false;
  return true;
}

/** Where every row starts, and how many cells the widest one has. The same rules as `parse`, on bytes. */
export function indexRows(bytes, delimiter) {
  const starts = new Offsets();
  const mark = delimiter.charCodeAt(0);
  const { length } = bytes;
  let widest = 0;
  let i = 0;
  while (i < length) {
    if (bytes[i] === 10 || bytes[i] === 13) { i++; continue; }
    starts.push(i);
    let cells = 1;
    for (;;) {
      if (bytes[i] === 34) {
        i++;
        while (i < length) { if (bytes[i] !== 34) i++; else if (bytes[i + 1] === 34) i += 2; else { i++; break; } }
      }
      let byte;
      while (i < length && (byte = bytes[i]) !== mark && byte !== 10 && byte !== 13) i++;
      if (i < length && bytes[i] === mark) { cells++; i++; } else break;
    }
    if (cells > widest) widest = cells;
  }
  return { starts, widest };
}

export const cellOf = (text = "") => (isNumber(text) ? { text, value: toNumber(text), right: true } : { text, value: text });

/** From the start of a file: its delimiter, and how many bytes come before the first row. */
export function lookAt(head, name) {
  // Excel writes the delimiter in a first line of its own.
  const told = /^sep=([ -~\t])\r?\n/i.exec(head);
  const skip = told ? told[0].length : 0;
  return { skip, delimiter: told?.[1] ?? (/\.(tsv|tab)$/i.test(name) ? "\t" : delimiterOf(head.slice(skip))) };
}
export const delimiterNote = (delimiter, name) => ({ "\t": /\.csv$/i.test(name) ? "tab separated" : "", ";": "semicolons", "|": "bars" })[delimiter] ?? "";

/** The cells of parsed rows, for a scan. */
export const cellsOf = (list, from) => (row, column) => cellOf(list[row - from]?.[column]);
/** Whether a piece of a file can have the text in it. Quotes are doubled there, so a query with one is looked for in every cell. */
export const canHave = (query) => (query && !query.includes('"') ? (text) => text.toLowerCase().includes(query) : null);

export function readCSV(file, name) {
  const { bytes, encoding, encode } = toUTF8(file);
  const { skip, delimiter } = lookAt(new TextDecoder().decode(bytes.subarray(0, 40_000)), name);
  const lead = bytes.slice(0, skip);
  return {
    note: [encoding === "UTF-8" ? "" : encoding, delimiterNote(delimiter, name)].filter(Boolean).join(", "),
    sheets: [sheetOf(bytes.subarray(skip), delimiter)],
    /** The whole file with other rows, in the encoding it came in. */
    fileOf: (rows) => encode(join(lead, rows)),
  };
}

/** The table of some rows in UTF-8. `source` is what an edit starts from. */
export function sheetOf(bytes, delimiter) {
  const { starts, widest } = indexRows(bytes, delimiter);
  const rows = records(bytes, starts, (text) => parse(text, delimiter));
  const first = Array.from({ length: Math.min(rows.length, 50) }, (_, row) => rows.get(row));
  return {
    name: "", width: widest, height: rows.length, header: hasHeader(first), source: { bytes, starts, delimiter },
    cell: (row, column) => cellOf(rows.get(row)[column]),
    * scan({ query }) {
      for (const { from, list, to } of rows.pieces(canHave(query))) yield { from, to, cell: list && cellsOf(list, from) };
    },
  };
}
