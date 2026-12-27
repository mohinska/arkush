import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { clearActive, MARKDOWN, openExternal, saveSetting, setActive, settings, shortcuts } from "./shared";
import { changedSpan } from "./textDiff";

type FromWebview =
  | { type: "ready" }
  | { type: "edit"; text: string }
  | { type: "flushed"; id: number; text: string }
  | { type: "openLink"; href: string }
  | { type: "copy"; text: string }
  | { type: "pasteImage"; data: string; from: number; to: number }
  | { type: "setting"; key: string; value: unknown }
  | { type: "state"; mode: "read" | "edit"; inTable: boolean }
  | { type: "error"; message: string };

type State = { mode: string; inTable: boolean };

export class MarkdownEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly context: vscode.ExtensionContext) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel) {
    const { webview } = panel;
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const dist = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    const folder = document.uri.scheme === "untitled"
      ? vscode.workspace.workspaceFolders?.[0]?.uri
      : vscode.Uri.joinPath(document.uri, "..");
    webview.options = {
      enableScripts: true,
      localResourceRoots: [media, dist, ...(folder ? [folder] : []),
        ...(vscode.workspace.workspaceFolders ?? []).map((entry) => entry.uri)],
    };

    const disposables: vscode.Disposable[] = [];
    let state: State = { mode: "read", inTable: false };
    const activate = () => {
      if (!panel.active) return;
      setActive({ viewType: MARKDOWN, uri: document.uri, panel });
      // Keybindings ask for these in their "when".
      void vscode.commands.executeCommand("setContext", "arkush.mode", state.mode);
      void vscode.commands.executeCommand("setContext", "arkush.inTable", state.inTable);
    };
    activate();

    // Edits from the page are applied one at a time, the newest text last.
    // `synced` is the text the page and the document last agreed on.
    let synced = document.getText();
    let queued: string | undefined;
    let running: Promise<void> | undefined;
    const drain = async () => {
      while (queued !== undefined) {
        const text = queued;
        queued = undefined;
        const change = changedSpan(document.getText(), text);
        synced = text;
        if (!change) continue;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri,
          new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
        if (!(await vscode.workspace.applyEdit(edit))) {
          // Read-only files and the like: the page goes back to the document.
          sendDocument();
          return;
        }
      }
    };
    const apply = (text: string) => {
      queued = text;
      running ??= drain().finally(() => { running = undefined; });
      return running;
    };
    const sendDocument = () => {
      synced = document.getText();
      webview.postMessage({ type: "update", text: synced });
    };

    // A save right after a keystroke must not miss it.
    let flushId = 0;
    const flushes = new Map<number, (text: string) => void>();
    const flush = () => new Promise<string | undefined>((resolve) => {
      const id = ++flushId;
      const done = (text?: string) => { clearTimeout(timer); flushes.delete(id); resolve(text); };
      const timer = setTimeout(done, 700);
      flushes.set(id, done);
      webview.postMessage({ type: "flush", id });
    });

    disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() !== document.uri.toString() || !event.contentChanges.length) return;
        // The page's own edits come back here; only others are news to it.
        if (queued === undefined && document.getText() !== synced) sendDocument();
      }),
      vscode.workspace.onWillSaveTextDocument((event) => {
        if (event.document.uri.toString() !== document.uri.toString() || !panel.visible) return;
        event.waitUntil((async () => {
          const text = await flush();
          await running;
          const change = text === undefined ? null : changedSpan(document.getText(), text);
          if (!change) return [];
          synced = text!;
          return [vscode.TextEdit.replace(
            new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text)];
        })());
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("arkush")) webview.postMessage({ type: "settings", settings: settings() });
      }),
      panel.onDidChangeViewState(activate),
      webview.onDidReceiveMessage(async (message: FromWebview) => {
        switch (message.type) {
          case "ready":
            synced = document.getText();
            webview.postMessage({ type: "init", text: synced, settings: settings(), shortcuts: shortcuts(this.context, MARKDOWN) });
            break;
          case "state":
            state = message;
            activate();
            break;
          case "edit":
            await apply(message.text);
            break;
          case "flushed":
            flushes.get(message.id)?.(message.text);
            break;
          case "copy":
            await vscode.env.clipboard.writeText(message.text);
            break;
          case "openLink":
            await this.openLink(message.href, folder);
            break;
          case "pasteImage":
            await this.pasteImage(message, document, webview);
            break;
          case "setting":
            await saveSetting(message.key, message.value);
            break;
          case "error":
            console.error("Arkush:", message.message);
            break;
        }
      }),
    );
    panel.onDidDispose(() => {
      clearActive(panel);
      disposables.forEach((entry) => entry.dispose());
    });

    webview.html = this.page(webview, folder);
  }

  /** Web links open outside, files in VS Code; Markdown files stay in this editor. */
  private async openLink(href: string, folder: vscode.Uri | undefined) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { await openExternal(href); return; }
    let path = href.split(/[?#]/)[0];
    try { path = decodeURIComponent(path); } catch { /* Keep the text as written. */ }
    const base = path.startsWith("/") ? vscode.workspace.workspaceFolders?.[0]?.uri ?? folder : folder;
    if (!path || !base) return;
    const target = vscode.Uri.joinPath(base, path);
    try {
      const { type } = await vscode.workspace.fs.stat(target);
      if (type & vscode.FileType.Directory) await vscode.commands.executeCommand("revealInExplorer", target);
      else if (/\.(md|markdown|mdown|mdx)$/i.test(path)) await vscode.commands.executeCommand("vscode.openWith", target, MARKDOWN);
      else await vscode.commands.executeCommand("vscode.open", target);
    } catch {
      vscode.window.showWarningMessage(`Arkush: ${path} was not found.`);
    }
  }

  /** Saves a pasted picture to <document>-pictures/<n>.png, as the app does, and links it. */
  private async pasteImage(message: { data: string; from: number; to: number }, document: vscode.TextDocument, webview: vscode.Webview) {
    if (document.uri.scheme === "untitled") {
      vscode.window.showWarningMessage("Save the document first, so the picture has a folder to go to.");
      return;
    }
    const stem = document.uri.path.split("/").pop()!.replace(/\.[^.]+$/, "");
    const pictures = vscode.Uri.joinPath(document.uri, "..", `${stem}-pictures`);
    try {
      await vscode.workspace.fs.createDirectory(pictures);
      const taken = (await vscode.workspace.fs.readDirectory(pictures))
        .map(([name]) => Number(/^(\d+)\.\w+$/.exec(name)?.[1] ?? 0));
      const name = `${Math.max(0, ...taken) + 1}.png`;
      await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(pictures, name), Buffer.from(message.data, "base64"));
      const folderName = encodeURIComponent(`${stem}-pictures`).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
      webview.postMessage({ type: "insert", text: `![](${folderName}/${name})`, from: message.from, to: message.to });
    } catch (error) {
      vscode.window.showErrorMessage(`Arkush could not save the picture: ${error instanceof Error ? error.message : error}`);
    }
  }

  private page(webview: vscode.Webview, folder: vscode.Uri | undefined): string {
    const url = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...path)).toString();
    const upstream = (name: string) => url("media", "upstream", name);
    const nonce = randomBytes(16).toString("base64");
    const base = folder ? `${webview.asWebviewUri(folder)}/`.replace(/"/g, "&quot;") : "";
    const root = vscode.workspace.workspaceFolders?.[0]?.uri ?? folder;
    const vendor = JSON.stringify({
      "highlight.min.js": upstream("highlight.min.js"),
      "katex.min.js": upstream("katex.min.js"),
      "katex.min.css": upstream("katex.min.css"),
      "pele.global.js": upstream("pele.global.js"),
      "diagrams.js": upstream("diagrams.js"),
      root: root ? `${webview.asWebviewUri(root)}` : "",
    }).replace(/</g, "\\u003c");
    const csp = [
      "default-src 'none'",
      // Only the scripts below and what they load: a document's folder can be read too, for its pictures.
      `script-src 'nonce-${nonce}' 'strict-dynamic'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `img-src ${webview.cspSource} https: data: blob:`,
      `media-src ${webview.cspSource} https: data:`,
      `base-uri ${webview.cspSource}`,
      "form-action 'none'",
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
${base ? `<base href="${base}">` : ""}
<link rel="stylesheet" id="reader-css" href="${upstream("markdown.css")}">
<link rel="stylesheet" id="editor-css" href="${upstream("editor.css")}">
<link rel="stylesheet" href="${url("media", "shell.css")}">
<link rel="stylesheet" href="${url("media", "github.css")}">
</head>
<body>
<script nonce="${nonce}">window.MdpVendor = ${vendor};</script>
<script nonce="${nonce}" src="${upstream("purify.min.js")}"></script>
<script nonce="${nonce}" src="${upstream("renderers.js")}"></script>
<script nonce="${nonce}" src="${upstream("editor-host.js")}"></script>
<script nonce="${nonce}" src="${upstream("mdedit.min.js")}"></script>
<script nonce="${nonce}" src="${url("dist", "webview.js")}"></script>
</body>
</html>`;
  }
}
