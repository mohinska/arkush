import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chrome, open, root, wait } from "./page.mjs";

const sample = (name) => readFileSync(`${root}samples/${name}`);

async function openTable(data, name, options) {
  const tab = await open("table", data, { name, height: 600, ...options });
  await tab.page.focus(".tbl-scroll");
  return Object.assign(tab, {
    /** The text on screen of a row of the table. */
    row: (row) => tab.page.$$eval(`.tbl-c[data-r="${row}"]`, (cells) => cells.map((cell) => cell.textContent)),
    titles: () => tab.page.$$eval(".tbl-h b", (cells) => cells.map((cell) => cell.textContent)),
    at: () => tab.page.$eval(".tbl-c.is-at", (cell) => [Number(cell.dataset.r), Number(cell.dataset.c)]),
    press: async (...keys) => {
      for (const key of keys) {
        const parts = key.split("+");
        for (const held of parts.slice(0, -1)) await tab.page.keyboard.down(held);
        await tab.page.keyboard.press(parts.at(-1));
        for (const held of parts.slice(0, -1)) await tab.page.keyboard.up(held);
        await wait(60);
      }
    },
    copied: () => tab.page.evaluate(() => {
      const data = new DataTransfer();
      document.querySelector(".tbl-scroll").dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData("text/plain");
    }),
  });
}

test("CSV: header, sorting, find, copying, all from the keyboard", { skip: !chrome }, async () => {
  const tab = await openTable("name,qty\nbeans 10,3\nbeans 9,20\n\"milk, oat\",\ntea,100", "a.csv");
  assert.deepEqual(await tab.titles(), ["name", "qty"]);
  assert.deepEqual(await tab.row(1), ["beans 10", "3"]);
  await tab.press("ArrowDown", "ArrowRight");
  assert.deepEqual(await tab.at(), [1, 1]);
  const order = async () => [await tab.row(1), await tab.row(2), await tab.row(3), await tab.row(4)].map(([name]) => name);
  await tab.run("sortColumn");
  assert.deepEqual(await order(), ["beans 10", "beans 9", "tea", "milk, oat"], "numbers by size, empty last");
  await tab.run("sortColumn");
  assert.deepEqual(await order(), ["tea", "beans 9", "beans 10", "milk, oat"], "empty last the other way too");
  await tab.run("sortColumn");
  assert.deepEqual(await order(), ["beans 10", "beans 9", "milk, oat", "tea"], "and back to the file");
  await tab.press("ArrowLeft");
  await tab.run("sortColumn");
  assert.deepEqual(await order(), ["beans 9", "beans 10", "milk, oat", "tea"], "numbers in text by size");
  await tab.press("Control+ArrowUp", "Shift+ArrowRight", "Shift+ArrowDown");
  assert.equal(await tab.copied(), "beans 9\t20\nbeans 10\t3");
  assert.match(await tab.text(".tbl-sum"), /^Sum 23 · Average 11.5/);
  await tab.press("Control+KeyA");
  assert.equal((await tab.copied()).split("\n").length, 4);
  await tab.run("find");
  await tab.page.keyboard.type("beans");
  await wait(400);
  assert.equal(await tab.text(".mdp-count"), "1 of 2");
  await tab.press("Enter");
  assert.equal(await tab.text(".mdp-count"), "2 of 2");
  assert.equal(await tab.text(".tbl-c.is-current"), "beans 10");
  await tab.press("Escape");
  await tab.run("toggleHeader");
  assert.deepEqual(await tab.titles(), ["A", "B"]);
  assert.deepEqual(await tab.row(0), ["name", "qty"]);
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("XLSX: sheets, kept rows, merged cells, formats", { skip: !chrome }, async () => {
  const tab = await openTable(sample("brews.xlsx"), "brews.xlsx", { dark: true });
  assert.deepEqual(await tab.page.$$eval(".tbl-tabs button", (tabs) => tabs.map((entry) => entry.textContent)), ["Brews", "Costs", "Порожній"]);
  assert.equal((await tab.row(1))[0], "1 Jan 2026");
  await tab.press("ArrowDown");
  assert.equal(await tab.text(".tbl-at"), "A2");
  await tab.press("PageDown", "PageDown");
  assert.equal(await tab.page.$eval('.tbl-pinned .tbl-c[data-c="0"]', (cell) => cell.textContent), "Date", "the first row stays");
  await tab.run("nextSheet");
  assert.deepEqual(await tab.row(0), ["Bean costs, 2026"]);
  assert.deepEqual(await tab.row(2), ["Ethiopia Yirgacheffe", "$12.50", "10%"]);
  await tab.run("nextSheet");
  assert.equal(await tab.text(".tbl-count"), "0 rows, 0 columns");
  await tab.run("nextSheet");
  assert.equal(await tab.text('.tbl-tabs [aria-selected="true"]'), "Brews");
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("Parquet: types, empty values, sorting over all row groups", { skip: !chrome }, async () => {
  const tab = await openTable(sample("brews.parquet"), "brews.parquet", { width: 1600 });
  assert.equal((await tab.titles())[0], "date");
  assert.equal(await tab.text(".tbl-h small"), "timestamp");
  assert.equal((await tab.row(5))[3], "null");
  assert.equal((await tab.row(1))[9], "1000000000000");
  await tab.press("ArrowDown", "Control+End");
  assert.equal((await tab.at())[0], 399);
  await tab.press("Home");
  await tab.run("sortColumn");
  await tab.run("sortColumn");
  assert.equal((await tab.row(0))[0], "2026-07-19");
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("JSONL: columns, a record as a tree, broken lines", { skip: !chrome }, async () => {
  const tab = await openTable(sample("chats.jsonl"), "chats.jsonl", { width: 1500 });
  assert.deepEqual((await tab.titles()).slice(0, 5), ["id", "model", "tokens", "ok", "messages"]);
  await tab.press("ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "Enter");
  await wait(200);
  assert.equal(await tab.text(".tbl-record b"), "Record 2");
  const line = () => tab.page.evaluate(() => document.activeElement.querySelector(".tree-line")?.textContent);
  assert.equal(await line(), "messages3 items", "the key of the column is in focus");
  await tab.press("ArrowRight", "ArrowRight");
  assert.equal(await line(), "rolesystem");
  await tab.press("ArrowLeft", "ArrowLeft");
  assert.equal(await line(), "02 keys", "closed, and still there");
  await tab.press("Escape", "ArrowDown");
  await wait(100);
  assert.equal(await tab.text(".tbl-record b"), "Record 3", "the tree follows the table");
  await tab.run("find");
  // The file has this both as letters and as \\u0421 codes.
  await tab.page.keyboard.type("скільки кави");
  await wait(500);
  const all = sample("chats.jsonl").toString().split("\n").filter((text) => /Скільки кави|\\u0421\\u043a\\u0456\\u043b/.test(text)).length;
  assert.equal((await tab.text(".mdp-count")).split(" of ")[1], String(all));
  await tab.press("Escape", "Control+End", "Home");
  assert.equal(await tab.page.$$eval(".tbl-c.is-broken", (cells) => cells.length), 1);
  assert.match(await tab.text(".tbl-record p"), /not valid JSON/);
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("a changed file keeps the sheet, the place and the order", { skip: !chrome }, async () => {
  const tab = await openTable("a,b\n1,x\n3,y\n2,z", "a.csv");
  await tab.press("ArrowDown", "ArrowDown");
  await tab.run("sortColumn");
  await tab.send("file", "a,b\n1,x\n3,y\n2,z\n0,new");
  await wait(400);
  assert.deepEqual(await tab.row(1), ["0", "new"]);
  assert.deepEqual(await tab.at(), [2, 0]);
  await tab.close();
});

test("a million rows", { skip: !chrome }, async () => {
  let text = "n,word,half\n";
  for (let i = 0; i < 1_000_000; i++) text += `${i},row ${(i * 7919) % 1000003},${i / 2}\n`;
  const tab = await openTable(text, "big.csv");
  await tab.page.waitForFunction(() => /^1,000,000 rows/.test(document.querySelector(".tbl-count").textContent), { timeout: 20000 });
  await tab.press("ArrowDown", "Control+ArrowDown");
  assert.deepEqual((await tab.row(1_000_000))[0], "999999");
  const slowest = await tab.page.evaluate(async () => {
    const scroller = document.querySelector(".tbl-scroll");
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      const start = performance.now();
      scroller.scrollTop = (scroller.scrollHeight * i) / 40;
      scroller.dispatchEvent(new Event("scroll"));
      document.body.offsetHeight;
      worst = Math.max(worst, performance.now() - start);
      await new Promise(requestAnimationFrame);
    }
    return worst;
  });
  assert.ok(slowest < 100, `a screen took ${slowest} ms`);
  await tab.run("sortColumn");
  await tab.run("sortColumn");
  await tab.page.waitForFunction(() => document.querySelector('.tbl-c[data-r="1"][data-c="0"]')?.textContent === "999999", { timeout: 20000 });
  await tab.close();
});

test("a broken file says what is wrong", { skip: !chrome }, async () => {
  const tab = await open("table", Buffer.from("hello"), { name: "x.xlsx" });
  assert.ok((await tab.text(".mdp-message")).length > 10);
  await tab.close();
});
