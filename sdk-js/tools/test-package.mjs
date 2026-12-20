import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import path from "node:path";

const sdk = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(sdk, "package.json")));
const artifacts = path.join(sdk, "artifacts");
const archives = process.argv[2] ? [path.resolve(process.argv[2])] :
  readdirSync(artifacts).filter((name) => name.endsWith(".tgz")).map((name) => path.join(artifacts, name));
if (archives.length !== 1) throw new Error("Expected exactly one npm tarball; clear stale artifacts first.");
const consumer = mkdtempSync(path.join(tmpdir(), "kubling-js-consumer-"));

function run(command, args) {
  const result = spawnSync(command, args, { cwd: consumer, stdio: "inherit",
    env: { ...process.env, KUBLING_BASELINE_DESCRIPTOR: path.join(consumer, "released-v1.1.1.binpb") } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}`);
}

try {
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ private: true, type: "module",
    dependencies: { ...manifest.dependencies, ...manifest.devDependencies, [manifest.name]: `file:${archives[0]}` } }));
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false"]);
  cpSync(path.join(sdk, "tests"), path.join(consumer, "tests"), { recursive: true });
  cpSync(path.join(sdk, "../sdk-go/tests/wire/testdata/released-v1.1.1.binpb"),
    path.join(consumer, "released-v1.1.1.binpb"));
  const tests = readdirSync(path.join(consumer, "tests")).filter((name) => name.endsWith(".test.mjs"))
    .map((name) => path.join("tests", name));
  run(process.execPath, ["--test", ...tests]);
  cpSync(path.join(consumer, "tests/consumer.mts"), path.join(consumer, "tests/consumer.cts"));
  run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--strict",
    "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext",
    "tests/consumer.mts", "tests/consumer.cts"]);
  console.log(`Validated installed ${manifest.name}@${manifest.version} on Node.js ${process.versions.node}`);
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
