import * as vscode from "vscode";

const numbers = (version: string) => version.split(".").map(Number);

export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [numbers(candidate), numbers(current)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** tools/update.sh installs a new version while VS Code runs; this offers the reload it needs. */
export function watchForUpdate(context: vscode.ExtensionContext) {
  const { id, extensionUri, packageJSON } = context.extension;
  // Builds by tools/update.sh end in a number of minutes. For versions from the Marketplace VS Code does this itself.
  if (context.extensionMode !== vscode.ExtensionMode.Production || numbers(packageJSON.version)[2] < 100_000) return;
  const folder = vscode.Uri.joinPath(extensionUri, "..");
  const prefix = `${id.toLowerCase()}-`;
  let offered: string = packageJSON.version;

  const check = async () => {
    let entries: [string, vscode.FileType][];
    try { entries = await vscode.workspace.fs.readDirectory(folder); } catch { return; }
    const newest = entries.map(([name]) => name.toLowerCase()).filter((name) => name.startsWith(prefix))
      .map((name) => /^\d+\.\d+\.\d+/.exec(name.slice(prefix.length))?.[0]).filter((version) => version !== undefined)
      .reduce((best, version) => (isNewer(version, best) ? version : best), offered);
    if (newest === offered) return;
    offered = newest;
    if (await vscode.window.showInformationMessage("A new version of Arkush is installed.", "Reload Window") === "Reload Window") {
      await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }
  };
  const timer = setInterval(() => { if (vscode.window.state.focused) void check(); }, 5000);
  context.subscriptions.push(new vscode.Disposable(() => clearInterval(timer)));
}
