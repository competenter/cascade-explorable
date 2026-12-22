import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const ignoredDirectories = new Set([".git", "node_modules", "dist", "test-results", "playwright-report"]);
const textExtensions = new Set([".cjs", ".css", ".html", ".js", ".json", ".md", ".mjs", ".sh", ".svg", ".ts", ".tsx", ".txt", ".yml", ".yaml"]);
const detectors = [
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["Stripe-like secret", /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ["OpenAI-like secret", /\bsk-[A-Za-z0-9]{24,}\b/g],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ["GitLab token", /\bglpat-[A-Za-z0-9_-]{20,}\b/g],
  ["JWT-shaped provider token", /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/g]
];

async function walk(directory, files = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(fullPath, files);
    else if (entry.isFile() && textExtensions.has(path.extname(entry.name).toLowerCase())) files.push(fullPath);
  }
  return files;
}

const files = await walk(root);
const findings = [];
for (const file of files) {
  const text = await readFile(file, "utf8");
  for (const [name, pattern] of detectors) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) findings.push({ file: path.relative(root, file), name });
  }
}
if (findings.length) {
  process.stderr.write(`Credential-like patterns found in ${findings.length} file(s):\n${findings.map(({ file, name }) => `- ${file}: ${name}`).join("\n")}\n`);
  process.exitCode = 1;
} else process.stdout.write(`Secret scan: no credential-like patterns in ${files.length} source/config/documentation files.\n`);
