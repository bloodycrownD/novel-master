// T-II1~T-II10：immediate-invoke 规则——四外壳正例（void/await/一元/裸调）、回调实参位反例
// （useEffect/useCallback/事件处理器/IPC handler 表/ipcMain.handle/map 回调/定义不调用）、
// keep-iife 豁免、IIFE 结果当实参仍报、嵌套 IIFE 各算一处、gate 基线只降不升（新增拦、
// 消失=改善）、write-baseline/parse 往返；外加 CLI e2e（write→gate 全绿 → 新增 exit 1 →
// 清理后 gate 更绿）与用法错误（--write-baseline 与 --gate 互斥、gate 无基线 exit 2）。
// git 依赖用例在包内 gitignored 的 tmp-git-test/ 下构造（子目录名带 tii- 前缀），用完即删。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { iifeSitesOfText, iifeGateCompare, iifeBaselinePayload, parseIifeBaseline } from "../dist/rules/immediate-invoke.js";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(PKG_ROOT, "bin", "nm-style.mjs");
const TMP_ROOT = path.join(PKG_ROOT, "tmp-git-test");

// ---------- 正例 fixture ----------

const VOID_ASYNC = "void (async () => {\n  await step();\n})();\n";
const PAREN_ASYNC = "(async () => {\n  await run();\n})();\n";
const PAREN_FN = "(function () {\n  init();\n})();\n";
const BARE_ARROW = "(() => {\n  setup();\n})();\n";
const AWAIT_FORM = "export async function boot(): Promise<void> {\n  await (async () => {\n    await load();\n  })();\n}\n";
const BANG_FORM = "!(function () {\n  boot();\n})();\n";
const SINGLE_LINE = "void (async () => { doIt(); })();\n";
const INITIALIZER = "export const singleton = (() => {\n  let n = 0;\n  return { get: () => n };\n})();\n";

// ---------- 反例 fixture（回调实参位 / 定义不调用） ----------

const USE_EFFECT = "useEffect(() => {\n  refresh();\n}, [id]);\n";
const USE_CALLBACK = "const handler = useCallback(async () => {\n  await save();\n}, []);\n";
const EVENT_HANDLER = "const onPress = async () => {\n  await submit();\n};\n";
const IPC_HANDLER_TABLE = "const handlers = {\n  runUpdateCheck: (async () => Result.err(new AppError(\"X\", {}))),\n  readInfo: async () => Result.ok(1),\n};\n";
const IPC_HANDLE = "ipcMain.handle(\"app/info\", async () => {\n  return getInfo();\n});\n";
const MAP_CALLBACK = "const names = items.map((item) => item.name);\n";
const ASSIGNED_NOT_CALLED = "const bootstrap = async (): Promise<void> => {\n  await init();\n};\n";

const IIFE_NOTE_SNAPSHOT = "nm-style 立即执行函数（IIFE）基线。";

const scan = (text) => iifeSitesOfText("packages/core/src/sample.ts", text);

test("T-II1 void (async () => {…})() → 命中，form=void，键=文件#调用原文（空白归一）", () => {
  const sites = scan(VOID_ASYNC);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].form, "void");
  assert.equal(sites[0].line, 1);
  assert.ok(sites[0].key.startsWith("packages/core/src/sample.ts#"));
  assert.equal(sites[0].text, "(async () => { await step(); })()", "text 是调用原文空白归一（句尾分号属语句不属调用，不在身份里），不含 void 外壳");
  assert.ok(!sites[0].key.includes("void "), "键里没有 void 外壳——加减 void 不改站点身份");
});

test("T-II2 裸调外壳：(async…)() / (function…)() / (()=>{…})() 都命中，form=call", () => {
  assert.deepEqual(scan(PAREN_ASYNC).map((s) => s.form), ["call"]);
  assert.deepEqual(scan(PAREN_FN).map((s) => s.form), ["call"]);
  assert.deepEqual(scan(BARE_ARROW).map((s) => s.form), ["call"]);
});

test("T-II3 await 外壳与一元前缀外壳都命中；单行 IIFE 同样命中", () => {
  assert.deepEqual(scan(AWAIT_FORM).map((s) => s.form), ["await"]);
  assert.deepEqual(scan(BANG_FORM).map((s) => s.form), ["unary"]);
  assert.equal(scan(SINGLE_LINE).length, 1);
});

test("T-II4 初始化器位置的 IIFE（export const x = (()=>{…})()）命中", () => {
  const sites = scan(INITIALIZER);
  assert.equal(sites.length, 1);
  assert.equal(sites[0].form, "call");
  assert.equal(sites[0].line, 1);
});

test("T-II5 反例：useEffect/useCallback/事件处理器/IPC handler 表/ipcMain.handle/map 回调/定义不调用，一律不报", () => {
  for (const text of [USE_EFFECT, USE_CALLBACK, EVENT_HANDLER, IPC_HANDLER_TABLE, IPC_HANDLE, MAP_CALLBACK, ASSIGNED_NOT_CALLED]) {
    assert.deepEqual(scan(text), [], `不应命中：${text.split("\n")[0]}`);
  }
});

test("T-II6 IIFE 结果当实参传（start((async…())())）仍报；useEffect 体内的 void IIFE 只报内层一处", () => {
  assert.equal(scan("start((async () => {\n  await warm();\n})());\n").length, 1, "函数确实被立即调用，实参位只是结果去向");
  const sites = scan("useEffect(() => {\n  void (async () => {\n    await refresh();\n  })();\n}, []);\n");
  assert.equal(sites.length, 1, "useEffect 箭头是实参位不报，体内 void IIFE 报一处");
  assert.equal(sites[0].form, "void");
});

test("T-II7 keep-iife 前导注释豁免（理由写在现场）", () => {
  const exempt = "// nm-style: keep-iife — 模块加载期必须同步建出的单例（理由写在现场）\n" + INITIALIZER;
  assert.equal(scan(exempt).length, 0);
});

test("T-II8 gate 基线只降不升：登记全 → added=0；清理掉一条 → added=0 且 dropped=1（改善不拦）；新增未登记 → added=1（拦）", () => {
  const src = VOID_ASYNC + PAREN_FN;
  const sites = scan(src);
  assert.equal(sites.length, 2);
  const payload = iifeBaselinePayload(sites, "note", false);
  let cmp = iifeGateCompare(payload, sites);
  assert.equal(cmp.added.length, 0, "基线登记全，无新增");
  assert.equal(cmp.dropped.length, 0);
  // 存量只降：清理掉 void 那条 → gate 不拦，dropped 显改善。
  const afterCleanup = sites.filter((s) => s.form !== "void");
  cmp = iifeGateCompare(payload, afterCleanup);
  assert.equal(cmp.added.length, 0, "存量减少是改善，gate 不拦");
  assert.deepEqual(cmp.dropped, [sites[0].key], "消失的键在 dropped 里");
  // 只升：当前多出一条基线外的站点 → added=1。
  const newer = iifeSitesOfText("packages/core/src/sample.ts", src + SINGLE_LINE);
  cmp = iifeGateCompare(payload, newer);
  assert.equal(cmp.added.length, 1);
  assert.equal(cmp.dropped.length, 0);
});

test("T-II9 write-baseline payload 与 parse 往返：键/form/line 全保留；解析容错（sites 缺失按空表）", () => {
  const sites = scan(VOID_ASYNC + PAREN_FN);
  const payload = iifeBaselinePayload(sites, IIFE_NOTE_SNAPSHOT, true);
  const parsed = parseIifeBaseline(JSON.stringify(payload));
  assert.deepEqual(Object.keys(parsed.sites).sort(), sites.map((s) => s.key).sort());
  for (const site of sites) {
    assert.equal(parsed.sites[site.key].form, site.form);
    assert.equal(parsed.sites[site.key].line, site.line);
  }
  assert.equal(parsed.includeTests, true);
  assert.deepEqual(Object.keys(parseIifeBaseline("{}").sites), [], "sites 缺失按空表");
});

// ---------- CLI e2e ----------

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function makeIifeRepo(name, files) {
  const repo = path.join(TMP_ROOT, name);
  fs.rmSync(repo, { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  git(["init", "-q"], repo);
  git(["config", "core.autocrlf", "false"], repo);
  git(["config", "user.email", "test@example.test"], repo);
  git(["config", "user.name", "tester"], repo);
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), content);
  }
  git(["add", "."], repo);
  git(["commit", "-qm", "base"], repo);
  return repo;
}

function runIifeCli(args, cwd) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8" });
}

const REPO_CLEAN = "export function run(): number { return 1; }\n";
const REPO_IIFE = "void (async () => {\n  await boot();\n})();\n";
const REPO_SRC = {
  "packages/core/src/clean.ts": REPO_CLEAN,
  "packages/core/src/legacy.ts": REPO_IIFE,
  "packages/core/test/skip.test.ts": "(() => { sideEffect(); })();\n",
  "apps/desktop/dist/skip.ts": "(() => { sideEffect(); })();\n",
};

test("T-II10 CLI：write-baseline → gate 全绿；新增未登记 IIFE → exit 1；清理存量 → gate 更绿显改善；用法错误 exit 2", () => {
  const repo = makeIifeRepo("tii-gate", REPO_SRC);
  const write = runIifeCli(["iife", "--write-baseline"], repo);
  assert.equal(write.status, 0, write.stderr);
  const baselinePath = path.join(repo, "scripts", "iife-baseline.json");
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const keys = Object.keys(baseline.sites);
  assert.equal(keys.length, 1, "只收 packages+apps+tools 的 src 面（dist 与 test 排除）");
  assert.ok(keys[0].startsWith("packages/core/src/legacy.ts#"));
  let gate = runIifeCli(["iife", "--gate"], repo);
  assert.equal(gate.status, 0, gate.stdout + gate.stderr);
  assert.ok(gate.stdout.includes("PASS"));
  // 新增一个未登记 IIFE → exit 1，报出位置。
  fs.writeFileSync(path.join(repo, "packages/core/src/new.ts"), "(() => {\n  sideEffect();\n})();\n");
  gate = runIifeCli(["iife", "--gate"], repo);
  assert.equal(gate.status, 1);
  assert.ok(gate.stdout.includes("packages/core/src/new.ts"), "报出未登记站点位置");
  // 清理存量（legacy.ts 的 IIFE 删掉，new.ts 一并移除）→ gate 更绿，dropped 显改善。
  fs.writeFileSync(path.join(repo, "packages/core/src/legacy.ts"), REPO_CLEAN);
  fs.rmSync(path.join(repo, "packages/core/src/new.ts"));
  gate = runIifeCli(["iife", "--gate"], repo);
  assert.equal(gate.status, 0, gate.stdout + gate.stderr);
  assert.ok(gate.stdout.includes("基线消失=1"), "消失的键显数为改善");
  // 默认盘点不阻断；用法错误各归各位。
  assert.equal(runIifeCli(["iife"], repo).status, 0, "默认全量表只出报告");
  assert.equal(runIifeCli(["iife", "--write-baseline", "--gate"], repo).status, 2, "--write-baseline 与 --gate 互斥");
  const fresh = makeIifeRepo("tii-fresh", REPO_SRC);
  assert.equal(runIifeCli(["iife", "--gate"], fresh).status, 2, "gate 无基线 exit 2");
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fresh, { recursive: true, force: true });
});
