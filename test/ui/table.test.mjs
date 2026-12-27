import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  await tab.run("options");
  await tab.page.click('[data-run="headerOff"]');
  await wait(200);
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
  await tab.page.click('[data-run="toggleRecord"]');
  assert.equal(await tab.page.$eval(".tbl-record", (panel) => panel.hidden), true, "the button closes it");
  await tab.page.click('[data-run="toggleRecord"]');
  await wait(200);
  assert.equal(await tab.text(".tbl-record b"), "Record 3", "and opens it");
  await tab.press("Escape");
  await tab.page.click('[data-run="toggleRecord"]');
  const place = await tab.page.$eval('.tbl-c[data-r="5"][data-c="0"]', (cell) => { const box = cell.getBoundingClientRect(); return [box.x + 20, box.y + 10]; });
  await tab.page.mouse.click(...place, { count: 2, delay: 40 });
  await wait(200);
  assert.equal(await tab.text(".tbl-record b"), "Record 6", "so does a double click");
  await tab.press("Escape");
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
  await tab.page.waitForFunction(() => / of 1,000,000 rows/.test(document.querySelector(".tbl-count").textContent), { timeout: 20000 });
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

const saves = (tab) => tab.page.evaluate(() => window.saves.map((data) => new TextDecoder().decode(data)));

test("CSV: editing, new rows, undo, paste; every change is saved", { skip: !chrome }, async () => {
  const source = 'n,word\r\n1,"one, two"\r\n\r\n3,three';
  const tab = await openTable(source, "a.csv");
  const last = async () => { await wait(80); return (await saves(tab)).at(-1); };
  const type = (text) => tab.page.keyboard.type(text);
  await tab.press("ArrowDown", "ArrowRight");
  await tab.press("KeyU");
  await type("но");
  await tab.press("Enter");
  assert.equal(await last(), 'n,word\r\n1,"uно"\r\n\r\n3,three', "typing replaces, and only that cell");
  assert.deepEqual(await tab.at(), [2, 1], "Enter goes down");
  await tab.press("Enter");
  await type("; more");
  await tab.press("Escape");
  assert.deepEqual(await tab.row(2), ["3", "three"], "Escape gives up");
  assert.equal((await saves(tab)).length, 1);
  await tab.press("Enter");
  await type("; \"x\"");
  await tab.press("Tab");
  assert.equal(await last(), 'n,word\r\n1,"uно"\r\n\r\n3,"three; ""x"""\r\n,', "Tab after the last cell adds a row");
  assert.deepEqual(await tab.at(), [3, 0]);
  await type("4");
  await tab.press("Tab");
  await type("four");
  await tab.press("Enter");
  assert.ok((await last()).endsWith("\r\n4,four"));
  await tab.run("rowAbove");
  assert.deepEqual([await tab.at(), await tab.row(3), await tab.row(4)], [[3, 1], ["", ""], ["4", "four"]]);
  await tab.run("deleteRow");
  assert.ok((await last()).endsWith('""x"""\r\n4,four'));
  for (let i = 0; i < 6; i++) await tab.run("undo");
  assert.equal(await last(), source.replace('"one, two"', '"uно"'));
  await tab.run("undo");
  assert.equal(await last(), source, "undo gives back the very same file");
  for (let i = 0; i < 9; i++) await tab.run("redo");
  assert.ok((await last()).endsWith('""x"""\r\n4,four'));
  // Paste goes on into new rows; the page asks VS Code for the clipboard.
  await tab.press("ArrowLeft", "Control+KeyV");
  assert.ok(await tab.page.evaluate(() => posted.some(({ type }) => type === "paste")));
  await tab.page.evaluate(() => window.postMessage({ type: "pasted", text: '7\tseven\n8\t"eight\nlines"\n' }, "*"));
  assert.ok((await last()).endsWith('\r\n7,seven\r\n8,"eight\nlines"'));
  await tab.press("Shift+ArrowRight", "Delete");
  assert.ok((await last()).includes("\r\n,\r\n8,"));
  assert.equal(await tab.text(".mdp-status"), "Saved");
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("CSV: editing a sorted table, the menu and the last line", { skip: !chrome }, async () => {
  const tab = await openTable("n,w\n3,c\n1,a\n2,b\n", "a.csv");
  const order = async () => (await Promise.all([1, 2, 3, 4].map(tab.row))).map(([n]) => n);
  await tab.press("ArrowDown");
  await tab.run("sortColumn");
  await tab.page.keyboard.type("9");
  await tab.press("Enter");
  assert.deepEqual(await order(), ["9", "2", "3", undefined], "a row stays in place while it is edited");
  assert.equal((await saves(tab)).at(-1), "n,w\n3,c\n9,a\n2,b\n");
  await tab.run("rowBelow");
  assert.deepEqual(await order(), ["9", "2", "", "3"]);
  assert.equal((await saves(tab)).at(-1), "n,w\n3,c\n9,a\n2,b\n,\n");
  await tab.run("undo");
  await tab.press("Shift+ArrowUp");
  await tab.run("deleteRow");
  assert.equal((await saves(tab)).at(-1), "n,w\n3,c\n");
  await tab.run("undo");
  assert.deepEqual(await order(), ["9", "2", "3", undefined]);
  await tab.page.click('.tbl-c[data-r="2"][data-c="1"]', { button: "right" });
  assert.match(await tab.text(".mdp-menu"), /Edit Cell.*Insert Row Above.*Delete Row/);
  await tab.page.evaluate(() => [...document.querySelectorAll(".mdp-menu button")].find((item) => /Below/.test(item.textContent)).click());
  await wait(100);
  assert.deepEqual(await order(), ["9", "2", "", "3"]);
  const { x, y } = await tab.page.evaluate(() => { const box = document.querySelector(".tbl-add").getBoundingClientRect(); return { x: box.x + 20, y: box.y + 10 }; });
  await tab.page.mouse.click(x, y);
  await tab.page.keyboard.type("5");
  await tab.press("Enter");
  assert.equal((await saves(tab)).at(-1), "n,w\n3,c\n9,a\n2,b\n,\n5,\n");
  const click = async (row, column, options) => {
    // Found and measured at once: the cells can be drawn anew between two calls.
    const place = await tab.page.evaluate((cell) => { const box = document.querySelector(cell).getBoundingClientRect(); return [box.x + 20, box.y + 10]; }, `.tbl-c[data-r="${row}"][data-c="${column}"]`);
    await tab.page.mouse.click(...place, { delay: 40, ...options });
  };
  await click(1, 1, { count: 2 });
  await tab.page.keyboard.type("!");
  await click(4, 0);
  await wait(100);
  assert.deepEqual(await tab.row(1), ["9", "a!"], "a click elsewhere keeps what was typed");
  assert.deepEqual(await tab.at(), [4, 0]);
  await tab.page.evaluate(() => { window.saveProblem = "No space left"; });
  await tab.press("Delete");
  await wait(100);
  assert.match(await tab.text(".mdp-status"), /Not saved. No space left/);
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("an empty CSV can be filled, XLSX stays read-only", { skip: !chrome }, async () => {
  const tab = await openTable("", "a.csv");
  await tab.run("rowBelow");
  await tab.page.keyboard.type("hi");
  await tab.press("Enter");
  assert.equal((await saves(tab)).at(-1), "hi\n");
  await tab.close();
  const book = await openTable(sample("brews.xlsx"), "brews.xlsx");
  await book.press("ArrowDown", "KeyA", "Delete");
  assert.equal(await book.text(".mdp-status"), "Read-only");
  assert.equal(await book.page.$(".tbl-add"), null);
  assert.deepEqual([...book.errors, ...tab.errors], []);
  await book.close();
});

test("pages: buttons, keys, arrows over the edge, find on another page", { skip: !chrome }, async () => {
  const text = `n,word\n${Array.from({ length: 1050 }, (_, i) => `${i},row ${i}`).join("\n")}`;
  const tab = await openTable(text, "a.csv", { settings: { rowsPerPage: 500 } });
  const pager = async () => [await tab.page.$eval(".mdp-page input", (input) => input.value), await tab.text(".mdp-page span")].join(" ");
  assert.equal(await pager(), "1 of 3");
  assert.match(await tab.text(".tbl-count"), /^1–500 of 1,050 rows/);
  await tab.run("nextPage");
  assert.equal(await pager(), "2 of 3");
  assert.deepEqual(await tab.row(501), ["500", "row 500"]);
  assert.deepEqual(await tab.titles(), ["n", "word"], "the header stays");
  assert.ok(await tab.page.$$eval(".tbl-c", (cells) => cells.every((cell) => cell.scrollWidth <= cell.clientWidth)), "longer values fit");
  await tab.press("ArrowUp", "ArrowUp");
  assert.equal(await pager(), "1 of 3");
  assert.deepEqual(await tab.at(), [500, 0], "over the edge of a page");
  await tab.press("ArrowDown", "Control+ArrowDown");
  assert.equal(await pager(), "3 of 3");
  assert.deepEqual(await tab.at(), [1050, 0]);
  await tab.run("goToPage");
  await tab.page.keyboard.type("2");
  await tab.press("Enter");
  assert.equal(await pager(), "2 of 3");
  await tab.run("find");
  await tab.page.keyboard.type("row 1049");
  await wait(400);
  assert.equal(await pager(), "3 of 3");
  assert.equal(await tab.text(".tbl-c.is-current"), "row 1049");
  await tab.press("Escape");
  await tab.run("sortColumn");
  await tab.run("sortColumn");
  assert.equal(await pager(), "1 of 3", "a sorted table starts over");
  assert.deepEqual(await tab.row(1), ["1049", "row 1049"]);
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

for (const [name, line] of [["big.csv", (i) => `${i},"кава ""${(i * 7919) % 100003}""\nдва",${i % 3 ? i / 2 : ""}`], ["big.jsonl", (i) => JSON.stringify({ n: i, word: `кава ${(i * 7919) % 100003}`, half: i % 3 ? i / 2 : null, ...(i === 99_999 && { late: { a: 1 } }) })]]) {
  test(`${name} in parts: pages, find, sorting, copying`, { skip: !chrome }, async () => {
    const folder = mkdtempSync(join(tmpdir(), "arkush-"));
    try {
      const csv = name.endsWith("csv");
      const path = join(folder, name);
      const shift = csv ? 1 : 0; // The header is row 0.
      writeFileSync(path, `${csv ? "n,word,half\n" : ""}${Array.from({ length: 100_000 }, (_, i) => line(i)).join("\n")}\n`);
      const tab = await openTable(path, name, { parts: true });
      await tab.page.waitForFunction(() => /of 100,000 rows/.test(document.querySelector(".tbl-count").textContent), { timeout: 10000 });
      assert.deepEqual((await tab.titles()).slice(0, 3), ["n", "word", "half"]);
      assert.equal(await tab.text(".mdp-page span"), "of 10");
      assert.equal((await tab.row(3 + shift))[0], "3");
      await tab.press("ArrowDown", "Control+ArrowDown");
      await wait(300);
      assert.equal((await tab.row(99_999 + shift))[0], "99999");
      const loaded = await tab.page.evaluate(() => posted.filter(({ method }) => method === "chunks").reduce((sum, { args }) => sum + args.length, 0));
      assert.ok(loaded < 8, `${loaded} chunks loaded for two screens`);
      await tab.run("find");
      await tab.page.keyboard.type(csv ? '"7919"' : "кава 7919");
      await wait(900);
      assert.match(await tab.text(".tbl-c.is-current"), /7919/);
      assert.equal((await tab.at())[0], 1 + shift);
      await tab.press("Escape", "ArrowLeft");
      await tab.run("sortColumn");
      await tab.run("sortColumn");
      await tab.page.waitForFunction((row) => document.querySelector(`.tbl-c[data-r="${row}"][data-c="0"]`)?.textContent === "99999", { timeout: 10000 }, shift);
      await tab.press("Control+ArrowUp", "Shift+ArrowDown");
      assert.equal(await tab.copied(), "99999\n99998");
      if (!csv) {
        await tab.press("Enter");
        await wait(300);
        assert.equal(await tab.text(".tbl-record b"), "Record 99,999");
      }
      assert.deepEqual(tab.errors, []);
      await tab.close();
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
}

test("Parquet in parts: only the pieces in view are read", { skip: !chrome }, async () => {
  const tab = await openTable(`${root}samples/brews.parquet`, "brews.parquet", { parts: true, width: 1600, settings: { rowsPerPage: 100 } });
  assert.equal(await tab.text(".mdp-page span"), "of 4");
  assert.equal((await tab.row(5))[3], "null");
  await tab.run("nextPage");
  await wait(300);
  assert.equal(await tab.page.$$eval(".tbl-c.is-loading", (cells) => cells.length), 0);
  assert.ok(await tab.page.evaluate(() => posted.some(({ method }) => method === "read")));
  assert.deepEqual(tab.errors, []);
  await tab.close();
});

test("a broken file says what is wrong", { skip: !chrome }, async () => {
  const tab = await open("table", Buffer.from("hello"), { name: "x.xlsx" });
  assert.ok((await tab.text(".mdp-message")).length > 10);
  await tab.close();
});

test("Shift+Alt with a letter is a shortcut and never writes into a cell", { skip: process.platform === "darwin" }, async () => {
  const tab = await open("table", "a,b\n1,2\n", { name: "x.csv" });
  await tab.page.keyboard.press("ArrowDown");
  for (const held of ["Shift", "Alt"]) await tab.page.keyboard.down(held);
  await tab.page.keyboard.press("KeyS");
  for (const held of ["Alt", "Shift"]) await tab.page.keyboard.up(held);
  assert.equal(await tab.page.evaluate(() => document.querySelector(".tbl-edit").hidden), true);
  await tab.page.keyboard.press("KeyS");
  assert.equal(await tab.page.evaluate(() => document.querySelector(".tbl-edit").hidden), false);
  await tab.close();
});
