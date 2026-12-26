import { context } from "esbuild";

const watch = process.argv.includes("--watch");
const shared = { bundle: true, minify: !watch, sourcemap: watch, logLevel: "info" };
const builds = await Promise.all([
  context({ ...shared, entryPoints: ["src/extension.ts"], outfile: "dist/extension.js", platform: "node", format: "cjs", external: ["vscode"], target: "node20" }),
  context({ ...shared, entryPoints: ["webview/main.js"], outfile: "dist/webview.js", platform: "browser", format: "iife", target: "es2022", loader: { ".json": "json" } }),
]);
for (const build of builds) {
  if (watch) await build.watch();
  else { await build.rebuild(); await build.dispose(); }
}
