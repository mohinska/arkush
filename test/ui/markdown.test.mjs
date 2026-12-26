import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chrome, open, wait } from "./page.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");

/** Where the text of every source line starts: [left, top] by line. */
async function starts(source, mode, options) {
  const lines = source.split("\n")
    .map((line) => line.replace(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?/, "").replace(/^#+\s+/, "").replace(/^\[![^\]]+\]\s*/, "").trim())
    .filter((line) => line.length > 2 && !/^(```|[|-]{3}|\|)/.test(line));
  const tab = await open("markdown", source, { height: 4000, ...options, settings: { defaultMode: mode, showOutline: false } });
  // Without the cursor in it, Edit Mode shows no source marks.
  await tab.page.evaluate(() => document.activeElement.blur());
  await wait(300);
  const places = await tab.page.evaluate((lines, mode) => {
    const page = document.querySelector(mode === "read" ? "#reader article" : "#editor .cm-content");
    const nodes = [];
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let from = 0;
    return lines.map((line) => {
      const start = line.replace(/[*_`]/g, "").slice(0, 14);
      for (let i = from; i < nodes.length; i++) {
        const text = nodes[i].data;
        let at = text.indexOf(start);
        // Colored code is split into several nodes.
        if (at < 0 && text.trim().length > 2 && start.startsWith(text.trimStart())) at = text.length - text.trimStart().length;
        if (at < 0) continue;
        from = i;
        const range = document.createRange();
        range.setStart(nodes[i], at);
        range.setEnd(nodes[i], at + 1);
        const box = range.getBoundingClientRect();
        return [box.left, box.top];
      }
      return null;
    });
  }, lines, mode);
  assert.deepEqual(tab.errors, []);
  await tab.close();
  return { lines, places };
}

for (const file of ["layout.md", "loose.md"]) {
  for (const options of [{ width: 620 }, { width: 1200, dark: true }]) {
    test(`${file} at ${options.width}px: every line starts at the same place in both modes`, { skip: !chrome }, async () => {
      const source = read(file);
      const reading = await starts(source, "read", options);
      const editing = await starts(source, "edit", options);
      let drift = 0;
      reading.lines.forEach((line, index) => {
        const [a, b] = [reading.places[index], editing.places[index]];
        assert.ok(a && b, `"${line}" is on both pages`);
        assert.ok(Math.abs(a[0] - b[0]) <= 1, `"${line}" starts at ${a[0]} in Read Mode and ${b[0]} in Edit Mode`);
        // The toolbar of Edit Mode can take a second row, so gaps are compared, not places.
        const shift = b[1] - a[1];
        if (index) assert.ok(Math.abs(shift - drift) <= 2, `the gap above "${line}" differs by ${shift - drift}`);
        drift = shift;
      });
    });
  }
}

test("indents grow by one step per level", { skip: !chrome }, async () => {
  const { lines, places } = await starts(read("layout.md"), "edit", { width: 1200 });
  const left = (line) => places[lines.indexOf(line)][0] - places[lines.indexOf("Heading one")][0];
  assert.deepEqual(["bullet one", "nested two", "nested three", "nested four"].map(left), [32, 64, 96, 128]);
  assert.deepEqual(["four spaces", "nested by four", "nested by eight", "nested by tab"].map(left), [32, 64, 96, 64]);
  assert.deepEqual(["A quotation.", "bullet in a quote", "nested in a quote", "A quote in a quote.", "quote in an item"].map(left), [20, 52, 84, 40, 52]);
  assert.deepEqual(["Text in a callout.", "bullet in a callout", "nested in a callout"].map(left), [20, 52, 84]);
});

test("GitHub's colors, light and dark, in both modes", { skip: !chrome }, async () => {
  for (const mode of ["read", "edit"]) {
    for (const [settings, dark, page, text] of [
      [{ theme: "auto" }, false, "rgb(255, 255, 255)", "rgb(31, 35, 40)"], [{ theme: "auto" }, true, "rgb(13, 17, 23)", "rgb(240, 246, 252)"],
      [{ theme: "light" }, true, "rgb(255, 255, 255)", "rgb(31, 35, 40)"], [{ theme: "dark" }, false, "rgb(13, 17, 23)", "rgb(240, 246, 252)"],
      // A theme of an earlier version.
      [{ theme: "Paper" }, true, "rgb(13, 17, 23)", "rgb(240, 246, 252)"],
    ]) {
      const tab = await open("markdown", "# One\n\nText `code`", { dark, settings: { ...settings, defaultMode: mode } });
      assert.deepEqual(await tab.page.evaluate((mode) => [getComputedStyle(document.body).backgroundColor,
        getComputedStyle(document.querySelector(mode === "read" ? "article p" : ".cm-line:last-child")).color], mode), [page, text]);
      await tab.close();
    }
  }
});

test("a callout and a footnote show their source where the cursor is", { skip: !chrome }, async () => {
  const tab = await open("markdown", "Beans.[^a]\n\n> [!TIP]\n> Rinse\n\n[^a]: Fresh", { settings: { defaultMode: "edit" } });
  const lines = () => tab.page.$$eval("#editor .cm-line", (list) => list.map((line) => line.textContent));
  const click = async (selector) => { await (await tab.page.$(selector)).click(); await wait(200); };
  assert.ok((await lines()).includes("Tip"));
  await click(".mdp-callout-label");
  assert.ok((await lines()).some((line) => line.includes("[!TIP]")));
  await click(".mdp-footnote-ref");
  assert.ok((await lines()).includes("Beans.[^a]"));
  assert.ok((await lines()).includes("Tip"));
  await tab.close();
});
