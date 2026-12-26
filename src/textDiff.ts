/** The one span that differs between two texts, so an edit keeps cursors and folds outside it. */
export function changedSpan(before: string, after: string): { start: number; end: number; text: string } | null {
  if (before === after) return null;
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < shortest - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  // Never cut a CRLF or a surrogate pair in half.
  const splits = (text: string, at: number) => at > 0 && at < text.length
    && ((text[at - 1] === "\r" && text[at] === "\n") || (/[\uD800-\uDBFF]/.test(text[at - 1]) && /[\uDC00-\uDFFF]/.test(text[at])));
  if (splits(before, start) || splits(after, start)) start--;
  if (tail > 0 && (splits(before, before.length - tail) || splits(after, after.length - tail))) tail--;
  return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}
