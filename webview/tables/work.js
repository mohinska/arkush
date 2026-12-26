// Sorting and finding over every row of a sheet. The page runs these on a file it holds, and
// a worker of the extension on a file too large for that.

/** The rows of a sheet in pieces: its own way to read them, or cell by cell. */
async function* rowsOf(sheet, options) {
  if (sheet.scan) { yield* sheet.scan(options); return; }
  for (let from = 0; from < sheet.height; from += 5000) yield { from, to: Math.min(from + 5000, sheet.height), cell: sheet.cell };
}

/** Lets others work during long work: false when that work is no longer wanted. */
export function pauses(wanted) {
  let since = performance.now();
  return async () => {
    if (performance.now() - since > 30) { await new Promise((resolve) => setTimeout(resolve)); since = performance.now(); }
    return wanted();
  };
}

/** The numbers below `length` in the order of `compare`, by merging sorted pieces, with pauses. */
async function sortNumbers(length, compare, alive) {
  let from = Uint32Array.from({ length }, (_, i) => i);
  const piece = 16_384;
  for (let at = 0; at < length; at += piece) { from.subarray(at, at + piece).sort(compare); if (!await alive()) return null; }
  let to = new Uint32Array(length);
  for (let size = piece; size < length; size *= 2) {
    for (let left = 0; left < length; left += size * 2) {
      const middle = Math.min(left + size, length);
      const right = Math.min(left + size * 2, length);
      let [a, b] = [left, middle];
      for (let at = left; at < right; at++) {
        to[at] = a < middle && (b >= right || compare(from[a], from[b]) <= 0) ? from[a++] : from[b++];
        if (at % 65_536 === 0 && !await alive()) return null;
      }
    }
    [from, to] = [to, from];
  }
  return from;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const MOST_LETTERS = 400_000_000;

/** The rows from `start` on in the order of a column, or null when `alive` says to stop. */
export async function orderOf(sheet, { column, down, start }, alive) {
  const length = sheet.height - start;
  // Every cell becomes a number. Texts are ranked first: a column mostly repeats a few of
  // them, and comparing texts by the rules of a language is slow.
  const keys = new Float64Array(length);
  const kinds = new Uint8Array(length); // 0 number, 1 text, 2 empty
  const texts = new Map();
  let letters = 0;
  for await (const { from, to, cell } of rowsOf(sheet, { column })) {
    for (let row = Math.max(from, start); row < to; row++) {
      const found = cell(row, column);
      const i = row - start;
      if (!found || found.text === "" || found.missing) kinds[i] = 2;
      else if (typeof found.value === "number") keys[i] = found.value;
      else {
        const text = String(found.value);
        let id = texts.get(text);
        if (id === undefined) {
          letters += text.length;
          if (letters > MOST_LETTERS || texts.size >= 16_000_000) throw new Error("This column has too much text to sort");
          texts.set(text, id = texts.size);
        }
        kinds[i] = 1;
        keys[i] = id;
      }
    }
    if (!await alive()) return null;
  }
  const ranks = new Float64Array(texts.size);
  const names = [...texts.keys()];
  const sortedNames = await sortNumbers(names.length, (a, b) => collator.compare(names[a], names[b]) || a - b, alive);
  if (!sortedNames) return null;
  sortedNames.forEach((id, rank) => { ranks[id] = rank; });
  for (let i = 0; i < length; i++) if (kinds[i] === 1) keys[i] = ranks[keys[i]];
  // Numbers, then text, then empty cells, which stay last in both directions.
  const turn = down ? -1 : 1;
  const order = await sortNumbers(length, (a, b) => {
    if (kinds[a] !== kinds[b]) return kinds[a] === 2 ? 1 : kinds[b] === 2 ? -1 : (kinds[a] - kinds[b]) * turn;
    return (keys[a] - keys[b]) * turn || a - b;
  }, alive);
  if (order) for (let i = 0; i < length; i++) order[i] += start;
  return order;
}

export const MOST_MATCHES = 100_000;

/** Where a text is, as row, column, row, column. `query` is in lower case; `found` hears how many there are so far. */
export async function matchesIn(sheet, { query, start }, alive, found) {
  const list = [];
  for await (const { from, to, cell, others } of rowsOf(sheet, { query })) {
    // A piece without the text in it comes without cells.
    for (let row = Math.max(from, start); cell && row < to; row++) {
      let hit = false;
      for (let column = 0; column < sheet.width; column++) if (cell(row, column)?.text.toLowerCase().includes(query)) { list.push(row, column); hit = true; }
      if (!hit && others?.(row).toLowerCase().includes(query)) list.push(row, 0);
      if (list.length >= MOST_MATCHES * 2) return Uint32Array.from(list);
      if (row % 200 === 0 && !await alive()) return null;
    }
    found(list.length / 2);
    if (!await alive()) return null;
  }
  return Uint32Array.from(list);
}
