// Emoji by name, `:beer:`, as on GitHub. The names come from markdown-it-emoji.
import names from "markdown-it-emoji/lib/data/full.mjs";

export { names as emojiNames };
export const EMOJI = /:([+\-\w]+):/g;
export const emojiOf = (name) => (Object.hasOwn(names, name) ? names[name] : null);
export const withEmoji = (text) => text.replace(EMOJI, (all, name) => emojiOf(name) ?? all);
