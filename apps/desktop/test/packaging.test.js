import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

// electron-builder 的输入树：desktop 自己的 dist 与 build 图标，加上工作区依赖的
// packages/*/dist（node_modules/@novel-master/* 经符号链接指过来）。门禁 wave 里
// 「桌面端全量测试」与「其余各包与手机端网页构建」（根级 npm run build --workspaces）
// 并发跑，根级 build 轮到 desktop 与各包时会重写这些树；electron-builder 先列
// dist/** 清单再逐个拷贝，清单里的文件被 vite emptyOutDir 或 tsc 中途删掉就报
// ENOENT，打包退出码 1。戳记只数文件数与最新 mtime，重写窗口里目录短暂消失
// 按「读不到」算，不算稳定。
function packInputsStamp() {
  try {
    const roots = [path.join(desktopRoot, "dist"), path.join(desktopRoot, "build")];
    const packagesDir = path.join(desktopRoot, "..", "..", "packages");
    if (existsSync(packagesDir)) {
      for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
        if (entry.isDirectory()) { roots.push(path.join(packagesDir, entry.name, "dist")); }
      }
    }
    let fileCount = 0;
    let latestMtimeMs = 0;
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) { walk(path.join(dir, entry.name)); continue; }
        const stats = statSync(path.join(dir, entry.name), { throwIfNoEntry: false });
        if (stats != null) {
          fileCount += 1;
          latestMtimeMs = Math.max(latestMtimeMs, stats.mtimeMs);
        }
      }
    };
    for (const root of roots) { if (existsSync(root)) { walk(root); } }
    return `${fileCount}@${latestMtimeMs}`;
  } catch {
    return null;
  }
}

// 连续 4 个扫描点（间隔 3s，约 12s 静默）戳记不变才视为输入树已稳；等满 120s 还没
// 稳也放行，成败由打包那一趟自己说话。这里只做错峰，不打断言。
async function waitForPackInputsStable() {
  const startedAt = Date.now();
  let stableStamps = 0;
  let previous = packInputsStamp();
  while (stableStamps < 3 && Date.now() - startedAt < 120_000) {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const current = packInputsStamp();
    stableStamps = current !== null && current === previous ? stableStamps + 1 : 0;
    if (current !== null) { previous = current; }
  }
}

test("electron-builder --dir produces unpacked app", { timeout: 900_000 }, async () => {
  const distMain = path.join(desktopRoot, "dist/src/main/main.js");
  assert.ok(
    existsSync(distMain),
    "dist/src/main/main.js missing — run npm run build -w @novel-master/desktop first",
  );

  // 上一次打包留下的 release/ 会让 electron-builder 走增量替换路径，Windows 上
  // 撞文件锁时表现为 rename electron.exe → Novel Master.exe 报 ENOENT（实测
  // 全量连跑两轮必现一次）。打包前清掉产物目录，保证每轮都从零解包；
  // release/ 是 .gitignore 收录的纯产物目录，删除无副作用。
  const packOnce = () => {
    rmSync(path.join(desktopRoot, "release"), { recursive: true, force: true });
    return spawnSync(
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
  };

  // 打包撞上并发重写窗口就等输入树稳定后再试，最多 4 趟（超时给到 900s：最坏
  // 4 趟打包加 3 次 120s 等待装得下）。四趟全挂才按最后一趟的输出报错，断言不变。
  let result = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (attempt > 1) { await waitForPackInputsStable(); }
    result = packOnce();
    if (result.status === 0) { break; }
  }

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
