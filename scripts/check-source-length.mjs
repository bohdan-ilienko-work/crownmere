import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const sourceDirectories = ["apps/game/src", "apps/game/tests", "packages/simulation/src", "scripts"];
const sourceExtensions = new Set([".ts", ".tsx", ".css", ".js", ".jsx", ".mjs", ".cjs"]);
const lineLimit = 500;
const violations = [];

for (const directory of sourceDirectories) {
  const entries = await readdir(join(root, directory), { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !sourceExtensions.has(extname(entry.name))) continue;
    const path = join(entry.parentPath, entry.name);
    const source = await readFile(path, "utf8");
    const lines = source ? source.split(/\r\n|\n|\r/).length - Number(/[\r\n]$/.test(source)) : 0;
    if (lines > lineLimit) violations.push(`${relative(root, path)} (${lines} lines)`);
  }
}

if (violations.length) {
  console.error(`Source files over ${lineLimit} lines:\n${violations.sort().join("\n")}`);
  process.exitCode = 1;
}
