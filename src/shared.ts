import * as vscode from "vscode";

export const MARKDOWN = "arkush.editor";
export const PDF = "arkush.pdf";
/** XLSX and Parquet open here by themselves, CSV, TSV and JSONL only when asked: VS Code sets that per kind. */
export const TABLE = "arkush.table";
export const CSV = "arkush.csv";

/** The Arkush tab in front: commands go to its page. */
export type Active = { viewType: string; uri: vscode.Uri; panel: vscode.WebviewPanel };
let active: Active | undefined;
export const activeTab = () => active;
export const setActive = (tab: Active) => { active = tab; };
export const clearActive = (panel: vscode.WebviewPanel) => { if (active?.panel === panel) active = undefined; };

const SETTINGS = ["defaultMode", "theme", "zoom", "fullWidth", "showOutline", "textAlignment", "strictLineBreaks", "pdfPageColors", "rowsPerPage"];

export function settings() {
  const config = vscode.workspace.getConfiguration("arkush");
  return Object.fromEntries(SETTINGS.map((key) => [key, config.get(key)]));
}

export async function saveSetting(key: string, value: unknown) {
  if (SETTINGS.includes(key)) await vscode.workspace.getConfiguration("arkush").update(key, value, vscode.ConfigurationTarget.Global);
}

/** The keys package.json gives this kind of tab, for the page's tooltips and its shortcut list. */
export function shortcuts(context: vscode.ExtensionContext, viewType: string) {
  const { commands, keybindings } = context.extension.packageJSON.contributes;
  const titles = new Map<string, string>(commands.map((entry: any) => [entry.command, entry.title]));
  return keybindings.filter(({ when }: any) => when.includes(`'${viewType}'`)).map(({ command, key, mac }: any) =>
    ({ name: command.slice("arkush.".length), title: titles.get(command), key: process.platform === "darwin" ? mac : key }));
}

/** Web and mail addresses open outside; everything else is refused. */
export async function openExternal(href: string) {
  if (/^(https?|mailto):/i.test(href)) await vscode.env.openExternal(vscode.Uri.parse(href));
}
