// A JSON value as a tree. Branches are made when they open, and long lists a hundred at a
// time, so a record of any size opens at once.
import { icon } from "./icons.js";

const STEP = 100;
const LONG = 3000;

const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);
const sizeOf = (value) => (Array.isArray(value) ? value.length : Object.keys(value).length);

export function createTree(host, { copy, leave, close }) {
  host.innerHTML = `<header><b></b><button class="mdp-button" title="Close (Esc Esc)">${icon("close")}</button></header><p hidden></p><ul role="tree" class="tree"></ul>`;
  const list = host.querySelector("ul");
  const values = new WeakMap();
  host.querySelector("button").addEventListener("click", close);

  function item(key, value, depth) {
    const node = document.createElement("li");
    node.setAttribute("role", "treeitem");
    node.tabIndex = -1;
    values.set(node, { key, value, depth });
    const line = document.createElement("div");
    line.className = "tree-line";
    line.style.paddingInlineStart = `${depth * 16 + 20}px`;
    if (key !== null) line.append(Object.assign(document.createElement("span"), { className: typeof key === "number" ? "tree-index" : "tree-key", textContent: key }));
    const kind = kindOf(value);
    const branch = (kind === "object" || kind === "array") && sizeOf(value) > 0;
    const shown = document.createElement("span");
    shown.className = `tree-${kind}`;
    if (kind === "array" || kind === "object") {
      const size = sizeOf(value);
      shown.textContent = kind === "array" ? `${size} item${size === 1 ? "" : "s"}` : `${size} key${size === 1 ? "" : "s"}`;
    } else if (kind === "string" && value.length > LONG) {
      shown.textContent = `${value.slice(0, LONG)}…`;
      const more = Object.assign(document.createElement("button"), { className: "tree-more", textContent: `Show all ${value.length.toLocaleString("en-US")} characters` });
      more.addEventListener("click", (event) => { event.stopPropagation(); shown.textContent = value; more.remove(); });
      line.append(shown, more);
    } else shown.textContent = value === "" ? '""' : String(value);
    if (!shown.isConnected && !shown.parentNode) line.append(shown);
    node.append(line);
    if (branch) {
      node.setAttribute("aria-expanded", "false");
      // Small branches near the top are open from the start.
      if (depth < 2 && sizeOf(value) <= 20) setOpen(node, true);
    }
    return node;
  }

  function setOpen(node, open) {
    if (!node.hasAttribute("aria-expanded")) return;
    node.setAttribute("aria-expanded", String(open));
    let group = node.querySelector(":scope > ul");
    if (open && !group) {
      const { value, depth } = values.get(node);
      group = Object.assign(document.createElement("ul"), { role: "group" });
      node.append(group);
      fill(group, Array.isArray(value) ? value.map((entry, index) => [index, entry]) : Object.entries(value), depth + 1, 0);
    }
    if (group) group.hidden = !open;
  }

  function fill(group, entries, depth, from) {
    group.append(...entries.slice(from, from + STEP).map(([key, value]) => item(key, value, depth)));
    const left = entries.length - from - STEP;
    if (left <= 0) return;
    const more = document.createElement("li");
    more.tabIndex = -1;
    more.className = "tree-rest";
    more.style.paddingInlineStart = `${depth * 16 + 20}px`;
    more.textContent = `Show ${Math.min(left, STEP)} more of ${left.toLocaleString("en-US")}`;
    more.addEventListener("click", () => { more.remove(); fill(group, entries, depth, from + STEP); });
    group.append(more);
  }

  const visible = () => [...list.querySelectorAll("li")].filter((node) => !node.closest("ul[hidden]"));
  const focus = (node) => {
    if (!node) return;
    list.querySelector("li[tabindex='0']")?.setAttribute("tabindex", "-1");
    node.tabIndex = 0;
    node.focus({ preventScroll: true });
    (node.querySelector(":scope > .tree-line") ?? node).scrollIntoView({ block: "nearest" });
  };

  list.addEventListener("click", (event) => {
    const node = event.target.closest("li[role='treeitem']");
    if (!node || String(getSelection())) return;
    setOpen(node, node.getAttribute("aria-expanded") !== "true");
    focus(node);
  });
  host.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); if (list.contains(event.target)) leave(); else close(); return; }
    const node = event.target.closest("li");
    if (!node || !list.contains(node) || event.altKey) return;
    if (event.metaKey || event.ctrlKey) {
      if (event.key.toLowerCase() !== "c" || String(getSelection()) || !values.has(node)) return;
      const { value } = values.get(node);
      event.preventDefault();
      event.stopPropagation();
      copy(typeof value === "string" ? value : JSON.stringify(value, null, 2));
      return;
    }
    const open = node.getAttribute("aria-expanded");
    const nodes = visible();
    const at = nodes.indexOf(node);
    const act = {
      ArrowDown: () => focus(nodes[at + 1]),
      ArrowUp: () => focus(nodes[at - 1]),
      Home: () => focus(nodes[0]),
      End: () => focus(nodes.at(-1)),
      ArrowRight: () => { if (open === "false") setOpen(node, true); else if (open === "true") focus(nodes[at + 1]); },
      ArrowLeft: () => { if (open === "true") setOpen(node, false); else focus(node.parentElement.closest("li")); },
      Enter: () => { if (open) setOpen(node, open !== "true"); else if (!values.has(node)) { const place = at; node.click(); focus(visible()[place]); } },
    };
    act[" "] = act.Enter;
    if (!act[event.key]) return;
    event.preventDefault();
    event.stopPropagation();
    act[event.key]();
  });

  return {
    show(title, value, broken) {
      host.querySelector("b").textContent = title;
      const note = host.querySelector("p");
      note.hidden = !broken;
      if (broken) note.textContent = `This line is not valid JSON: ${broken.problem}`;
      const kind = kindOf(value);
      if (broken) list.replaceChildren(item(null, broken.text, 0));
      else if ((kind === "object" || kind === "array") && sizeOf(value)) { list.replaceChildren(); fill(list, kind === "array" ? value.map((entry, index) => [index, entry]) : Object.entries(value), 0, 0); } else list.replaceChildren(item(null, value, 0));
      host.scrollTop = 0;
    },
    /** To the line of a key of the record, or the first one. */
    focus(key) { focus([...list.children].find((node) => values.get(node)?.key === key) ?? list.firstElementChild); },
  };
}
