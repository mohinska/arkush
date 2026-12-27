// Writes dist/README.md, the README for the extension page in VS Code. That page shows only
// pictures with a web address, so they point at GitHub. While the repository is private nobody
// can load them from there, and they are left out instead of showing as broken.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const { repository } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const [, name] = repository.url.match(/github\.com\/(.+?)(?:\.git)?$/);
const base = `https://raw.githubusercontent.com/${name}/HEAD/`;

const picture = /<img\b[^>]*?\bsrc="(?![a-z]+:)([^"]+)"[^>]*>/gi;
const readme = readFileSync(new URL("README.md", root), "utf8");
const paths = [...readme.matchAll(picture)].map((match) => match[1]);

const isPublic = async (path) => {
  try {
    return (await fetch(base + path, { method: "HEAD", signal: AbortSignal.timeout(8000) })).ok;
  } catch {
    return false;
  }
};
const found = new Set();
await Promise.all(paths.map(async (path) => (await isPublic(path)) && found.add(path)));

const page = readme
  .replace(picture, (tag, path) => (found.has(path) ? tag.replace(`src="${path}"`, `src="${base}${path}"`) : ""))
  .replace(/<p\b[^>]*>\s*<\/p>\n*/gi, "")
  .replace(/\]\((?![a-z]+:|#)([^)]+)\)/gi, `](https://github.com/${name}/blob/HEAD/$1)`);
mkdirSync(new URL("dist/", root), { recursive: true });
writeFileSync(new URL("dist/README.md", root), page);
console.log(`README pictures on the extension page: ${found.size} of ${paths.length}.${found.size < paths.length ? " The rest are not public on GitHub." : ""}`);
