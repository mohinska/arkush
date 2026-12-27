// The shortcuts of package.json inside the page: their labels, and which key event is which.
const isMac = navigator.platform.startsWith("Mac");
const CODES = {
  "=": "Equal", "-": "Minus", ".": "Period", "/": "Slash", "[": "BracketLeft", "]": "BracketRight",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", enter: "Enter", backspace: "Backspace", pageup: "PageUp", pagedown: "PageDown",
};
const MAC = { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" };
const NAMES = { up: "↑", down: "↓", left: "←", right: "→", enter: isMac ? "↩" : "Enter", backspace: isMac ? "⌫" : "Backspace", pageup: "Page Up", pagedown: "Page Down" };

export function keyLabel(binding) {
  const parts = binding.split("+");
  const key = parts.pop();
  const name = NAMES[key] ?? key.toUpperCase();
  // Apple's order: Control, Option, Shift, Command.
  if (isMac) return ["ctrl", "alt", "shift", "cmd"].filter((part) => parts.includes(part)).map((part) => MAC[part]).join("") + name;
  return [...parts.map((part) => part[0].toUpperCase() + part.slice(1)), name].join("+");
}

export function matches(binding, event) {
  const parts = binding.split("+");
  const key = parts.pop();
  const code = CODES[key] ?? (/\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`);
  return event.code === code && event.metaKey === parts.includes("cmd") && event.ctrlKey === parts.includes("ctrl")
    && event.altKey === parts.includes("alt") && event.shiftKey === parts.includes("shift");
}
