// Line icons in the style of upstream's code block header (24 px grid, 1.6 px stroke).
const shapes = {
  outline: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  read: '<path d="M12 6.5C10 5 7 4.5 3.5 4.8v13.4c3.5-.3 6.5.2 8.5 1.8 2-1.6 5-2.1 8.5-1.800V4.800C17 4.5 14 5 12 6.500zM12 6.500V20"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4"/>',
  source: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  bold: '<path d="M7 4.500h6a3.7 3.7 0 0 1 0 7.400H7zM7 11.900h7a3.8 3.8 0 0 1 0 7.600H7z"/>',
  italic: '<path d="M10 4.500h8M6 19.500h8M14.5 4.500l-5 15"/>',
  strikethrough: '<path d="M4 12h16M16.5 7.500C16 5.5 14.3 4.5 12 4.500c-2.6 0-4.5 1.3-4.5 3.5 0 1.7 1.2 2.7 3 3.300M7.3 16c.4 2.2 2.2 3.5 4.7 3.5 2.7 0 4.7-1.3 4.7-3.6 0-.8-.2-1.4-.6-1.9"/>',
  highlight: '<path d="m9 14-3 3v2h4l1.5-1.500M9 14l8.5-9.5 3 3L11.5 17.500zM4 21.500h16"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.700l1-1"/>',
  bulletList: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="3"/>',
  orderedList: '<path d="M10 6h10M10 12h10M10 18h10M4 4.500l1.5-.8V9M4 14.500c.3-.8 2.5-1 2.5.4 0 1-2.5 1.9-2.5 3.300h2.7"/>',
  taskList: '<rect x="3.5" y="4" width="7" height="7" rx="2"/><path d="m5.3 7.6 1.2 1.2 2.2-2.500M14 7.500h6.500M14 16.500h6.5"/><rect x="3.5" y="13" width="7" height="7" rx="2"/>',
  quote: '<path d="M5 5v14M10 7h10M10 12h10M10 17h6"/>',
  codeBlock: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="m8 9.5 2.5 2.500L8 14.500M12.5 14.500H16"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.500h17M3.5 14.500h17M12 9.500v10"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  undo: '<path d="M8.5 5 4 9.500l4.5 4.500M4 9.500h10a5.500 5.500 0 0 1 0 11H9"/>',
  redo: '<path d="m15.5 5 4.500 4.500-4.500 4.500M20 9.500H10a5.500 5.500 0 0 0 0 11h5"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 12.500h9l1-12.500M10.500 11v5M13.500 11v5"/>',
  sort: '<path d="M7 5v14M7 19l-3-3M7 19l3-3M13 6h7M13 12h5M13 18h3"/>',
  header: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.500h17M6.500 7h5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

export const icon = (name) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]}</svg>`;
