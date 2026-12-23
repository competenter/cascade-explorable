// Fails if the public static build contains Cesium, a 3D scene chunk or a third-party imagery address.
// Licence notices (.md) may name them; anything the browser executes or loads may not.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const root = resolve(process.env.CASCADE_OUT_DIR || "dist/web");
const forbiddenPaths = [/(^|\/)cesium(\/|$)/i, /(CityScene|PlaceScene)-/];
const forbiddenText = [/arcgisonline\.com/i, /arcgis\.com/i, /esri\.com/i, /cesium\/Cesium\.js/i, /cesium\/Widgets/i, /ArcGisMapServerImageryProvider/];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => entry.isDirectory() ? walk(join(directory, entry.name)) : [join(directory, entry.name)]));
  return nested.flat();
}

const files = await walk(root);
const findings = [];
for (const file of files) {
  const name = relative(root, file).replaceAll("\\", "/");
  if (forbiddenPaths.some((pattern) => pattern.test(name))) findings.push(`${name}: file must not be in the public build`);
  else if (/\.(js|css|html)$/.test(name)) {
    const text = await readFile(file, "utf8");
    for (const pattern of forbiddenText) if (pattern.test(text)) findings.push(`${name}: contains ${pattern.source}`);
  }
}
if (!files.some((file) => file.endsWith("index.html"))) findings.push("no index.html: is CASCADE_OUT_DIR right?");
if (findings.length) {
  console.error(findings.slice(0, 20).join("\n"));
  console.error(`Public build check failed: ${findings.length} finding(s) in ${files.length} files.`);
  process.exitCode = 1;
} else console.log(`Public build check passed: ${files.length} files, no Cesium, 3D scene or Esri address.`);
