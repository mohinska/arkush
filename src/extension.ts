import * as vscode from "vscode";
import { MarkdownEditorProvider } from "./editorProvider";
import { activeTab, CSV, MARKDOWN, PDF, TABLE } from "./shared";
import { watchForUpdate } from "./updateNotice";
import { ViewerProvider } from "./viewerProvider";

const viewerFor = (uri: vscode.Uri) =>
  (/\.pdf$/i.test(uri.path) ? PDF : /\.(csv|tsv|tab|jsonl|ndjson)$/i.test(uri.path) ? CSV : /\.(xlsx|xlsm|parquet)$/i.test(uri.path) ? TABLE : MARKDOWN);

export function activate(context: vscode.ExtensionContext) {
  const command = (id: string, run: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, run));

  watchForUpdate(context);

  // A hidden tab keeps its undo history, selection and scroll place.
  const webviewOptions = { retainContextWhenHidden: true };
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(MARKDOWN, new MarkdownEditorProvider(context),
      { webviewOptions, supportsMultipleEditorsPerDocument: true }),
    // One page per PDF: two would save over each other.
    vscode.window.registerCustomEditorProvider(PDF, new ViewerProvider(context, PDF), { webviewOptions }),
    ...[TABLE, CSV].map((viewType) => vscode.window.registerCustomEditorProvider(viewType, new ViewerProvider(context, viewType),
      { webviewOptions, supportsMultipleEditorsPerDocument: true })),
  );

  command("arkush.open", (uri?: vscode.Uri) => {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, viewerFor(target));
  });
  command("arkush.openAsText", () => {
    const target = activeTab()?.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, "default");
  });

  // Everything else is done by the page; package.json lists the commands and their keys.
  const own = new Set(["arkush.open", "arkush.openAsText"]);
  for (const { command: id } of context.extension.packageJSON.contributes.commands as { command: string }[]) {
    if (!own.has(id)) command(id, () => activeTab()?.panel.webview.postMessage({ type: "command", name: id.slice("arkush.".length) }));
  }
}
