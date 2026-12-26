# To do

## Viewers

- [ ] **PDF.** Outline, find, zoom and themes, with the same quiet look.
- [ ] **CSV and TSV.** A clean table: sticky header, column resize, sorting, find.
- [ ] **XLSX.** Sheets as tabs, in the same table as CSV. Read-only at first.
- [ ] **JSONL.** One record per row, with a record opening as a tree. Must stay fast on large files.

Every viewer has all of its actions on the keyboard, like the Markdown editor.

## VS Code Marketplace

- [ ] Create the publisher and make its ID match `publisher` in `package.json`. Remove `"private": true`.
- [ ] Make the repository public, so that the README pictures load over https on the Marketplace page.
- [ ] Add `CHANGELOG.md`, `SECURITY.md`, `bugs` and `homepage`. The icon must stay a PNG of at least 128 px.
- [ ] Check that the name Arkush is free there, and that the credits and licenses of Markdown Preview and the libraries are complete.
- [ ] Security review: the content security policy, sanitizing of raw HTML in documents, links and commands, local file access, `npm audit`.
- [ ] Declare what works in untrusted and virtual workspaces (`capabilities` in `package.json`).
- [ ] Tests in a real VS Code on macOS, Windows and Linux in GitHub Actions, run before every release.
- [ ] Publish from GitHub Actions on a version tag. The token is a repository secret, never a file.
- [ ] After publishing: self-update through the Marketplace instead of `npm run auto`.
- [ ] Verified publisher (the blue check): needs an own domain and six months in good standing.
- [ ] Open VSX too, for Cursor, Windsurf and VSCodium.
