// Callouts and footnotes in Edit Mode, drawn as Read Mode draws them. Like everything in the
// editor they turn back into source where the cursor is. The CodeMirror classes come from the
// upstream bundle, which hands them over through the hook tools/sync-upstream.mjs adds.
import tokens from "../media/upstream/tokens.json";
import { alertTag, footnoteNumbers } from "./render.js";

const FOOTNOTE = /\[\^([^\]\s]+)\]/g;
const LITERAL = /Code|Math|Comment|HTML|Frontmatter|URL|Table/;

export function editorExtras({ ViewPlugin, Decoration, WidgetType, syntaxTree, pointerPreview, documentFind, currentFindTouches }) {
  class Label extends WidgetType {
    constructor(className, text, icon) { super(); Object.assign(this, { className, text, icon }); }
    eq(other) { return other.className === this.className && other.text === this.text && other.icon === this.icon; }
    toDOM() {
      const label = document.createElement("span");
      label.className = this.className;
      if (this.icon) {
        label.innerHTML = '<svg class="markdown-alert-icon" viewBox="0 0 16 16" aria-hidden="true"><path></path></svg>';
        label.querySelector("path").setAttribute("d", this.icon);
      }
      label.append(this.text);
      return label;
    }
    // A click goes to the editor, which puts the cursor there and shows the source.
    ignoreEvent() { return false; }
  }
  const replace = (...label) => Decoration.replace({ widget: new Label(...label) });
  const line = (...names) => Decoration.line({ class: names.filter(Boolean).join(" ") });

  function decorate(view, numbers) {
    const { state } = view;
    const pointer = state.field(pointerPreview);
    const selection = pointer?.selection ?? state.selection.main;
    const focused = pointer ? pointer.focused : view.hasFocus;
    const cursor = focused && (selection.empty || view.compositionStarted) ? selection.head : null;
    const touches = (from, to) => currentFindTouches(state, from, to) || (cursor !== null && cursor >= from && cursor <= to);
    const ranges = [];
    const seen = new Set();

    for (const visible of view.visibleRanges) {
      syntaxTree(state).iterate({
        from: visible.from,
        to: visible.to,
        enter(node) {
          if (node.name === "ListItem") return false;
          if (node.name !== "Blockquote") return undefined;
          const first = state.doc.lineAt(node.from);
          const open = /^ {0,3}> ?(?=\[!)/.exec(first.text)?.[0].length;
          const tag = open ? alertTag(first.text.slice(open)) : null;
          if (!tag) return false;
          const last = state.doc.lineAt(node.to).number;
          const end = Math.min(last, state.doc.lineAt(visible.to).number);
          for (let number = Math.max(first.number, state.doc.lineAt(visible.from).number); number <= end; number++) {
            const { from, text } = state.doc.line(number);
            if (seen.has(from)) continue;
            seen.add(from);
            ranges.push(line("mdp-callout", `markdown-alert-${tag.kind}`, number === first.number && "mdp-callout-first", number === last && "mdp-callout-last",
              /^ {0,3}> ?>/.test(text) && "mdp-callout-inner").range(from));
          }
          if (first.from >= visible.from && !touches(first.from, first.to)) {
            const from = first.from + open;
            const rest = first.text.slice(open + tag.length);
            const gap = rest.length - rest.trimStart().length;
            ranges.push(replace("mdp-callout-label", rest.trim() ? "" : tag.title, tokens.alertIcons[tag.kind]).range(from, from + tag.length + gap));
          }
          return false;
        },
      });

      for (let at = visible.from; at <= visible.to;) {
        const { from, to, text } = state.doc.lineAt(at);
        at = to + 1;
        if (!text.includes("[^")) continue;
        const definition = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/.exec(text)?.[0].length ?? 0;
        for (const match of text.matchAll(FOOTNOTE)) {
          const start = from + match.index;
          const defines = match.index < definition;
          const finish = defines ? from + definition : start + match[0].length;
          const number = numbers().get(match[1].toLowerCase());
          if (!number) continue;
          let node = syntaxTree(state).resolveInner(start + 1, 1);
          while (node && !LITERAL.test(node.name)) node = node.parent;
          if (node) continue;
          if (defines && !seen.has(from)) ranges.push(line("mdp-footnote").range(from));
          if (!touches(start, finish)) ranges.push(replace(defines ? "mdp-footnote-number" : "mdp-footnote-ref", defines ? `${number}.` : String(number)).range(start, finish));
        }
      }
    }
    return Decoration.set(ranges, true);
  }

  return ViewPlugin.fromClass(class {
    constructor(view) { this.draw(view); }
    draw(view) {
      this.decorations = decorate(view, () => (this.numbers ??= footnoteNumbers(view.state.doc.toString())));
    }
    update(update) {
      const before = update.startState;
      const { state } = update;
      if (update.docChanged) this.numbers = null;
      if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged
          || syntaxTree(before) !== syntaxTree(state)
          || before.field(pointerPreview) !== state.field(pointerPreview)
          || before.field(documentFind) !== state.field(documentFind)) this.draw(update.view);
    }
  }, { decorations: (plugin) => plugin.decorations });
}
