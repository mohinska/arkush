# Markdown Preview for VS Code

Read and edit Markdown inside VS Code the way the [Markdown Preview](https://github.com/pluk-inc/markdown-preview) app for macOS does it. The document styles, the live editor and the renderers come from that app (MIT).

## What it does

- **Read Mode:** the app's typography, alerts and folded callouts, footnotes, frontmatter, highlighted code with Wrap and Copy, Mermaid diagrams with zoom, KaTeX math, resizable table columns. Task checkboxes save to the file. Copying whole blocks copies their Markdown.
- **Edit Mode:** formatted live editing on CodeMirror, with a toolbar, table editing (right-click a cell for rows and columns), diagrams and math drawn in place, and pasted pictures saved to `<document>-pictures/`.
- **Markdown source:** the same editor with every marker visible.
- **Outline, find, text zoom, column width and the app's nine themes,** plus a `VS Code` theme that takes the colors of the current color theme.

Edits go to the normal VS Code document, so dirty state, save, auto save, Git and other open editors work as usual.

## Use

| Action | macOS | Windows, Linux |
| --- | --- | --- |
| Open a file | the preview button in the editor title, or right-click in the Explorer | same |
| Read / Edit | `Cmd+E` | `Ctrl+E` |
| Markdown source | `Cmd+Alt+E` | `Ctrl+Alt+E` |
| Find | `Cmd+F` | `Ctrl+F` |

To open every `.md` file here, run **Markdown Preview: Use as Default Editor for Markdown** from the Command Palette.

## Develop

```sh
npm install
npm run build      # or: npm run watch
npm test
npm run package    # makes the .vsix
```

To try the code without installing it, open a VS Code window with the extension and the samples:

```sh
code --extensionDevelopmentPath="$PWD" samples
```

Plans are in [TODO.md](TODO.md).

```
src/              extension host: custom editor, saving, links, pictures
webview/          the page: Read Mode renderer, modes, outline, find, themes
media/shell.css   toolbar, outline and menus
media/upstream/   files copied from the app; do not edit
tools/            build, and the script that refreshes media/upstream
```

To take a newer version of the app's files:

```sh
git clone --depth 1 https://github.com/pluk-inc/markdown-preview.git ../markdown-preview
npm run sync -- ../markdown-preview
```

## Not carried over

The app's Metal renderer, Quick Look, Share links, EPUB, PDF and PNG export, printing, the file navigator (VS Code has its own) and the diagram window are native macOS code. Read Mode parses with markdown-it instead of swift-markdown, so rare edge cases can differ.

## License

MIT, see [LICENSE](LICENSE). Bundled libraries: `media/upstream/licenses`.
