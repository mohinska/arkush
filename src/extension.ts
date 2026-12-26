import * as vscode from "vscode";
import { MarkdownEditorProvider, VIEW_TYPE } from "./editorProvider";

export function activate(context: vscode.ExtensionContext) {
  const provider = new MarkdownEditorProvider(context);
  const command = (id: string, run: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, run));

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      // Keeps the undo history, selection and scroll place of a hidden tab.
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
  );

  command("mdPreview.open", (uri?: vscode.Uri) => {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE);
  });
  command("mdPreview.openAsText", () => {
    const target = provider.activeDocument?.uri;
    if (target) return vscode.commands.executeCommand("vscode.openWith", target, "default");
  });
  for (const name of ["toggleMode", "toggleSource", "toggleOutline", "find"]) {
    command(`mdPreview.${name}`, () => provider.sendCommand(name));
  }
  command("mdPreview.makeDefault", async () => {
    const config = vscode.workspace.getConfiguration("workbench");
    const current = config.inspect<Record<string, string>>("editorAssociations")?.globalValue ?? {};
    await config.update("editorAssociations", { ...current, "*.md": VIEW_TYPE }, vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage("Markdown files now open in Markdown Preview.");
  });
}
