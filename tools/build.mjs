import { cpSync, mkdirSync, rmSync } from "node:fs";
import { context } from "esbuild";

const watch = process.argv.includes("--watch");
const shared = { bundle: true, minify: !watch, sourcemap: watch, logLevel: "info" };

// The parts of pdf.js that its page loads by address: the worker, and the data for fonts and
// pictures. Scripts inside a PDF never run, so their engine stays out.
const pdfjs = "node_modules/pdfjs-dist";
rmSync("dist/pdfjs", { recursive: true, force: true });
mkdirSync("dist/pdfjs", { recursive: true });
cpSync(`${pdfjs}/legacy/build/pdf.worker.min.mjs`, "dist/pdfjs/pdf.worker.min.mjs");
cpSync(`${pdfjs}/LICENSE`, "dist/pdfjs/LICENSE");
for (const name of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  cpSync(`${pdfjs}/${name}`, `dist/pdfjs/${name}`, { recursive: true, filter: (path) => !/quickjs|nowasm/i.test(path) });
}

// The licenses of what is bundled into the pages.
mkdirSync("dist/licenses", { recursive: true });
for (const name of ["markdown-it", "markdown-it-deflist", "markdown-it-emoji", "hyparquet", "hyparquet-compressors", "numfmt", "fflate"]) cpSync(`node_modules/${name}/LICENSE`, `dist/licenses/${name}.txt`);

const page = { ...shared, outdir: "dist", platform: "browser", format: "esm", target: "es2022", loader: { ".json": "json", ".svg": "dataurl", ".gif": "dataurl" } };
const builds = await Promise.all([
  context({ ...shared, entryPoints: ["src/extension.ts"], outfile: "dist/extension.js", platform: "node", format: "cjs", external: ["vscode"], target: "node20" }),
  context({ ...shared, entryPoints: ["src/reader.js"], outfile: "dist/reader.js", platform: "node", format: "cjs", target: "node20" }),
  context({ ...shared, entryPoints: ["webview/main.js"], outfile: "dist/webview.js", platform: "browser", format: "iife", target: "es2022", loader: { ".json": "json" } }),
  context({ ...page, entryPoints: ["webview/pdf.js"] }),
  context({ ...page, entryPoints: ["webview/table.js"] }),
]);
for (const build of builds) {
  if (watch) await build.watch();
  else { await build.rebuild(); await build.dispose(); }
}
