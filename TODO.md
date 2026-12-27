# To do

## Viewers

- [x] **PDF.** Outline, find, zoom, light and dark; highlights saved to the file at once, with undo and redo.
- [ ] **PDF, later:** drawing and basic editing tools.
- [x] **CSV and TSV.** A clean table: sticky header, column resize, sorting, find, editing of cells and rows.
- [x] **XLSX.** Sheets as tabs, in the same table as CSV. Read-only at first.
- [x] **Parquet.** In the same table. Read-only.
- [x] **JSONL.** One record per row, with a record opening as a tree. Must stay fast on large files.
- [x] **Large tables.** Read in parts and divided into pages.

Every viewer has all of its actions on the keyboard, like the Markdown editor.

## VS Code Marketplace

- [x] Create the publisher and make its ID match `publisher` in `package.json`. Remove `"private": true`.
- [x] Make the repository public, so that the README pictures load over https on the Marketplace page.
- [x] Add `CHANGELOG.md`, `SECURITY.md`, `bugs` and `homepage`. The icon must stay a PNG of at least 128 px.
- [ ] Check that the name Arkush is free there, and that the credits and licenses of Markdown Preview and the libraries are complete.
- [x] Security review: the content security policy, sanitizing of raw HTML in documents, links and commands, local file access, `npm audit`.
- [x] Declare what works in untrusted and virtual workspaces (`capabilities` in `package.json`).
- [ ] Tests in a real VS Code on macOS, Windows and Linux in GitHub Actions. The unit and page tests run on Linux before every release.
- [x] Publish from GitHub Actions on a version tag. With Trusted Publishing, so without a token.
- [ ] After publishing: self-update through the Marketplace instead of `npm run auto`.
- [ ] Verified publisher (the blue check): needs an own domain and six months in good standing.
- [ ] Open VSX too, for Cursor, Windsurf and VSCodium.
