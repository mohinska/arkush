# Security

Please report a vulnerability in private: on GitHub, open **Security** and choose **Report a vulnerability**. Do not open a public issue for it. Fixes go into the newest version.

What Arkush does with a file you open:

- Every page has a content security policy. Only the extension's own scripts run, never one from a document or its folder.
- HTML in Markdown goes through DOMPurify: scripts, styles, forms and frames are taken out.
- Scripts in a PDF are not run. Links open only `http`, `https` and `mailto` addresses, and only when clicked.
- Nothing is sent anywhere. Pictures that a Markdown document links to are loaded from the web, as in the preview of VS Code, so their server sees a request.
- Only the file you edit is written, and pictures you paste, next to their document.
