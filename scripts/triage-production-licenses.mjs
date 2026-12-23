import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const inventoryPath = "docs/dependency-audit/production-dependency-inventory.json";
const reportPath = "docs/dependency-audit/production-dependency-file-review.json";
const audit = JSON.parse(await readFile(inventoryPath, "utf8"));
const unknownKeys = new Set(audit.unknownLicensePackages.map(({ name, version }) => `${name}@${version}`));
const rows = new Map();
const licenseName = (text) => {
  const normalized = text.toLowerCase();
  if (/apache license[\s\S]{0,60}version 2\.0/.test(normalized)) return "Apache-2.0";
  if (/permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted/.test(normalized)) return "ISC";
  if (/permission is hereby granted, free of charge/.test(normalized)) return "MIT";
  if (/redistribution and use in source and binary forms/.test(normalized)) return /neither the name/.test(normalized) ? "BSD-3-Clause" : "BSD-2-Clause";
  if (/zlib license|altered source versions must be plainly marked/.test(normalized)) return "Zlib";
  if (/this is free and unencumbered software released into the public domain/.test(normalized)) return "Unlicense";
  if (/gnu (?:lesser )?general public license|gnu affero general public license|mozilla public license/.test(normalized)) return "copyleft/reciprocal—manual legal review required";
  return null;
};

async function walkPackages(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === ".bin") continue;
    const packageDir = path.join(directory, entry.name);
    try {
      const metadata = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8"));
      const key = `${metadata.name}@${metadata.version}`;
      if (unknownKeys.has(key)) {
        const licenseFiles = (await readdir(packageDir)).filter((file) => /^(license|licence|copying|notice)(\.|$)/i.test(file));
        const files = [];
        for (const file of licenseFiles) {
          const content = await readFile(path.join(packageDir, file), "utf8");
          files.push({ file, bytes: Buffer.byteLength(content), identifiedAs: licenseName(content) });
        }
        const prior = rows.get(key) ?? [];
        const licenseMetadata = metadata.license ?? metadata.licenses?.map?.((item) => item.type).join(" OR ") ?? null;
        prior.push({ packagePath: path.relative(process.cwd(), packageDir), declaredMetadata: licenseMetadata, licenseFiles: files });
        rows.set(key, prior);
      }
    } catch {}
    await walkPackages(packageDir);
  }
}

await walkPackages(path.join(process.cwd(), "node_modules"));
const packages = [...unknownKeys].map((key) => {
  const [name, version] = [key.slice(0, key.lastIndexOf("@")), key.slice(key.lastIndexOf("@") + 1)];
  const locations = rows.get(key) ?? [];
  const files = locations.flatMap((location) => location.licenseFiles.map((file) => ({ ...file, packagePath: location.packagePath })));
  const manifest = locations.map((location) => location.declaredMetadata).find(Boolean) ?? null;
  const hasCopyleft = files.some((file) => file.identifiedAs?.startsWith("copyleft")) || /\b(?:AGPL|GPL|LGPL)-/i.test(manifest ?? "") || (/\bMPL-/i.test(manifest ?? "") && !/\bOR\s+Apache/i.test(manifest ?? ""));
  const recognized = files.some((file) => file.identifiedAs);
  return { name, version, declaredMetadata: manifest, locations, licenseFiles: files, review: hasCopyleft ? "copyleft/reciprocal term present; manual legal review required" : recognized ? "license text read and identified; preserve upstream notices" : manifest ? "manifest-only license declaration; no root license file published" : "no license evidence found; unresolved" };
}).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const report = { reviewedAt: new Date().toISOString(), unknownMetadataCount: audit.unknownLicensePackages.length, locatedCount: packages.length, recognizedLicenseTextCount: packages.filter((item) => item.licenseFiles.some((file) => file.identifiedAs)).length, manifestOnlyCount: packages.filter((item) => item.review === "manifest-only license declaration; no root license file published").length, unresolvedCount: packages.filter((item) => item.review === "no license evidence found; unresolved").length, copyleftTextCount: packages.filter((item) => item.review === "copyleft/reciprocal term present; manual legal review required").length, reciprocalAlternativeCount: packages.filter((item) => /\bMPL-/i.test(item.declaredMetadata ?? "") && /\bOR\s+Apache/i.test(item.declaredMetadata ?? "")).length, packages };
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ unknownMetadataCount: report.unknownMetadataCount, locatedCount: report.locatedCount, recognizedLicenseTextCount: report.recognizedLicenseTextCount, manifestOnlyCount: report.manifestOnlyCount, unresolvedCount: report.unresolvedCount, copyleftTextCount: report.copyleftTextCount, reciprocalAlternativeCount: report.reciprocalAlternativeCount, report: reportPath }, null, 2)}\n`);
