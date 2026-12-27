import { createHash, randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { Worker } from "node:worker_threads";
import * as vscode from "vscode";
import { clearActive, openExternal, PDF, saveSetting, setActive, settings, shortcuts } from "./shared";

type FromPage =
  | { type: "ready" }
  | { type: "save"; id: number; data: Uint8Array }
  | { type: "ask"; id: number; method: string; args: unknown }
  | { type: "paste" }
  | { type: "copy"; text: string }
  | { type: "openLink"; href: string }
  | { type: "setting"; key: string; value: unknown }
  | { type: "error"; message: string };

const fingerprint = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

// Tables from this size on are never loaded whole: a worker reads the parts that are looked at.
const LARGE = 10_000_000;
const IN_PARTS = /\.(csv|tsv|tab|jsonl|ndjson|parquet)$/i;
const EDITABLE = /\.(csv|tsv|tab)$/i;
// What a page can be given at once. An XLSX is one packed file and has no parts.
const MOST = 1_000_000_000;

/** Tabs that show a file from its bytes: PDF, and the tables. PDF, CSV and TSV pages save. */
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
    const name = uri.path.split("/").pop()!;
    const savable = this.viewType === PDF || EDITABLE.test(name);
    const kind = this.viewType === PDF ? "PDF" : "file";
    let reader: Worker | undefined;
    const closeReader = () => { reader?.removeAllListeners(); reader?.on("error", () => {}); reader?.terminate(); reader = undefined; };
    const show = (type: "init" | "file", content: object) => webview.postMessage({
      type, name, settings: settings(), shortcuts: shortcuts(this.context, this.viewType),
      writable: savable && vscode.workspace.fs.isWritableFileSystem(uri.scheme) !== false, ...content,
    });
    const problemOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
    /** Opens a large file in parts. False when it has to be loaded whole: it is not in UTF-8. */
    const sendParts = (type: "init" | "file") => new Promise<boolean>((resolve) => {
      closeReader();
      const its = reader = new Worker(this.context.asAbsolutePath("dist/reader.js"), { workerData: { path: uri.fsPath, name } });
      const failed = (message: string) => { webview.postMessage({ type: "failed", message }); closeReader(); resolve(true); };
      its.on("message", (message) => {
        if (message.type === "opened") { show(type, { opened: message, writable: false }); resolve(true); } else if (message.type === "whole") { closeReader(); resolve(false); } else if (message.type === "failed") failed(message.message);
        else webview.postMessage(message);
      });
      its.on("error", (error) => failed(problemOf(error)));
    });
    const send = async (type: "init" | "file") => {
      let data: Uint8Array;
      try {
        if (this.viewType !== PDF && uri.scheme === "file") {
          const { size, mtimeMs } = await stat(uri.fsPath);
          if (size >= LARGE && IN_PARTS.test(name)) {
            const mark = `${size} ${mtimeMs}`;
            if (type === "file" && mark === known) return;
            known = mark;
            if (await sendParts(type)) return;
          }
          if (size > MOST) throw new Error(`This file is ${(size / 1e9).toFixed(1)} GB, and Arkush can open ${IN_PARTS.test(name) ? "a table that is not in UTF-8" : "an XLSX file"} only up to 1 GB.`);
        }
        // A plain copy: VS Code passes a Node Buffer to a page as JSON, not as bytes.
        data = new Uint8Array(await vscode.workspace.fs.readFile(uri));
      } catch (error) {
        // A program that writes a file anew removes it for a moment.
        if (type === "init") webview.postMessage({ type: "failed", message: problemOf(error) });
        return;
      }
      closeReader();
      const mark = fingerprint(data);
      if (type === "file" && mark === known) return;
      known = mark;
      await show(type, { data });
    };
    const write = async (data: Uint8Array) => {
      if (vscode.workspace.textDocuments.some((open) => open.isDirty && open.uri.toString() === uri.toString())) return "It has unsaved changes in the text editor. Save them there first.";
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
            if (!savable || reader) break;
            saving = saving.then(async () => {
              let problem: string;
              try { problem = await write(new Uint8Array(message.data)); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
              await webview.postMessage({ type: "saved", id: message.id, problem });
              if (problem === "changed") {
                vscode.window.showWarningMessage(`Another program changed this ${kind}, so Arkush shows the new version and did not save your last change.`);
                await send("file");
              } else if (problem) vscode.window.showErrorMessage(`Arkush could not save the ${kind}: ${problem}`);
            });
            break;
          case "ask":
            reader?.postMessage({ id: message.id, method: message.method, args: message.args });
            break;
          case "paste":
            webview.postMessage({ type: "pasted", text: await vscode.env.clipboard.readText() });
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
      closeReader();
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
      `script-src 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data: blob:`,
      `img-src ${webview.cspSource} data: blob:`,
      // pdf.js works in a worker made from a blob.
      "form-action 'none'",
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
<script nonce="${nonce}" type="module" src="${url("dist", isPDF ? "pdf.js" : "table.js")}"></script>
</body>
</html>`;
  }
}
