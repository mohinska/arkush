<p align="center">
  <img src="docs/icon.png" width="160" alt="A white sheet of paper with a # and a glowing orange cursor" />
</p>

<h1 align="center">Arkush</h1>

<p align="center">
  Documents in VS Code as calm, finished pages.<br>
  Markdown first; PDF, CSV, XLSX and JSONL are on the way.
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#features">Features</a> · <a href="#shortcuts">Shortcuts</a> · <a href="#develop">Develop</a>
</p>

<p align="center">
  <img src="docs/read.png" width="900" alt="Read Mode: a document with its outline, a callout, tasks and a table" />
</p>

*Arkush* (аркуш) is Ukrainian for a sheet of paper. It brings the look and the live editor of [Markdown Preview](https://github.com/pluk-inc/markdown-preview), an open-source macOS app, to a VS Code tab. Files stay ordinary Markdown, and saving, undo and Git work as they always do.

## Features

### Edit the page itself

Type into the formatted document. Tables, diagrams and math are drawn in place, and the Markdown shows up where the cursor is.

<p align="center">
  <img src="docs/edit.png" width="900" alt="Edit Mode in a dark theme, with the formatting toolbar" />
</p>

- Toolbar for headings, emphasis, lists, tasks, quotes, code, links and tables
- Right-click a table cell to add, duplicate or delete rows and columns
- Paste a picture, and it is saved to `<document>-pictures/` and linked
- Switch to the plain Markdown source at any time

### Read it properly

- Outline that follows you through the document, and find in both modes
- GitHub alerts and Obsidian callouts, footnotes, frontmatter, `==highlights==`, definition lists, wiki tables
- Mermaid diagrams with zoom, KaTeX math, highlighted code with Wrap and Copy
- Task checkboxes that change the file
- Copying whole blocks copies their Markdown

### Pick a theme

Nine reading themes, plus one that takes its colors from your VS Code theme. Text size and column width are in the same **Aa** menu.

<p align="center">
  <img src="docs/themes.png" width="900" alt="Six of the themes: Paper, Calm, Focus, Quiet, Dusk and Midnight" />
</p>

## Install

```sh
git clone https://github.com/mohinska/arkush.git
cd arkush
npm run update
```

This builds the extension and installs it into VS Code. Then open a Markdown file and press the Arkush button in the editor title. To open every `.md` file this way, run **Arkush: Use as Default Editor for Markdown** from the Command Palette.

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

Everything in Arkush has a key. Press `Cmd+Option+/` for the full list: type to search it, press Enter to run a command. On Windows and Linux, read `Ctrl` for `Cmd` and `Alt` for `Option`.

| | |
| :--- | :--- |
| Read / Edit, Markdown source | `Cmd+E`, `Cmd+Option+E` |
| To the text editor and back | `Cmd+Option+M` |
| Next and previous heading | `Cmd+Option+↓`, `Cmd+Option+↑` |
| Find, next, previous | `Cmd+F`, `Cmd+G`, `Cmd+Shift+G` |
| Outline, full width, theme | `Cmd+Option+O`, `Cmd+Option+W`, `Cmd+Option+]` |
| Text size | `Cmd+Option+=`, `Cmd+Option+-`, `Cmd+Shift+0` |
| Bold, italic, strikethrough, highlight | `Cmd+B`, `Cmd+I`, `Cmd+Shift+X`, `Cmd+Shift+H` |
| Inline code, link | `Cmd+Shift+C`, `Cmd+Shift+K` |
| Heading 1 to 6, body text | `Cmd+Option+1` to `6`, `Cmd+Option+0` |
| Numbered, bulleted, task list | `Cmd+Shift+7`, `Cmd+Shift+8`, `Cmd+Shift+9` |
| Check a task | `Cmd+Option+X` |
| Quote, code block, table | `Cmd+Shift+.`, `Cmd+Option+C`, `Cmd+Option+T` |
| In a table: row below, above, delete | `Cmd+Enter`, `Cmd+Shift+Enter`, `Cmd+Shift+Backspace` |
| In a table: column after, before, delete | `Cmd+Option+→`, `Cmd+Option+←`, `Cmd+Option+Backspace` |

Change any of them in VS Code's Keyboard Shortcuts: search for "Arkush".

## Settings

| Setting | Default | |
| :--- | :--- | :--- |
| `arkush.defaultMode` | `read` | Open documents in `read` or `edit` |
| `arkush.theme` | `Original` | Reading theme |
| `arkush.zoom` | `100` | Text size, in percent |
| `arkush.fullWidth` | `false` | Use the whole width instead of a column |
| `arkush.showOutline` | `true` | Show the outline |
| `arkush.textAlignment` | `automatic` | Alignment of prose in Read Mode |
| `arkush.strictLineBreaks` | `false` | Join single line breaks into a paragraph |

## Develop

```sh
npm run watch      # rebuild on change
npm test
npm run icon       # render the icon again
code --extensionDevelopmentPath="$PWD" samples
```

```
src/              extension host: custom editor, saving, links, pictures
webview/          the page: Read Mode renderer, modes, outline, find, themes
media/shell.css   toolbar, outline and menus
media/upstream/   files copied from the app; do not edit
tools/            build, self-update, the icon (3D, in Blender) and the upstream sync
```

To take a newer version of the app's files:

```sh
git clone --depth 1 https://github.com/pluk-inc/markdown-preview.git ../markdown-preview
npm run sync -- ../markdown-preview
```

Viewers for PDF, CSV, XLSX and JSONL come next: see [TODO.md](TODO.md).

## Known differences from the app

- Read Mode parses with markdown-it instead of swift-markdown, so rare edge cases can look different.
- PDF, EPUB and PNG export, printing, Share links and Quick Look are native macOS features and are not here.

## Credits

The document styles, the CodeMirror live editor, the renderers and the themes come from [Markdown Preview](https://github.com/pluk-inc/markdown-preview) by Pluk (MIT). It builds on [CodeMirror](https://codemirror.net), [KaTeX](https://katex.org), [highlight.js](https://highlightjs.org), [DOMPurify](https://github.com/cure53/DOMPurify) and [Pele](https://pele.run); their licenses are in `media/upstream/licenses`.

## License

[MIT](LICENSE)
