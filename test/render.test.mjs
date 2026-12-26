import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const load = async (entry) => {
  const { outputFiles: [file] } = await build({ entryPoints: [entry], bundle: true, minify: true, format: "esm", write: false, platform: "node" });
  return import(`data:text/javascript;base64,${Buffer.from(file.contents).toString("base64")}`);
};
const { render, outline, toggleTask } = await load("webview/render.js");
const { changedSpan } = await load("src/textDiff.ts");

test("blocks carry their source lines", () => {
  const html = render("---\ntitle: A\n---\n\n# One\n\ntext\nmore\n");
  assert.match(html, /<h1 data-source-line="5" data-source-start="5" data-source-end="5">One<\/h1>/);
  assert.match(html, /<p data-source-line="7" data-source-start="7" data-source-end="8">text<br \/>\nmore<\/p>/);
  assert.match(html, /class="md-frontmatter"/);
});

test("strict line breaks join lines", () => {
  assert.match(render("a\nb", { strictLineBreaks: true }), /a\nb/);
});

test("alerts: kinds, aliases, titles and folds", () => {
  const note = render("> [!NOTE]\n> Body **bold**");
  assert.match(note, /<div class="markdown-alert markdown-alert-note"[^>]*>\n<p class="markdown-alert-title"><svg.*<\/svg> <span>Note<\/span><\/p>/);
  assert.match(note, /<p>Body <strong>bold<\/strong><\/p>/);
  assert.match(render("> [!faq]- Why *so*?\n> x"), /<details class="markdown-alert markdown-alert-question" data-md-fold="closed"[^>]*>\n<summary.*Why <em>so<\/em>\?<\/span><\/summary>/s);
  assert.match(render("> plain"), /<blockquote/);
});

test("math: inline, display, fenced, prices, quotes", () => {
  assert.match(render("a $x_1 + x_2$ b"), /<span class="math math-inline">x_1 \+ x_2<\/span>/);
  assert.match(render("$$\n\\int_0^1\n$$"), /<div data-source-line="1" data-source-start="1" data-source-end="3" class="math math-display">\n\\int_0\^1\n<\/div>/);
  assert.match(render("```math\na<b\n```"), /class="math math-display">a&lt;b<\/div>/);
  assert.doesNotMatch(render("costs $5 and $10"), /math/);
  assert.doesNotMatch(render("`$x$`"), /math/);
  assert.match(render("> $$\n> a\n> $$"), /math-display">\na\n</);
});

test("footnotes", () => {
  const html = render("One[^a] two[^a] and `[^a]`.\n\n[^a]: Note *here*.\n\nAfter");
  assert.match(html, /<sup class="footnote-ref"><a id="fnref-1" href="#fn-1"/);
  assert.match(html, /id="fnref-1-2"/);
  assert.match(html, /<code>\[\^a\]<\/code>/);
  assert.match(html, /<li id="fn-1">[\s\S]*Note <em>here<\/em>\. <span class="footnote-backrefs">/);
  assert.match(html, /data-source-line="5"[^>]*>After/);
});

test("code, diagrams, highlights, lists", () => {
  assert.match(render("```python\nx\n```"), /<pre[^>]*data-code-language="python"><code class="language-python">x\n<\/code><\/pre>/);
  assert.match(render("```mermaid\nflowchart LR\nA-->B\n```"), /<figure[^>]*class="mermaid-figure"[\s\S]*A--&gt;B/);
  assert.match(render("a ==b *c*== d"), /<mark class="md-highlight">b <em>c<\/em><\/mark>/);
  assert.match(render("a == b"), /a == b/);
  assert.match(render("100. a\n101. b"), /<ol start="100" data-mdp-digits="3"/);
  assert.match(render("~~a~~"), /<del>a<\/del>/);
  assert.match(render("- [x] done\n- [ ] open"), /class="task-list-item"[^>]*><input type="checkbox" class="task-list-item-checkbox" checked="" \/> done/);
});

test("definition lists", () => {
  const html = render("Apple\n:   A fruit of\n    the family.\n\nOrange\n:   Citrus **tree**.\n:   A color.\n\nafter");
  assert.match(html, /<dl data-source-line="1"[^>]*>\n<dt[^>]*>Apple<\/dt>\s*<dd[^>]*>/);
  assert.equal(html.match(/<dt/g).length, 2);
  assert.equal(html.match(/<dd/g).length, 3);
  assert.match(html, /<strong>tree<\/strong>/);
  assert.match(html, /<\/dl>[\s\S]*<p[^>]*>after<\/p>/);
  for (const text of ["takes\n~ 5 minutes", "a\n:b", "time: now", ": alone", "```\na\n: b\n```"]) assert.doesNotMatch(render(text), /<dl/);
});

test("wiki tables", () => {
  const html = render("|| *Year* || *Low* ||  \n|| 1900 || -10 ||  \n|| `a || b` ||\n\nafter");
  assert.match(html, /<table data-source-line="1" data-source-start="1" data-source-end="3">/);
  assert.match(html, /<thead>\s*<tr>\s*<th><em>Year<\/em><\/th>\s*<th><em>Low<\/em><\/th>/);
  assert.match(html, /<td>1900<\/td>\s*<td>-10<\/td>/);
  assert.match(html, /<td><code>a \|\| b<\/code><\/td>\s*<td><\/td>/);
  assert.match(render("||~ A ||~ B ||\n|| 1 || 2 ||"), /<th>A<\/th>\s*<th>B<\/th>/);
  assert.doesNotMatch(render("|| 1 || 2 ||\n|| 3 || 4 ||"), /<th/);
  for (const text of ["||spoiler||", "if a || b || c", "```\n|| a || b ||\n```"]) assert.doesNotMatch(render(text), /<table/);
  assert.match(render("| a | b |\n| --- | --- |\n| 1 | 2 |"), /<th>a<\/th>/);
});

test("smart punctuation and links as cmark does them", () => {
  assert.match(render('"a" -- b --- c...'), /“a” – b — c…/);
  assert.match(render("(c) `--`"), /\(c\) <code>--<\/code>/);
  assert.match(render("see https://a.com/x."), /<a href="https:\/\/a\.com\/x">/);
  assert.doesNotMatch(render("readme.md"), /<a /);
});

test("outline ignores code and counts frontmatter lines", () => {
  assert.deepEqual(outline("---\na: 1\n---\n# A `b`\n\n```\n# no\n```\n\nSub\n---\n"),
    [{ level: 1, text: "A b", line: 4 }, { level: 2, text: "Sub", line: 10 }]);
});

test("a task toggles on its own line", () => {
  assert.equal(toggleTask("- [ ] a\n  - [x] b", 2, false), "- [ ] a\n  - [ ] b");
  assert.equal(toggleTask("> 1. [ ] a\r\nb", 1, true), "> 1. [x] a\r\nb");
  assert.equal(toggleTask("text", 1, true), null);
});

test("an edit is one small span that never splits a pair", () => {
  const applied = (a, b) => { const c = changedSpan(a, b); return a.slice(0, c.start) + c.text + a.slice(c.end); };
  for (const [a, b] of [["abc", "abXc"], ["aa", "aaa"], ["a\r\nb", "a\nb"], ["x😀y", "x😁y"], ["", "a"], ["abc", ""]]) assert.equal(applied(a, b), b);
  assert.equal(changedSpan("a", "a"), null);
  assert.deepEqual(changedSpan("one two", "one 2 two"), { start: 4, end: 4, text: "2 " });
});
