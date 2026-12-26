// Markdown to HTML for Read Mode. The app parses with swift-markdown; this is the same
// pipeline on markdown-it, giving the markup that upstream's markdown.css and renderers.js
// expect: source line attributes, alerts, footnotes, math, diagrams, task lists.
import MarkdownIt from "markdown-it";
import deflist from "markdown-it-deflist";
import emoji from "markdown-it-emoji/lib/bare.mjs";
import tokens from "../media/upstream/tokens.json";
import { emojiNames } from "./emoji.js";

const escapeHTML = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const FENCE = /^(`{3,})[ \t]*([^\n`]*)\n([\s\S]*?)\n\1[ \t]*$/gm;
const INLINE_CODE = /(?<!`)(`+)(?!`)([^\n]*?)(?<!`)\1(?!`)/g;
const newlines = (text) => text.split("\n").length - 1;

/** Puts back what `protect` took out: `<prefix><index>Token`. */
const restore = (text, prefix, values) =>
  text.replace(new RegExp(`${prefix}(\\d+)Token`, "g"), (full, index) => values[index] ?? full);

// MARK: - Frontmatter (MarkdownFrontmatter.swift)

export function splitFrontmatter(markdown) {
  const lines = markdown.replace(/^\uFEFF/, "").split("\n");
  const opening = lines[0].trimEnd();
  if (opening !== "---" && opening !== "+++") return { raw: null, body: markdown, offset: 0 };
  const close = lines.findIndex((line, index) => index > 0
    && (line.trimEnd() === opening || (opening === "---" && line.trimEnd() === "...")));
  if (close < 0) return { raw: null, body: markdown, offset: 0 };
  return {
    raw: lines.slice(1, close).join("\n"),
    toml: opening === "+++",
    body: lines.slice(close + 1).join("\n"),
    offset: close + 1,
  };
}

const unquote = (text) => (/^(["']).*\1$/s.test(text) && text.length > 1 ? text.slice(1, -1) : text);

function flowItems(text) {
  if (!text.startsWith("[") || !text.endsWith("]")) return null;
  return text.slice(1, -1).split(",").map((item) => unquote(item.trim())).filter(Boolean);
}

export function parseFrontmatter(raw, toml) {
  const entries = [];
  let section = "";
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const last = entries[entries.length - 1];
    if (toml) {
      const table = /^\[+([^\]]+)\]+$/.exec(trimmed);
      if (table) { section = `${table[1].trim()}.`; continue; }
    } else if ((trimmed === "-" || trimmed.startsWith("- ")) && last) {
      const item = unquote(trimmed.slice(1).trim());
      if (item) (last.items ??= []).push(item);
      continue;
    } else if (/^[ \t]/.test(line) && last) {
      last.value = last.value ? `${last.value} ${trimmed}` : trimmed;
      continue;
    }
    const at = line.indexOf(toml ? "=" : ":");
    const key = at < 0 ? "" : line.slice(0, at).trim();
    if (!key) continue;
    let value = line.slice(at + 1).trim();
    const items = flowItems(value);
    if (items) { entries.push({ key: section + key, value: "", items }); continue; }
    if (!toml && /^[|>][+-]?$/.test(value)) value = "";
    else if (!/^["']/.test(value)) value = value.replace(/ #.*$/, "").trim();
    entries.push({ key: section + key, value: unquote(value) });
  }
  return entries;
}

function renderFrontmatter({ raw, toml, offset }) {
  const entries = raw === null ? [] : parseFrontmatter(raw, toml);
  if (!entries.length) return "";
  const rows = entries.map(({ key, value, items }) => {
    const html = items?.length
      ? items.map((item) => `<span class="md-fm-pill" dir="auto">${escapeHTML(item)}</span>`).join("")
      : value ? escapeHTML(value) : '<span class="md-fm-empty" aria-hidden="true"></span>';
    return `<tr><th scope="row" dir="auto">${escapeHTML(key)}</th><td dir="auto">${html}</td></tr>`;
  });
  return `<section class="md-frontmatter" data-source-line="1" data-source-start="1" data-source-end="${offset}">
<table><tbody>\n${rows.join("\n")}\n</tbody></table>\n</section>\n`;
}

// MARK: - Footnotes (MarkdownHTML+Footnotes.swift)

function extractFootnotes(markdown) {
  const found = new Map();
  const output = [];
  const lines = markdown.split("\n");
  const continues = (line) => /^(?:\t| {4})/.test(line ?? "");
  let fence = null;
  for (let i = 0; i < lines.length;) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (mark && (!fence || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence ? null : mark;
    const match = fence ? null : /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(lines[i]);
    if (!match) { output.push(lines[i++]); continue; }
    const start = i++;
    const content = [match[2]];
    while (i < lines.length) {
      if (!lines[i].trim()) {
        if (!continues(lines[i + 1])) break;
        content.push("");
      } else if (continues(lines[i])) content.push(lines[i].replace(/^(?:\t| {4})/, ""));
      else break;
      i++;
    }
    found.set(match[1].toLowerCase(), { content: content.join("\n"), line: start });
    // Blank placeholders keep the source lines of what follows.
    for (let n = start; n < i; n++) output.push("");
  }
  if (!found.size) return { markdown, definitions: [], references: [] };

  const kept = [];
  const protect = (full) => `MdPreviewFootnoteProtect${kept.push(full) - 1}Token`;
  const definitions = [];
  const references = [];
  const text = output.join("\n").replace(FENCE, protect).replace(INLINE_CODE, protect)
    .replace(/\[\^([^\]\s]+)\]/g, (full, label) => {
      const key = label.toLowerCase();
      if (!found.has(key)) return full;
      let definition = definitions.find((entry) => entry.key === key);
      if (!definition) definitions.push(definition = { key, number: definitions.length + 1, uses: 0, ...found.get(key) });
      references.push({ number: definition.number, ordinal: ++definition.uses });
      return `MdPreviewFootnoteRef${references.length - 1}Token`;
    });
  return { markdown: restore(text, "MdPreviewFootnoteProtect", kept), definitions, references };
}

/** The number each referenced footnote gets, by its lowercase label. */
export const footnoteNumbers = (markdown) =>
  new Map(extractFootnotes(markdown).definitions.map(({ key, number }) => [key, number]));

const referenceID = ({ number, ordinal }) => (ordinal === 1 ? `fnref-${number}` : `fnref-${number}-${ordinal}`);

function renderFootnotes({ definitions, references }, offset, options) {
  if (!definitions.length) return "";
  const items = definitions.map(({ number, content, line }) => {
    const back = references.filter((reference) => reference.number === number).map((reference) =>
      `<a href="#${referenceID(reference)}" class="footnote-backref" aria-label="Back to reference ${number}">&#8617;</a>`).join(" ");
    const html = renderBody(content.trim(), offset + line, options);
    const at = html.lastIndexOf("</p>");
    const links = ` <span class="footnote-backrefs">${back}</span>`;
    return `<li id="fn-${number}">\n${at < 0 ? html + links : html.slice(0, at) + links + html.slice(at)}\n</li>`;
  });
  return `<section class="footnotes" role="doc-endnotes">\n<hr />\n<ol${digits(definitions.length)}>\n${items.join("\n")}\n</ol>\n</section>`;
}

// MARK: - Math (MarkdownHTML+Math.swift)

function extractMath(markdown) {
  const blocks = [];
  const inlines = [];
  const kept = [];
  const block = (tex, full, prefix = "") => {
    blocks.push({ tex, lines: newlines(full) + 1 });
    return `MdPreviewMathBlock${blocks.length - 1}Token${`\n${prefix}`.repeat(newlines(full))}`;
  };
  const protect = (full) => `MdPreviewProtect${kept.push(full) - 1}Token`;
  let text = markdown
    .replace(FENCE, (full, _ticks, info, body) => (info.trim().split(/\s/)[0].toLowerCase() === "math" ? block(body, full) : protect(full)))
    .replace(INLINE_CODE, protect);
  for (const pattern of [
    /\$\$([\s\S]+?)\$\$/g,
    /(?<!\\)\\\\\[([\s\S]+?)\\\\\]/g,
    // `\[18\]` on one line is an escaped citation bracket, not math.
    /(?<!\\)\\\[(?![ \t]*\d+(?:[ \t]*[,–-][ \t]*\d+)*[ \t]*\\\])([\s\S]+?)\\\]/g,
  ]) {
    text = text.replace(pattern, (full, tex, at, source) => {
      // A formula in a quotation still carries the `>` of its later lines.
      const lead = source.slice(source.lastIndexOf("\n", at - 1) + 1, at);
      const prefix = /^(?:[ \t]{0,3}>[ \t]?)+/.exec(lead)?.[0] ?? "";
      const depth = prefix.split(">").length - 1;
      return block(depth ? tex.replace(new RegExp(`\\n(?:[ \\t]{0,3}>[ \\t]?){0,${depth}}`, "g"), "\n") : tex, full, prefix);
    });
  }
  const inline = (_, tex) => `MdPreviewMathInline${inlines.push(tex) - 1}Token`;
  text = text
    .replace(/(?<!\\)\$(?=\S)([^$\n]+?)(?<=[^\s\\])\$/g, inline)
    .replace(/(?<!\\)\\\\\(([^\n]+?)\\\\\)/g, inline)
    .replace(/(?<!\\)\\\(([^\n]+?)\\\)/g, inline);
  return { markdown: restore(text, "MdPreviewProtect", kept), blocks, inlines };
}

function renderMath(html, { blocks, inlines }) {
  return html.replace(/<p\b([^>]*)>MdPreviewMathBlock(\d+)Token<\/p>|MdPreviewMath(Block|Inline)(\d+)Token/g,
    (full, attributes, wrapped, kind, index) => {
      if (wrapped !== undefined) {
        const math = blocks[wrapped];
        if (!math) return full;
        const start = Number(/data-source-start="(\d+)"/.exec(attributes)?.[1] ?? 1);
        const range = attributes.replace(/data-source-end="\d+"/, `data-source-end="${start + math.lines - 1}"`);
        return `<div${range} class="math math-display">${escapeHTML(math.tex)}</div>`;
      }
      if (kind === "Inline") return inlines[index] === undefined ? full : `<span class="math math-inline">${escapeHTML(inlines[index])}</span>`;
      return blocks[index] ? `<span class="math math-display">${escapeHTML(blocks[index].tex)}</span>` : full;
    });
}

// MARK: - markdown-it, set up as EscapingHTMLFormatter.swift

const digits = (last) => {
  const count = Math.min(String(last).length, 9);
  return count > 2 ? ` data-mdp-digits="${count}"` : "";
};

export function alertTag(text) {
  const match = /^\[!([A-Za-z][A-Za-z0-9_-]*)\]([+-]?)/.exec(text);
  if (!match) return null;
  const type = match[1].toLowerCase();
  const kind = tokens.alertIcons[type] ? type : tokens.alertAliases[type] ?? "note";
  return { kind, title: type[0].toUpperCase() + type.slice(1), fold: { "+": "open", "-": "closed" }[match[2]], length: match[0].length };
}

const DIAGRAM_HUD = `<div class="mermaid-hud" aria-hidden="true">
<div class="mermaid-hud-group mermaid-hud-zoom">
<button type="button" class="mermaid-hud-btn" data-mm-act="out" tabindex="-1" aria-label="Zoom Out"></button>
<button type="button" class="mermaid-hud-btn mermaid-hud-level" data-mm-act="reset" tabindex="-1" aria-label="Reset zoom">100%</button>
<button type="button" class="mermaid-hud-btn" data-mm-act="in" tabindex="-1" aria-label="Zoom In"></button>
</div>
<div class="mermaid-hud-group mermaid-hud-actions">
<button type="button" class="mermaid-hud-btn mermaid-hud-copy" data-mm-act="copy" tabindex="-1" aria-label="Copy" title="Copy"></button>
</div>
</div>`;

const LANGUAGE_ALIASES = { shell: "bash", sh: "bash", zsh: "bash", console: "bash", tf: "hcl", terraform: "hcl", jsonc: "json", html: "xml" };

/** The cells of a `|| a || b ||` line, or null when it is not one. */
function wikiCells(line) {
  const inner = /^ {0,3}\|\|(.+)\|\|[ \t]*$/.exec(line)?.[1];
  if (inner === undefined) return null;
  const cells = [""];
  // Code and escaped characters keep their bars.
  for (const [part] of inner.matchAll(/(`+)(?!`).*?(?<!`)\1(?!`)|\\.|\|\||./g)) {
    if (part === "||") cells.push("");
    else cells[cells.length - 1] += part;
  }
  return cells.map((cell) => cell.trim());
}

/** Wiki tables as in markdown2. A first row marked `||~`, or all emphasized, is the header. */
function wikiTable(state, startLine, endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const rows = [];
  for (let line = startLine; line < endLine && state.sCount[line] >= state.blkIndent; line++) {
    const cells = wikiCells(state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]));
    if (!cells) break;
    rows.push(cells);
  }
  // `||spoiler||` is no table.
  if (!rows.length || rows[0].length < 2) return false;
  if (silent) return true;

  const header = rows[0].every((cell) => cell.startsWith("~")) || rows[0].every((cell) => /^([*_]{1,3})[^*_]+\1$/.test(cell));
  const width = Math.max(...rows.map((cells) => cells.length));
  state.push("table_open", "table", 1).map = [startLine, startLine + rows.length];
  rows.forEach((cells, index) => {
    const head = header && index === 0;
    if (head) state.push("thead_open", "thead", 1);
    if (index === (header ? 1 : 0)) state.push("tbody_open", "tbody", 1);
    state.push("tr_open", "tr", 1);
    const tag = head ? "th" : "td";
    for (let column = 0; column < width; column++) {
      state.push(`${tag}_open`, tag, 1);
      const inline = state.push("inline", "", 0);
      inline.content = (cells[column] ?? "").replace(head ? /^~\s*/ : /^$/, "");
      inline.children = [];
      state.push(`${tag}_close`, tag, -1);
    }
    state.push("tr_close", "tr", -1);
    if (head) state.push("thead_close", "thead", -1);
  });
  if (rows.length > (header ? 1 : 0)) state.push("tbody_close", "tbody", -1);
  state.push("table_close", "table", -1);
  state.line = startLine + rows.length;
  return true;
}

function createParser() {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: true });
  // Bare http(s) addresses only, as the app links them.
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  // cmark's smart punctuation: quotes, dashes, ellipses, and no (c) or (tm).
  md.core.ruler.at("replacements", (state) => {
    for (const block of state.tokens) {
      if (block.type !== "inline") continue;
      for (const token of block.children) {
        if (token.type !== "text" || token.info === "auto") continue;
        token.content = token.content.replace(/\.\.\./g, "…").replace(/-{2,}/g, (run) => {
          const n = run.length;
          if (n % 3 === 0) return "—".repeat(n / 3);
          if (n % 2 === 0) return "–".repeat(n / 2);
          return n % 3 === 2 ? "—".repeat((n - 2) / 3) + "–" : "—".repeat((n - 4) / 3) + "––";
        });
      }
    }
  });

  md.block.ruler.after("table", "wiki_table", wikiTable, { alt: ["paragraph", "reference"] });

  // Term, then `: definition`. The plugin also takes `~`, which people write for "about".
  let definitions;
  deflist({ utils: md.utils, block: { ruler: { before: (_next, _name, rule) => { definitions = rule; } } } });
  md.block.ruler.before("paragraph", "deflist", (state, startLine, endLine, silent) => {
    if (!silent) {
      const next = startLine + (state.isEmpty(startLine + 1) ? 2 : 1);
      if (next >= endLine || state.src[state.bMarks[next] + state.tShift[next]] !== ":") return false;
    }
    return definitions(state, startLine, endLine, silent);
  }, { alt: ["paragraph", "reference", "blockquote"] });

  // ==highlight==
  md.inline.ruler.before("emphasis", "highlight", (state, silent) => {
    if (state.src.slice(state.pos, state.pos + 2) !== "==" || state.src[state.pos + 2] === "=") return false;
    const end = state.src.indexOf("==", state.pos + 2);
    const inner = end < 0 ? "" : state.src.slice(state.pos + 2, end);
    if (!inner || /^\s|\s$/.test(inner) || inner.includes("\n\n") || end + 2 > state.posMax) return false;
    if (!silent) {
      const max = state.posMax;
      state.push("mark_open", "mark", 1).attrSet("class", "md-highlight");
      state.pos += 2;
      state.posMax = end;
      state.md.inline.tokenize(state);
      state.push("mark_close", "mark", -1);
      state.posMax = max;
    }
    state.pos = end + 2;
    return true;
  });

  // The highlight rule must see `=` as a stop character of plain text.
  md.inline.ruler.at("text", (state, silent) => {
    let pos = state.pos;
    while (pos < state.posMax && !/[\n!#$%&*+\-:<=>@[\\\]^_`{}~]/.test(state.src[pos])) pos++;
    if (pos === state.pos) return false;
    if (!silent) state.pending += state.src.slice(state.pos, pos);
    state.pos = pos;
    return true;
  });

  // Alerts and task lists, on the parsed tokens.
  md.core.ruler.push("mdp_blocks", (state) => {
    const list = state.tokens;
    const open = [];
    for (let i = 0; i < list.length; i++) {
      const token = list[i];
      if (token.type === "blockquote_open") {
        const inline = list[i + 1]?.type === "paragraph_open" ? list[i + 2] : null;
        const tag = inline?.children[0]?.type === "text" ? alertTag(inline.content) : null;
        open.push(tag);
        if (!tag) continue;
        token.meta = { alert: tag };
        // The first line is the title, the rest of its paragraph the body.
        const children = inline.children;
        // A tag can be spread over several text tokens (typographer, linkify).
        let left = tag.length;
        for (const child of children) {
          if (!left) break;
          const cut = Math.min(left, child.content.length);
          child.content = child.content.slice(cut);
          left -= cut;
        }
        const at = children.findIndex((child) => child.type === "softbreak" || child.type === "hardbreak");
        const title = at < 0 ? children : children.slice(0, at);
        if (title[0]) title[0].content = title[0].content.replace(/^ /, "");
        token.meta.title = title.some((child) => child.type !== "text" || child.content.trim()) ? title : null;
        inline.children = at < 0 ? [] : children.slice(at + 1);
        if (!inline.children.length) { list[i + 1].hidden = true; list[i + 3].hidden = true; }
        else list[i + 1].map = null;
      } else if (token.type === "blockquote_close") {
        const tag = open.pop();
        if (tag) token.meta = { alert: tag };
      } else if (token.type === "list_item_open") {
        const inline = list[i + 1]?.type === "paragraph_open" ? list[i + 2] : null;
        const first = inline?.children[0];
        const match = first?.type === "text" ? /^\[([ xX])\](?:[ \t]|$)/.exec(first.content) : null;
        if (!match) continue;
        first.content = first.content.slice(match[0].length);
        token.meta = { task: match[1] !== " " };
      }
    }
  });

  const { rules } = md.renderer;
  const range = (token, env) => {
    if (!token.map) return "";
    let end = token.map[1];
    while (end > token.map[0] + 1 && !env.lines[end - 1]?.trim()) end--;
    const start = token.map[0] + env.offset + 1;
    return ` data-source-line="${start}" data-source-start="${start}" data-source-end="${end + env.offset}"`;
  };
  /** The authored blank lines above a top-level block. */
  const blanks = (token, env) => {
    if (token.level !== 0 || !token.map) return "";
    let count = 0;
    while (env.lines[token.map[0] - 1 - count] !== undefined && !env.lines[token.map[0] - 1 - count].trim()) count++;
    // The later lines of a formula are blank only here, where one word stands for it.
    const math = /MdPreviewMathBlock(\d+)Token/.exec(env.lines[token.map[0] - 1 - count] ?? "");
    if (math) count = Math.max(count - env.math[math[1]].lines + 1, 0);
    return '<div class="md-source-blank-line" aria-hidden="true"></div>\n'.repeat(count);
  };
  for (const [type, attributes] of Object.entries({
    paragraph_open: null, heading_open: null, bullet_list_open: null, table_open: null,
    dl_open: null, dt_open: null, dd_open: null,
    ordered_list_open: (token, list, index) => {
      const start = Number(token.attrGet("start") ?? 1);
      let count = 0;
      for (let i = index + 1; list[i].level > token.level; i++) {
        if (list[i].type === "list_item_open" && list[i].level === token.level + 1) count++;
      }
      return (start === 1 ? "" : ` start="${start}"`) + digits(start + Math.max(count, 1) - 1);
    },
  })) {
    rules[type] = (list, index, _options, env) => {
      const token = list[index];
      if (token.hidden) return "";
      return `${blanks(token, env)}<${token.tag}${attributes?.(token, list, index) ?? ""}${range(token, env)}>${/list|table|dl/.test(type) ? "\n" : ""}`;
    };
  }
  rules.list_item_open = (list, index, _options, env) => {
    const { meta, map } = list[index];
    const spaced = list[index - 1]?.type === "list_item_close" && map && !env.lines[map[0] - 1]?.replace(/[>\s]/g, "");
    if (meta?.task === undefined) return `<li${spaced ? ' class="md-spaced"' : ""}${range(list[index], env)}>`;
    return `<li class="task-list-item${spaced ? " md-spaced" : ""}"${range(list[index], env)}><input type="checkbox" class="task-list-item-checkbox"${meta.task ? ' checked=""' : ""} /> `;
  };
  rules.blockquote_open = (list, index, options, env) => {
    const token = list[index];
    const alert = token.meta?.alert;
    if (!alert) return `${blanks(token, env)}<blockquote${range(token, env)}>\n`;
    const [wrapper, title] = alert.fold ? ["details", "summary"] : ["div", "p"];
    const fold = alert.fold ? ` data-md-fold="${alert.fold}"${alert.fold === "open" ? ' open=""' : ""}` : "";
    const icon = `<svg class="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="${tokens.alertIcons[alert.kind]}"></path></svg>`;
    const words = token.meta.title ? md.renderer.renderInline(token.meta.title, options, env) : escapeHTML(alert.title);
    return `${blanks(token, env)}<${wrapper} class="markdown-alert markdown-alert-${alert.kind}"${fold}${range(token, env)}>\n<${title} class="markdown-alert-title">${icon} <span>${words}</span></${title}>\n`;
  };
  rules.blockquote_close = (list, index) => {
    const alert = list[index].meta?.alert;
    return `</${alert ? (alert.fold ? "details" : "div") : "blockquote"}>\n`;
  };
  rules.hr = (list, index, _options, env) => `${blanks(list[index], env)}<hr${range(list[index], env)} />\n`;
  rules.html_block = (list, index, _options, env) => blanks(list[index], env) + list[index].content;
  rules.softbreak = (_list, _index, _options, env) => (env.strict ? "\n" : "<br />\n");
  rules.hardbreak = () => "<br />\n";
  rules.code_block = (list, index, _options, env) =>
    `${blanks(list[index], env)}<pre${range(list[index], env)}><code>${escapeHTML(list[index].content)}</code></pre>\n`;
  rules.fence = (list, index, _options, env) => {
    const token = list[index];
    const label = token.info.trim().replace(/^\{\.?|\}$/g, "").split(/[\s,{]/)[0];
    const language = label.toLowerCase();
    if (language === "mermaid") {
      return `${blanks(token, env)}<figure${range(token, env)} class="mermaid-figure" tabindex="0" role="img" aria-label="Mermaid diagram">
<div class="mermaid-stage"><div class="mermaid">${escapeHTML(token.content)}</div></div>\n${DIAGRAM_HUD}\n</figure>\n`;
    }
    const name = label ? ` class="language-${escapeHTML(LANGUAGE_ALIASES[language] ?? language)}"` : "";
    return `${blanks(token, env)}<pre${range(token, env)} data-code-language="${escapeHTML(label || "code")}"><code${name}>${escapeHTML(token.content)}</code></pre>\n`;
  };
  const cell = (tag) => (list, index) => {
    const align = /text-align:(\w+)/.exec(list[index].attrGet("style") ?? "")?.[1];
    return `<${tag}${align ? ` align="${align}"` : ""}>`;
  };
  rules.th_open = cell("th");
  rules.td_open = cell("td");
  // Strikethrough is <del>, as cmark writes it.
  rules.s_open = () => "<del>";
  rules.s_close = () => "</del>";
  // `:beer:`, but not smileys such as `:)`.
  md.use(emoji, { defs: emojiNames });
  // DOMPurify checks addresses after this; keep relative and odd ones as written.
  md.validateLink = () => true;
  return md;
}

const parser = createParser();

function renderBody(markdown, offset, options) {
  const math = extractMath(markdown);
  const env = { offset, strict: options.strictLineBreaks, lines: math.markdown.split("\n"), math: math.blocks };
  return renderMath(parser.render(math.markdown, env), math);
}

/** Renders a whole document. */
export function render(source, options = {}) {
  const markdown = source.replace(/\r\n?/g, "\n");
  const front = splitFrontmatter(markdown);
  const footnotes = extractFootnotes(front.body);
  const body = restore(renderBody(footnotes.markdown, front.offset, options), "MdPreviewFootnoteRef",
    footnotes.references.map((reference) =>
      `<sup class="footnote-ref"><a id="${referenceID(reference)}" href="#fn-${reference.number}" aria-label="Footnote ${reference.number}">${reference.number}</a></sup>`));
  return renderFrontmatter(front) + body + renderFootnotes(footnotes, front.offset, options);
}

/** The headings of a document: `{ level, text, line }`, lines counted from 1. */
export function outline(source) {
  const front = splitFrontmatter(source.replace(/\r\n?/g, "\n"));
  const list = parser.parse(front.body, { offset: 0, lines: [] });
  return list.flatMap((token, index) => {
    if (token.type !== "heading_open") return [];
    const text = list[index + 1].children
      .map((child) => (["text", "code_inline", "emoji"].includes(child.type) ? child.content : /break/.test(child.type) ? " " : "")).join("").trim();
    return [{ level: Number(token.tag[1]), text, line: token.map[0] + front.offset + 1 }];
  });
}

/** The source with the task on `line` (from 1) checked or unchecked; null when there is none. */
export function toggleTask(source, line, checked) {
  const lines = source.split("\n");
  const next = lines[line - 1]?.replace(/^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)+\[)[ xX](\])/, `$1${checked ? "x" : " "}$2`);
  if (next === undefined || next === lines[line - 1]) return null;
  lines[line - 1] = next;
  return lines.join("\n");
}
