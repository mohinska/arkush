// The app's reading themes and the page's color scheme.
import tokens from "../media/upstream/tokens.json";

export const themeNames = ["Original", "VS Code", ...Object.keys(tokens.themes).filter((name) => name !== "Original")];

const vscodeTheme = {
  flavor: "system",
  palette: {
    background: "var(--vscode-editor-background)",
    code: "var(--vscode-textCodeBlock-background, var(--vscode-editorWidget-background))",
    text: "var(--vscode-editor-foreground)",
    accent: "var(--vscode-textLink-foreground)",
  },
  font: "system",
};

const themeNamed = (name) => (name === "VS Code" ? vscodeTheme : tokens.themes[name] ?? tokens.themes.Original);

/** The page color of a theme, for its swatch in the menu. */
export function swatch(name) {
  const theme = themeNamed(name);
  const background = theme.palette?.background ?? theme.background[editorScheme()];
  return { background, text: theme.palette?.text ?? (editorScheme() === "dark" ? "#F5F5F7" : "#000000"), font: tokens.fonts[theme.font], bold: theme.bold };
}

function editorScheme() {
  const { classList } = document.body;
  return classList.contains("vscode-light") || classList.contains("vscode-high-contrast-light") ? "light" : "dark";
}

const style = document.createElement("style");

export function applyTheme(name) {
  if (!style.isConnected) document.head.append(style);
  const theme = themeNamed(name);
  const scheme = theme.flavor === "system" ? editorScheme() : theme.flavor;
  const root = document.documentElement;
  root.dataset.mdpColorScheme = scheme;
  const { palette } = theme;
  const background = palette?.background ?? theme.background[scheme];
  const codeSize = theme.font === "monospace" ? "1em" : tokens.serifFonts.includes(theme.font) ? "0.86em" : "0.9em";
  // The first rules are macOS's label and separator colors, which only WebKit names.
  style.textContent = `:root:root {
    --text: ${palette?.text ?? (scheme === "dark" ? "rgba(255, 255, 255, 0.85)" : "#000")};
    --secondary: light-dark(rgba(0, 0, 0, 0.5), rgba(255, 255, 255, 0.55));
    --tertiary: light-dark(rgba(0, 0, 0, 0.26), rgba(255, 255, 255, 0.25));
    --quote-border: light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1));
    --grid: light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1));
    --mdp-page-bg: ${background};
    --mdp-doc-font: ${tokens.fonts[theme.font]};
    --mdp-code-font-size: ${codeSize};
    --mdp-body-weight: ${theme.bold ? 600 : 400};
    ${palette ? `--link: ${palette.accent}; --code-bg: ${palette.code}; --mdp-code-block-fill: ${palette.code};` : ""}
  }`;
}
