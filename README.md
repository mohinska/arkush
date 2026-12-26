<p align="center">
  <img src="docs/icon.png" width="160" alt="A white sheet of paper on black, with a # and a glowing yellow cursor" />
</p>

<h1 align="center">Arkush</h1>

<p align="center">
  <strong>A clean file viewer for people who live on shortcuts.</strong><br>
  Markdown, PDF, CSV, XLSX, Parquet and JSONL, right in VS Code.
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#features">Features</a> · <a href="#shortcuts">Shortcuts</a> · <a href="#develop">Develop</a>
</p>

<p align="center">
  <img src="docs/read.png" width="900" alt="Read Mode: a document with its outline, a callout, tasks and a table" />
</p>

*Arkush* (аркуш) is Ukrainian for a sheet of paper. It shows a file and little else, in GitHub's light and dark look. Every action has a key, and you need four to start:

| | |
| :--- | :--- |
| <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>M</kbd> | Open a Markdown, CSV or JSONL file in Arkush, and go back to its text |
| <kbd>Cmd</kbd>+<kbd>F</kbd> | Find |
| <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↓</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↑</kbd> | Next and previous heading or page |
| <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>/</kbd> | All the other shortcuts, with search |

| File | What you get |
| :--- | :--- |
| Markdown | Reading and editing on the formatted page |
| PDF | Reading, contents, find, and highlights saved into the file |
| CSV, TSV | A table with a fixed header, sorting and find. Cells and rows can be edited |
| XLSX | The same table, with sheets as tabs and Excel's formats. Read-only |
| Parquet | The same table, with column types. Read-only |
| JSONL | A row per record, and any record as a tree. Read-only |

## Features

### Markdown

Three modes: **Read**; **Edit**, the finished page you type on; and **Plain**, the Markdown itself. Edit never shows a mark. Style text with shortcuts, the toolbar, or by typing Markdown: `**bold**` turns bold and the asterisks are gone.

<p align="center">
  <img src="docs/edit.png" width="900" alt="Edit Mode in the dark theme, with the formatting toolbar" />
</p>

- Toolbar for headings, emphasis, lists, tasks, quotes, code, links and tables
- <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> on a link shows its address, to change or remove
- Right-click a table cell to add, duplicate or delete rows and columns
- Paste a picture, and it is saved to `<document>-pictures/` and linked
- GitHub alerts and Obsidian callouts, footnotes, frontmatter, `==highlights==`, definition lists, wiki tables
- Mermaid diagrams with zoom, KaTeX math, highlighted code with Wrap and Copy
- Emoji by name, `:beer:`, and task checkboxes that change the file

### PDF

Select text and press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd>. The highlight goes into the file at once, as an ordinary PDF annotation that other programs show too. Undo and redo write to the file as well.

<p align="center">
  <img src="docs/pdf.png" width="900" alt="A PDF with its contents and three highlights" />
</p>

- Five colors; click a highlight to recolor or delete it
- With nothing selected the same key turns on the highlighter: every selection becomes a highlight
- Contents, find, zoom, page number, and dark pages to go with the dark theme
- A PDF that changes on disk, such as a LaTeX build, reloads at the same place. Arkush never overwrites a version it has not shown you

### Tables

<p align="center">
  <img src="docs/table.png" width="900" alt="A workbook sorted by rating, with a selected range and its sum" />
</p>

- <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>S</kbd> or a click on a column sorts it: up, down, and back to the order of the file
- Type into a CSV or TSV cell to change it; <kbd>Cmd</kbd>+<kbd>Enter</kbd> adds a row, and so does <kbd>Tab</kbd> after the last cell. The file is saved at once, with undo and redo, and everything you did not touch keeps its quotes, line ends and encoding
- Select a range to see its sum and average, and copy it into any spreadsheet
- <kbd>Enter</kbd> or a double click on a JSONL record opens it as a tree, and the arrow keys walk it
- A long table is divided into pages of 10,000 rows; sorting and find still cover the whole file
- CSV, JSONL and Parquet files from 10 MB on are read in parts: a 2 GB CSV shows its first page in about two seconds
- CSV finds its own delimiter, header and encoding, old Cyrillic files included

## Install

```sh
git clone https://github.com/mohinska/arkush.git
cd arkush
npm run update
```

This builds the extension and installs it into VS Code. PDF, XLSX and Parquet files open in Arkush by themselves. Markdown, CSV and JSONL open as text; press the Arkush button in the editor title or <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>M</kbd>. To always open them here, run **Arkush: Use as Default Editor for Markdown** or **Arkush: Use as Default Viewer for CSV, TSV and JSONL** from the Command Palette.

### Keep it up to date

```sh
npm run auto on
```

From then on every commit, pull or merge in this folder builds the new version, runs the tests and installs it in the background. VS Code then offers **Reload Window**. If the tests fail, the installed version stays.

| Command | |
| :--- | :--- |
| `npm run update` | Build and install now, uncommitted changes included |
| `npm run auto off` | Stop updating by itself |
| `npm run auto status` | Whether it is on, and how the last run went |

## Shortcuts

Press <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>/</kbd> for the full list: type to search it, press Enter to run a command. On Windows and Linux, read <kbd>Ctrl</kbd> for <kbd>Cmd</kbd> and <kbd>Alt</kbd> for <kbd>Option</kbd>.

Everywhere:

| | |
| :--- | :--- |
| Find, next, previous | <kbd>Cmd</kbd>+<kbd>F</kbd>, <kbd>Cmd</kbd>+<kbd>G</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> |
| Text size or zoom | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>=</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>-</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>0</kbd> |
| Light or dark | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>]</kbd> |

PDF:

| | |
| :--- | :--- |
| Highlight, or turn the highlighter on | <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> |
| Color, and recolor a selected highlight | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>1</kbd> to <kbd>5</kbd> |
| Undo, redo, delete a highlight | <kbd>Cmd</kbd>+<kbd>Z</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>, <kbd>Delete</kbd> |
| Next, previous page, go to page | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↓</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↑</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>G</kbd> |
| Contents, page colors | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>O</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>D</kbd> |

Tables:

| | |
| :--- | :--- |
| Move, to the edge, select a range | arrows, <kbd>Cmd</kbd> + arrows, <kbd>Shift</kbd> + arrows |
| Sort by this column, first row as header | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>S</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>R</kbd> |
| Edit a cell of a CSV; finish, give up | <kbd>Enter</kbd> or any letter; <kbd>Enter</kbd> or <kbd>Tab</kbd>, <kbd>Esc</kbd> |
| New row below, above, delete rows | <kbd>Cmd</kbd>+<kbd>Enter</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Backspace</kbd> |
| Clear, cut, paste cells | <kbd>Delete</kbd>, <kbd>Cmd</kbd>+<kbd>X</kbd>, <kbd>Cmd</kbd>+<kbd>V</kbd> |
| Undo, redo | <kbd>Cmd</kbd>+<kbd>Z</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> |
| Whole cell, fit the columns | <kbd>Space</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>W</kbd> |
| JSONL record as a tree | <kbd>Enter</kbd> |
| In a record: open, close, back to the table | <kbd>→</kbd>, <kbd>←</kbd>, <kbd>Esc</kbd> |
| Next, previous page, go to page | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↓</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↑</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>G</kbd> |
| Next, previous sheet | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>→</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>←</kbd> |

Markdown:

| | |
| :--- | :--- |
| Read or Edit, Edit or Plain | <kbd>Cmd</kbd>+<kbd>E</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>E</kbd> |
| To the text editor and back | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>M</kbd> |
| Next and previous heading | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↓</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>↑</kbd> |
| Outline, full width | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>O</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>W</kbd> |
| Bold, italic, strikethrough, highlight | <kbd>Cmd</kbd>+<kbd>B</kbd>, <kbd>Cmd</kbd>+<kbd>I</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> |
| Inline code, link | <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> |
| Heading 1 to 6, body text | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>1</kbd> to <kbd>6</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>0</kbd> |
| Numbered, bulleted, task list | <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>7</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>8</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>9</kbd> |
| Check a task | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>X</kbd> |
| Quote, code block, table | <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>C</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>T</kbd> |
| In a table: row below, above, delete | <kbd>Cmd</kbd>+<kbd>Enter</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Enter</kbd>, <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Backspace</kbd> |
| In a table: column after, before, delete | <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>→</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>←</kbd>, <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>Backspace</kbd> |

Change any of them in VS Code's Keyboard Shortcuts: search for "Arkush".

## Settings

| Setting | Default | |
| :--- | :--- | :--- |
| `arkush.defaultMode` | `read` | Open documents in `read`, `edit` or `plain` |
| `arkush.theme` | `auto` | `light`, `dark`, or like VS Code |
| `arkush.zoom` | `100` | Text size, in percent |
| `arkush.pdfPageColors` | `original` | PDF pages in their own colors, or `theme` |
| `arkush.rowsPerPage` | `10000` | Rows on one page of a table |
| `arkush.fullWidth` | `false` | Use the whole width instead of a column |
| `arkush.showOutline` | `true` | Show the outline |
| `arkush.textAlignment` | `automatic` | Alignment of prose in Read Mode |
| `arkush.strictLineBreaks` | `false` | Join single line breaks into a paragraph |

## Develop

```sh
npm run watch      # rebuild on change
npm test           # fast; the self-update runs these
npm run test:ui    # the pages in Chrome: indents, colors, PDF, tables
npm run icon       # render the icon again
code --extensionDevelopmentPath="$PWD" samples
```

```
src/              extension host: editors, saving, links, pictures
webview/main.js   the Markdown page; editorExtras.js adds to its editor
webview/pdf.js    the PDF page
webview/table.js  the table page; tables/ reads each format
media/github.css  the look: GitHub's colors and measures, for both modes
media/upstream/   files taken from Markdown Preview; do not edit
tools/            build, self-update, the icon (3D, in Blender) and the upstream sync
```

To take a newer version of the app's files:

```sh
git clone --depth 1 https://github.com/pluk-inc/markdown-preview.git ../markdown-preview
npm run sync -- ../markdown-preview
```

## Limits

- XLSX has no parts to read, so it is unpacked in full, up to 1 GB. The same goes for a CSV or JSONL that is not in UTF-8.
- CSV and TSV files over 10 MB are read-only, and so are XLSX, Parquet and JSONL.
- XLSX formulas show their last saved result. Charts, pictures and comments are not shown, and neither are old `.xls` files.
- In Edit Mode the source still shows in a table cell while you type in it, and in an open formula or diagram.
- Highlights are the only thing Arkush changes in a PDF. Form fields can be read, not filled in.
- Read Mode parses with markdown-it instead of the app's swift-markdown, so rare edge cases can look different.

## Credits

The Markdown editor, the renderers and the document structure come from [Markdown Preview](https://github.com/pluk-inc/markdown-preview) by Pluk (MIT). It builds on [CodeMirror](https://codemirror.net), [KaTeX](https://katex.org), [highlight.js](https://highlightjs.org), [DOMPurify](https://github.com/cure53/DOMPurify) and [Pele](https://pele.run); their licenses are in `media/upstream/licenses`.

PDF pages are drawn by [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla (Apache 2.0). Tables use [hyparquet](https://github.com/hyparam/hyparquet), [numfmt](https://github.com/borgar/numfmt) and [fflate](https://github.com/101arrowz/fflate) (MIT). The colors and measures are those of GitHub's Markdown.

## License

[MIT](LICENSE)
