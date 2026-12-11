import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

test("electron-builder --dir produces unpacked app", { timeout: 600_000 }, () => {
  const distMain = path.join(desktopRoot, "dist/src/main/main.js");
  assert.ok(
    existsSync(distMain),
    "dist/src/main/main.js missing — run npm run build -w @novel-master/desktop first",
  );

  // 上一次打包留下的 release/ 会让 electron-builder 走增量替换路径，Windows 上
  // 撞文件锁时表现为 rename electron.exe → Novel Master.exe 报 ENOENT（实测
  // 全量连跑两轮必现一次）。打包前清掉产物目录，保证每轮都从零解包；
  // release/ 是 .gitignore 收录的纯产物目录，删除无副作用。
  rmSync(path.join(desktopRoot, "release"), { recursive: true, force: true });

  const result = spawnSync(
    "npx",
    [
      "electron-builder",
      "--dir",
      "--publish",
      "never",
      "--config",
      "electron-builder.yml",
      "-c.npmRebuild=false",
    ],
    {
      cwd: desktopRoot,
      shell: true,
      stdio: "pipe",
      encoding: "utf8",
      env: { ...process.env, CI: undefined, ELECTRON_BUILDER_DISABLE_PUBLISH: "true" },
    },
  );

  if (result.status !== 0) {
    console.error(result.stdout);
    console.error(result.stderr);
  }
  assert.equal(result.status, 0, "electron-builder --dir failed");

  const releaseDir = path.join(desktopRoot, "release");
  assert.ok(existsSync(releaseDir), "release/ directory missing after --dir build");

  const winUnpacked = path.join(releaseDir, "win-unpacked");
  if (process.platform === "win32") {
    assert.ok(
      existsSync(path.join(winUnpacked, "Novel Master.exe")),
      "win-unpacked/Novel Master.exe missing",
    );
  }

  const macApp = path.join(releaseDir, "mac", "Novel Master.app");
  if (process.platform === "darwin") {
    assert.ok(existsSync(macApp), "mac/Novel Master.app missing");
  }
});
