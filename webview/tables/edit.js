// Changes to a CSV file as replacements of bytes. Only what is edited is written anew: the
// quotes, line ends, blank lines and encoding of everything else stay as they were.
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Where the cells of one record are in its text, and where the record ends. The same rules as `parse`. */
export function cellsAt(text, delimiter) {
  const cells = [];
  let open = false;
  let i = 0;
  for (;;) {
    const start = i;
    if (text[i] === '"') {
      open = true;
      for (i++; i < text.length;) {
        if (text[i] !== '"') i++;
        else if (text[i + 1] === '"') i += 2;
        else { i++; open = false; break; }
      }
    }
    while (i < text.length && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
    cells.push([start, i]);
    if (text[i] !== delimiter || i >= text.length) return { cells, end: i, open };
    i++;
  }
}

const written = (value, delimiter, quoted) => (quoted || value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
/** A record as text. One that is empty would be a blank line, which is no record. */
const recordOf = (parts, delimiter) => parts.join(delimiter) || '""';

const startOf = ({ bytes, starts }, row) => (row < starts.length ? starts.data[row] : bytes.length);
const textOf = (source, row) => decoder.decode(source.bytes.subarray(startOf(source, row), startOf(source, row + 1)));

/** `source`: the bytes, where the rows start, and the delimiter. `edits`: `{ row, column, text }` by row of the file. */
export function setCells(source, edits) {
  const { delimiter } = source;
  const rows = new Map();
  for (const edit of edits) { if (!rows.has(edit.row)) rows.set(edit.row, []); rows.get(edit.row).push(edit); }
  const changes = [];
  for (const [row, list] of [...rows].sort(([a], [b]) => a - b)) {
    const text = textOf(source, row);
    const { cells, end } = cellsAt(text, delimiter);
    const parts = cells.map(([from, to]) => text.slice(from, to));
    for (const { column, text: value } of list) {
      if (column >= parts.length && !value) continue;
      while (parts.length <= column) parts.push("");
      parts[column] = written(value, delimiter, value && parts[column].startsWith('"') && !(parts.length === 1 && parts[0] === '""'));
    }
    const before = text.slice(0, end);
    const after = recordOf(parts, delimiter);
    if (after !== before) changes.push({ at: startOf(source, row), remove: encoder.encode(before).length, insert: encoder.encode(after) });
  }
  return changes;
}

/** New records before `row`, or after the last one. Each is a list of texts. */
export function insertRows(source, row, records) {
  const { bytes, starts, delimiter } = source;
  const lines = records.map((record) => recordOf(record.map((value) => written(value, delimiter)), delimiter));
  let eol = "\n";
  if (starts.length) { const first = textOf(source, 0); eol = /^(?:\r\n|\n|\r)/.exec(first.slice(cellsAt(first, delimiter).end))?.[0] ?? eol; }
  const at = startOf(source, row);
  const last = bytes[bytes.length - 1];
  let text = lines.map((line) => line + eol).join("");
  // A file whose last line has no end keeps it that way.
  if (at === bytes.length && starts.length) {
    const open = cellsAt(textOf(source, starts.length - 1), delimiter).open;
    if (open) text = `"${eol}${lines.join(eol)}`;
    else if (last !== 10 && last !== 13) text = eol + lines.join(eol);
  }
  return [{ at, remove: 0, insert: encoder.encode(text) }];
}

export const deleteRows = (source, rows) => [...rows].sort((a, b) => a - b)
  .map((row) => ({ at: startOf(source, row), remove: startOf(source, row + 1) - startOf(source, row), insert: new Uint8Array() }));

/** The bytes after some changes, which go from the start to the end, and the changes that take them back. */
export function splice(bytes, changes) {
  const result = new Uint8Array(bytes.length + changes.reduce((sum, { remove, insert }) => sum + insert.length - remove, 0));
  const inverse = [];
  let from = 0;
  let to = 0;
  for (const { at, remove, insert } of changes) {
    result.set(bytes.subarray(from, at), to);
    to += at - from;
    result.set(insert, to);
    inverse.push({ at: to, remove: insert.length, insert: bytes.slice(at, at + remove) });
    from = at + remove;
    to += insert.length;
  }
  result.set(bytes.subarray(from), to);
  return { bytes: result, inverse };
}

/** The order of a sorted table after rows of the file came or went. `rows`: their numbers, ascending; `places`: where new ones go in the order. */
export function orderWith(order, start, rows, places) {
  const length = start + order.length + rows.length;
  const moved = new Uint32Array(length);
  for (let row = 0, next = 0, old = 0; row < length; row++) if (rows[next] === row) next++; else moved[old++] = row;
  const list = Array.from(order, (row) => moved[row]);
  places.map((place, i) => [place, rows[i]]).sort(([a], [b]) => a - b).forEach(([place, row]) => list.splice(Math.min(place, list.length), 0, row));
  return Uint32Array.from(list);
}
export function orderWithout(order, rows) {
  const gone = new Set(rows);
  const sorted = [...rows].sort((a, b) => a - b);
  const before = (row) => { let low = 0; let high = sorted.length; while (low < high) { const middle = (low + high) >> 1; if (sorted[middle] < row) low = middle + 1; else high = middle; } return low; };
  return Uint32Array.from(Array.from(order).filter((row) => !gone.has(row)), (row) => row - before(row));
}

/** What is on the clipboard, as rows of texts: spreadsheets write tabs between cells and quotes around line breaks. */
export function pasted(text, parse) {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return /(?:^|[\t\n])"/.test(clean) ? parse(clean, "\t") : clean.split("\n").map((line) => line.split("\t"));
}
