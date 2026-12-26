import fs from "node:fs";
import path from "node:path";

const candidates = [
  path.join(import.meta.dirname, "..", "node_modules", "monaco-editor", "min", "vs"),
  path.join(import.meta.dirname, "..", "..", "..", "node_modules", "monaco-editor", "min", "vs"),
];
const srcDir = candidates.find((p) => fs.existsSync(p));
const destDir = path.join(import.meta.dirname, "..", "public", "monaco", "vs");

if (!srcDir) {
  console.error(`[copy-monaco] Source not found. Checked: ${candidates.join(", ")}`);
  process.exit(1);
}

fs.rmSync(destDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(destDir), { recursive: true });
fs.cpSync(srcDir, destDir, { recursive: true });
console.log(`[copy-monaco] Copied Monaco assets from ${srcDir} to ${destDir}`);
