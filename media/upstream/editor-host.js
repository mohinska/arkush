/* Extracted from md-preview/Features/Editor/EditorHTML.swift of pluk-inc/markdown-preview
   by tools/sync-upstream.mjs. Do not edit. */
window.MdpEditorHost = {
  spacing: {"line":24,"blankGap":4,"paragraph":12,"math":18,"quote":18,"alert":24,"table":24,"hr":12},
  diagramRenderOptions: { autoDirection: false,
  get fontFamily() { return getComputedStyle(document.body).fontFamily; },
  get fontSize() { return parseFloat(getComputedStyle(document.body).fontSize); } },
  diagramMessages: (() => {
    const messages = {
    errors: {
        'unsupported-diagram': "This diagram type is not supported.",
        syntax: "The diagram has a syntax error.",
        semantic: "The diagram is not valid.",
        limit: "The diagram is too large to draw."
    },
    generic: "The diagram could not be drawn.",
    position: "Line %d, column %d",
    empty: "This diagram is empty.",
    emptyHint: "Empty diagram. Click to add Mermaid source.",
    unavailable: "Mermaid renderer is unavailable.\n\n".trim(),
    zoomOut: "Zoom Out",
    zoomIn: "Zoom In",
    resetZoom: "Reset zoom",
    copy: "Copy",
    copied: "Copied"
};
    messages.forError = (err) => {
    const summary = (err && messages.errors[err.code]) || messages.generic;
    if (!(err && err.line > 0)) return summary;
    return summary + ' ' + messages.position
        .replace(/%(1\$)?d/, String(err.line))
        .replace(/%(2\$)?d/, String(err.column));
};
    return messages;
  })(),
};
