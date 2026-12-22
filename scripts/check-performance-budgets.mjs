import { readdir, readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const assets = join(process.cwd(), process.env.CASCADE_OUT_DIR || "dist/web", "assets");
const files = await readdir(assets);
const chunks = await Promise.all(files.filter((file) => file.endsWith(".js")).map(async (file) => {
  const content = await readFile(join(assets, file));
  return { file, rawBytes: content.byteLength, gzipBytes: gzipSync(content, { level: 9 }).byteLength };
}));
const app = chunks.find((chunk) => /^index-/.test(chunk.file));
const scene = chunks.find((chunk) => /^CityScene-/.test(chunk.file));
const explorable = chunks.find((chunk) => /^ClosureExplorer-/.test(chunk.file));
const result = { chunks, budgets: { appGzipBytes: 120 * 1024, sceneGzipBytes: 20 * 1024, explorableGzipBytes: 30 * 1024 }, pass: Boolean(app && scene && explorable && app.gzipBytes <= 120 * 1024 && scene.gzipBytes <= 20 * 1024 && explorable.gzipBytes <= 30 * 1024) };
console.log(JSON.stringify(result, null, 2));
if (!result.pass) process.exitCode = 1;
