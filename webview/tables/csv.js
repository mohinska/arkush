// CSV and TSV to rows of text (RFC 4180, with the looseness of real files).

/** UTF-8 or UTF-16 by the mark at the start; bytes that are not UTF-8 are read as an old Windows encoding. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "UTF-16" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "UTF-16" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "UTF-8" };
  } catch {
    // Cyrillic words are runs of high bytes; in Western text those stand alone.
    let high = 0;
    let runs = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] < 0xc0) continue;
      high++;
      if (bytes[i - 1] >= 0xc0) runs++;
    }
    const encoding = runs > high / 2 ? "windows-1251" : "windows-1252";
    return { text: new TextDecoder(encoding).decode(bytes), encoding };
  }
}

/** The delimiter that splits the first lines most evenly. */
export function delimiterOf(text) {
  let best = ",";
  let score = 0;
  for (const delimiter of [",", ";", "\t", "|"]) {
    const counts = parse(text.slice(0, 20000), delimiter, 20).map((row) => row.length);
    if (counts.length > 1 && text.length > 20000) counts.pop();
    const width = counts[0] ?? 1;
    const even = counts.filter((count) => count === width).length / (counts.length || 1);
    const value = width > 1 ? even * Math.min(width, 20) : 0;
    if (value > score) { best = delimiter; score = value; }
  }
  return best;
}

export function parse(text, delimiter, limit = Infinity) {
  const rows = [];
  let row = [];
  let i = 0;
  const { length } = text;
  while (i <= length && rows.length < limit) {
    let value;
    if (text[i] === '"') {
      value = "";
      for (;;) {
        const end = text.indexOf('"', i + 1);
        if (end < 0) { value += text.slice(i + 1); i = length; break; }
        value += text.slice(i + 1, end);
        i = end + 1;
        if (text[i] !== '"') break;
        value += '"';
      }
      // Anything between the closing quote and the delimiter still belongs to the cell.
      const start = i;
      while (i < length && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
      value += text.slice(start, i);
    } else {
      const start = i;
      while (i < length && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++;
      value = text.slice(start, i);
    }
    row.push(value);
    if (text[i] === delimiter && i < length) { i++; continue; }
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    if (i >= length) break;
    i += text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1;
    if (i === length) break;
  }
  return rows;
}

const NUMBER = /^[-+]?(?:\d+|\d{1,3}(?:[ ,\u00a0]\d{3})+)?(?:\.\d+)?(?:e[-+]?\d+)?\s*%?$/i;
export const isNumber = (text) => /\d/.test(text) && NUMBER.test(text.trim());
export const toNumber = (text) => Number(text.trim().replace(/[ ,\u00a0%]/g, ""));

/** Whether the first row names the columns: all text, over a column that has other things. */
export function hasHeader(rows) {
  const [first, ...rest] = rows;
  if (!first || !rest.length) return false;
  if (first.some((cell) => !cell.trim() || isNumber(cell)) || new Set(first).size !== first.length) return false;
  return true;
}

export function readCSV(bytes, name) {
  const { text, encoding } = decode(bytes);
  const clean = text.replace(/^\uFEFF/, "");
  // Excel writes the delimiter in a first line of its own.
  const told = /^sep=(.)\r?\n/i.exec(clean);
  const body = told ? clean.slice(told[0].length) : clean;
  const delimiter = told?.[1] ?? (/\.(tsv|tab)$/i.test(name) ? "\t" : delimiterOf(body));
  const rows = parse(body, delimiter);
  let width = 0;
  for (const row of rows) if (row.length > width) width = row.length;
  return {
    note: [encoding === "UTF-8" ? "" : encoding, { ",": "", "\t": /\.csv$/i.test(name) ? "tab separated" : "", ";": "semicolons", "|": "bars" }[delimiter]].filter(Boolean).join(", "),
    sheets: [{
      name: "", width, height: rows.length, header: hasHeader(rows.slice(0, 50)),
      cell: (row, column) => {
        const text = rows[row][column] ?? "";
        return isNumber(text) ? { text, value: toNumber(text), right: true } : { text, value: text };
      },
    }],
  };
}
