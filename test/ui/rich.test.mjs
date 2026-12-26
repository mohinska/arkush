import assert from "node:assert/strict";
import { test } from "node:test";
import { chrome, open, wait } from "./page.mjs";

// Edit Mode without Markdown marks, from the keyboard of a real page.
async function edit(source, options) {
  const tab = await open("markdown", source, { ...options, settings: { defaultMode: "edit", showOutline: false } });
  await tab.page.focus(".cm-content");
  const { keyboard } = tab.page;
  const press = async (...keys) => {
    for (const key of keys) {
      const [, name, times] = /^(.*?)(?:\*(\d+))?$/.exec(key);
      const parts = name.split("+");
      for (let i = 0; i < Number(times ?? 1); i++) {
        for (const held of parts.slice(0, -1)) await keyboard.down(held);
        await keyboard.press(parts.at(-1));
        for (const held of parts.slice(0, -1).reverse()) await keyboard.up(held);
      }
    }
    await wait(30);
  };
  return Object.assign(tab, {
    press,
    type: async (text) => { await keyboard.type(text); await wait(30); },
    /** Puts the cursor after so many visible letters; a line end counts as one. */
    at: (letters) => press("Control+Home", ...(letters ? [`ArrowRight*${letters}`] : [])),
    markdown: async () => {
      const id = Math.random();
      await tab.page.evaluate((id) => window.postMessage({ type: "flush", id }, "*"), id);
      return (await tab.page.waitForFunction((id) => posted.find((message) => message.type === "flushed" && message.id === id), {}, id)).evaluate((message) => message.text);
    },
    seen: () => tab.page.$$eval("#editor .cm-line", (lines) => lines.map((line) => line.innerText.replace(/\u200b/g, "")).join("\n")),
  });
}

/** `[document, letters before the cursor, what to do, the document after]` */
const cases = {
  "typing at the edges of a style": [
    ["one **bold** two", 8, (t) => t.type("er"), "one **bolder** two"],
    ["one **bold** two", 4, (t) => t.type("x"), "one x**bold** two"],
    ["one **bold** two", 9, (t) => t.type("x"), "one **bold** xtwo"],
    ["one **bold**", 8, (t) => t.type(" and more"), "one **bold and more**"],
    ["one **bold**", 8, (t) => t.type(" "), "one **bold** "],
    ["a `code`", 6, (t) => t.type(" b"), "a `code` b"],
    ["a [link](http://x.y) b", 6, (t) => t.type("s"), "a [link](http://x.y)s b"],
    ["***both***", 4, (t) => t.type(" x"), "***both x***"],
  ],
  "styles from the keyboard": [
    ["ab", 1, async (t) => { await t.press("Control+b"); await t.type("x y"); await t.press("Control+b"); await t.type("z"); }, "a**x y**zb"],
    ["", 0, async (t) => { await t.press("Control+b"); await t.press("Control+i"); await t.type("both"); await t.press("Control+i"); await t.press("Control+b"); await t.type(" no"); }, "***both*** no"],
    ["", 0, async (t) => { await t.press("Control+b", "Control+b"); await t.type("x"); }, "x"],
    ["one two three", 4, async (t) => { await t.press("Shift+ArrowRight*3", "Control+b"); }, "one **two** three"],
    ["one **two** three", 4, async (t) => { await t.press("Shift+ArrowRight*3", "Control+b"); }, "one two three"],
    ["**one two three**", 4, async (t) => { await t.press("Shift+ArrowRight*3", "Control+b"); }, "**one** two **three**"],
    ["**one** two", 0, async (t) => { await t.press("Shift+End", "Control+b"); }, "**one two**"],
    ["one *two three* four", 0, async (t) => { await t.press("Shift+ArrowRight*7", "Control+b"); }, "**one** ***two** three* four"],
    ["- one\n- two", 0, async (t) => { await t.press("Control+a", "Control+b"); }, "- **one**\n- **two**"],
    ["one **two** three", 6, async (t) => { await t.press("Control+b"); }, "one two three"],
    ["x **y** z", 0, async (t) => { await t.press("Control+a"); await t.run("code"); }, "`x y z`"],
  ],
  "deleting": [
    ["one **bold** two", 8, (t) => t.press("Backspace"), "one **bol** two"],
    ["one **bold** two", 9, (t) => t.press("Backspace"), "one **bold**two"],
    ["one **bold** two", 4, (t) => t.press("Delete"), "one **old** two"],
    ["one **bold** two", 8, (t) => t.press("Backspace*4"), "one  two"],
    ["one **bold** two", 4, (t) => t.press("Backspace"), "one**bold** two"],
    ["one **bold t** two", 10, async (t) => { await t.press("Backspace"); await t.type("x"); }, "one **bold x** two"],
    ["one **bold t** two", 10, async (t) => { await t.press("Backspace"); }, "one **bold**  two"],
    ["one **bold** two", 2, (t) => t.press("Shift+ArrowRight*4", "Delete"), "on**ld** two"],
    ["one **bold** two", 6, (t) => t.press("Shift+ArrowRight*4", "Delete"), "one **bo**wo"],
    ["one **bold** two", 4, async (t) => { await t.press("Shift+ArrowRight*4"); await t.type("new"); }, "one **new** two"],
    ["one **bold** two", 11, (t) => t.press("Control+Backspace"), "one **bold** o"],
    ["a [link](http://x.y) b", 6, (t) => t.press("Backspace*4"), "a  b"],
    ["a :beer: b", 3, (t) => t.press("Backspace"), "a  b"],
    ["a \\* b", 3, (t) => t.press("Backspace"), "a  b"],
    ["one\n## two", 3, (t) => t.press("Delete"), "onetwo"],
    ["one\n\n---\n\ntwo", 0, (t) => t.press("Control+End", "Home", "Backspace*3"), "one\ntwo"],
  ],
  "blocks": [
    ["# Title", 0, (t) => t.type("A "), "# A Title"],
    ["# Title", 0, (t) => t.press("Backspace"), "Title"],
    ["# Title", 0, (t) => t.press("Enter"), "\n# Title"],
    ["# Title", 5, async (t) => { await t.press("Enter"); await t.type("x"); }, "# Title\nx"],
    ["one", 0, async (t) => { await t.run("h2"); await t.type("x"); }, "## xone"],
    ["- one **two**", 7, async (t) => { await t.press("Enter"); await t.type("x"); }, "- one **two**\n- x"],
    ["- **one two**", 3, async (t) => { await t.press("Enter"); await t.type("x "); }, "- **one**\n- **x two**"],
    ["> quote", 0, (t) => t.type("a "), "> a quote"],
    ["a\n\n- b", 2, async (t) => { await t.press("ArrowRight"); await t.type("x"); }, "a\n\n- xb"],
    ["a\n\n- b", 3, async (t) => { await t.press("ArrowRight", "ArrowLeft"); await t.type("x"); }, "a\n\n- xb"],
    ["", 0, async (t) => { await t.type("# Title"); await t.press("Enter"); await t.type("- item"); await t.press("Enter"); await t.type("**bold** and *it*"); }, "# Title\n- item\n- **bold** and *it*"],
    ["a\n\n```js\nlet x\n```\n\nb", 0, async (t) => { await t.press("ArrowDown*2", "Home"); await t.type("y"); }, "a\n\n```js\nylet x\n```\n\nb"],
    ["a\n\n```js\nlet x\n```\nb", 0, async (t) => { await t.press("ArrowDown*2", "Home", "Backspace"); }, "a\n\n```js\nlet x\n```\nb"],
    ["a\n\n```js\nlet x\n```\nb", 0, async (t) => { await t.press("Control+End", "Home", "Backspace"); await t.type("y"); }, "a\n\n```js\nlet xy\n```\nb"],
    ["```js\nlet x\n```", 0, async (t) => { await t.press("Control+End", "ArrowDown"); await t.type("after"); }, "```js\nlet x\n```\nafter"],
  ],
};
for (const [title, list] of Object.entries(cases)) {
  test(`Edit Mode: ${title}`, { skip: !chrome }, async () => {
    for (const [source, letters, act, wanted] of list) {
      const tab = await edit(source);
      await tab.at(letters);
      await act(tab);
      const got = await tab.markdown();
      assert.equal(got, wanted, `${JSON.stringify(source)} at ${letters}: ${act}`);
      assert.deepEqual(tab.errors, []);
      await tab.close();
    }
  });
}

test("Edit Mode: nothing moves and no marks show, wherever the cursor goes", { skip: !chrome }, async () => {
  const source = "# One :beer:\n\nText **bold *both* x** and ==mark== `code` [link](http://x.y) \\*\n\n- item\n- [ ] task\n\n1. first\n\n> quote[^a]\n\n> [!TIP]\n> Rinse\n\n---\n\n```js\nlet x = 1\n```\n\n[^a]: Note";
  const tab = await edit(source);
  const places = () => tab.page.$$eval("#editor .cm-line", (lines) => lines.map((line) => { const box = line.getBoundingClientRect(); return [Math.round(box.top), Math.round(box.height)]; }));
  await tab.press("Control+Home");
  const before = await places();
  const text = await tab.seen();
  assert.doesNotMatch(text, /\*\*|==|`|\]\(|\[!|#|^>|\[\^|:beer:/m);
  assert.match(text, /🍺/);
  for (let i = 0; i < 75; i++) {
    await tab.press("ArrowRight");
    if (i % 5) continue;
    assert.deepEqual(await places(), before, `after ${i} steps`);
    assert.equal(await tab.seen(), text);
  }
  await tab.press("Control+End");
  for (let i = 0; i < 25; i++) { await tab.press("ArrowUp"); assert.deepEqual(await places(), before); }
  assert.equal(await tab.markdown(), source, "moving changes nothing");
  await tab.close();
});

test("Edit Mode: random typing never leaves marks on screen", { skip: !chrome }, async () => {
  let seed = 11;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const source = "Some **bold words** and *slanted ones* here ~~gone~~ now.\n\n- item **with bold**\n- ==marked== item\n\n## Heading *two*";
  for (let round = 0; round < 4; round++) {
    const tab = await edit(source);
    await tab.at(random(60));
    const log = [];
    for (let i = 0; i < 60; i++) {
      const act = ["ArrowRight*3", "ArrowLeft*4", "Backspace", "Backspace*3", "Delete", "Shift+ArrowRight*4", "Shift+ArrowLeft*5", "Control+b", "Control+i", "Enter", "a", "b", "Space", "Space", "c", "Control+ArrowRight", "Control+Backspace", "End", "Home", "ArrowDown", "Control+z"][random(21)];
      log.push(act);
      await tab.press(act);
      const text = await tab.seen();
      assert.doesNotMatch(text, /[*=~#]/, `${log.join(" ")}\n${await tab.markdown()}`);
    }
    assert.deepEqual(tab.errors, []);
    await tab.close();
  }
});

test("Edit and Plain: modes, links and emoji", { skip: !chrome }, async () => {
  const tab = await edit("See docs :+1:");
  await tab.at(4);
  await tab.press("Shift+ArrowRight*4");
  await tab.run("link");
  await tab.type("example.com/a");
  await tab.press("Enter");
  assert.equal(await tab.markdown(), "See [docs](https://example.com/a) :+1:");
  await tab.press("ArrowLeft*2");
  await tab.run("link");
  assert.equal(await tab.page.$eval(".mdp-link input", (input) => input.value), "https://example.com/a");
  await tab.page.click("[data-link=remove]");
  assert.equal(await tab.markdown(), "See docs :+1:");
  const mode = () => tab.page.$eval('[data-mode][aria-checked="true"]', (button) => button.dataset.mode);
  await tab.run("toggleSource");
  assert.equal(await mode(), "plain");
  assert.match(await tab.seen(), /:\+1:/);
  await tab.run("toggleMode");
  assert.equal(await mode(), "read");
  assert.match(await tab.text("article"), /docs 👍/);
  await tab.run("toggleMode");
  assert.equal(await mode(), "plain");
  await tab.run("toggleSource");
  assert.equal(await mode(), "edit");
  assert.match(await tab.seen(), /👍/);
  assert.deepEqual(tab.errors, []);
  await tab.close();
});
