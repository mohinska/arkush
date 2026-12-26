// A CSV or JSONL file too large to load whole. A worker of the extension (src/reader.js)
// knows where its rows are; the page asks it for chunks of about a thousand rows when they
// come into view, and keeps the last ones used.
import { cellOf, parse } from "./csv.js";
import { cellIn, parseLines } from "./jsonl.js";

const MOST_BYTES = 48_000_000; // Of chunks kept in the page.

/**
 * `opened`: the first message of the worker. `ask(method, args, progress)` answers with a promise.
 * The sheet grows while the worker is still finding rows: pass its messages to `grow`.
 */
export function remoteSheet(opened, ask) {
  const firsts = []; // The first row of every chunk.
  const chunks = new Map(); // Chunks loaded, the one used last at the end.
  const loading = new Map();
  let held = 0;
  const chunkAt = (row) => { let low = 0; let high = firsts.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if (firsts[middle] <= row) low = middle; else high = middle - 1; } return low; };
  const rowOf = (row) => { const at = chunkAt(row); return chunks.get(at)?.list[row - firsts[at]]; };
  const decoder = new TextDecoder();
  const { delimiter } = opened;
  const load = (missing) => {
    const work = ask("chunks", missing).then((parts) => {
      parts.forEach((bytes, i) => {
        const text = decoder.decode(bytes);
        chunks.set(missing[i], { list: delimiter ? parse(text, delimiter) : parseLines(text), size: bytes.length });
        held += bytes.length;
      });
    }).finally(() => missing.forEach((at) => loading.delete(at)));
    missing.forEach((at) => loading.set(at, work));
    return work;
  };

  const sheet = {
    name: "", width: 0, height: 0, header: opened.header, growing: true,
    cell(row, column) {
      const record = rowOf(row);
      if (record === undefined) return undefined;
      return delimiter ? cellOf(record[column]) : cellIn(sheet, record, column);
    },
    async need(rows) {
      const wanted = new Set([0]); // The first chunk has the header.
      for (const row of rows) wanted.add(chunkAt(row));
      const missing = [...wanted].filter((at) => !chunks.has(at));
      for (const at of wanted) { const chunk = chunks.get(at); if (chunk) { chunks.delete(at); chunks.set(at, chunk); } }
      const fresh = missing.filter((at) => !loading.has(at));
      if (fresh.length) load(fresh);
      await Promise.all(missing.map((at) => loading.get(at)));
      for (const [at, { size }] of chunks) {
        if (held <= MOST_BYTES) break;
        if (!wanted.has(at)) { chunks.delete(at); held -= size; }
      }
      return missing.length > 0;
    },
    order: (options) => ask("order", options),
    matches: (options, progress) => ask("matches", options, progress),
    grow({ width, height, firsts: more, titles, value, done }) {
      for (const first of more) firsts.push(first);
      Object.assign(sheet, { width, height, growing: !done });
      if (titles) Object.assign(sheet, { titles, value });
    },
  };
  if (!delimiter) Object.assign(sheet, { base: 1, record: rowOf });
  sheet.grow(opened);
  return sheet;
}
