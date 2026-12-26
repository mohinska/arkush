// Files of lines, CSV and JSONL: the bytes stay as they are, with one number per record for
// where it starts. Records are parsed when they are looked at, so a file with millions of
// them opens at once and takes little more memory than its own size.

const CHUNK = 8_000_000;

const isUTF8 = (bytes) => {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (let at = 0; at < bytes.length; at += CHUNK) decoder.decode(bytes.subarray(at, at + CHUNK), { stream: true });
    decoder.decode();
    return true;
  } catch { return false; }
};

function transcode(bytes, encoding) {
  const decoder = new TextDecoder(encoding);
  const encoder = new TextEncoder();
  const parts = [];
  for (let at = 0; at < bytes.length; at += CHUNK) parts.push(encoder.encode(decoder.decode(bytes.subarray(at, at + CHUNK), { stream: at + CHUNK < bytes.length })));
  return join(...parts);
}

/** The file as UTF-8 without a mark: by the mark at its start, else an old Windows encoding when it is not UTF-8. */
export function toUTF8(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { bytes: transcode(bytes, "utf-16le"), encoding: "UTF-16", encode: (text) => toUTF16(text, true) };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { bytes: transcode(bytes, "utf-16be"), encoding: "UTF-16", encode: (text) => toUTF16(text, false) };
  const mark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  if (isUTF8(bytes)) return { bytes: bytes.subarray(mark), encoding: "UTF-8", encode: (text) => join(bytes.subarray(0, mark), text) };
  // Cyrillic words are runs of high bytes; in Western text those stand alone.
  let high = 0;
  let runs = 0;
  for (let i = 0; i < Math.min(bytes.length, CHUNK); i++) {
    if (bytes[i] < 0xc0) continue;
    high++;
    if (bytes[i - 1] >= 0xc0) runs++;
  }
  const encoding = runs > high / 2 ? "windows-1251" : "windows-1252";
  return { bytes: transcode(bytes, encoding), encoding, encode: (text) => toOneByte(text, encoding) };
}

export function join(...parts) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { result.set(part, at); at += part.length; }
  return result;
}

// Back from UTF-8 to the encoding a file came in.
function toUTF16(bytes, little) {
  const text = new TextDecoder().decode(bytes);
  const view = new DataView(new ArrayBuffer(2 + text.length * 2));
  view.setUint16(0, 0xfeff, little);
  for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), little);
  return new Uint8Array(view.buffer);
}
function toOneByte(bytes, encoding) {
  const codes = new Map([...new TextDecoder(encoding).decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((letter, code) => [letter, code]));
  const letters = [...new TextDecoder().decode(bytes)];
  return Uint8Array.from(letters, (letter) => {
    if (!codes.has(letter)) throw new Error(`This file is in ${encoding}, which has no “${letter}”`);
    return codes.get(letter);
  });
}

/** A list of offsets that grows. */
export class Offsets {
  constructor() { this.data = new Uint32Array(1 << 16); this.length = 0; }
  push(value) {
    if (this.length === this.data.length) { const more = new Uint32Array(this.data.length * 2); more.set(this.data); this.data = more; }
    this.data[this.length++] = value;
  }
}

/**
 * Records by number. `starts` are their offsets; `parse(text, from, to)` turns the text of
 * records `from` to `to` into a list of them.
 */
export function records(bytes, starts, parse) {
  const decoder = new TextDecoder();
  const { data, length } = starts;
  const text = (from, to) => decoder.decode(bytes.subarray(data[from], to < length ? data[to] : bytes.length));
  const cache = new Map();
  return {
    length,
    text: (row) => text(row, row + 1).trim(),
    get(row) {
      let record = cache.get(row);
      if (record === undefined) {
        if (cache.size > 4000) cache.clear();
        [record] = parse(text(row, row + 1), row, row + 1);
        cache.set(row, record);
      }
      return record;
    },
    /** Every record in order, a piece at a time; `worth(text)` can pass over a piece without parsing it. */
    * pieces(worth) {
      for (let from = 0; from < length;) {
        // About 2 MB, found by halving: enough to be fast, little enough to pause between.
        let to = Math.min(from + 1, length);
        const end = data[from] + 2_000_000;
        if (data[length - 1] <= end) to = length;
        else { let low = from + 1; let high = length - 1; while (low < high) { const middle = (low + high) >> 1; if (data[middle] < end) low = middle + 1; else high = middle; } to = low; }
        const piece = text(from, to);
        yield { from, to, list: worth && !worth(piece) ? null : parse(piece, from, to) };
        from = to;
      }
    },
  };
}
