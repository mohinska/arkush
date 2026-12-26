// Parquet to one table. A file is made of groups of rows, and a group of columns; each such
// piece is unpacked when it comes into view, so a wide or long file costs what is looked at.
import { parquetMetadataAsync, parquetRead, parquetSchema } from "hyparquet";
import { compressors } from "hyparquet-compressors";

const pad = (number) => String(number).padStart(2, "0");
function toText(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const day = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
    const time = value.toISOString().slice(11, 23).replace(/\.000$/, "");
    return time === "00:00:00" ? day : `${day} ${time}`;
  }
  if (value instanceof Uint8Array) return `${value.length} bytes`;
  if (typeof value === "object") return JSON.stringify(value, (_, inner) => (typeof inner === "bigint" ? Number(inner) : inner instanceof Uint8Array ? `${inner.length} bytes` : inner));
  return String(value);
}
const cellOf = (value) => ({
  text: toText(value), value: typeof value === "bigint" ? Number(value) : value instanceof Date ? value.getTime() : typeof value === "object" && value ? toText(value) : value ?? "",
  right: typeof value === "number" || typeof value === "bigint", center: typeof value === "boolean", missing: value === null || value === undefined,
});

// Unpacked cells that are kept, about: ten columns of ten million rows.
const MOST_CELLS = 100_000_000;

/** Rows of one value to a list of values: numbers and dates without empty ones become plain numbers. */
function compact(rows) {
  const { length } = rows;
  const first = rows[0]?.[0];
  const dates = first instanceof Date;
  if (dates || typeof first === "number" || typeof first === "bigint") {
    const numbers = new Float64Array(length);
    let i = 0;
    for (; i < length; i++) {
      const value = rows[i][0];
      if (dates ? !(value instanceof Date) : typeof value !== typeof first || (typeof value === "bigint" && !Number.isSafeInteger(Number(value)))) break;
      numbers[i] = Number(value);
    }
    if (i === length) return { length, at: dates ? (row) => new Date(numbers[row]) : (row) => numbers[row] };
  }
  const values = rows.map(([value]) => value);
  return { length, at: (row) => values[row] };
}

export async function readParquet(bytes) {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const file = { byteLength: buffer.byteLength, slice: (start, end) => buffer.slice(start, end) };
  let metadata;
  try { metadata = await parquetMetadataAsync(file); } catch (error) { throw new Error(`This Parquet file could not be read: ${error.message}`); }
  const columns = parquetSchema(metadata).children.map(({ element }) => element);
  const types = columns.map((element) => (element.logical_type?.type ?? element.converted_type ?? element.type ?? (element.num_children ? "struct" : "")).toString().toLowerCase());
  const groups = [];
  let height = 0;
  for (const group of metadata.row_groups) { const rows = Number(group.num_rows); groups.push({ start: height, end: height + rows, rows: null }); height += rows; }
  const indexAt = (row) => { let low = 0; let high = groups.length - 1; while (low < high) { const middle = (low + high) >> 1; if (row < groups[middle].end) high = middle; else low = middle + 1; } return low; };

  /** One column of one group, as compact as its values allow. */
  const read = ({ start, end }, column) => new Promise((resolve, reject) => {
    parquetRead({ file, metadata, compressors, columns: [columns[column].name], rowStart: start, rowEnd: end, onComplete: (rows) => resolve(compact(rows)) }).catch(reject);
  });
  const pieces = new Map(); // The pieces unpacked, the one used last at the end.
  const loading = new Map();
  const keyOf = (group, column) => group * columns.length + column;
  let held = 0;
  const load = (group, column) => {
    const key = keyOf(group, column);
    if (!loading.has(key)) {
      loading.set(key, read(groups[group], column).then((piece) => { pieces.set(key, piece); held += piece.length; }).finally(() => loading.delete(key)));
    }
    return loading.get(key);
  };

  return {
    note: `${groups.length} row group${groups.length === 1 ? "" : "s"}`,
    sheets: [{
      name: "", width: columns.length, height, titles: columns.map(({ name }) => name), types,
      cell: (row, column) => {
        const group = indexAt(row);
        const piece = pieces.get(keyOf(group, column));
        return piece && cellOf(piece.at(row - groups[group].start));
      },
      /** Unpacks what these rows and columns need; true when something was missing. */
      need: async (rows, from, to) => {
        const wanted = new Set();
        for (const row of rows) { const group = indexAt(row); for (let column = from; column <= to; column++) wanted.add(keyOf(group, column)); }
        const missing = [...wanted].filter((key) => !pieces.has(key));
        for (const key of wanted) if (pieces.has(key)) { const piece = pieces.get(key); pieces.delete(key); pieces.set(key, piece); }
        await Promise.all(missing.map((key) => load(Math.floor(key / columns.length), key % columns.length)));
        for (const [key, piece] of pieces) {
          if (held <= MOST_CELLS) break;
          if (!wanted.has(key)) { pieces.delete(key); held -= piece.length; }
        }
        return missing.length > 0;
      },
      /** Every row, a group at a time; sorting asks for one column only. */
      async * scan({ column }) {
        for (const [index, group] of groups.entries()) {
          const list = [];
          for (const at of column === undefined ? columns.keys() : [column]) list[at] = pieces.get(keyOf(index, at)) ?? await read(group, at);
          yield { from: group.start, to: group.end, cell: (row, at) => cellOf(list[at].at(row - group.start)) };
        }
      },
    }],
  };
}
