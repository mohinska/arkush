import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { strToU8, zipSync } from "fflate";

const load = async (entry) => {
  const { outputFiles: [file] } = await build({ entryPoints: [entry], bundle: true, minify: true, format: "esm", write: false, platform: "browser" });
  return import(`data:text/javascript;base64,${Buffer.from(file.contents).toString("base64")}`);
};
const { parse, readCSV } = await load("webview/tables/csv.js");
const { readXLSX, columnName, columnIndex } = await load("webview/tables/xlsx.js");
const { readJSONL } = await load("webview/tables/jsonl.js");
const bytes = (text) => new TextEncoder().encode(text);
const grid = (sheet) => Array.from({ length: sheet.height }, (_, row) => Array.from({ length: sheet.width }, (_, column) => sheet.cell(row, column)?.text ?? ""));

test("CSV: quotes, line breaks in cells, uneven rows", () => {
  assert.deepEqual(parse('a,"b ""x"", c",d\r\n1,"two\nlines",3\n\n4\n', ","), [["a", 'b "x", c', "d"], ["1", "two\nlines", "3"], ["4"]]);
  assert.deepEqual(parse('"open', ","), [["open"]]);
  assert.deepEqual(parse("a,,\n", ","), [["a", "", ""]]);
  assert.deepEqual(parse('"a" b,c', ","), [["a b", "c"]]);
  assert.deepEqual(parse("", ","), []);
});

test("CSV: delimiter, header, numbers, encodings", () => {
  const semi = readCSV(bytes("name;price\nкава;1,5\nчай;2"), "x.csv");
  assert.deepEqual(grid(semi.sheets[0]), [["name", "price"], ["кава", "1,5"], ["чай", "2"]]);
  assert.equal(semi.sheets[0].header, true);
  assert.equal(readCSV(bytes("1,2\n3,4"), "x.csv").sheets[0].header, false);
  assert.equal(readCSV(bytes("a\tb, c\n1\t2"), "x.tsv").sheets[0].width, 2);
  assert.equal(readCSV(bytes("a\n1,234.5"), "x.tsv").sheets[0].cell(1, 0).value, 1234.5);
  assert.equal(readCSV(bytes("a|b\nc|2024-01-02"), "x.csv").sheets[0].cell(1, 1).right, undefined);
  const old = Uint8Array.from([0xea, 0xe0, 0xe2, 0xe0, 0x2c, 0x31]); // "кава,1"
  assert.equal(readCSV(old, "x.csv").sheets[0].cell(0, 0).text, "кава");
  assert.equal(readCSV(Uint8Array.from([0xff, 0xfe, 0x61, 0, 0x2c, 0, 0x62, 0]), "x.csv").sheets[0].width, 2);
  assert.equal(readCSV(bytes("sep=;\na;b"), "x.csv").sheets[0].width, 2);
});

test("CSV: rows found on bytes are the rows of the parser", () => {
  const text = 'a,"b\r\nc",d\r\n\r\n"",x\n""\n"q ""w"", e" tail,1\n\nlast,"open';
  const sheet = readCSV(bytes(text), "x.csv").sheets[0];
  const rows = parse(text, ",");
  assert.equal(sheet.height, rows.length);
  assert.equal(sheet.width, 3);
  rows.forEach((row, index) => row.forEach((cell, column) => assert.equal(sheet.cell(index, column).text, cell)));
  let seen = 0;
  for (const { from, to, cell } of sheet.scan({})) for (let row = from; row < to; row++, seen++) assert.equal(cell(row, 0).text, rows[row][0]);
  assert.equal(seen, rows.length);
});

test("JSONL: columns, odd lines, broken lines, escaped text", () => {
  const sheet = readJSONL(bytes('{"id":1,"who":{"name":"A"},"ok":true}\n\n{"id":2,"extra":null,"note":"\\u043a\\u0430\\u0432\\u0430"}\r\n[1,2]\n{"id": oops}\n')).sheets[0];
  assert.deepEqual(sheet.titles, ["value", "id", "who", "ok", "extra", "note"]);
  assert.equal(sheet.height, 4);
  assert.deepEqual(grid(sheet), [["", "1", '{"name":"A"}', "true", "", ""], ["", "2", "", "", "null", "кава"], ["[1,2]", "", "", "", "", ""], ['{"id": oops}', "", "", "", "", ""]]);
  assert.equal(sheet.cell(1, 4).missing, true);
  assert.equal(sheet.cell(0, 4).missing, undefined);
  assert.match(sheet.cell(3, 0).broken, /JSON|token/i);
  assert.ok([...sheet.scan({ query: "кава" })][0].cell, "escaped letters are looked at");
  assert.equal([...sheet.scan({ query: "zzz" })][0].cell, null, "a piece without the text is passed over");
  assert.equal(readJSONL(bytes("")).sheets[0].height, 0);
  // A key that shows up once, far down, is no column, but find still reaches it.
  const long = Array.from({ length: 5000 }, (_, i) => (i === 3333 ? '{"n":1,"rare":"needle"}' : '{"n":1}')).join("\n");
  const [piece] = readJSONL(bytes(long)).sheets[0].scan({ query: "needle" });
  assert.match(piece.others(3333), /needle/);
});

const workbook = (sheet, extra = {}) => zipSync(Object.fromEntries(Object.entries({
  "_rels/.rels": '<Relationships><Relationship Id="r" Type="http://x/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml": '<workbook><sheets><sheet name="A &amp; B" sheetId="1" r:id="r1"/><sheet name="Secret" state="hidden" sheetId="2" r:id="r1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Type="http://x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="http://x/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="r3" Type="http://x/styles" Target="styles.xml"/></Relationships>',
  "xl/sharedStrings.xml": "<sst><si><t>Beans</t></si><si><r><t>two </t></r><r><t>parts</t></r></si></sst>",
  "xl/styles.xml": '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts><font/><font><b/><color rgb="FFFF0000"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="9" fontId="1" fillId="1"><alignment horizontal="center"/></xf></cellXfs></styleSheet>',
  "xl/worksheets/sheet1.xml": `<worksheet>${sheet}</worksheet>`, ...extra,
}).map(([name, text]) => [name, strToU8(text)])));

test("XLSX: strings, dates, formats, formulas, gaps, merges, hidden sheets", () => {
  const book = readXLSX(workbook('<cols><col min="1" max="1" width="20" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3" s="1"><v>45292</v></c><c r="B3" s="2"><f>A1*2</f><v>1234.5</v></c><c r="C3" s="3"><v>0.25</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" t="inlineStr"><is><t>in &lt;line&gt;</t></is></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells>'));
  assert.deepEqual(book.sheets.map(({ name }) => name), ["A & B"]);
  const sheet = book.sheets[0].load();
  assert.deepEqual(grid(sheet), [["Beans", "", "two parts", "", ""], ["", "", "", "", ""], ["2024-01-01", "$1,234.50", "25%", "TRUE", "in <line>"]]);
  assert.equal(sheet.cell(2, 1).formula, "A1*2");
  assert.deepEqual([sheet.cell(2, 2).style.bold, sheet.cell(2, 2).style.fill, sheet.cell(2, 2).style.color, sheet.cell(2, 2).style.align], [true, "#FFFF00", "#FF0000", "center"]);
  assert.deepEqual(sheet.merges, [{ left: 0, top: 0, right: 1, bottom: 0 }]);
  assert.equal(sheet.widths[0], 152);
});

test("XLSX: what cannot be read says why", () => {
  assert.throws(() => readXLSX(Uint8Array.from([0xd0, 0xcf, 0, 0])), /password/);
  assert.throws(() => readXLSX(zipSync({ "a.xml": strToU8("<a/>") })), /not an XLSX/);
});

test("column names", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ["A", "Z", "AA", "ZZ", "AAA"]);
  for (const index of [0, 30, 800]) assert.equal(columnIndex(columnName(index)), index);
});
