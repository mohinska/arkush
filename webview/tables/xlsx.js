// XLSX to sheets of cells, for reading: values as Excel shows them, bold, fills and
// alignment, merged cells and column widths. Formulas show their last result.
import { unzipSync, strFromU8 } from "fflate";
import { format } from "numfmt";

const MOST = 2_000_000_000;
const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const unescape = (text) => (text.includes("&") || text.includes("_x")
  ? text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : ENTITIES[name] ?? all))
    .replace(/_x([0-9a-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
  : text);
const attribute = (tag, name) => { const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag); return found ? unescape(found[1]) : undefined; };
/** Tags by local name: `[opening tag, content]`. Office writes no prefixes, other programs do. */
function* tags(xml, name) {
  const pattern = new RegExp(`<(?:\\w+:)?${name}((?:\\s[^>]*?)?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g");
  for (let match; (match = pattern.exec(xml));) yield [match[1], match[2] ?? ""];
}
const first = (xml, name) => tags(xml, name).next().value;
/** Text of a shared or inline string; phonetic hints are not part of it. */
const stringOf = (xml) => [...tags(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t")].map(([, text]) => unescape(text)).join("");

const FORMATS = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "yyyy-mm-dd", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "yyyy-mm-dd h:mm",
  37: "#,##0 ;(#,##0)", 38: "#,##0 ;(#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;(#,##0.00)", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
};

export const columnIndex = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
export const columnName = (index) => { let name = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };

function readStyles(xml, theme) {
  if (!xml) return [];
  const scheme = theme ? [...(first(theme, "clrScheme")?.[1] ?? "").matchAll(/(?:lastClr|srgbClr val)="([0-9A-F]{6})"/gi)].map((match) => match[1]) : [];
  // Excel counts light before dark.
  const themed = [scheme[1], scheme[0], scheme[3], scheme[2], ...scheme.slice(4)];
  const color = (xml, name) => {
    const tag = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*)/?>`).exec(xml)?.[1];
    if (!tag) return undefined;
    const rgb = attribute(tag, "rgb");
    if (rgb) return `#${rgb.slice(-6)}`;
    const base = themed[Number(attribute(tag, "theme") ?? NaN)];
    if (!base) return undefined;
    const tint = Number(attribute(tag, "tint") ?? 0);
    return tint ? `color-mix(in srgb, #${base} ${Math.round((1 - Math.abs(tint)) * 100)}%, ${tint > 0 ? "white" : "black"})` : `#${base}`;
  };
  const custom = new Map([...tags(first(xml, "numFmts")?.[1] ?? "", "numFmt")].map(([tag]) => [attribute(tag, "numFmtId"), attribute(tag, "formatCode")]));
  const fonts = [...tags(first(xml, "fonts")?.[1] ?? "", "font")].map(([, body]) => ({
    bold: /<(?:\w+:)?b(\s+val="(1|true)")?\s*\/>/.test(body), italic: /<(?:\w+:)?i(\s+val="(1|true)")?\s*\/>/.test(body), color: color(body, "color"),
  }));
  const fills = [...tags(first(xml, "fills")?.[1] ?? "", "fill")].map(([, body]) => (/patternType="solid"/.test(body) ? color(body, "fgColor") : undefined));
  return [...tags(first(xml, "cellXfs")?.[1] ?? "", "xf")].map(([tag, body]) => {
    const id = attribute(tag, "numFmtId") ?? "0";
    const align = first(body, "alignment")?.[0] ?? "";
    const font = fonts[Number(attribute(tag, "fontId") ?? 0)] ?? {};
    return { format: custom.get(id) ?? FORMATS[id] ?? "General", bold: font.bold, italic: font.italic, color: font.color, fill: fills[Number(attribute(tag, "fillId") ?? 0)], align: { center: "center", right: "right", left: "left" }[attribute(align, "horizontal")] };
  });
}

function readSheet(xml, strings, styles, date1904) {
  const rows = [];
  let width = 0;
  let nextRow = 0;
  const data = /<(?:\w+:)?sheetData[^>]*>([\s\S]*)<\/(?:\w+:)?sheetData>/.exec(xml)?.[1] ?? "";
  for (const [rowTag, body] of tags(data, "row")) {
    const index = Number(attribute(rowTag, "r") ?? nextRow + 1) - 1;
    nextRow = index + 1;
    const cells = [];
    let next = 0;
    for (const [tag, content] of tags(body, "c")) {
      const reference = /^([A-Z]+)/.exec(attribute(tag, "r") ?? "")?.[1];
      const column = reference ? columnIndex(reference) : next;
      next = column + 1;
      const style = styles[Number(attribute(tag, "s") ?? 0)];
      const type = attribute(tag, "t") ?? "n";
      const raw = first(content, "v")?.[1];
      const formula = first(content, "f")?.[1];
      let value;
      let text = "";
      if (type === "s") value = text = strings[Number(raw)] ?? "";
      else if (type === "inlineStr") value = text = stringOf(content);
      else if (raw === undefined) value = "";
      else if (type === "str" || type === "e" || type === "d") value = text = unescape(raw);
      else if (type === "b") { value = raw === "1"; text = value ? "TRUE" : "FALSE"; } else {
        value = Number(raw);
        // Before March 1900 and in the 1904 system the day numbers differ.
        try { text = format(style?.format ?? "General", date1904 && /[dmyh]/i.test(style?.format ?? "") ? value + 1462 : value, { throws: false }); } catch { text = String(value); }
      }
      if (text === "" && !style?.fill) continue;
      cells[column] = {
        text, value, right: typeof value === "number", center: typeof value === "boolean",
        ...(formula ? { formula: unescape(formula) } : {}), ...(style && (style.bold || style.italic || style.fill || style.color || style.align) ? { style } : {}),
      };
      if (column + 1 > width) width = column + 1;
    }
    if (cells.length) rows[index] = cells;
  }
  const merges = [...tags(first(xml, "mergeCells")?.[1] ?? "", "mergeCell")].map(([tag]) => {
    const [, left, top, right, bottom] = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?/.exec(attribute(tag, "ref")) ?? [];
    return right && { left: columnIndex(left), top: top - 1, right: columnIndex(right), bottom: bottom - 1 };
  }).filter(Boolean);
  for (const { right } of merges) if (right + 1 > width && right < 1000) width = right + 1;
  const widths = [];
  for (const [tag] of tags(first(xml, "cols")?.[1] ?? "", "col")) {
    const size = Number(attribute(tag, "width"));
    if (!size || attribute(tag, "customWidth") === "0") continue;
    for (let column = Number(attribute(tag, "min")) - 1; column < Math.min(Number(attribute(tag, "max")), width); column++) widths[column] = Math.round(size * 7 + 12);
  }
  const pane = first(xml, "pane")?.[0] ?? "";
  return {
    width, height: rows.length, merges, widths, frozen: /frozen/.test(attribute(pane, "state") ?? "") ? Number(attribute(pane, "ySplit") ?? 0) : 0,
    cell: (row, column) => rows[row]?.[column] ?? null,
  };
}

export function readXLSX(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("This workbook is protected with a password, or it is an old XLS file. Arkush reads XLSX without a password.");
  // XLSX is a ZIP file, and those start with "PK".
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("This is not an XLSX workbook.");
  // A small file can unpack into more than there is memory for.
  let size = 0;
  const files = unzipSync(bytes, { filter: ({ name, originalSize }) => {
    if (!/\.(xml|rels)$/i.test(name) || /drawing|media|comment/i.test(name)) return false;
    size += originalSize;
    if (size > MOST) throw new Error("This workbook unpacks to more than 2 GB, which is more than Arkush can open.");
    return true;
  } });
  const file = (path) => { const data = files[path.replace(/^\//, "")]; return data ? strFromU8(data) : ""; };
  const target = (rels, wanted) => {
    for (const [tag] of tags(rels, "Relationship")) if (wanted(tag)) return attribute(tag, "Target");
    return undefined;
  };
  const bookPath = (target(file("_rels/.rels"), (tag) => /\/officeDocument$/.test(attribute(tag, "Type"))) ?? "xl/workbook.xml").replace(/^\//, "");
  const book = file(bookPath);
  if (!book) throw new Error("This is not an XLSX workbook.");
  const folder = bookPath.replace(/[^/]*$/, "");
  const rels = file(`${folder}_rels/${bookPath.slice(folder.length)}.rels`);
  const resolve = (path) => (path.startsWith("/") ? path.slice(1) : folder + path);
  const part = (kind) => { const path = target(rels, (tag) => attribute(tag, "Type")?.endsWith(`/${kind}`)); return path ? file(resolve(path)) : ""; };
  const strings = [...tags(part("sharedStrings"), "si")].map(([, body]) => stringOf(body));
  const styles = readStyles(part("styles"), part("theme"));
  const date1904 = /date1904="(1|true)"/.test(book);
  const sheets = [...tags(first(book, "sheets")?.[1] ?? "", "sheet")].filter(([tag]) => !/hidden/i.test(attribute(tag, "state") ?? "")).map(([tag]) => {
    const id = attribute(tag, "r:id") ?? /\s\w+:id="([^"]+)"/.exec(tag)?.[1];
    const path = target(rels, (relation) => attribute(relation, "Id") === id);
    let sheet;
    // A sheet is read when it is first shown.
    return { name: attribute(tag, "name"), letters: true, load: () => (sheet ??= readSheet(path ? file(resolve(path)) : "", strings, styles, date1904)) };
  });
  if (!sheets.length) throw new Error("This workbook has no sheets.");
  return { sheets };
}
