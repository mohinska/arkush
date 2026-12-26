// What the viewers (PDF, tables) share: toolbar, find bar, outline, reading options,
// shortcut list, and the messages from VS Code. The page of a viewer adds its own parts.
import { icon } from "./icons.js";
import { keyLabel, matches as matchesKey } from "./keys.js";
import { applyTheme, markTheme, otherTheme, themeRow } from "./theme.js";

const vscode = acquireVsCodeApi();
export const post = (message) => vscode.postMessage(message);
export const saved = vscode.getState() ?? {};
export const remember = (state) => { Object.assign(saved, state); vscode.setState({ ...saved }); };
export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];
export const button = (command, name, title) => `<button class="mdp-button" data-run="${command}" data-key="${command}" title="${title}">${icon(name)}</button>`;

window.addEventListener("error", (event) => post({ type: "error", message: String(event.message) }));
window.addEventListener("unhandledrejection", (event) => post({ type: "error", message: String(event.reason?.stack ?? event.reason) }));

/**
 * `outline`: the title of the outline button, or none. `tools`: buttons in the middle, `side`: before Find.
 * `options`: rows of the reading options. `main`: the document. `groups`: the shortcut list.
 * `commands`: by their name in package.json. `find(query, step)`, `closeFind()`, `focus()`.
 */
export function createChrome({ outline, tools, side = "", options = "", main, groups, commands, find, closeFind, focus, onSettings, onMessage }) {
  let settings = {};
  let keys = [];

  document.body.insertAdjacentHTML("beforeend", `
<header class="mdp-bar">
  <div class="mdp-group">${outline ? button("toggleOutline", "outline", outline) : ""}<span class="mdp-status" role="status"></span></div>
  <div class="mdp-group mdp-tools" role="toolbar">${tools}</div>
  <div class="mdp-group">
    ${side}${button("find", "search", "Find")}
    <button class="mdp-button mdp-aa" data-run="options" title="Reading options" aria-expanded="false">Aa</button>
  </div>
  <div class="mdp-panel" hidden>
    ${options}
    ${themeRow}
    <button class="mdp-all-keys" data-run="showShortcuts"><span>Keyboard shortcuts</span><kbd data-label="showShortcuts"></kbd></button>
  </div>
</header>
<div class="mdp-find" hidden>
  ${icon("search")}<input type="text" placeholder="Find" aria-label="Find" spellcheck="false"><span class="mdp-count"></span>
  ${button("findPrevious", "up", "Previous")}${button("findNext", "down", "Next")}
  <button class="mdp-button" data-run="closeFind" title="Close">${icon("close")}</button>
</div>
<div class="mdp-workspace">
  ${outline ? '<div class="mdp-scrim"></div><nav class="mdp-outline" aria-label="Outline"><ol></ol><p>No contents</p></nav>' : ""}
  <main>${main}</main>
</div>
<dialog class="mdp-keys"><form method="dialog"><input type="text" placeholder="Search shortcuts" aria-label="Search shortcuts" spellcheck="false"><button class="mdp-button" title="Close">${icon("close")}</button></form><div class="mdp-key-groups"></div></dialog>`);

  // MARK: Settings and themes

  const panel = $(".mdp-panel");
  const save = (key, value) => { apply({ ...settings, [key]: value }); post({ type: "setting", key, value }); };
  function apply(next) {
    settings = next;
    applyTheme(settings.theme);
    document.documentElement.dataset.outline = settings.showOutline ? "shown" : "hidden";
    markTheme(settings.theme);
    if (outline) setDrawer(drawerOpen(), false);
    onSettings?.(settings);
  }
  const setPanel = (open) => {
    panel.hidden = !open;
    $('[data-run="options"]').setAttribute("aria-expanded", String(open));
  };
  new MutationObserver(() => { if (settings.theme) apply(settings); })
    .observe(document.body, { attributes: true, attributeFilter: ["class"] });

  // MARK: Outline, a drawer over the document in a narrow tab

  const narrow = matchMedia("(max-width: 860px)");
  const drawerOpen = () => document.documentElement.dataset.drawer === "open";
  function setDrawer(open, focusIt = open) {
    document.documentElement.dataset.drawer = open ? "open" : "closed";
    $(".mdp-outline").inert = narrow.matches && !open;
    $('[data-run="toggleOutline"]').setAttribute("aria-pressed", String(Boolean(narrow.matches ? open : settings.showOutline)));
    if (focusIt) requestAnimationFrame(() => ($(".mdp-outline .is-current") ?? $(".mdp-outline button"))?.focus());
  }
  const closeDrawer = () => { setDrawer(false); focus(); };
  if (outline) {
    narrow.addEventListener("change", () => setDrawer(false));
    $(".mdp-scrim").addEventListener("click", closeDrawer);
    $(".mdp-outline").addEventListener("keydown", (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      const list = $$(".mdp-outline button");
      list[Math.min(Math.max(list.indexOf(document.activeElement) + step, 0), list.length - 1)]?.focus();
    });
  }
  /** Fills the outline: `{ title, level, go }`. */
  const setOutline = (items) => {
    $(".mdp-outline ol").replaceChildren(...items.map(({ title, level, go }) => {
      const item = document.createElement("li");
      const element = document.createElement("button");
      element.textContent = title;
      element.title = title;
      element.style.paddingInlineStart = `${10 + 12 * Math.min(level, 4)}px`;
      element.addEventListener("click", () => { if (narrow.matches) closeDrawer(); go(); });
      item.append(element);
      return item;
    }));
    $(".mdp-outline").classList.toggle("is-empty", !items.length);
  };
  const markOutline = (current) => $$(".mdp-outline button").forEach((element, index) => element.classList.toggle("is-current", index === current));

  // MARK: Find

  const findBar = $(".mdp-find");
  const findInput = findBar.querySelector("input");
  let findTimer = 0;
  const setFind = (open) => {
    findBar.hidden = !open;
    if (!open) { closeFind(); focus(); return; }
    const selected = String(getSelection()).trim();
    if (selected && selected.length < 200 && !selected.includes("\n")) findInput.value = selected;
    findInput.focus();
    findInput.select();
    find(findInput.value, 0);
  };
  const stepFind = (step) => { if (findBar.hidden) setFind(true); else find(findInput.value, step); };
  /** `more`: there are more matches than were counted. A total of null: still looking. */
  const setCount = (index, total, more) => {
    $(".mdp-count").textContent = findInput.value && !findBar.hidden ? (total ? `${index || "…"} of ${total}${more ? "+" : ""}` : total === null ? "…" : "No results") : "";
  };
  findInput.addEventListener("input", () => { clearTimeout(findTimer); findTimer = setTimeout(() => find(findInput.value, 0), 120); });
  findBar.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && event.target === findInput) { event.preventDefault(); clearTimeout(findTimer); find(findInput.value, event.shiftKey ? -1 : 1); }
    if (event.key === "Escape") { event.stopPropagation(); setFind(false); }
  });

  // MARK: Commands

  const own = {
    toggleOutline: () => {
      if (!narrow.matches) save("showOutline", !settings.showOutline);
      else if (drawerOpen()) closeDrawer();
      else setDrawer(true);
    },
    options: () => setPanel(panel.hidden),
    find: () => setFind(true),
    closeFind: () => setFind(false),
    findNext: () => stepFind(1),
    findPrevious: () => stepFind(-1),
    toggleTheme: () => save("theme", otherTheme(settings.theme)),
    showShortcuts: () => { setPanel(false); showShortcuts(); },
  };
  const run = (name, element) => (commands[name] ?? own[name])?.(element);
  document.addEventListener("click", (event) => {
    const element = event.target.closest?.("button");
    if (!element) return;
    if (element.dataset.theme) save("theme", element.dataset.theme);
    else if (element.dataset.run) run(element.dataset.run, element);
  });
  // A click on the toolbar leaves the document's selection alone.
  $(".mdp-bar").addEventListener("mousedown", (event) => { if (event.target.closest("button")) event.preventDefault(); });
  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !event.target.closest('.mdp-panel, [data-run="options"]')) setPanel(false);
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!panel.hidden) setPanel(false);
    else if (outline && narrow.matches && drawerOpen()) closeDrawer();
    else if (!findBar.hidden) setFind(false);
  });
  window.addEventListener("blur", () => setPanel(false));
  // VS Code keeps the combinations with X, C and V to itself, so the page runs those.
  const local = new Set();
  document.addEventListener("keydown", (event) => {
    const entry = keys.find(({ key }) => /\+[xcv]$/.test(key) && matchesKey(key, event));
    if (!entry || event.repeat && local.has(entry.name)) return;
    event.preventDefault();
    event.stopPropagation();
    run(entry.name);
  }, true);

  // MARK: Shortcut list

  const dialog = $(".mdp-keys");
  const search = dialog.querySelector("input");
  let focusBefore = null;
  function setShortcuts(list) {
    keys = list;
    const labels = new Map(list.map(({ name, key }) => [name, keyLabel(key)]));
    for (const element of $$("[data-key]")) {
      const label = labels.get(element.dataset.key);
      if (label) element.title = `${element.title} (${label})`;
    }
    $("[data-label]").textContent = labels.get("showShortcuts") ?? "";
    $(".mdp-key-groups").replaceChildren(...Object.entries(groups).filter(([, names]) => list.some(({ name }) => names.includes(name))).map(([title, names]) => {
      const section = document.createElement("section");
      section.append(Object.assign(document.createElement("h2"), { textContent: title }));
      for (const name of names) {
        // A plain `[label, key]` is a key the document itself takes.
        const entry = Array.isArray(name) ? null : list.find((candidate) => candidate.name === name);
        if (!entry && !Array.isArray(name)) continue;
        const row = document.createElement("button");
        row.append(Object.assign(document.createElement("span"), { textContent: entry?.title ?? name[0] }),
          Object.assign(document.createElement("kbd"), { textContent: entry ? labels.get(name) : name[1].includes("+") ? keyLabel(name[1]) : name[1] }));
        row.disabled = !entry || name === "openAsText";
        row.addEventListener("click", () => { dialog.close(); run(name); });
        section.append(row);
      }
      return section;
    }));
  }
  const filterShortcuts = () => {
    const query = search.value.trim().toLowerCase();
    for (const section of dialog.querySelectorAll("section")) {
      const rows = [...section.querySelectorAll("button")];
      rows.forEach((row) => { row.hidden = !row.textContent.toLowerCase().includes(query); });
      section.hidden = rows.every((row) => row.hidden);
    }
  };
  function showShortcuts() {
    if (dialog.open) { dialog.close(); return; }
    focusBefore = document.activeElement;
    search.value = "";
    filterShortcuts();
    dialog.showModal();
    search.focus();
  }
  search.addEventListener("input", filterShortcuts);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (search.value.trim()) dialog.querySelector("section:not([hidden]) button:not([hidden], :disabled)")?.click();
  });
  dialog.addEventListener("close", () => focusBefore?.focus?.({ preventScroll: true }));
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });

  // MARK: VS Code

  let statusTimer = 0;
  const setStatus = (text, { hold = false } = {}) => {
    const element = $(".mdp-status");
    clearTimeout(statusTimer);
    element.textContent = text;
    if (text && !hold) statusTimer = setTimeout(() => { element.textContent = ""; }, 2500);
  };
  window.addEventListener("message", ({ data }) => {
    if (data.type === "init") { apply(data.settings); setShortcuts(data.shortcuts ?? []); document.documentElement.dataset.ready = "true"; }
    if (data.type === "settings") apply(data.settings);
    else if (data.type === "command") run(data.name);
    else onMessage(data);
  });

  return { keyOf: (name) => keys.find((entry) => entry.name === name)?.key ?? "", get settings() { return settings; }, save, run, setOutline, markOutline, setCount, setStatus, get isFinding() { return !findBar.hidden; } };
}
