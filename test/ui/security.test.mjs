import assert from "node:assert/strict";
import { test } from "node:test";
import { zipSync } from "fflate";
import { chrome, open, wait } from "./page.mjs";

// Files made to do harm. `hacked` is set when any of their scripts runs.
const attack = `# Hi

<script>window.hacked = 1</script>
<script src="/test/ui/evil.js"></script>
<img src="x" onerror="window.hacked = 2">
<svg onload="window.hacked = 3"><script>window.hacked = 4</script><a xlink:href="javascript:window.hacked=5"><text y="20">a</text></a></svg>
<iframe srcdoc="<script>parent.hacked = 6</script>"></iframe>
<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=window.hacked=7&gt;">
<form action="https://example.com"><button>Send</button></form>
<style>* { display: none }</style>
<base href="https://example.com/"><meta http-equiv="refresh" content="0;url=https://example.com">
<a id="js" href="javascript:window.hacked=8">js</a> <a href="command:workbench.action.quit">command</a>

[link](javascript:window.hacked=9) [data](data:text/html,<script>window.hacked=10</script>)

| a |
| - |
| <img src=x onerror=window.hacked=11> |

$\\href{javascript:window.hacked=12}{x}$ $\\htmlData{x=y}{z}$

\`\`\`mermaid
flowchart LR
    A["<img src=x onerror=window.hacked=13>"] --> B[b]
    click A "javascript:window.hacked=14"
\`\`\`

- [ ] <img src=x onerror=window.hacked=15>
`;

for (const mode of ["read", "edit"]) {
  test(`a harmful Markdown document in ${mode} mode runs nothing`, { skip: !chrome }, async () => {
    const tab = await open("markdown", attack, { settings: { defaultMode: mode } });
    await wait(800);
    const at = tab.page.url();
    await tab.page.evaluate(() => { for (const link of document.querySelectorAll("#reader a, #editor a")) link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
    await wait(200);
    const found = await tab.page.evaluate(() => ({
      hacked: window.hacked ?? null,
      tags: document.querySelectorAll("article script, article iframe, article form, article style, article base, article meta, .cm-content script, .cm-content iframe, .cm-content form, .cm-content base").length,
      handlers: [...document.querySelectorAll("article *, .cm-content *")].filter((node) => [...node.attributes].some(({ name }) => name.startsWith("on"))).length,
    }));
    assert.deepEqual(found, { hacked: null, tags: 0, handlers: 0 });
    assert.equal(tab.page.url(), at, "the page stays where it is");
    await tab.close();
  });
}

test("cells and keys of a table are text, not HTML", { skip: !chrome }, async () => {
  const evil = "<img src=x onerror=window.hacked=1>";
  for (const [name, data] of [["a.csv", `${evil},b\n${evil},2\n`], ["a.jsonl", `${JSON.stringify({ [evil]: evil, b: { [evil]: [evil] } })}\n`]]) {
    const tab = await open("table", data, { name });
    await tab.page.focus(".tbl-scroll");
    await tab.page.keyboard.press("ArrowDown");
    await tab.run("expandCell");
    await wait(300);
    assert.deepEqual(await tab.page.evaluate(() => [window.hacked ?? null, document.querySelectorAll(".tbl img").length]), [null, 0], name);
    await tab.close();
  }
});

test("a workbook that unpacks without end is refused", { skip: !chrome }, async () => {
  // The sizes in the list of files say 3 GB; nothing is unpacked before they are read.
  const zip = zipSync({ "xl/workbook.xml": Uint8Array.from({ length: 4_000_000 }, () => Math.random() * 256) });
  const view = new DataView(zip.buffer);
  for (let at = 0; at < zip.length - 4; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 3_000_000_000, true);
  const tab = await open("table", Buffer.from(zip), { name: "a.xlsx" });
  await wait(300);
  assert.match(await tab.text(".mdp-message"), /more than 2 GB/);
  await tab.close();
});
