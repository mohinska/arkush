import * as vscode from "vscode";
import { MarkdownEditorProvider, VIEW_TYPE } from "./editorProvider";
import { watchForUpdate } from "./updateNotice";

export function activate(context: vscode.ExtensionContext) {
  const provider = new MarkdownEditorProvider(context);
  const command = (id: string, run: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, run));

  watchForUpdate(context);

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      // Keeps the undo history, selection and scroll place of a hidden tab.
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
  );

  command("arkush.open", (uri?: vscode.Uri) => {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE);
  });
  command("arkush.openAsText", () => {
    const target = provider.activeDocument?.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, "default");
  });
  // Everything else is done by the page; package.json lists the commands and their keys.
  const own = new Set(["arkush.open", "arkush.openAsText", "arkush.makeDefault"]);
  for (const { command: id } of context.extension.packageJSON.contributes.commands as { command: string }[]) {
    if (!own.has(id)) command(id, () => provider.sendCommand(id.slice("arkush.".length)));
  }
  command("arkush.makeDefault", async () => {
    const config = vscode.workspace.getConfiguration("workbench");
    const current = config.inspect<Record<string, string>>("editorAssociations")?.globalValue ?? {};
    await config.update("editorAssociations", { ...current, "*.md": VIEW_TYPE }, vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage("Markdown files now open in Arkush.");
  });
}
