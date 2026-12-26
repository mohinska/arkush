// Edit Mode without Markdown marks. The document is still Markdown, but its marks are never
// on screen, so everything that would trip over them is done here: the cursor steps over
// them, deleting never leaves half a pair, and bold is a state of what is typed next.
// The CodeMirror classes come from the upstream bundle (see tools/sync-upstream.mjs).
import { emojiOf, EMOJI } from "./emoji.js";
import { alertTag } from "./render.js";

const STYLES = {
  bold: { node: "StrongEmphasis", mark: "**" },
  italic: { node: "Emphasis", mark: "*" },
  strikethrough: { node: "Strikethrough", mark: "~~" },
  highlight: { node: "Highlight", mark: "==" },
  code: { node: "InlineCode", mark: "`" },
};
const styleOf = Object.fromEntries(Object.entries(STYLES).map(([name, { node }]) => [node, name]));
export const INLINE = Object.keys(STYLES);

const isSpace = (text) => /^[ \t]+$/.test(text);

export function richText({ EditorView, EditorState, EditorSelection, StateField, StateEffect, Annotation, Transaction, Prec, keymap, Decoration, syntaxTree, ensureSyntaxTree }) {
  // MARK: - What is hidden

  const treeAt = (state, to) => ensureSyntaxTree(state, Math.min(to, state.doc.length), 50) ?? syntaxTree(state);

  /** The formatted stretches that touch a range, outer ones first: their marks and what is between. */
  function inlineNodes(state, from, to) {
    const found = [];
    treeAt(state, to).iterate({
      from, to,
      enter: ({ name, node }) => {
        if (/^(FencedCode|CodeBlock|Table|HTMLBlock|Frontmatter)$/.test(name)) return false;
        let open = null;
        let close = null;
        if (styleOf[name]) {
          open = node.firstChild;
          close = node.lastChild;
          if (!open || !close || open.from === close.from || !/Mark$/.test(open.name) || !/Mark$/.test(close.name)) return;
        } else if (name === "Link" && node.getChild("URL")) {
          const marks = node.getChildren("LinkMark");
          if (marks.length < 2) return;
          open = marks[0];
          close = { from: marks[1].from, to: node.to };
        } else if (name === "Escape") {
          found.push({ name, from: node.from, to: node.to, open: { from: node.from, to: node.from + 1 }, close: { from: node.to, to: node.to } });
          return;
        } else return;
        found.push({ name, style: styleOf[name], from: node.from, to: node.to, open: { from: open.from, to: open.to }, close: { from: close.from, to: close.to } });
      },
    });
    return found;
  }

  /** Marks at the start of a line, one after another: quotes, a list item with its task, a heading, a callout. */
  function prefixParts(state, line) {
    const parts = [];
    const tree = treeAt(state, line.to);
    const { text } = line;
    let at = 0;
    const nodeAt = (offset) => tree.resolveInner(line.from + offset, 1);
    const add = (kind, length) => { parts.push({ kind, from: line.from + at, to: line.from + at + length }); at += length; };
    for (;;) {
      const mark = /^([ \t]*)(>|[-+*](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))/.exec(text.slice(at));
      if (!mark) break;
      const node = nodeAt(at + mark[1].length);
      if (node.from !== line.from + at + mark[1].length || !/^(QuoteMark|ListMark)$/.test(node.name)) break;
      const quote = node.name === "QuoteMark";
      let length = mark[0].length;
      if (/[ \t]/.test(text[at + length] ?? "")) length++;
      if (!quote) length += /^\[[ xX]\](?:[ \t]|$)/.exec(text.slice(at + length))?.[0].length ?? 0;
      add(quote ? "quote" : "list", length);
      if (quote) {
        const tag = /^\[!/.test(text.slice(at)) && node.parent?.from === node.from ? alertTag(text.slice(at)) : null;
        if (tag) add("callout", tag.length + /^[ \t]*/.exec(text.slice(at + tag.length))[0].length);
      }
    }
    const heading = /^( {0,3})(#{1,6})[ \t]/.exec(text.slice(at));
    if (heading && nodeAt(at + heading[1].length).name === "HeaderMark") add("heading", heading[0].length);
    else {
      // The indentation of a list item's further lines.
      const indent = /^[ \t]+(?=\S)/.exec(text.slice(at))?.[0].length;
      if (indent && !parts.some(({ kind }) => kind === "list")) {
        let node = nodeAt(at + indent);
        while (node && !/^(ListItem|FencedCode|CodeBlock|MathBlock|HTMLBlock|Frontmatter|Table)$/.test(node.name)) node = node.parent;
        if (node?.name === "ListItem") add("indent", indent);
      }
    }
    return parts;
  }
  const contentStart = (state, line) => prefixParts(state, line).at(-1)?.to ?? line.from;

  /** The hidden marks that touch a place without a letter between them: `[from, to]`, and the nodes they belong to. */
  function cluster(state, pos) {
    const line = state.doc.lineAt(pos);
    const nodes = inlineNodes(state, line.from, line.to);
    const marks = nodes.flatMap((node) => [{ ...node.open, node, opens: true }, { ...node.close, node, opens: false }]).filter(({ from, to }) => to > from);
    let from = pos;
    let to = pos;
    const inside = new Set();
    for (let grown = true; grown;) {
      grown = false;
      for (const mark of marks) {
        if (inside.has(mark) || mark.from > to || mark.to < from) continue;
        inside.add(mark);
        from = Math.min(from, mark.from);
        to = Math.max(to, mark.to);
        grown = true;
      }
    }
    return { from, to, marks: [...inside].sort((a, b) => a.from - b.from), line };
  }

  /** The end of the closing marks that follow a place one after another, before any that open the next style. */
  const closingEnd = (marks, pos) => marks.reduce((end, mark) => (!mark.opens && mark.from === end ? mark.to : end), pos);

  /** The block of code whose opening or closing line, which is not on screen, this is. */
  function fenceLine(state, line) {
    const text = line.text.search(/[`~]/);
    if (text < 0) return null;
    let node = treeAt(state, line.to).resolveInner(line.from + text, 1);
    while (node && node.name !== "FencedCode") node = node.parent;
    if (!node) return null;
    const first = state.doc.lineAt(node.from);
    const last = state.doc.lineAt(node.to);
    const closed = node.lastChild?.name === "CodeMark" && last.number > first.number;
    if (last.number - first.number < (closed ? 2 : 1)) return null;
    const block = { node, first, last, closed, start: state.doc.line(first.number + 1), end: closed ? state.doc.line(last.number - 1) : last };
    if (line.number === first.number) return { ...block, opening: true };
    return closed && line.number === last.number ? { ...block, opening: false } : null;
  }

  /**
   * The one place for the cursor among those that look the same: after the marks that start a
   * line, before those that end a style, so that typing goes on in it, and after a link.
   * `way`: where the cursor came from, for lines that are not on screen.
   */
  function place(state, pos, way = 0) {
    const fence = fenceLine(state, state.doc.lineAt(pos));
    if (fence) {
      if (fence.opening) pos = way < 0 && fence.first.number > 1 ? fence.first.from - 1 : contentStart(state, fence.start);
      else pos = way > 0 && fence.last.number < state.doc.lines ? fence.last.to + 1 : fence.end.to;
      if (fenceLine(state, state.doc.lineAt(pos))) return pos;
    }
    const { from, marks, line } = cluster(state, pos);
    let best = from;
    for (const { node, opens, to } of marks) if (!opens && node.name === "Link") best = to;
    return Math.max(best, contentStart(state, line));
  }

  // MARK: - The style of what is typed next

  // `pending`: styles that the next letter starts. `carry`: spaces after a style that comes
  // back with the next letter, because Markdown allows no space before a closing mark.
  const setTyping = StateEffect.define();
  const typing = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(setTyping)) return effect.value;
      return tr.docChanged || tr.selection ? null : value;
    },
  });
  const own = Annotation.define();
  const typingAt = (state, pos) => { const value = state.field(typing, false); return value?.pos === pos ? value : null; };

  /** The styles the next letter typed at the cursor gets, or those of the whole selection. */
  function styles(state) {
    const { from, to, empty, head } = state.selection.main;
    if (!empty) return INLINE.filter((name) => covers(state, name, from, to));
    const state_ = typingAt(state, head);
    const around = inlineNodes(state, head, head).filter(({ style, open, close }) => style && head >= open.to && head <= close.from).map(({ style }) => style);
    return [...new Set([...around, ...(state_?.pending ?? []), ...(state_?.carry?.styles ?? [])])];
  }

  function wrap(text, names) {
    const marks = names.map((name) => (name === "code" ? "`".repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1) : STYLES[name].mark));
    return { before: marks.join(""), after: marks.toReversed().join("") };
  }

  const typed = EditorView.inputHandler.of((view, from, to, text) => {
    const { state } = view;
    if (view.composing || view.compositionStarted || from !== to || /[\r\n]/.test(text) || state.selection.ranges.length > 1) return false;
    const line = state.doc.lineAt(from);
    const pos = Math.max(from, contentStart(state, line));
    const now = typingAt(state, from);
    const send = (changes, anchor, value = null, marks = true) => {
      view.dispatch({ changes, selection: { anchor }, effects: setTyping.of(value), annotations: own.of(marks), userEvent: "input.type", scrollIntoView: true });
      return true;
    };
    if (now?.pending?.length) {
      if (isSpace(text)) return send({ from: pos, insert: text }, pos + text.length, { ...now, pos: pos + text.length });
      // Beside a stretch of the same style the text joins it: two pairs of marks in a row are not two styles.
      let at = pos;
      const { marks } = cluster(state, pos);
      for (const mark of marks) if (mark.opens && mark.from === at && now.pending.includes(mark.node.style)) at = mark.to;
      if (at === pos) for (const mark of marks.toReversed()) if (!mark.opens && mark.to === at && now.pending.includes(mark.node.style)) at = mark.from;
      const joined = marks.filter((mark) => (mark.opens ? mark.from >= pos && mark.to <= at : mark.to <= pos && mark.from >= at)).map(({ node }) => node.style);
      const { before, after } = wrap(text, now.pending.filter((name) => !joined.includes(name)));
      return send({ from: at, insert: before + text + after }, at + before.length + text.length, null, [[at, at + before.length], [at + before.length + text.length, at + before.length + text.length + after.length]]);
    }
    if (now?.carry) {
      const { from: start, to: end } = now.carry;
      if (isSpace(text)) return send({ from: pos, insert: text }, pos + text.length, { ...now, pos: pos + text.length });
      return send([{ from: start, to: end }, { from: pos, insert: text + state.sliceDoc(start, end) }], pos - (end - start) + text.length);
    }
    if (treeAt(state, line.to).resolveInner(pos, pos === line.from ? 1 : -1).name === "HorizontalRule") return send({ from: line.to, insert: `\n${text}` }, line.to + 1 + text.length);
    if (isSpace(text)) {
      const { marks } = cluster(state, pos);
      const end = closingEnd(marks, pos);
      const closing = marks.filter((mark) => !mark.opens && mark.from >= pos && mark.to <= end);
      if (closing.length && closing.every(({ node }) => node.style)) {
        const names = closing.map(({ node }) => node.style).toReversed();
        const carry = names.includes("code") ? null : { from: pos, to: end, styles: names };
        return send({ from: end, insert: text }, end + text.length, carry && { pos: end + text.length, carry });
      }
      const opening = marks.filter((mark) => mark.opens && mark.to <= pos && mark.node.style !== "code");
      if (opening.length) return send({ from: opening[0].from, insert: text }, opening[0].from + text.length);
    }
    return pos === from ? false : send({ from: pos, insert: text }, pos + text.length);
  });

  // MARK: - Styles of a selection

  /** The stretches of visible text in a range, a line at a time: `[from, to]` without marks and outer spaces. */
  function visible(state, from, to) {
    const parts = [];
    for (let at = state.doc.lineAt(from).number; at <= state.doc.lineAt(to).number; at++) {
      const line = state.doc.line(at);
      let start = Math.max(from, contentStart(state, line));
      let end = Math.min(to, line.to);
      if (start >= end || !line.text.trim() || inCode(state, line)) continue;
      const hidden = inlineNodes(state, line.from, line.to).flatMap(({ open, close }) => [open, close]).filter((mark) => mark.to > mark.from);
      for (let moved = true; moved;) {
        moved = false;
        for (const mark of hidden) {
          if (mark.from <= start && mark.to > start) { start = mark.to; moved = true; }
          if (mark.from < end && mark.to >= end) { end = mark.from; moved = true; }
        }
        if (start < end && /\s/.test(state.sliceDoc(start, start + 1))) { start++; moved = true; }
        if (start < end && /\s/.test(state.sliceDoc(end - 1, end))) { end--; moved = true; }
      }
      if (start < end) parts.push([start, end]);
    }
    return parts;
  }
  function inCode(state, line) {
    let node = treeAt(state, line.to).resolveInner(Math.min(line.from + Math.max(line.text.search(/[^\s>]/), 0), line.to), 1);
    while (node && !/^(FencedCode|CodeBlock|Table|HTMLBlock|Frontmatter|MathBlock|HorizontalRule)$/.test(node.name)) node = node.parent;
    return Boolean(node);
  }
  const textOf = (node) => [node.open.to, node.close.from];

  function covers(state, name, from, to) {
    const parts = visible(state, from, to);
    return parts.length > 0 && parts.every(([start, end]) => {
      let at = start;
      for (const node of inlineNodes(state, start, end).filter(({ style }) => style === name)) if (node.open.from <= at && node.to > at) at = Math.max(at, node.close.from);
      return at >= end || !visible(state, at, end).length;
    });
  }

  /** Puts a style on a range of text or takes it off, keeping every pair of marks whole and in order. */
  function restyle(state, from, to, name, on) {
    const nodes = inlineNodes(state, from, to).filter(({ style }) => style === name);
    const start = Math.min(from, ...nodes.map((node) => node.from));
    const end = Math.max(to, ...nodes.map((node) => node.to));
    const wanted = visible(state, from, to);
    let parts = nodes.flatMap((node) => visible(state, ...textOf(node)));
    if (on) {
      const all = [...parts, ...wanted].sort(([a], [b]) => a - b);
      parts = [];
      for (const [a, b] of all) {
        const last = parts.at(-1);
        // Two stretches with only marks or spaces between them are one.
        if (last && (a <= last[1] || (state.doc.lineAt(a).number === state.doc.lineAt(last[1]).number && !visible(state, last[1], a).length))) last[1] = Math.max(last[1], b);
        else parts.push([a, b]);
      }
    } else for (const [a, b] of wanted) parts = parts.flatMap(([c, d]) => (b <= c || a >= d ? [[c, d]] : [...(c < a ? visible(state, c, a) : []), ...(b < d ? visible(state, b, d) : [])]));

    const others = inlineNodes(state, start, end).filter((node) => node.name !== "Escape" && !nodes.some((same) => same.from === node.from && same.to === node.to));
    const removed = nodes.flatMap(({ open, close }) => [open, close]);
    if (name === "code" && on) {
      // Nothing is formatted inside code, so the marks there would show.
      for (const node of others) if (parts.some(([a, b]) => node.open.to >= a && node.close.from <= b)) removed.push(node.open, node.close);
    }
    const kept = others.filter((node) => !removed.includes(node.open));
    // A stretch that ends in the middle of another style is cut where that one starts or ends.
    const queue = [...parts];
    const pieces = [];
    while (queue.length) {
      const [a, b] = queue.shift();
      const cut = kept.find((node) => { const [c, d] = textOf(node); const cover = a <= c && b >= d; const within = a >= c && b <= d; return !cover && !within && a < node.to && b > node.from && (a < d && b > c); });
      if (!cut) { pieces.push([a, b]); continue; }
      const [c, d] = textOf(cut);
      queue.unshift(...(a < c ? [...visible(state, a, cut.from), ...visible(state, c, b)] : [...visible(state, a, d), ...visible(state, cut.to, b)]));
    }
    const changes = removed.map(({ from: a, to: b }) => ({ from: a, to: b }));
    for (let [a, b] of pieces) {
      for (let grown = true; grown;) {
        grown = false;
        for (const node of kept) {
          const [c, d] = textOf(node);
          if (a <= c && b >= d && (node.from < a || node.to > b)) { a = Math.min(a, node.from); b = Math.max(b, node.to); grown = true; }
        }
      }
      const { before, after } = wrap(name === "code" ? state.sliceDoc(a, b) : "", [name]);
      changes.push({ from: a, insert: before }, { from: b, insert: after });
    }
    return changes;
  }

  /** Turns a style on or off: for the selection, or for what is typed next. */
  function toggle(view, name) {
    const { state } = view;
    const { from, to, empty, head } = state.selection.main;
    if (!empty) {
      const changes = state.changes(restyle(state, from, to, name, !covers(state, name, from, to)));
      const marks = [];
      changes.iterChanges((_a, _b, start, end) => marks.push([start, end]), true);
      view.dispatch({ changes, selection: EditorSelection.range(changes.mapPos(from, 1), changes.mapPos(to, -1)), annotations: own.of(marks), userEvent: "input", scrollIntoView: true });
      return true;
    }
    const set = (anchor, value) => { view.dispatch({ selection: { anchor }, effects: setTyping.of(value && { pos: anchor, ...value }), annotations: own.of(true), scrollIntoView: true }); return true; };
    const now = typingAt(state, head);
    if (now?.pending) return set(head, { pending: now.pending.includes(name) ? now.pending.filter((one) => one !== name) : [...now.pending, name] });
    if (now?.carry) return set(head, { pending: now.carry.styles.includes(name) ? now.carry.styles.filter((one) => one !== name) : [...now.carry.styles, name] });
    const around = inlineNodes(state, head, head).filter(({ style, open, close }) => style && head >= open.to && head <= close.from);
    const node = around.find(({ style }) => style === name);
    const { marks } = cluster(state, head);
    const end = closingEnd(marks, head);
    const closes = marks.some((mark) => !mark.opens && mark.node.style && mark.from >= head);
    if (node && closes && marks.some((mark) => mark.node.from === node.from && !mark.opens)) return set(end, { pending: around.map(({ style }) => style).filter((one) => one !== name) });
    if (node) {
      const changes = state.changes([{ from: node.open.from, to: node.open.to }, { from: node.close.from, to: node.close.to }]);
      view.dispatch({ changes, selection: { anchor: changes.mapPos(head) }, annotations: own.of(true), userEvent: "input" });
      return true;
    }
    const before = marks.find((mark) => !mark.opens && mark.node.style === name && mark.to <= head);
    if (before) return set(before.from, null);
    return set(head, { pending: [name] });
  }

  // MARK: - Changes that touch marks

  /** Rewrites a change so that it leaves whole pairs of marks, or none. */
  const whole = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(own) || !(tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
    const state = tr.startState;
    const list = [];
    tr.changes.iterChanges((from, to, _a, _b, insert) => list.push({ from, to, insert: insert.toString() }), true);
    const event = tr.annotation(Transaction.userEvent);
    const spec = (changes, anchor, value) => ({
      changes, selection: { anchor }, scrollIntoView: true, userEvent: event,
      effects: [...tr.effects, ...(value ? [setTyping.of(value)] : [])], annotations: own.of(true),
    });
    const settled = () => {
      // The cursor never stays before the marks of its line.
      const { main } = tr.newSelection;
      if (!main.empty || tr.newSelection.ranges.length > 1) return tr;
      const next = tr.state;
      const start = contentStart(next, next.doc.lineAt(main.head));
      return main.head < start ? [tr, { selection: { anchor: start }, sequential: true }] : tr;
    };
    if (list.length !== 1 || tr.isUserEvent("input.complete")) return settled();
    let [{ from, to, insert }] = list;
    if (from === to) return insert.includes("\n") ? newline(tr, state, from, insert, spec) ?? settled() : settled();

    if (insert.startsWith("\n")) {
      // A new line in place of some text: first the text goes, then the line comes.
      const without = state.update({ changes: { from, to }, selection: { anchor: from }, userEvent: "delete.selection" });
      const pos = without.newSelection.main.head;
      const next = newline(tr, without.state, pos, insert, spec) ?? spec({ from: pos, insert }, pos + insert.length);
      return [{ changes: without.changes, annotations: own.of(true) }, { ...next, sequential: true }];
    }
    const nodes = inlineNodes(state, from, to).filter((node) => node.from < to && node.to > from);
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to);
    let end = to;
    // The marks before a line go whole or stay whole.
    const part = prefixParts(state, first).find((one) => one.from < from && one.to > from);
    const asked = from;
    if (part) from = to > part.to ? part.to : part.from;
    if (part && to < part.to) end = part.to;
    const parts = last.number > first.number || to < contentStart(state, last) ? prefixParts(state, last) : [];
    // Joining two lines takes the marks of the second along.
    if (last.number > first.number && from > first.from && parts.length && to < parts.at(-1).to) end = parts.at(-1).to;
    const guarded = guards(state, from, end, insert);
    if (guarded === null) return [];
    if (!nodes.length && end === to && from === asked && !guarded.length) return settled();

    const keep = [...guarded];
    const drop = [];
    for (const node of nodes) {
      const [a, b] = textOf(node);
      const over = insert.trim() && node.name !== "Link" && from <= a && to >= b && from >= node.from && to <= node.to;
      const left = state.sliceDoc(a, Math.max(a, Math.min(from, b))) + state.sliceDoc(Math.min(b, Math.max(end, a)), b);
      if (!over && !left.trim()) drop.push(node.open, node.close);
      else if (node.name !== "Escape") keep.push(node.open, node.close);
    }
    // What is left of the range when the kept marks are taken out of it.
    let ranges = [[from, end]];
    for (const mark of keep) ranges = ranges.flatMap(([a, b]) => (mark.to <= a || mark.from >= b ? [[a, b]] : [[a, Math.max(a, mark.from)], [Math.min(b, mark.to), b]])).filter(([a, b]) => b > a);
    for (const mark of drop) if (mark.to > mark.from) ranges.push([mark.from, mark.to]);
    const merged = merge(ranges);
    const inside = merged.find(([a, b]) => b > from && a < end) ?? [from, from];
    if (!merged.includes(inside)) merged.push(inside);
    const changes = state.changes(merged.map((range) => ({ from: range[0], to: range[1], insert: range === inside ? insert : "" })));
    const cursor = changes.mapPos(inside[0], -1) + insert.length;
    return [spec(changes, cursor), tidy(changes.apply(state.doc), cursor, cursor - insert.length, nodes.filter((node) => keep.includes(node.open)).map((node) => ({
      style: node.style, open: [changes.mapPos(node.open.from, -1), changes.mapPos(node.open.to, -1)], close: [changes.mapPos(node.close.from, 1), changes.mapPos(node.close.to, 1)],
    })))].filter(Boolean);
  });

  /**
   * Markdown cannot write every combination: a style that ends in "!" and goes on into a word is
   * just text with asterisks. Marks that stop working lose their style instead of showing up.
   */
  const repair = Prec.highest(EditorState.transactionFilter.of((tr) => {
    const mine = tr.annotation(own);
    if (!tr.docChanged || !(mine || tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
    const { startState: state } = tr;
    let first = state.doc.length;
    let last = 0;
    tr.changes.iterChangedRanges((from, to) => { first = Math.min(first, from); last = Math.max(last, to); });
    // The paragraphs around the change.
    let top = state.doc.lineAt(first);
    let end = state.doc.lineAt(last);
    for (let i = 0; i < 40 && top.number > 1 && top.text.trim(); i++) top = state.doc.line(top.number - 1);
    for (let i = 0; i < 40 && end.number < state.doc.lines && end.text.trim(); i++) end = state.doc.line(end.number + 1);
    let marks = (Array.isArray(mine) ? mine : []).filter(([from, to]) => to > from);
    for (const { name, open, close } of inlineNodes(state, top.from, end.to)) {
      if (name === "Escape") continue;
      for (const { from, to } of [open, close]) {
        const at = [tr.changes.mapPos(from, 1), tr.changes.mapPos(to, -1)];
        if (at[1] - at[0] === to - from) marks.push(at);
      }
    }
    if (!marks.length) return tr;
    const fixes = [];
    let next = tr.state;
    for (let pass = 0; pass < 4; pass++) {
      const working = inlineNodes(next, Math.min(...marks.map(([from]) => from)), Math.max(...marks.map(([, to]) => to))).flatMap(({ open, close }) => [open, close]).sort((a, b) => a.from - b.from);
      const lost = marks.filter(([from, to]) => { let at = from; for (const mark of working) if (mark.from <= at && mark.to > at) at = mark.to; return at < to; });
      if (!lost.length) break;
      const changes = next.changes(merge(lost).map(([from, to]) => ({ from, to })));
      fixes.push({ changes, sequential: true });
      marks = marks.filter((mark) => !lost.includes(mark)).map(([from, to]) => [changes.mapPos(from, 1), changes.mapPos(to, -1)]).filter(([from, to]) => to > from);
      next = next.update({ changes, filter: false }).state;
      if (!marks.length) break;
    }
    return fixes.length ? [tr, ...fixes] : tr;
  }));
  function merge(ranges) {
    const result = [];
    for (const [from, to] of [...ranges].sort(([a], [b]) => a - b)) { if (result.length && from <= result.at(-1)[1]) result.at(-1)[1] = Math.max(result.at(-1)[1], to); else result.push([from, to]); }
    return result;
  }

  /** After a deletion or a replacement, from `begin` to `cursor`: spaces that are now at the edge of a style go outside it. */
  function tidy(doc, cursor, begin, nodes) {
    const marks = nodes.filter(({ style }) => style && style !== "code");
    const closing = marks.filter(({ close }) => close[0] >= cursor).sort((a, b) => a.close[0] - b.close[0]);
    let end = cursor;
    const names = [];
    for (const { close, style } of closing) if (close[0] === end) { end = close[1]; names.unshift(style); }
    const before = /[ \t]+$/.exec(doc.sliceString(doc.lineAt(cursor).from, cursor))?.[0] ?? "";
    if (names.length && before) {
      return {
        changes: [{ from: cursor - before.length, to: cursor }, { from: end, insert: before }], selection: { anchor: end }, sequential: true, annotations: own.of(true),
        effects: setTyping.of({ pos: end, carry: { from: cursor - before.length, to: end - before.length, styles: names } }),
      };
    }
    let start = begin;
    for (const { open } of marks.filter(({ open }) => open[1] <= begin).sort((a, b) => b.open[1] - a.open[1])) if (open[1] === start) start = open[0];
    const after = /^[ \t]+/.exec(doc.sliceString(begin, doc.lineAt(begin).to))?.[0] ?? "";
    if (start < begin && after) return { changes: [{ from: start, insert: after }, { from: begin, to: begin + after.length }], selection: { anchor: cursor - begin <= after.length ? start + cursor - begin : cursor }, sequential: true, annotations: own.of(true) };
    return null;
  }

  /** The marks around code that a deletion may not take without the whole block; null when it must not happen. */
  function guards(state, from, to, insert) {
    const result = [];
    const { number: a } = state.doc.lineAt(from);
    const { number: b } = state.doc.lineAt(to);
    for (const at of new Set([a, a + 1, b - 1, b])) {
      if (at < 1 || at > state.doc.lines || at < a || at > b) continue;
      const line = state.doc.line(at);
      const fence = fenceLine(state, line);
      if (!fence || (from <= fence.first.from && to >= fence.last.to)) continue;
      const edge = [Math.max(line.from - (fence.opening ? 0 : 1), 0), Math.min(line.to + (fence.opening ? 1 : 0), state.doc.length)];
      // An empty line after a block of code can go.
      if (to > edge[0] && from < edge[1]) result.push({ from: edge[0], to: edge[1] });
      else if (!fence.opening && from === line.to && to === line.to + 1 && state.doc.line(at + 1).length && !insert) return null;
    }
    return result;
  }

  /** A new line inside a style closes it and opens it again; before a heading it moves the heading down. */
  function newline(tr, state, pos, insert, spec) {
    const line = state.doc.lineAt(pos);
    const parts = prefixParts(state, line);
    const rest = insert.indexOf("\n");
    if (parts.length === 1 && parts[0].kind === "heading" && pos === parts[0].to && pos < line.to && rest === 0) return spec({ from: line.from, insert }, pos + insert.length);
    const around = inlineNodes(state, pos, pos).filter((node) => node.name !== "Escape" && pos >= node.open.to && pos <= node.close.from);
    if (!around.length) return null;
    const { marks } = cluster(state, pos);
    const end = closingEnd(marks, pos);
    const closes = new Set(marks.filter((mark) => !mark.opens && mark.from >= pos && mark.to <= end).map(({ node }) => node.from));
    if (around.every((node) => closes.has(node.from))) return spec({ from: end, insert }, end + insert.length);
    const split = around.filter((node) => !closes.has(node.from));
    const opening = marks.filter((mark) => mark.opens && mark.to <= pos);
    if (opening.length) return spec({ from: opening[0].from, insert }, pos + insert.length);
    const before = /\s*$/.exec(state.sliceDoc(split.at(-1).open.to, pos))[0].length;
    const after = /^[ \t]*/.exec(state.sliceDoc(pos, split.at(-1).close.from))[0].length;
    const ends = split.toReversed().map(({ close }) => state.sliceDoc(close.from, close.to)).join("");
    const starts = split.map(({ open }) => state.sliceDoc(open.from, open.to)).join("");
    if (split.some(({ open }) => !state.sliceDoc(open.to, pos).trim())) return null;
    const changes = state.changes([{ from: pos - before, insert: ends }, { from: pos, to: pos + after, insert: insert + starts }]);
    return spec(changes, changes.mapPos(pos + after, 1));
  }

  // MARK: - The cursor

  const settle = EditorState.transactionFilter.of((tr) => {
    if (!tr.selection || tr.docChanged || tr.annotation(own) || !tr.isUserEvent("select")) return tr;
    const { ranges, main } = tr.newSelection;
    if (ranges.length > 1 || !main.empty) return tr;
    const old = tr.startState.selection.main.head;
    const next = place(tr.startState, main.head, tr.isUserEvent("select.pointer") ? 0 : Math.sign(main.head - old));
    return next === main.head ? tr : [tr, { selection: { anchor: next } }];
  });

  /** A step by letter or word that is always seen: places that look the same count as one. */
  const step = (unit, visualLeft, extend) => (view) => {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (ranges.length > 1) return false;
    const forward = visualLeft === (view.textDirectionAt(main.head) === 1);
    let head;
    if (!extend && !main.empty) head = place(state, forward ? main.to : main.from);
    else {
      const start = place(state, main.head);
      const block = state.doc.lineAt(main.head).number;
      let at = EditorSelection.cursor(main.head);
      head = main.head;
      for (let i = 0; i < 8; i++) {
        const { from, to, line } = cluster(state, at.head);
        const edge = forward ? to : from <= contentStart(state, line) ? line.from : from;
        if (edge !== at.head) at = EditorSelection.cursor(edge);
        const next = unit === "group" ? view.moveByGroup(at, forward) : view.moveByChar(at, forward);
        if (next.head === at.head) break;
        at = next;
        head = place(state, at.head, forward ? 1 : -1);
        if (head !== start || state.doc.lineAt(head).number !== block) break;
      }
      if (head === start) return true;
    }
    view.dispatch({ selection: extend ? EditorSelection.range(main.anchor, head) : EditorSelection.cursor(head), scrollIntoView: true, userEvent: "select", annotations: own.of(true) });
    return true;
  };

  function backspace(view) {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (!main.empty || ranges.length > 1) return false;
    const now = typingAt(state, main.head);
    const head = now?.carry ? main.head : place(state, main.head);
    const line = state.doc.lineAt(head);
    const parts = prefixParts(state, line);
    const lastPart = parts.at(-1);
    const remove = (from, to, anchor = from) => { view.dispatch({ changes: { from, to }, selection: { anchor }, annotations: own.of(true), userEvent: "delete.backward", scrollIntoView: true }); return true; };
    if (lastPart && head === lastPart.to && /^(heading|callout)$/.test(lastPart.kind)) return remove(lastPart.from, lastPart.to);
    if (head === line.from && line.number > 1) {
      const above = state.doc.line(line.number - 1);
      if (above.length && treeAt(state, above.to).resolveInner(above.from, 1).name === "HorizontalRule") return remove(above.from, line.from);
      const fence = fenceLine(state, above);
      if (fence?.opening && line.number === fence.start.number) {
        // At the start of a block of code: an empty one goes, others stay.
        const inner = state.sliceDoc(fence.start.from, fence.end.to);
        return inner.trim() ? true : remove(fence.first.from, fence.last.to);
      }
      if (fence && !fence.opening && line.length) { view.dispatch({ selection: { anchor: fence.end.to }, annotations: own.of(true), userEvent: "select", scrollIntoView: true }); return true; }
    }
    // The letter before the cursor is before the marks between them.
    const letter = now?.carry ? head : Math.max(cluster(state, head).from, lastPart?.to ?? line.from);
    if (letter !== main.head) view.dispatch({ selection: { anchor: letter }, annotations: own.of(true) });
    return false;
  }

  function deleteForward(view) {
    const { state } = view;
    const { main, ranges } = state.selection;
    if (!main.empty || ranges.length > 1) return false;
    const { to } = cluster(state, main.head);
    if (to !== main.head) view.dispatch({ selection: { anchor: to }, annotations: own.of(true) });
    return false;
  }

  /** Down from the last line of code at the end of a document makes a line to go on. */
  function leaveCode(view) {
    const { state } = view;
    const { main } = state.selection;
    const last = state.doc.line(state.doc.lines);
    const fence = main.empty && fenceLine(state, last);
    if (!fence || fence.opening || state.doc.lineAt(main.head).number !== fence.end.number) return false;
    view.dispatch({ changes: { from: last.to, insert: "\n" }, selection: { anchor: last.to + 1 }, annotations: own.of(true), userEvent: "input", scrollIntoView: true });
    return true;
  }

  const arrow = (key, unit, left) => ({ key, run: step(unit, left, false), shift: step(unit, left, true) });
  const keys = Prec.highest(keymap.of([
    arrow("ArrowLeft", "char", true), arrow("ArrowRight", "char", false),
    { ...arrow("Ctrl-ArrowLeft", "group", true), key: undefined, win: "Ctrl-ArrowLeft", linux: "Ctrl-ArrowLeft", mac: "Alt-ArrowLeft" },
    { ...arrow("Ctrl-ArrowRight", "group", false), key: undefined, win: "Ctrl-ArrowRight", linux: "Ctrl-ArrowRight", mac: "Alt-ArrowRight" },
    { key: "ArrowDown", run: leaveCode },
    { key: "Backspace", run: backspace, shift: backspace }, { key: "Delete", run: deleteForward },
    { key: "Mod-Backspace", mac: "Alt-Backspace", run: backspace }, { key: "Mod-Delete", mac: "Alt-Delete", run: deleteForward },
    { key: "Mod-b", run: (view) => toggle(view, "bold") }, { key: "Mod-i", run: (view) => toggle(view, "italic") },
  ]));

  // Word deletions and the like take hidden marks and pictures in one piece.
  const whole_ = Decoration.mark({});
  const atoms = EditorView.atomicRanges.of((view) => {
    const ranges = [];
    const { state } = view;
    for (const { from, to } of view.visibleRanges) {
      treeAt(state, to).iterate({ from, to, enter: ({ name, node }) => { if (/^(Table|FencedCode)$/.test(name)) return false; if (name === "Image" && node.getChild("URL")) { ranges.push(whole_.range(node.from, node.to)); return false; } } });
      for (const match of state.sliceDoc(from, to).matchAll(EMOJI)) if (emojiOf(match[1])) ranges.push(whole_.range(from + match.index, from + match.index + match[0].length));
    }
    return Decoration.set(ranges, true);
  });

  /** What is copied has its marks in pairs too. */
  const copied = EditorView.clipboardOutputFilter?.of((text, state) => {
    const { main, ranges } = state.selection;
    if (main.empty || ranges.length > 1 || text !== state.sliceDoc(main.from, main.to)) return text;
    let { from, to } = main;
    const nodes = inlineNodes(state, from, to).filter((node) => node.name !== "Escape" && node.open.to < to && node.close.from > from);
    // Marks at the edges are left out, and then written for every style that is in the text.
    const edge = cluster(state, from);
    from = Math.max(from, ...edge.marks.filter((mark) => mark.to <= to).map((mark) => mark.to));
    to = Math.min(to, ...cluster(state, to).marks.filter((mark) => mark.from >= from).map((mark) => mark.from));
    if (from >= to) return text;
    const open = nodes.filter((node) => node.open.from < from && node.close.from > from);
    const close = nodes.filter((node) => node.close.to > to && node.open.to < to);
    return open.map((node) => state.sliceDoc(node.open.from, node.open.to)).join("") + state.sliceDoc(from, to)
      + close.toReversed().map((node) => state.sliceDoc(node.close.from, node.close.to)).join("");
  });

  return { extension: [typing, Prec.highest(typed), repair, whole, settle, keys, atoms, copied ?? []], toggle, styles };
}
