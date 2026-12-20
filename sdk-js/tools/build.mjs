import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import path from "node:path";

const sdk = fileURLToPath(new URL("..", import.meta.url));
const repo = path.dirname(sdk);
const require = createRequire(import.meta.url);

if (Number(process.versions.node.split(".")[0]) < 22) {
  throw new Error("Building the Node.js client requires Node.js 22 or later.");
}

rmSync(path.join(sdk, "dist"), { recursive: true, force: true });
for (const [outDir, options] of [
  ["dist/cjs", []],
  ["dist/esm", ["--module", "ES2022", "--moduleResolution", "Bundler"]],
]) {
  const result = spawnSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "-p", path.join(sdk, "tsconfig.json"),
    "--outDir", path.join(sdk, outDir), ...options,
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

writeFileSync(path.join(sdk, "dist/esm/package.json"), '{"type":"module"}\n');
rmSync(path.join(sdk, "proto"), { recursive: true, force: true });
mkdirSync(path.join(sdk, "proto"), { recursive: true });
cpSync(path.join(repo, "proto"), path.join(sdk, "proto"), { recursive: true });
cpSync(path.join(repo, "protocol/features.json"), path.join(sdk, "features.json"));
cpSync(path.join(repo, "LICENSE"), path.join(sdk, "LICENSE"));
