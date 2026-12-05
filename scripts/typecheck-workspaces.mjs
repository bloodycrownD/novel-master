#!/usr/bin/env node
/**
 * typecheck-workspaces · 遍历所有 workspace 跑 typecheck（门禁脚本）
 *
 * 用途：根 `npm run typecheck` 的唯一入口。显式遍历根 `workspaces` 逐包跑，
 *   失败的包逐个摘出 `error TS` 行，不混成一坨。
 *
 * 用法：
 *   node scripts/typecheck-workspaces.mjs
 *
 * 退出码：0 = 所有 workspace 通过；1 = 至少一个失败（逐包打印 `error TS` 行）。
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ERROR_LINES_PER_WORKSPACE = 30;

const rootManifest = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const workspacePatterns = rootManifest.workspaces ?? [];

/** 展开根 package.json 的 workspaces glob（只支持 `dir/*` 与字面路径）。 */
function listWorkspaces() {
  const rels = [];
  for (const pattern of workspacePatterns) {
    if (!pattern.endsWith("/*")) {
      rels.push(pattern);
      continue;
    }
    const group = pattern.slice(0, -2);
    const groupDir = path.join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const name of readdirSync(groupDir)) {
      if (!existsSync(path.join(groupDir, name, "package.json"))) continue;
      rels.push(`${group}/${name}`);
    }
  }
  return rels;
}

const targets = listWorkspaces();
const failures = [];

for (const rel of targets) {
  process.stdout.write(`typecheck ${rel} ... `);
  try {
    execSync(`npm run typecheck --if-present -w ${rel}`, { cwd: repoRoot, stdio: "pipe", encoding: "utf8" });
    process.stdout.write("ok\n");
  } catch (error) {
    process.stdout.write("FAIL\n");
    failures.push({ rel, output: `${error.stdout ?? ""}${error.stderr ?? ""}` });
  }
}

if (failures.length > 0) {
  for (const { rel, output } of failures) {
    const lines = output.split(/\r?\n/);
    const tsErrors = lines.filter((line) => line.includes("error TS"));
    const excerpt = tsErrors.length > 0 ? tsErrors.slice(0, ERROR_LINES_PER_WORKSPACE) : lines.slice(-ERROR_LINES_PER_WORKSPACE);
    console.error(`\n=== ${rel} ===\n${excerpt.join("\n")}`);
  }
  console.error(`\ntypecheck FAILED: ${failures.length}/${targets.length} 个 workspace 失败`);
  process.exit(1);
}

console.log(`\ntypecheck PASS: ${targets.length} 个 workspace 全部通过`);
