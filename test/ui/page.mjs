// Opens the pages of the extension in a real Chrome, without VS Code: a small server stands
// in for the webview, and `posted` collects what a page sends to the extension.
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { extname, join } from "node:path";
import { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import puppeteer from "puppeteer-core";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const chrome = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome",
  "/usr/bin/chromium", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path) => path && existsSync(path));
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A test that fails leaves its tab open; without this the run would never end.
const opened = new Set();
afterEach(() => Promise.all([...opened].map((close) => close())));

const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
const { contributes } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const defaults = Object.fromEntries(Object.entries(contributes.configuration.properties).map(([key, value]) => [key.slice("arkush.".length), value.default]));
const link = (...paths) => paths.map((path) => `<link rel="stylesheet" href="${path}">`).join("");
const script = (...paths) => paths.map((path) => `<script nonce="test" src="${path}"></script>`).join("");
const up = (name) => `/media/upstream/${name}`;

const pages = {
  markdown: `${link(up("markdown.css")).replace("<link", '<link id="reader-css"')}${link(up("editor.css")).replace("<link", '<link id="editor-css"')}${link("/media/shell.css", "/media/github.css")}</head><body class="CLS">BRIDGE
<script nonce="test">window.MdpVendor=${JSON.stringify(Object.fromEntries(["highlight.min.js", "katex.min.js", "katex.min.css", "pele.global.js", "diagrams.js"].map((name) => [name, up(name)])))}</script>
${script(up("purify.min.js"), up("renderers.js"), up("editor-host.js"), up("mdedit.min.js"), "/dist/webview.js")}`,
  pdf: `${link("/dist/pdf.css", "/media/shell.css", "/media/github.css", "/media/viewer.css")}</head><body class="CLS">BRIDGE<script nonce="test" type="module" src="/dist/pdf.js"></script>`,
  table: `${link("/media/shell.css", "/media/github.css", "/media/viewer.css")}</head><body class="CLS">BRIDGE<script nonce="test" type="module" src="/dist/table.js"></script>`,
};
const bridge = `<script nonce="test">
window.posted = []; window.saves = []; window.ArkushAssets = "/dist/pdfjs/";
window.acquireVsCodeApi = () => ({ getState: () => null, setState() {}, postMessage(message) {
  posted.push(message);
  if (message.type === "ask") window.arkushAsk(message);
  if (message.type !== "save") return;
  saves.push(message.data.slice());
  setTimeout(() => window.postMessage({ type: "saved", id: message.id, problem: window.saveProblem ?? "" }, "*"), 10);
} });</script>`;

/** The content security policy of the real pages (src/editorProvider.ts, src/viewerProvider.ts). */
const policy = (kind) => ["default-src 'none'", `script-src 'nonce-test' 'strict-dynamic'${kind === "markdown" ? "" : " 'wasm-unsafe-eval'"}`, "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data: blob:", "img-src 'self' https: data: blob:", "base-uri 'self'", "form-action 'none'", ...(kind === "pdf" ? ["worker-src blob:", "connect-src 'self' blob:"] : [])].join("; ");

// Bytes and numbers from the worker, on their way into the page.
const pack = (value) => (ArrayBuffer.isView(value) ? { $: value.constructor.name, bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64") } : Array.isArray(value) ? value.map(pack) : value);
const unpack = `window.unpack = (value) => (Array.isArray(value) ? value.map(unpack) : value?.$ ? new window[value.$](Uint8Array.from(atob(value.bytes), (char) => char.charCodeAt(0)).buffer) : value);`;

/** `kind`: markdown, pdf or table. `data`: the text of a Markdown document, or the bytes of a file; with `parts`, the path of a file to read in parts. */
export async function open(kind, data, { name = "file", settings = {}, dark = false, parts = false, width = 1100, height = 900 } = {}) {
  const server = http.createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const file = join(root, path);
    if (path === "/") {
      response.setHeader("content-type", "text/html");
      response.end(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${policy(kind)}"><link rel="icon" href="data:,">${pages[kind].replace("CLS", dark ? "vscode-dark" : "vscode-light").replace("BRIDGE", bridge)}</body></html>`);
    } else if (existsSync(file) && extname(file)) {
      response.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
      response.end(readFileSync(file));
    } else { response.statusCode = 404; response.end(); }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  let browser;
  let reader;
  const close = async () => { opened.delete(close); await reader?.terminate(); await browser?.close(); server.closeAllConnections(); server.close(); };
  opened.add(close);
  browser = await puppeteer.launch({ executablePath: chrome, args: ["--no-sandbox"], defaultViewport: { width, height } });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(`http://localhost:${server.address().port}/`);
  const shortcuts = contributes.keybindings.map(({ command, key }) => ({ name: command.slice("arkush.".length), key, title: command }));
  const send = (type, content) => page.evaluate((message) => {
    if (message.bytes) message.data = Uint8Array.from(atob(message.bytes), (char) => char.charCodeAt(0));
    window.postMessage(message, "*");
  }, { type, name, writable: true, settings: { ...defaults, ...settings }, shortcuts, ...(kind === "markdown" ? { text: content } : { bytes: Buffer.from(content).toString("base64") }) });
  if (parts) {
    await page.evaluate(unpack);
    await page.exposeFunction("arkushAsk", ({ id, method, args }) => reader.postMessage({ id, method, args }));
    const pass = (message) => page.evaluate((packed) => window.postMessage({ ...packed, result: unpack(packed.result) }, "*"), { ...message, result: pack(message.result) }).catch(() => {});
    await new Promise((resolve, reject) => {
      reader = new Worker(join(root, "dist/reader.js"), { workerData: { path: data, name } });
      reader.on("error", reject);
      reader.on("message", (message) => {
        if (message.type !== "opened") { pass(message); if (message.type === "failed" || message.type === "whole") resolve(); return; }
        page.evaluate((content) => window.postMessage(content, "*"), { type: "init", name, opened: message, settings: { ...defaults, ...settings }, shortcuts }).then(resolve);
      });
    });
  } else await send("init", data);
  await page.waitForSelector("html[data-ready]", { timeout: 10000 });
  await wait(700);
  return {
    page, errors, send,
    run: async (command) => { await page.evaluate((message) => window.postMessage(message, "*"), { type: "command", name: command }); await wait(400); },
    text: (selector) => page.$eval(selector, (element) => element.textContent),
    close,
  };
}
