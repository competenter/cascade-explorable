import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

const tree = JSON.parse(execFileSync("npm", ["ls", "--omit=dev", "--all", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
const packages = new Map();
function walk(node, modulesDir = join(process.cwd(), "node_modules")) {
  for (const [name, dependency] of Object.entries(node.dependencies ?? {})) {
    const version = dependency.version ?? "unknown";
    const packageFile = join(modulesDir, name, "package.json");
    if (!packages.has(`${name}@${version}`)) {
      try {
        if (!existsSync(packageFile)) throw new Error("missing package metadata");
        const metadata = JSON.parse(readFileSync(packageFile, "utf8"));
        packages.set(`${name}@${version}`, { name, version, license: typeof metadata.license === "string" ? metadata.license : JSON.stringify(metadata.license ?? null) });
      } catch { packages.set(`${name}@${version}`, { name, version, license: "UNKNOWN" }); }
    }
    const nestedDir = join(modulesDir, name, "node_modules");
    walk(dependency, existsSync(nestedDir) ? nestedDir : modulesDir);
  }
}
walk(tree);
const result = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const reportPath = "docs/dependency-audit/production-dependency-inventory.json";
const report = { generatedAt: new Date().toISOString(), productionPackageCount: result.length, unknownLicensePackages: result.filter((item) => item.license === "UNKNOWN" || item.license === "null"), packages: result };
await mkdir(dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ productionPackageCount: report.productionPackageCount, unknownLicensePackages: report.unknownLicensePackages, report: reportPath }, null, 2));
