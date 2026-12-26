// Two looks, GitHub's light and dark (media/github.css). "auto" follows VS Code.
export const themes = [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]];

export function schemeOf(theme) {
  if (theme === "light" || theme === "dark") return theme;
  const { classList } = document.body;
  return classList.contains("vscode-light") || classList.contains("vscode-high-contrast-light") ? "light" : "dark";
}

export const applyTheme = (theme) => { document.documentElement.dataset.mdpColorScheme = schemeOf(theme); };

/** The other look than the one on screen. */
export const otherTheme = (theme) => (schemeOf(theme) === "dark" ? "light" : "dark");

/** The row of the reading options. */
export const themeRow = `<div class="mdp-row"><span>Theme</span><div class="mdp-segmented" role="radiogroup" aria-label="Theme">${
  themes.map(([value, title]) => `<button data-theme="${value}" role="radio">${title}</button>`).join("")}</div></div>`;

export function markTheme(theme) {
  const known = themes.some(([value]) => value === theme) ? theme : "auto";
  for (const button of document.querySelectorAll("[data-theme]")) button.setAttribute("aria-checked", String(button.dataset.theme === known));
}
