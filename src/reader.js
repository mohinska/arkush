// A worker that reads a table too large to load whole. It goes over the file once to find
// where the rows are, remembers one place in about a thousand, and from then on reads only
// the parts it is asked for. Sorting and finding go over the file here too, piece by piece.
import { isUtf8 } from "node:buffer";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import * as csv from "../webview/tables/csv.js";
import * as jsonl from "../webview/tables/jsonl.js";
import { matchesIn, orderOf, pauses } from "../webview/tables/work.js";

const { path, name } = workerData;
const BLOCK = 8_000_000; // Read at once while finding the rows.
const MOST_BLOCK = 256_000_000; // One row longer than this is a broken file.
const CHUNK_ROWS = 1000;
const CHUNK_BYTES = 500_000;
const PIECE = 4_000_000; // Read at once while sorting and finding.

const fd = openSync(path, "r");
const { size } = fstatSync(fd);

function read(start, end) {
  const buffer = Buffer.allocUnsafeSlow(Math.max(Math.min(end, size) - start, 0));
  let at = 0;
  while (at < buffer.length) {
    const count = readSync(fd, buffer, at, buffer.length - at, start + at);
    if (!count) throw new Error("The file became shorter while Arkush was reading it.");
    at += count;
  }
  return buffer;
}

// Every chunk: its first row, and where it is in the file. Those that are complete are announced.
const firsts = [];
const offsets = [];
const sheet = { width: 0, height: 0, scan };
let columns = null;
let delimiter;
let announced = 0;
let indexed;
const whenIndexed = new Promise((resolve) => { indexed = resolve; });
const endOf = (chunk) => offsets[chunk + 1] ?? size;

async function index() {
  const head = read(0, 40_000);
  if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return "encoding";
  let at = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  let header = false;
  if (/\.(jsonl|ndjson)$/i.test(name)) columns = Object.assign(jsonl.createColumns(), { seen: 0 });
  else {
    const seen = csv.lookAt(head.toString("utf8", at), name);
    delimiter = seen.delimiter;
    at += seen.skip;
  }
  let rows = 0;
  let block = BLOCK;
  let opened = false;
  let last = performance.now();
  const announce = (done) => {
    // The last chunk still grows, so its rows are told when the next one begins.
    const ready = done ? firsts.length : firsts.length - 1;
    if (!done && ready < 1) return;
    sheet.height = done ? rows : firsts[ready];
    const news = { height: sheet.height, width: sheet.width, firsts: firsts.slice(announced, ready), done, ...(columns && { titles: [...columns.titles], value: columns.value }) };
    announced = ready;
    if (opened) parentPort.postMessage({ type: "grown", ...news });
    else parentPort.postMessage({ type: "opened", delimiter, header, note: columns ? "" : csv.delimiterNote(delimiter, name), ...news });
    opened = true;
    last = performance.now();
  };

  while (at < size) {
    const bytes = read(at, at + block);
    const whole = at + bytes.length >= size;
    const found = columns ? { starts: jsonl.indexLines(bytes) } : csv.indexRows(bytes, delimiter);
    const { data, length } = found.starts;
    // The last row may go on in the next block, which begins with it.
    const count = whole ? length : length - 1;
    const end = whole || !length ? bytes.length : data[count];
    if (!whole && length && end === 0) {
      block *= 2;
      if (block > MOST_BLOCK) throw new Error(`Row ${rows + 1} is longer than ${MOST_BLOCK / 1_000_000} MB. A quote before it may never be closed.`);
      continue;
    }
    if (!isUtf8(bytes.subarray(0, end))) return "encoding";
    if (!rows && !columns) header = csv.hasHeader(csv.parse(bytes.toString("utf8", 0, data[Math.min(count, 50)] ?? end), delimiter, 50));
    for (let i = 0; i < count; i++) {
      const place = at + data[i];
      const fresh = !firsts.length || rows - firsts.at(-1) >= CHUNK_ROWS || place - offsets.at(-1) >= CHUNK_BYTES;
      if (fresh) { firsts.push(rows); offsets.push(place); }
      if (columns && (columns.seen < 1000 || fresh)) {
        columns.look(jsonl.parseLine(bytes.toString("utf8", data[i], i + 1 < length ? data[i + 1] : bytes.length)));
        if (++columns.seen === 1000) columns.settle();
      }
      rows++;
    }
    sheet.width = columns ? columns.titles.length : Math.max(sheet.width, found.widest);
    at += end;
    block = BLOCK;
    if (at < size && (!opened || performance.now() - last > 250) && (!columns || columns.settled)) announce(false);
    await new Promise(setImmediate);
  }
  if (columns && !columns.settled) { columns.settle(); }
  if (columns) sheet.width = rows ? columns.titles.length : 0;
  announce(true);
  indexed();
}

/** Every row in order, in pieces of whole chunks; a piece that cannot have the query comes without cells. */
function* scan({ query }) {
  const worth = (columns ? jsonl : csv).canHave(query);
  for (let chunk = 0; chunk < firsts.length;) {
    let next = chunk + 1;
    while (next < firsts.length && endOf(next) - offsets[chunk] <= PIECE) next++;
    const text = read(offsets[chunk], endOf(next - 1)).toString("utf8");
    const from = firsts[chunk];
    const to = firsts[next] ?? sheet.height;
    if (worth && !worth(text)) yield { from, to, cell: null };
    else if (columns) yield { from, to, ...jsonl.cellsOf(columns, jsonl.parseLines(text), from) };
    else yield { from, to, cell: csv.cellsOf(csv.parse(text, delimiter), from) };
    chunk = next;
  }
}

const runs = { order: 0, matches: 0 }; // A new sort or find ends the one before it.
async function answer({ id, method, args }) {
  if (method === "read") return read(...args);
  if (method === "chunks") return args.map((chunk) => read(offsets[chunk], endOf(chunk)));
  if (!(method in runs)) throw new Error(`Unknown request: ${method}`);
  const run = ++runs[method];
  if (!args) return null;
  await whenIndexed;
  const alive = pauses(() => run === runs[method]);
  if (method === "order") return orderOf(sheet, args, alive);
  let last = 0;
  return matchesIn(sheet, args, alive, (count) => {
    if (performance.now() - last < 100) return;
    last = performance.now();
    parentPort.postMessage({ type: "progress", id, count });
  });
}

parentPort.on("message", async (message) => {
  // Plain arrays of bytes: VS Code passes a Node Buffer to a page as JSON.
  const plain = (value) => (Buffer.isBuffer(value) ? new Uint8Array(value.buffer, value.byteOffset, value.length) : Array.isArray(value) ? value.map(plain) : value);
  try {
    parentPort.postMessage({ type: "answer", id: message.id, result: plain(await answer(message)) });
  } catch (error) {
    parentPort.postMessage({ type: "answer", id: message.id, problem: error.message });
  }
});
process.on("exit", () => closeSync(fd));

if (/\.parquet$/i.test(name)) parentPort.postMessage({ type: "opened", size });
else index().then((problem) => { if (problem) parentPort.postMessage({ type: "whole" }); }, (error) => parentPort.postMessage({ type: "failed", message: error.message }));
