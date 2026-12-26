// Parquet to one table. The rows are read a group at a time, as they come into view.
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
  const groupAt = (row) => { let low = 0; let high = groups.length - 1; while (low < high) { const middle = (low + high) >> 1; if (row < groups[middle].end) high = middle; else low = middle + 1; } return groups[low]; };
  const load = (group) => (group.loading ??= new Promise((resolve, reject) => {
    parquetRead({ file, metadata, compressors, rowStart: group.start, rowEnd: group.end, onComplete: resolve }).catch(reject);
  }).then((rows) => { group.rows = rows; }));
  return {
    note: `${metadata.row_groups.length} row group${metadata.row_groups.length === 1 ? "" : "s"}`,
    sheets: [{
      name: "", width: columns.length, height, titles: columns.map(({ name }) => name), types,
      cell: (row, column) => { const group = groupAt(row); return group.rows ? cellOf(group.rows[row - group.start][column]) : undefined; },
      /** Reads what rows `from` to `to` need; true when something was missing. */
      need: async (from, to) => {
        const missing = groups.filter((group) => group.end > from && group.start < to && !group.rows);
        await Promise.all(missing.map(load));
        return missing.length > 0;
      },
    }],
  };
}
