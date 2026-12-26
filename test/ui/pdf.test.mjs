import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chrome, open, wait } from "./page.mjs";

const original = readFileSync(new URL("coffee.pdf", import.meta.url));

async function openPDF(data = original, options) {
  const tab = await open("pdf", data, options);
  await tab.page.waitForSelector(".textLayer span", { timeout: 10000 });
  await wait(500);
  return Object.assign(tab, {
    /** Selects from a character of one line to a character of another. */
    select: (from, start, to, end) => tab.page.evaluate((from, start, to, end) => {
      const lines = [...document.querySelectorAll(".textLayer span")].filter((span) => /Rinse/.test(span.textContent));
      getSelection().setBaseAndExtent(lines[from].firstChild, start, lines[to].firstChild, end);
    }, from, start, to, end),
    key: async (key, ...held) => {
      for (const name of held) await tab.page.keyboard.down(name);
      await tab.page.keyboard.press(key);
      for (const name of held) await tab.page.keyboard.up(name);
      await wait(500);
    },
    saved: async () => Buffer.from(await tab.page.evaluate(() => {
      let text = "";
      for (const byte of saves.at(-1)) text += String.fromCharCode(byte);
      return btoa(text);
    }), "base64"),
    saves: () => tab.page.evaluate(() => saves.length),
    highlights: () => tab.page.$$eval(".highlightEditor", (list) => list.length),
  });
}

test("a highlight is saved at once, and undo gives the file back", { skip: !chrome }, async () => {
  const tab = await openPDF();
  await tab.select(1, 5, 2, 20);
  await wait(200);
  assert.equal(await tab.saves(), 0, "selecting alone changes nothing");
  await tab.run("highlight");
  await wait(300);
  const file = await tab.saved();
  assert.ok(file.subarray(0, original.length).equals(original), "the old file is the start of the new one");
  assert.match(file.toString("latin1"), /\/Subtype ?\/Highlight/);
  await tab.key("KeyZ", "Control");
  assert.ok((await tab.saved()).equals(original));
  await tab.key("KeyZ", "Control", "Shift");
  assert.ok((await tab.saved()).length > original.length);
  assert.equal(await tab.text(".mdp-status"), "Saved");
  assert.deepEqual(tab.errors, []);
  await tab.close();

  // The next time: the highlight is there, can be taken away, and brought back.
  const again = await openPDF(file);
  assert.equal(await again.highlights(), 1);
  const box = await (await again.page.$(".highlightEditor")).boundingBox();
  await again.page.mouse.click(box.x + box.width / 2, box.y + 8);
  await wait(300);
  await again.run("deleteHighlight");
  assert.equal(await again.highlights(), 0);
  assert.equal(await again.saves(), 1);
  await again.key("KeyZ", "Control");
  assert.equal(await again.highlights(), 1);
  await again.close();
});

test("the menu of a highlight shows its color, recolors and deletes", { skip: !chrome }, async () => {
  const tab = await openPDF();
  await tab.run("color3");
  await tab.select(1, 5, 1, 50);
  await tab.run("highlight");
  await tab.run("color1");
  const box = await (await tab.page.$(".highlightEditor")).boundingBox();
  await tab.page.mouse.click(box.x + box.width / 2, box.y + 8);
  await wait(400);
  const marked = () => tab.page.$$eval('.mdp-ink-menu [aria-checked="true"]', (dots) => dots.map((dot) => dot.title));
  assert.deepEqual(await marked(), ["Blue"]);
  await (await tab.page.$('.mdp-ink-menu [title="Pink"]')).click();
  await wait(400);
  assert.deepEqual(await marked(), ["Pink"]);
  assert.equal(await tab.saves(), 2);
  await (await tab.page.$('.mdp-ink-menu [data-run="deleteHighlight"]')).click();
  await wait(400);
  assert.equal(await tab.highlights(), 0);
  assert.ok((await tab.saved()).equals(original));
  await tab.close();
});

test("find, pages and contents", { skip: !chrome }, async () => {
  const tab = await openPDF();
  await tab.run("find");
  await tab.page.keyboard.type("filter");
  await wait(1200);
  assert.match(await tab.text(".mdp-count"), /of 120$/);
  await tab.run("highlight");
  await wait(300);
  assert.equal(await tab.saves(), 1, "the match is highlighted");
  await tab.key("Escape");
  await tab.run("nextPage");
  const page = () => tab.page.$eval(".mdp-page input", (input) => input.value);
  assert.equal(await page(), "2");
  await tab.page.evaluate(() => [...document.querySelectorAll(".mdp-outline button")].at(-1).click());
  await wait(800);
  assert.equal(await page(), "6");
  assert.equal(await tab.text(".mdp-outline .is-current"), "Sources");
  await tab.close();
});

test("a file changed by another program keeps the place, and a half-written one is ignored", { skip: !chrome }, async () => {
  const tab = await openPDF();
  await tab.run("nextPage");
  await tab.send("file", original);
  await wait(1200);
  assert.equal(await tab.page.$eval(".mdp-page input", (input) => input.value), "2");
  await tab.send("file", Buffer.from("%PDF-1.7 half"));
  await wait(600);
  assert.ok((await tab.page.$$(".textLayer span")).length);
  await tab.close();
});

test("a save that fails says so", { skip: !chrome }, async () => {
  const tab = await openPDF();
  await tab.page.evaluate(() => { window.saveProblem = "no space"; });
  await tab.select(3, 0, 3, 9);
  await tab.run("highlight");
  await wait(300);
  assert.equal(await tab.text(".mdp-status"), "Not saved");
  await tab.close();
});
