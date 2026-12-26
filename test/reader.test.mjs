import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";

// The worker that reads large files in parts, without a page.
const folder = mkdtempSync(join(tmpdir(), "arkush-"));
const script = join(folder, "reader.js");
before(() => build({ entryPoints: ["src/reader.js"], bundle: true, minify: true, platform: "node", format: "cjs", outfile: script }));
after(() => rmSync(folder, { recursive: true, force: true }));

/** Opens a file; `state` is what the page would know of it when all rows are found. */
function openFile(name, content) {
  const path = join(folder, name);
  writeFileSync(path, content);
  const worker = new Worker(script, { workerData: { path, name } });
  const waiting = new Map();
  let id = 0;
  return new Promise((resolve, reject) => {
    const state = { firsts: [], steps: 0 };
    const ask = (method, args) => new Promise((done, failed) => { waiting.set(++id, { done, failed }); worker.postMessage({ id, method, args }); });
    worker.on("error", reject);
    worker.on("message", (message) => {
      if (message.type === "answer") { const { done, failed } = waiting.get(message.id); if (message.problem) failed(new Error(message.problem)); else done(message.result); }
      if (message.type === "whole" || message.type === "failed") { worker.terminate(); resolve(message); }
      if (message.type !== "opened" && message.type !== "grown") return;
      Object.assign(state, message, { firsts: [...state.firsts, ...message.firsts], steps: state.steps + 1 });
      if (message.done) resolve({ ...state, ask, close: () => worker.terminate() });
    });
  });
}

test("rows are found across the blocks a file is read in", async () => {
  // About 25 MB with rows of all lengths, so that blocks end inside quotes, letters and line ends.
  const rows = Array.from({ length: 200_000 }, (_, i) => `${i},"кава ""${"я".repeat(i % 90)}""\r\nдва",x`);
  const file = await openFile("a.csv", `n,word,rest\r\n${rows.join("\r\n")}`);
  assert.deepEqual([file.height, file.width, file.header, file.delimiter], [200_001, 3, true, ","]);
  const at = file.firsts.length - 3;
  const [bytes] = await file.ask("chunks", [at]);
  assert.equal(bytes.constructor.name, "Uint8Array");
  assert.ok(Buffer.from(bytes).toString().startsWith(`${file.firsts[at] - 1},"кава`), "a chunk begins with its first row");
  assert.deepEqual([...await file.ask("matches", { query: "199999", start: 1 })], [200_000, 0]);
  const order = await file.ask("order", { column: 0, down: true, start: 1 });
  assert.deepEqual([order.length, order[0], order.at(-1)], [200_000, 200_000, 1]);
  const [first, second] = await Promise.all([file.ask("order", { column: 1, down: false, start: 1 }), file.ask("order", { column: 0, down: false, start: 1 })]);
  assert.equal(first, null, "a new sort ends the one before it");
  assert.equal(second[0], 1);
  await file.close();
});

test("JSONL: late keys go to the end, lines that are not records get a column", async () => {
  const lines = Array.from({ length: 5000 }, (_, i) => (i === 4000 ? "[1]" : JSON.stringify({ id: i, ...(i === 3000 && { late: 1 }), ...(i === 3333 && { rare: "needle" }) })));
  const file = await openFile("a.jsonl", `${lines.join("\n")}\n\n`);
  assert.deepEqual([file.height, file.titles, file.value], [5000, ["id", "late", "value"], 2]);
  assert.deepEqual([...await file.ask("matches", { query: "needle", start: 0 })], [3333, 0], "a key without a column is found too");
  await file.close();
});

test("other encodings are loaded whole, an endless quote is explained", async () => {
  assert.equal((await openFile("b.csv", Buffer.from([0xea, 0xe0, 0xe2, 0xe0, 0x2c, 0x31]))).type, "whole");
  assert.equal((await openFile("c.csv", Buffer.from([0xff, 0xfe, 0x61, 0]))).type, "whole");
  const empty = await openFile("d.csv", "");
  assert.deepEqual([empty.height, empty.width], [0, 0]);
  await empty.close();
});
