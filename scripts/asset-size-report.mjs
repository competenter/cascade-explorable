import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { gzipSync, brotliCompressSync } from "node:zlib";

const root = join(process.cwd(), "dist/web/cesium");
const files = [];
async function collect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await collect(path);
    else files.push(path);
  }
}
await collect(root);
const groups = new Map();
for (const path of files) {
  const bytes = await readFile(path);
  const group = relative(root, path).split(/[\\/]/)[0];
  const totals = groups.get(group) ?? { files: 0, rawBytes: 0, gzipBytes: 0, brotliBytes: 0 };
  totals.files += 1; totals.rawBytes += bytes.byteLength;
  totals.gzipBytes += gzipSync(bytes, { level: 9 }).byteLength;
  totals.brotliBytes += brotliCompressSync(bytes, { params: { 1: 11 } }).byteLength;
  groups.set(group, totals);
}
const assetsRoot = join(process.cwd(), "dist/web/assets");
const assets = await readdir(assetsRoot);
async function measureAsset(prefix, extension) {
  const file = assets.find((name) => name.startsWith(prefix) && name.endsWith(extension));
  if (!file) throw new Error(`Could not find built asset ${prefix}*${extension}`);
  const bytes = await readFile(join(assetsRoot, file));
  return { file, rawBytes: bytes.byteLength, gzipBytes: gzipSync(bytes, { level: 9 }).byteLength, brotliBytes: brotliCompressSync(bytes, { params: { 1: 11 } }).byteLength };
}
const app = await measureAsset("index-", ".js");
const css = await measureAsset("index-", ".css");
const city = await measureAsset("CityScene-", ".js");
const viewer = await measureAsset("viewer-", ".js");
const placeWorkbench = await measureAsset("PlaceWorkbench-", ".js");
const placeScene = await measureAsset("PlaceScene-", ".js");
const sum = (...items) => items.reduce((total, item) => ({ rawBytes: total.rawBytes + item.rawBytes, gzipBytes: total.gzipBytes + item.gzipBytes, brotliBytes: total.brotliBytes + item.brotliBytes }), { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 });
const cesium = [...groups.values()].reduce((total, item) => ({ rawBytes: total.rawBytes + item.rawBytes, gzipBytes: total.gzipBytes + item.gzipBytes, brotliBytes: total.brotliBytes + item.brotliBytes }), { rawBytes: 0, gzipBytes: 0, brotliBytes: 0 });
const core2d = sum(app, css);
const synthetic3dIncremental = sum(city, viewer, cesium);
const placeIncremental = sum(placeWorkbench, placeScene);
const viewTotals = {
  twoDOnly: core2d,
  twoDThenSynthetic3D: sum(core2d, synthetic3dIncremental),
  twoDThenSynthetic3DThenPlace: sum(core2d, synthetic3dIncremental, placeIncremental)
};
const result = { generatedAt: new Date().toISOString(), compression: { gzipLevel: 9, brotliQuality: 11 }, appChunks: { app, css, city, viewer, placeWorkbench, placeScene }, viewTotals, cesiumFileCount: files.length, groups: Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b))), totals: cesium };
await import("node:fs/promises").then(({ writeFile }) => writeFile("stage8-asset-sizes.json", `${JSON.stringify(result, null, 2)}\n`));
console.log(JSON.stringify(result, null, 2));
