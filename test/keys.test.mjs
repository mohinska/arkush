import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { keybindings } = JSON.parse(readFileSync("package.json", "utf8")).contributes;

test("shortcuts for Windows and Linux leave the system's keys alone", () => {
  for (const { command, key, mac } of keybindings) {
    assert.ok(key && mac, `${command} has no key`);
    // Ctrl+Alt is AltGr, which types characters; Windows keeps Ctrl+Shift+0 for the keyboard layout.
    assert.ok(!/ctrl\+alt|alt\+ctrl/.test(key) && key !== "ctrl+shift+0", `${command}: ${key}`);
  }
});

test("no two shortcuts of a view share a key", () => {
  for (const side of ["key", "mac"]) {
    for (const view of ["editor", "pdf", "table", "csv"]) {
      const seen = new Map();
      for (const binding of keybindings.filter(({ when }) => when.includes(`'arkush.${view}'`))) {
        assert.ok(!seen.has(binding[side]), `${view}: ${binding.command} and ${seen.get(binding[side])} on ${binding[side]}`);
        seen.set(binding[side], binding.command);
      }
    }
  }
});
