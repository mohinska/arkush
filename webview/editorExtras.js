// Edit Mode beyond upstream's editor: callouts and footnotes drawn as in Read Mode, and one
// rule for where a nested line starts. Like everything in the editor the marks turn back into
// source where the cursor is. The CodeMirror classes come from the upstream bundle, which
// hands them over through the hook tools/sync-upstream.mjs adds.
import tokens from "../media/upstream/tokens.json";
import { alertTag, footnoteNumbers } from "./render.js";

const FOOTNOTE = /\[\^([^\]\s]+)\]/g;
const LITERAL = /Code|Math|Comment|HTML|Frontmatter|URL|Table/;
// In em of the body text, as in media/github.css: a list's gutter, and a bar with its space.
const LIST = 2;
const QUOTE = 1.25;

export function editorExtras({ EditorView, Prec, BlockWrapper, ViewPlugin, Decoration, WidgetType, syntaxTree, pointerPreview, documentFind, currentFindTouches }) {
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

  /** The callout a quotation is, or null: its tag and where the tag starts. */
  function calloutOf(state, node) {
    const line = state.doc.lineAt(node.from);
    const text = line.text.slice(node.from - line.from);
    const open = /^> ?(?=\[!)/.exec(text)?.[0].length;
    const tag = open ? alertTag(text.slice(open)) : null;
    return tag && { ...tag, line, from: node.from + open, last: state.doc.lineAt(node.to).number };
  }

  /** The quotations and list items around a line, from the outermost: `{ list }` or `{ quote, callout }`. */
  function nesting(state, line) {
    const text = line.text.search(/[^\s>]/);
    const chain = [];
    let node = text < 0 ? syntaxTree(state).resolveInner(line.to, -1) : syntaxTree(state).resolveInner(line.from + text, 1);
    for (; node; node = node.parent) {
      if (node.name === "ListItem") chain.unshift({ list: node });
      else if (node.name === "Blockquote") chain.unshift({ quote: node, callout: calloutOf(state, node) });
    }
    return chain;
  }

  const isBlank = (line) => /^[\s>]*$/.test(line.text);

  /** The block that starts on this line inside a quotation or list item, after another one there. */
  function follows(state, line) {
    let node = syntaxTree(state).resolveInner(line.from + Math.max(line.text.search(/[^\s>]/), 0), 1);
    while (node.parent && !/^(Blockquote|ListItem)$/.test(node.parent.name)) node = node.parent;
    // A list starts with the mark of its first item.
    if (node.name === "ListMark" && node.parent?.parent?.from === node.from) node = node.parent.parent;
    if (!/^(Blockquote|ListItem)$/.test(node.parent?.name) || state.doc.lineAt(node.from).number !== line.number) return null;
    let before = node.prevSibling;
    while (before && /Mark$/.test(before.name)) before = before.prevSibling;
    return before && node;
  }

  /** The height of a blank line in a quotation or list: what Read Mode puts before the next block. */
  function gapOf(state, line) {
    let next = line.number + 1;
    while (next <= state.doc.lines && isBlank(state.doc.line(next))) next++;
    if (next > state.doc.lines) return null;
    const after = state.doc.line(next);
    if (next > line.number + 1) return 24; // Extra blank lines keep the height of a line.
    const item = nesting(state, after).at(-1)?.list;
    if (!item || state.doc.lineAt(item.from).number !== next) return 16;
    // The next item brings 4 px of its own; a list in an item is always close to its text.
    if (item.prevSibling?.name === "ListItem") return 12;
    return item.parent.parent?.name === "ListItem" ? 0 : 16;
  }

  /** Where the text of a line starts and the bars beside it. Long numbers widen a list's gutter. */
  function geometry(state, chain) {
    let em = 0;
    let digits = 0;
    let hang = "0";
    const bars = [];
    for (const { list, callout } of chain) {
      if (list) {
        em += LIST;
        const last = list.parent?.lastChild;
        const number = list.parent?.name === "OrderedList" && last ? /^\d+/.exec(state.sliceDoc(last.from, last.from + 10))?.[0].length ?? 0 : 0;
        digits += Math.max(number - 2, 0);
        hang = `calc(-${LIST}em - ${Math.max(number - 2, 0)}ch)`;
      } else {
        bars.push({ at: `calc(${em} * var(--mdp-body-em) + ${digits}ch)`, color: callout ? "var(--mdp-alert-color)" : "var(--quote-border)" });
        em += QUOTE;
      }
    }
    const images = bars.map(({ color }) => `linear-gradient(${color}, ${color})`).join(",");
    const places = bars.map(({ at }) => `${at} 0`).join(",");
    return {
      start: `calc(${em} * var(--mdp-body-em) + ${digits}ch)`,
      hang,
      bars: bars.length ? `background-image:${images} !important;background-position:${places} !important;` : "",
    };
  }

  function decorate(view, numbers) {
    const { state } = view;
    const pointer = state.field(pointerPreview);
    const selection = pointer?.selection ?? state.selection.main;
    const focused = pointer ? pointer.focused : view.hasFocus;
    const cursor = focused && (selection.empty || view.compositionStarted) ? selection.head : null;
    const touches = (from, to) => currentFindTouches(state, from, to) || (cursor !== null && cursor >= from && cursor <= to);
    const ranges = [];
    const wrappers = [];
    const done = new Set();

    for (const visible of view.visibleRanges) {
      for (let at = visible.from; at <= visible.to;) {
        const line = state.doc.lineAt(at);
        at = line.to + 1;
        if (done.has(line.from)) continue;
        done.add(line.from);
        const chain = nesting(state, line);
        const depth = chain.filter(({ list }) => list).length;
        const quoted = chain.some(({ quote }) => quote);
        const blank = isBlank(line);
        // Between two items a blank line is in the list, but in no item.
        const between = blank && !chain.length && /List$/.test(syntaxTree(state).resolveInner(line.from, 1).name);
        if (chain.length || between) {
          const callout = chain.findLast(({ quote }) => quote)?.callout;
          const code = codeAt(state, line);
          const names = [depth > 1 && "mdp-depth-2"];
          const tight = !blank && line.number > 1 && !isBlank(state.doc.line(line.number - 1))
            && callout?.line.number !== line.number - 1 && follows(state, line);
          const adjacent = tight && !(/List$/.test(tight.name) && tight.parent.name === "ListItem");
          if (adjacent && !code) names.push("mdp-adjacent");
          const gap = blank && !code ? gapOf(state, line) : null;
          let style = "";
          if (quoted) {
            const { start, bars, hang } = geometry(state, chain);
            // The line with the marker hangs it in the gutter; the spaces before it are source.
            const item = chain.at(-1).list;
            const marks = item && state.doc.lineAt(item.from).number === line.number;
            const indent = marks ? /^(?:\s*>)+ ?/.exec(line.text)?.[0].length ?? 0 : 0;
            if (marks && line.from + indent < item.from) ranges.push(Decoration.replace({}).range(line.from + indent, item.from));
            const task = marks && /^\[[ xX]\]\s/.test(state.sliceDoc(item.from, item.from + 12).replace(/^\S+\s+/, ""));
            names.push("mdp-nested", callout && `mdp-in-callout markdown-alert-${callout.kind}`);
            style = `padding-inline-start:${code ? "0" : start} !important;text-indent:${marks && !task ? hang : "0"} !important;${code ? "" : bars}`;
            if (callout?.line.number === line.number) names.push("mdp-callout-first");
            else if (callout?.last === line.number) names.push("mdp-callout-last");
            else if (gap !== null) { names.push("mdp-gap"); style += `--gap:${gap}px;`; }
          } else if (code) style = "padding-inline-start:0 !important;text-indent:0 !important;";
          else if (gap !== null) { names.push("mdp-gap"); style = `--gap:${gap}px;`; }
          const spec = { class: names.filter(Boolean).join(" ") };
          if (style) spec.attributes = { style };
          if (spec.class || style) ranges.push(Decoration.line(spec).range(line.from));

          // The card of a code block starts where the text does, with the bars beside it.
          if (code && line.from === state.doc.lineAt(code.from).from) {
            const { start, bars } = geometry(state, chain);
            const last = state.doc.lineAt(code.to);
            const end = callout?.last === last.number;
            wrappers.push(BlockWrapper.create({ tagName: "div", attributes: {
              class: `mdp-nest${callout ? ` markdown-alert-${callout.kind}` : ""}`,
              style: `padding-inline-start:${start};${adjacent ? "padding-top:16px;" : ""}${end ? "padding-bottom:8px;" : ""}${bars}`,
            } }).range(line.from, Math.min(state.doc.length, Math.max(last.to, last.from + 1))));
          }
          if (callout?.line.number === line.number && !touches(line.from, line.to)) {
            const rest = state.sliceDoc(callout.from + callout.length, line.to);
            const gap = rest.length - rest.trimStart().length;
            ranges.push(replace("mdp-callout-label", rest.trim() ? "" : callout.title, tokens.alertIcons[callout.kind])
              .range(callout.from, callout.from + callout.length + gap));
          }
        }
        if (line.text.includes("[^")) footnotes(line, quoted);
      }
    }

    function footnotes({ from, text }, quoted) {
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
        if (defines && !quoted) ranges.push(Decoration.line({ class: "mdp-footnote" }).range(from));
        if (!touches(start, finish)) ranges.push(replace(defines ? "mdp-footnote-number" : "mdp-footnote-ref", defines ? `${number}.` : String(number)).range(start, finish));
      }
    }
    return { decorations: Decoration.set(ranges, true), wrappers: BlockWrapper.set(wrappers, true) };
  }

  /** The code block a line belongs to, unless it is a diagram or formula. */
  function codeAt(state, line) {
    const text = Math.max(line.text.search(/[^\s>]/), 0);
    for (let node = syntaxTree(state).resolveInner(line.from + text, 1); node; node = node.parent) {
      if (node.name === "CodeBlock") return node;
      if (node.name === "FencedCode") {
        const info = node.getChild("CodeInfo");
        return info && /^(mermaid|math)\b/i.test(state.sliceDoc(info.from, info.to)) ? null : node;
      }
    }
    return null;
  }

  // Last in line, so that the bars go around the editor's own card of a code block.
  return Prec.lowest(ViewPlugin.fromClass(class {
    constructor(view) { this.draw(view); }
    draw(view) {
      Object.assign(this, decorate(view, () => (this.numbers ??= footnoteNumbers(view.state.doc.toString()))));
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
  }, {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.blockWrappers.of((view) => view.plugin(plugin)?.wrappers ?? BlockWrapper.set([])),
  }));
}
