// Copies the web half of Markdown Preview (https://github.com/pluk-inc/markdown-preview, MIT)
// into media/upstream. Most files are copied byte for byte. The editor is
// built from its source with a few changes. The editor page is a Swift
// string template upstream, so its CSS and JS are extracted and its constants resolved here.
//
// Usage: node tools/sync-upstream.mjs <path to a markdown-preview checkout>
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const checkout = process.argv[2];
if (!checkout) throw new Error("Pass the path of a markdown-preview checkout");
const up = resolve(checkout);
const out = join(dirname(fileURLToPath(import.meta.url)), "../media/upstream");
const read = (path) => readFileSync(join(up, path), "utf8");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// MARK: - Verbatim files

const viewer = "server/share-worker/viewer/generated";
for (const [from, to] of [
  ["md-preview/Vendor/CodeMirror/CodeMirror-LICENSE.txt", "licenses/CodeMirror-LICENSE.txt"],
  ["md-preview/Vendor/DOMPurify/purify.min.js", "purify.min.js"],
  ["md-preview/Vendor/DOMPurify/DOMPurify-LICENSE.txt", "licenses/DOMPurify-LICENSE.txt"],
  ["md-preview/Vendor/Highlight/highlight.min.js", "highlight.min.js"],
  ["md-preview/Vendor/Highlight/Highlight-LICENSE.txt", "licenses/Highlight-LICENSE.txt"],
  ["md-preview/Vendor/KaTeX/katex.min.js", "katex.min.js"],
  ["md-preview/Vendor/KaTeX/katex.min.css", "katex.min.css"],
  ["md-preview/Vendor/KaTeX/KaTeX-LICENSE.txt", "licenses/KaTeX-LICENSE.txt"],
  ["md-preview/Vendor/Pele/pele.global.js", "pele.global.js"],
  ["md-preview/Vendor/Pele/Pele-LICENSE.txt", "licenses/Pele-LICENSE.txt"],
  [`${viewer}/markdown.css`, "markdown.css"],
  [`${viewer}/renderers.js`, "renderers.js"],
  [`${viewer}/diagrams.js`, "diagrams.js"],
  ["LICENSE", "LICENSE"],
]) cpSync(join(up, from), join(out, to));

// MARK: - The editor bundle

// Upstream's own build of the editor, plus one hook: the page can add extensions to the
// formatted style (webview/editorExtras.js), and Markdown marks are never shown there: upstream
// brings them back where the cursor is.
const bundle = join(up, "scripts/editor-bundle");
const hooked = (source) => {
  const place = "      alignInactiveHeadings,\n";
  if (source.split(place).length !== 2) throw new Error("The editor's formatted style has changed; move the hook");
  // GitHub's list indent is 2em, and the editor has its own number for it.
  const box = "const MARKER_BOX_EM = 2.1\n";
  if (!source.includes(box)) throw new Error("The editor's list indent has moved");
  for (const [from, to] of [
    // The cursor shows no source. Only a task being typed stays as it is until it is whole.
    ["  const sourceCaret = focused && (sel.empty || view.compositionStarted)\n    ? sel.head\n    : null\n", "  const typingCaret = focused && sel.empty ? sel.head : null\n  const sourceCaret = null\n"],
    ["  const editingTaskMarker = (bracket) => sourceCaret != null\n    && sourceCaret > bracket && sourceCaret < bracket + 3\n", "  const editingTaskMarker = (bracket) => typingCaret != null\n    && typingCaret > bracket && typingCaret < bracket + 3\n"],
    // Neither does a match of the search.
    ["  const search = state.field(documentFind)\n  const match = search.matches[search.index]\n  return !!match && match.from < to && match.to > from\n", "  return false\n"],
    // "#" is a heading, and hidden, when a space follows.
    ["            if (!touchesLineOf(node.from)) {\n              // Keep the hidden source prefix", "            if (after === \" \" || !opening) {\n              // Keep the hidden source prefix"],
    // Hidden by style alone it would still be text to the browser, which then types over it.
    ["ranges.push(hiddenHeadingSource.range(prefixFrom, markTo))", "ranges.push(hide.range(prefixFrom, markTo))"],
  ]) {
    if (source.split(from).length !== 2) throw new Error(`The editor has changed; look again at: ${from}`);
    source = source.replace(from, () => to);
  }
  return source.replace(box, "const MARKER_BOX_EM = 2\n").replace(place, `${place}      ...(callbacks?.extensions ? [callbacks.extensions({
        EditorView, EditorState, EditorSelection, StateField, StateEffect, Annotation, Transaction, keymap, ensureSyntaxTree, Prec, BlockWrapper, ViewPlugin, Decoration, WidgetType, syntaxTree, pointerPreview, documentFind, currentFindTouches,
      })] : []),\n`);
};
execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: bundle, stdio: "ignore" });
const buildEditor = async (transform) => {
  const { outputFiles: [file] } = await build({
    stdin: { contents: transform(readFileSync(join(bundle, "entry-cm.js"), "utf8")), resolveDir: bundle },
    bundle: true, minify: true, format: "iife", write: false,
  });
  return file.text.replace(/[ \t]+$/gm, "");
};
if (await buildEditor((source) => source) !== read("md-preview/Vendor/CodeMirror/mdedit.min.js")) {
  console.warn("Built here, the editor differs from upstream's own bundle. Check Edit Mode with care.");
}
writeFileSync(join(out, "mdedit.min.js"), await buildEditor(hooked));

// MARK: - Swift constants

const html = "md-preview/Rendering/MarkdownHTML";
const swift = [".swift", "+Stylesheet.swift", "+Highlight.swift", "+KaTeX.swift", "+Mermaid.swift"]
  .map((suffix) => read(html + suffix)).join("\n");

/** Resolves a Swift string literal's escapes and \(interpolations). */
function interpolate(body, resolveExpression) {
  let result = "";
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") { result += body[i]; continue; }
    const next = body[++i];
    if (next === "(") {
      let depth = 1;
      const start = ++i;
      for (; depth > 0; i++) {
        if (body[i] === "(") depth++;
        else if (body[i] === ")") depth--;
      }
      i--;
      result += resolveExpression(body.slice(start, i).trim());
    } else {
      result += { n: "\n", t: "\t", "\\": "\\", '"': '"', "'": "'", "\n": "" }[next] ?? `\\${next}`;
    }
  }
  return result;
}

/** The body of a multi-line literal: indentation of the closing quotes removed. */
function multiline(source, start) {
  const from = source.indexOf("\n", start) + 1;
  const end = source.indexOf('"""', from);
  const indent = source.slice(source.lastIndexOf("\n", end) + 1, end);
  return source.slice(from, end).replace(/\n[ \t]*$/, "").split("\n")
    .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line.trimStart())).join("\n");
}

const js = JSON.stringify;
const codePalette = [...swift.matchAll(/\("([\w-]+)", 0x([0-9a-f]{6}), 0x([0-9a-f]{6})\)/g)];
const paletteCSS = (group) => codePalette.map((m) => `--hl-${m[1]}: #${m[group]};`).join("\n");

function tuples(name) {
  const start = swift.indexOf(`static let ${name}:`);
  const block = swift.slice(start, swift.indexOf("\n    ]", start));
  return [...block.matchAll(/\("(--pele-[\w-]+)", (?:"((?:[^"\\]|\\.)*)"|(\w+))\)/g)]
    .map(([, key, literal, constant]) => [key, literal === undefined ? value(constant) : interpolate(literal, value)]);
}

// Constants whose Swift right-hand side is code, not a literal.
const computed = {
  lightCodePaletteCSS: () => `--hl-plain: var(--text);\n${paletteCSS(2)}`,
  darkCodePaletteCSS: () => paletteCSS(3),
  diagramVariablesCSS() {
    const series = swift.match(/diagramSeriesCodeColors = \[([^\]]+)\]/)[1].match(/[\w-]+/g)
      .map((name, index) => [`--pele-series-${index + 2}`, `var(--hl-${name})`]);
    return [...tuples("diagramColorVariables"), ...series, ...tuples("diagramStyleVariables")]
      .map(([key, css]) => `${key}: ${css};`).join("\n") + `\n${value("diagramFontVariableCSS")}`;
  },
  diagramMessagesJS: () => read(`${viewer}/diagrams.js`).match(/^\s*en: (\{[\s\S]*?\n\}),$/m)[1],
};

/** The value of a `MarkdownHTML` constant or a simple arithmetic expression of them. */
function value(expression) {
  const name = expression.replace(/^MarkdownHTML\./, "");
  if (computed[name]) return computed[name]();
  if (/^\w+$/.test(name) && !/^\d/.test(name)) {
    const found = swift.match(new RegExp(`static let ${name}(?:: [\\w.]+)? ?=\\s*`));
    if (!found) throw new Error(`Unknown Swift constant: ${name}`);
    const start = found.index + found[0].length;
    if (swift.startsWith('"""', start)) return interpolate(multiline(swift, start), value);
    const line = swift.slice(start, swift.indexOf("\n", start)).replace(/\s*\/\/.*$/, "");
    if (line.startsWith('"')) return interpolate(line.slice(1, line.lastIndexOf('"')), value);
    return value(line);
  }
  // Numbers and arithmetic, with Int(...) and dotted names.
  const numeric = expression.replace(/MarkdownHTML\./g, "").replace(/\bInt\b/g, "")
    .replace(/[A-Za-z_]\w*/g, (word) => String(value(word)));
  if (!/^[\d\s.+\-*/()]+$/.test(numeric)) throw new Error(`Cannot evaluate Swift expression: ${expression}`);
  return Math.round(Function(`return (${numeric})`)() * 1000) / 1000;
}

// MARK: - The editor page

const editorSwift = read("md-preview/Features/Editor/EditorHTML.swift");
const page = editorSwift.slice(editorSwift.indexOf("<style>") + 7, editorSwift.indexOf("</style>"));
const local = {
  columnMaxWidth: "var(--mdp-column-width, 820px)",
  lightPageBackground: "transparent",
  darkPageBackground: "transparent",
  codeLanguageHeaderHeight: editorSwift.match(/codeLanguageHeaderHeight: CGFloat = (\d+)/)[1],
  // The page keeps CodeMirror's own scroller, as the app does on macOS 15.
  "MarkdownHTML.pagePaddingTop + (usesPageScrolling ? MarkdownHTML.appPageTopClearance : 0)": value("pagePaddingTop"),
};
const editorCSS = interpolate(page.replace(/^ {8}/gm, ""), (expression) => local[expression] ?? value(expression))
  // The webview says which scheme is on (VS Code's theme can differ from the
  // system's), so the bare dark palette follows the attribute instead.
  .replace(/@media \(prefers-color-scheme: dark\) \{\n {4}:root \{([\s\S]*?)\n {4}\}\n\}/,
    (_, rules) => `:root[data-mdp-color-scheme="light"] { color-scheme: light; }\n:root[data-mdp-color-scheme="dark"] {\n    color-scheme: dark;${rules}\n}`)
  .replace(/@media \(prefers-color-scheme: dark\) \{\n {4}html, body \{[^}]*\}\n\}\n/, "");

const commit = execFileSync("git", ["-C", up, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const banner = `/* Extracted from md-preview/Features/Editor/EditorHTML.swift of pluk-inc/markdown-preview
   by tools/sync-upstream.mjs. Do not edit. */\n`;
writeFileSync(join(out, "editor.css"), banner + editorCSS.trim() + "\n");

const spacing = Object.fromEntries(
  [...editorSwift.slice(editorSwift.indexOf("spacing: {")).matchAll(/^\s+(\w+): \\\((MarkdownHTML\.\w+)\),?$/gm)]
    .map(([, key, expression]) => [key, value(expression)]));
writeFileSync(join(out, "editor-host.js"), `${banner}window.MdpEditorHost = {
  spacing: ${js(spacing)},
  diagramRenderOptions: ${value("diagramRenderOptionsJS")},
  diagramMessages: (() => {
    const messages = ${value("diagramMessagesJS")};
    messages.forError = ${value("diagramErrorMessageJS")};
    return messages;
  })(),
};
`);

// MARK: - Alert icons and themes

const formatter = read("md-preview/Rendering/EscapingHTMLFormatter.swift");
const icons = {};
for (const [, kinds, path] of formatter.matchAll(/case ((?:\.\w+(?:, )?)+): \/\/ [\w-]+\n\s+return "(M[^"]+)"/g)) {
  for (const kind of kinds.match(/\w+/g)) icons[kind] = path;
}
const aliases = Object.fromEntries(
  [...formatter.match(/aliases: \[String: AlertKind\] = \[([\s\S]*?)\n\s+\]/)[1].matchAll(/"(\w+)": \.(\w+)/g)]
    .map(([, alias, kind]) => [alias, kind]));
if (Object.keys(icons).length < 15) throw new Error("Alert icons were not found");

const fontSwift = read("md-preview/Rendering/DocumentFontSetting.swift");
const fontBlock = fontSwift.slice(fontSwift.indexOf("return MarkdownHTML.bodyFontFamily") - 60);
const fonts = {};
for (const [, name, literal, constant] of fontBlock.matchAll(/case \.(\w+): return (?:"((?:[^"\\]|\\.)*)"|(MarkdownHTML\.\w+))$/gm)) {
  if (!(name in fonts)) fonts[name] = constant ? value(constant) : interpolate(literal, value);
}
const serif = ["athelas", "charter", "georgia", "iowan", "newYork", "palatino", "timesNewRoman"];

const themeSwift = read("md-preview/Theme/ThemePreset.swift");
const themes = {};
for (const block of themeSwift.slice(themeSwift.indexOf("static let builtIn")).split("ThemePreset(name: ").slice(1)) {
  const name = block.match(/^"(\w+)"/)[1];
  const palettes = [...block.matchAll(/pageBackground: "(#\w+)", codeBackground: "(#\w+)",\s+text: "(#\w+)", accent: "(#\w+)"/g)]
    .map(([, background, code, text, accent]) => ({ background, code, text, accent }));
  themes[name] = {
    flavor: block.match(/flavor: \.(\w+)/)[1],
    // Original keeps the stylesheet's own colors; only its page color is named.
    ...(block.includes("usesDefaultColors: true")
      ? { background: { light: palettes[0].background, dark: palettes[1].background } }
      : { palette: palettes[0] }),
    font: block.match(/font: \.(\w+)/)?.[1] ?? "system",
    bold: block.includes("boldText: true"),
  };
}
if (Object.keys(themes).length !== 9) throw new Error("Expected nine themes");
writeFileSync(join(out, "tokens.json"), JSON.stringify({ alertIcons: icons, alertAliases: aliases, fonts, serifFonts: serif, themes }, null, 2) + "\n");
writeFileSync(join(out, "UPSTREAM.md"), `# Upstream

Everything in this folder comes from [pluk-inc/markdown-preview](https://github.com/pluk-inc/markdown-preview)
(MIT, see LICENSE; the bundled libraries' licenses are in licenses/).

Commit: \`${commit}\`

\`mdedit.min.js\` is built from its source with a few changes: the page can add extensions, and Markdown marks stay hidden.
Do not edit these files. Refresh them with \`npm run sync -- <checkout>\`.
`);
console.log(`Synced ${commit.slice(0, 8)}: spacing ${js(spacing)}, ${Object.keys(icons).length} icons, ${Object.keys(fonts).length} fonts, ${Object.keys(themes).length} themes`);
