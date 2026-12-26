import { createHash, randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { clearActive, openExternal, PDF, saveSetting, setActive, settings, shortcuts } from "./shared";

type FromPage =
  | { type: "ready" }
  | { type: "save"; id: number; data: Uint8Array }
  | { type: "copy"; text: string }
  | { type: "openLink"; href: string }
  | { type: "setting"; key: string; value: unknown }
  | { type: "error"; message: string };

const fingerprint = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Tabs that show a file from its bytes: PDF, and the tables. Only PDF pages save. */
export class ViewerProvider implements vscode.CustomReadonlyEditorProvider {
  constructor(private readonly context: vscode.ExtensionContext, private readonly viewType: string) {}

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument { return { uri, dispose() {} }; }

  resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel) {
    const { webview } = panel;
    const { uri } = document;
    webview.options = {
      enableScripts: true,
      localResourceRoots: ["media", "dist"].map((name) => vscode.Uri.joinPath(this.context.extensionUri, name)),
    };
    const activate = () => { if (panel.active) setActive({ viewType: this.viewType, uri, panel }); };
    activate();

    // What the page and the disk last agreed on. A file changed by another program is
    // shown anew, and never overwritten.
    let known = "";
    let ready = false;
    let saving = Promise.resolve();
    const send = async (type: "init" | "file") => {
      let data: Uint8Array;
      try {
        // A plain copy: VS Code passes a Node Buffer to a page as JSON, not as bytes.
        data = new Uint8Array(await vscode.workspace.fs.readFile(uri));
      } catch (error) {
        // A program that writes a file anew removes it for a moment.
        if (type === "init") webview.postMessage({ type: "failed", message: error instanceof Error ? error.message : String(error) });
        return;
      }
      const mark = fingerprint(data);
      if (type === "file" && mark === known) return;
      known = mark;
      await webview.postMessage({
        type, data, name: uri.path.split("/").pop(), settings: settings(), shortcuts: shortcuts(this.context, this.viewType),
        writable: this.viewType === PDF && vscode.workspace.fs.isWritableFileSystem(uri.scheme) !== false,
      });
    };
    const write = async (data: Uint8Array) => {
      if (fingerprint(await vscode.workspace.fs.readFile(uri)) !== known) return "changed";
      const before = known;
      // Set first: the watcher can report the write before it returns.
      known = fingerprint(data);
      try {
        await vscode.workspace.fs.writeFile(uri, data);
        return "";
      } catch (error) {
        known = before;
        return error instanceof Error ? error.message : String(error);
      }
    };

    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.joinPath(uri, ".."), uri.path.split("/").pop()!.replace(/[*?{}[\]]/g, "?")));
    let timer: NodeJS.Timeout | undefined;
    const changed = (target: vscode.Uri) => {
      if (!ready || target.toString() !== uri.toString()) return;
      clearTimeout(timer);
      timer = setTimeout(() => { saving = saving.then(() => send("file")); }, 200);
    };

    const disposables = [
      watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("arkush")) webview.postMessage({ type: "settings", settings: settings() });
      }),
      panel.onDidChangeViewState(activate),
      webview.onDidReceiveMessage(async (message: FromPage) => {
        switch (message.type) {
          case "ready":
            ready = true;
            await send("init");
            break;
          case "save":
            if (this.viewType !== PDF) break;
            saving = saving.then(async () => {
              let problem: string;
              try { problem = await write(new Uint8Array(message.data)); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
              await webview.postMessage({ type: "saved", id: message.id, problem });
              if (problem === "changed") {
                vscode.window.showWarningMessage("Another program changed this PDF, so Arkush shows the new version and did not save the last highlight.");
                await send("file");
              } else if (problem) vscode.window.showErrorMessage(`Arkush could not save the PDF: ${problem}`);
            });
            break;
          case "copy":
            await vscode.env.clipboard.writeText(message.text);
            break;
          case "openLink":
            await openExternal(message.href);
            break;
          case "setting":
            await saveSetting(message.key, message.value);
            break;
          case "error":
            console.error("Arkush:", message.message);
            break;
        }
      }),
    ];
    panel.onDidDispose(() => {
      clearTimeout(timer);
      clearActive(panel);
      disposables.forEach((entry) => entry.dispose());
    });
    webview.html = this.page(webview);
  }

  private page(webview: vscode.Webview): string {
    const url = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...path)).toString();
    const nonce = randomBytes(16).toString("base64");
    const isPDF = this.viewType === PDF;
    const csp = [
      "default-src 'none'",
      // WebAssembly decodes some pictures in a PDF and unpacks Parquet; it is not `eval` of scripts.
      `script-src ${webview.cspSource} 'nonce-${nonce}' 'wasm-unsafe-eval'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data: blob:`,
      `img-src ${webview.cspSource} data: blob:`,
      // pdf.js works in a worker made from a blob.
      ...(isPDF ? ["worker-src blob:", `connect-src ${webview.cspSource} blob:`] : []),
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
${isPDF ? `<link rel="stylesheet" href="${url("dist", "pdf.css")}">` : ""}
<link rel="stylesheet" href="${url("media", "shell.css")}">
<link rel="stylesheet" href="${url("media", "github.css")}">
<link rel="stylesheet" href="${url("media", "viewer.css")}">
</head>
<body>
<script nonce="${nonce}">window.ArkushAssets = ${JSON.stringify(`${url("dist", "pdfjs")}/`)};</script>
<script type="module" src="${url("dist", isPDF ? "pdf.js" : "table.js")}"></script>
</body>
</html>`;
  }
}
