// T-HY1~T-HY8（spec §七）+ object-binding 双向 + 旧 test-check-inline / test-check-methods /
// test-find-fake-exports 用例语义全量搬运（verdict 与断言意图不变，经新规则复现）；CLI 层端到端
// （hygiene 接线 / 缺省扫描面存在性报错 / --changed 行过滤 + 引用面恒全仓）。
// fixture 一律内存构造（多文件场景多 unit），不写 cwd；snapshot allowlist 与 git 仓用系统临时目录，用完即删。
// 依赖 dist 与 src 同步：跑本文件前先执行 node bin/nm-style.mjs --help（陈旧时自动重编译）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanHygiene } from "../dist/rules/hygiene.js";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(PKG_ROOT, "bin", "nm-style.mjs");

const unit = (file, text) => ({ file, text });

/** 内存扫描：entries=units（blob 直解析，不走磁盘），isAdded 全 true，mode 缺省 paths。 */
function scan(units, options = {}) {
  return scanHygiene({ entries: units.map((item) => ({ file: item.file, text: item.text })), units, isAdded: () => true, mode: options.mode ?? "paths", snapshotDir: options.snapshotDir });
}

const verdictOf = (findings, symbol) => findings.find((finding) => finding.symbol === symbol)?.verdict;

function runCli(args, cwd) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8" });
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function makeRepo(files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "nm-style-hy-repo-"));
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

function withSnapshotDir(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nm-style-hy-snap-"));
  fs.writeFileSync(path.join(dir, "public.json"), JSON.stringify(content));
  return dir;
}

test("T-HY1 对象成员 DEAD：object-method / object-arrow 死成员必报（旧工具失明面），私有与导出容器两形态", () => {
  const findings = scan([
    unit("packages/demo/src/legacy.ts", "export const Legacy = { persist() {}, drain: () => {} };\nvoid Legacy;\n"),
    unit("packages/demo/src/inner.ts", "const Inner = { run() {} };\n"),
  ], { mode: "all" });
  const dead = findings.filter((finding) => finding.verdict === "DEAD");
  assert.deepEqual(dead.map((finding) => finding.symbol).sort(), ["Inner.run", "Legacy.drain", "Legacy.persist"]);
  assert.ok(dead.every((finding) => finding.blocking === true && finding.rule === "hygiene"));
  const bySymbol = new Map(dead.map((finding) => [finding.symbol, finding]));
  assert.equal(bySymbol.get("Legacy.persist").form, "object-method");
  assert.equal(bySymbol.get("Legacy.drain").form, "object-arrow");
  assert.equal(bySymbol.get("Legacy.persist").face, "exported");
  // 非导出 object 容器成员走 exported face（globalRefs 保守归因，cr-func-hygiene P0 修复后口径）。
  assert.equal(bySymbol.get("Inner.run").face, "exported");
});

test("P0 回归·工厂返回对象：成员经接收者变量跨文件消费不判 DEAD（cr-func-hygiene 复现 logger.ts 形态）", () => {
  const findings = scan([
    unit("packages/demo/src/logger.ts", "export function create() {\n  return { debug() {}, info() {} };\n}\n"),
    unit("packages/demo/src/app.ts", 'import { create } from "./logger";\nconst log = create();\nlog.debug();\nlog.info();\nlog.debug();\n'),
  ], { mode: "all" });
  const dead = findings.filter((finding) => finding.verdict === "DEAD");
  assert.ok(!dead.some((finding) => finding.symbol.startsWith("create.")), "经接收者变量消费的工厂对象成员不得判 DEAD");
  assert.ok(!findings.some((finding) => finding.symbol === "create.debug" && finding.verdict === "DEAD"));
});

test("P0 回归·数组元素对象：成员经迭代变量消费不判 DEAD（保守归因命中全部同名成员）", () => {
  const findings = scan([
    unit("packages/demo/src/handlers.ts", "export const handlers = [{ run() {} }, { stop() {} }];\n"),
    unit("packages/demo/src/loop.ts", 'import { handlers } from "./handlers";\nfor (const h of handlers) {\n  h.run();\n}\n'),
  ], { mode: "all" });
  const dead = findings.filter((finding) => finding.verdict === "DEAD");
  assert.ok(!dead.some((finding) => finding.symbol.endsWith(".run")), "run 经迭代变量 h.run() 消费，保守归因必须救回");
  assert.ok(dead.some((finding) => finding.symbol.endsWith(".stop")), "stop 全仓零消费仍判 DEAD");
});

test("T-HY2 对象成员单点 INLINE_CANDIDATE：一处消费者判内联，两点消费不报", () => {
  const findings = scan([
    unit("packages/demo/src/store.ts", "export const Store = { save() {}, once() {} };\nStore.save();\nStore.once();\nStore.once();\n"),
  ], { mode: "all" });
  const inline = findings.filter((finding) => finding.verdict === "INLINE_CANDIDATE");
  assert.deepEqual(inline.map((finding) => finding.symbol), ["Store.save"]);
  assert.equal(inline[0].face, "exported");
  assert.equal(inline[0].form, "object-method");
  assert.equal(inline[0].blocking, true);
  assert.ok(!findings.some((finding) => finding.symbol === "Store.once" && (finding.verdict === "INLINE_CANDIDATE" || finding.verdict === "DEAD")), "两点消费按健康导出处理");
});

test("T-HY3 导出面 TEST_ONLY：生产 0 消费、测试有引用", () => {
  const findings = scan([
    unit("packages/demo/src/feat.ts", "export function onlyTest(): void {}\n"),
    unit("packages/demo/test/feat.test.ts", 'import { onlyTest } from "../src/feat.js";\nonlyTest();\n'),
  ], { mode: "all" });
  const row = findings.find((finding) => finding.symbol === "onlyTest");
  assert.equal(row.verdict, "TEST_ONLY");
  assert.equal(row.face, "exported");
  assert.equal(row.blocking, true, "--all 下 exported 面 TEST_ONLY 阻断");
});

test("T-HY4 FAKE_PUBLIC × public snapshot allowlist：命中 allowlist 才判 FAKE_PUBLIC，未命中判 DEAD", () => {
  const snapshotDir = withSnapshotDir(["snapshotKept"]);
  try {
    const findings = scan([
      unit("packages/demo/src/door.ts", "export function snapshotKept(): void {}\nexport function plainDead(): void {}\n"),
    ], { mode: "all", snapshotDir });
    const fake = findings.find((finding) => finding.symbol === "snapshotKept");
    assert.equal(fake.verdict, "FAKE_PUBLIC");
    assert.equal(fake.blocking, true);
    assert.ok(fake.detail.includes("allowlist"), "detail 说明 allowlist 命中");
    assert.equal(verdictOf(findings, "plainDead"), "DEAD");
  } finally {
    fs.rmSync(snapshotDir, { recursive: true, force: true });
  }
});

test("T-HY5 AMBIGUOUS 短路：顶层同名多定义与成员同名多容器都不再判 DEAD/INLINE，且恒不阻断", () => {
  const findings = scan([
    unit("packages/demo/src/a.ts", "export function dupName(): void {}\n"),
    unit("packages/demo/src/b.ts", "export function dupName(): void {}\ndupName();\n"),
    unit("packages/demo/src/c.ts", "export const A = { hit(): void {} };\nexport const B = { hit(): void {} };\nA.hit();\n"),
  ], { mode: "all" });
  const ambiguous = findings.filter((finding) => finding.verdict === "AMBIGUOUS");
  assert.deepEqual(ambiguous.map((finding) => finding.symbol).sort(), ["A.hit", "B.hit", "dupName", "dupName"], "b.ts 有真实消费点仍被 AMBIGUOUS 短路");
  assert.ok(ambiguous.every((finding) => finding.blocking === false), "AMBIGUOUS 恒不阻断（spec §3.3）");
  assert.ok(!findings.some((finding) => finding.symbol === "dupName" && finding.verdict !== "AMBIGUOUS"), "dupName 不出第二行 verdict");
});

test("T-HY6 PASS_THROUGH：顶层私有与 class 方法两形态；private/class-public 阻断，exported 默认目录模式不阻断", () => {
  const findings = scan([
    unit("packages/demo/src/wrap.ts", [
      "declare function id(x: string): string;",
      "export function exportedWrap(x: string): string { return id(x); }",
      "function privateWrap(x: string): string { return id(x); }",
      "privateWrap('a');",
      "export class Wrapper {",
      "  pick(value: string): string { return value; }",
      "  wrap(value: string): string { return this.pick(value); }",
      "}",
      "new Wrapper().wrap('x');",
      "",
    ].join("\n")),
  ]);
  const pass = findings.filter((finding) => finding.verdict === "PASS_THROUGH");
  assert.deepEqual(pass.map((finding) => finding.symbol).sort(), ["Wrapper.wrap", "exportedWrap", "privateWrap"]);
  const bySymbol = new Map(pass.map((finding) => [finding.symbol, finding]));
  assert.equal(bySymbol.get("privateWrap").blocking, true, "私有面任何模式阻断");
  assert.equal(bySymbol.get("Wrapper.wrap").blocking, true, "class-public 面任何模式阻断");
  assert.equal(bySymbol.get("exportedWrap").blocking, false, "exported 面 paths 模式只报不阻断（旧脚本整段 exit 1 的口径由矩阵取代）");
});

test("T-HY7 阻断矩阵：exported 面 DEAD 在 paths 模式不阻断，strict/all/changed 全阻断", () => {
  const units = [unit("packages/demo/src/dead.ts", "export function lonelyExport(): void {}\n")];
  const pathsRow = scan(units, { mode: "paths" }).find((finding) => finding.symbol === "lonelyExport");
  assert.equal(pathsRow.verdict, "DEAD");
  assert.equal(pathsRow.blocking, false, "目录模式下 exported 面 DEAD 只报不阻断");
  for (const mode of ["strict", "all", "changed"]) {
    const row = scan(units, { mode }).find((finding) => finding.symbol === "lonelyExport");
    assert.equal(row.verdict, "DEAD");
    assert.equal(row.blocking, true, `mode=${mode} 应阻断`);
  }
});

test("T-HY8 deprecated 进 note 不吞判定：单点引用仍判 INLINE_CANDIDATE，零引用判 DEAD（旧「deprecated 优先」分支删除）", () => {
  const findings = scan([
    unit("packages/demo/src/legacy.ts", [
      "export class Api {",
      "  /** @deprecated 用 fresh */",
      "  single(): number { return 1; }",
      "  /** @deprecated 用 fresh */",
      "  gone(): number { return 2; }",
      "  fresh(): number { return 3; }",
      "}",
      "new Api().single();",
      "",
    ].join("\n")),
  ], { mode: "paths" });
  const single = findings.find((finding) => finding.symbol === "Api.single");
  assert.equal(single.verdict, "INLINE_CANDIDATE", "deprecated 不再优先于引用计数判定");
  assert.ok(single.detail.startsWith("已标 @deprecated；"), "deprecated 进 detail（note）");
  const gone = findings.find((finding) => finding.symbol === "Api.gone");
  assert.equal(gone.verdict, "DEAD", "零引用照常判死，只是 note 里带 @deprecated");
  assert.ok(gone.detail.includes("@deprecated"));
});

test("object-binding 双向：函数本体零裸名引用但经容器成员存活不判死；绑定无消费者才判死", () => {
  const findings = scan([
    unit("packages/demo/src/updater.ts", "function checkForUpdates(): void {}\nexport const Updater = { check: checkForUpdates };\n"),
    unit("packages/demo/src/use-updater.ts", 'import { Updater } from "./updater";\nUpdater.check();\n'),
    unit("packages/demo/src/bag.ts", "function orphanPack(): void {}\nexport const Bag = { carry: orphanPack };\n"),
  ], { mode: "all" });
  assert.ok(!findings.some((finding) => finding.symbol === "checkForUpdates"), "注册位不计消费：函数本体经容器成员存活，不判 DEAD/INLINE（机制级修复旧 KFP 假阳性）");
  const check = findings.find((finding) => finding.symbol === "Updater.check");
  assert.equal(check, undefined, "成员注册不是可内联包装：单点消费按健康导出，不按符号入账（健康导出不产出行）");
  const carry = findings.find((finding) => finding.symbol === "Bag.carry");
  assert.equal(carry?.form, "object-binding", "绑定位成员的 form 归类照旧（object-binding）");
  const orphan = findings.find((finding) => finding.symbol === "orphanPack");
  assert.equal(orphan.verdict, "DEAD");
  assert.ok(orphan.detail.includes("绑定位不计消费"), "note 指出绑定位不计消费");
  assert.equal(verdictOf(findings, "Bag.carry"), "DEAD");
});

test("旧用例搬运（check-inline）：长函数 keep-local 指令即拍板、不按符号入账；无指令同款与小函数仍判内联", () => {
  const large = [
    "/** nm-style: keep-local — 管线阶段 */",
    "function large(): number {",
    "  let total = 0;",
    ...Array.from({ length: 22 }, (_, index) => `  total += ${index};`),
    "  return total;",
    "}",
    "export const value = large();",
    "",
  ].join("\n");
  const largeUnmarked = [
    "function largeUnmarked(): number {",
    "  let total = 0;",
    ...Array.from({ length: 22 }, (_, index) => `  total += ${index};`),
    "  return total;",
    "}",
    "export const unmarkedValue = largeUnmarked();",
    "",
  ].join("\n");
  const small = [
    "/** nm-style: keep-local — 不应豁免小函数 */",
    "function small(): number { return 1; }",
    "export const smallValue = small();",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/large.ts", large), unit("packages/demo/src/large-unmarked.ts", largeUnmarked), unit("packages/demo/src/small.ts", small)]);
  assert.equal(findings.find((finding) => finding.symbol === "large"), undefined, "keep-local 指令是拍板记录，命中不再按符号入账");
  const unmarkedRow = findings.find((finding) => finding.symbol === "largeUnmarked");
  assert.equal(unmarkedRow.verdict, "INLINE_CANDIDATE", "反例：同一长函数换个写法（无指令）仍被抓到");
  assert.equal(unmarkedRow.blocking, true);
  const smallRow = findings.find((finding) => finding.symbol === "small");
  assert.equal(smallRow.verdict, "INLINE_CANDIDATE", "keep-local 不豁免小函数（现行语义：单点引用且 >20 行）");
  assert.equal(smallRow.blocking, true);
});

test("旧用例搬运（check-inline）：f(x.trim()) 带简单参数变换的薄包装也判 PASS_THROUGH", () => {
  const findings = scan([
    unit("packages/demo/src/normalize.ts", [
      "declare function resolve(path: string): string;",
      "export function normalize(path: string): string {",
      "  return resolve(path.trim());",
      "}",
      "",
    ].join("\n")),
  ]);
  const row = findings.find((finding) => finding.symbol === "normalize");
  assert.equal(row.verdict, "PASS_THROUGH");
  assert.equal(row.face, "exported");
  assert.equal(row.blocking, false);
});

test("旧用例搬运（check-methods）：类内方法 dead / inline / pass-through / deprecated 全谱", () => {
  const findings = scan([
    unit("packages/demo/src/demo.ts", [
      "class Demo {",
      "  private unused(): void {}",
      "  private once(): void { this.used(); }",
      "  public used(): void { this.once(); }",
      "  public wrap(value: string): string { return this.pick(value); }",
      "  private pick(value: string): string { return value; }",
      "  /** @deprecated */",
      "  public legacyNeverCalledXyz(): void {}",
      "}",
      "new Demo().used();",
      "new Demo().wrap('x');",
      "",
    ].join("\n")),
  ], { mode: "paths" });
  assert.equal(verdictOf(findings, "Demo.unused"), "DEAD");
  assert.equal(verdictOf(findings, "Demo.once"), "INLINE_CANDIDATE");
  assert.equal(verdictOf(findings, "Demo.wrap"), "PASS_THROUGH");
  assert.equal(verdictOf(findings, "Demo.pick"), "INLINE_CANDIDATE");
  const legacy = findings.find((finding) => finding.symbol === "Demo.legacyNeverCalledXyz");
  assert.equal(legacy.verdict, "DEAD", "deprecated 不再产出独立的 DEPRECATED_DEAD verdict");
  assert.ok(legacy.detail.includes("@deprecated"));
  assert.ok(!findings.some((finding) => finding.symbol === "Demo.used"), "两点消费不报");
});

test("旧用例搬运（find-fake-exports）：经 barrel 的调用点 / 测试引用 / keep-public 豁免语义", () => {
  const snapshotDir = withSnapshotDir(["publicOne", "keptPublic"]);
  try {
    const findings = scan([
      unit("packages/demo/src/defs.ts", [
        "export function oneCall(): void {}",
        "export function twoCalls(): void {}",
        "export function deadCall(): void {}",
        "export function publicOne(): void {}",
        "/** nm-style: keep-public — 跨层唯一入口 fixture */",
        "export function keptPublic(): void {}",
        "export type DeadType = string;",
        "",
      ].join("\n")),
      unit("packages/demo/src/barrel.ts", [
        'export { oneCall, twoCalls, deadCall, publicOne, keptPublic } from "./defs.js";',
        'export type { DeadType } from "./defs.js";',
        "",
      ].join("\n")),
      unit("packages/demo/src/consumer.ts", [
        'import { oneCall, twoCalls, publicOne, keptPublic, type DeadType } from "./barrel.js";',
        'const typed: DeadType = "x";',
        "oneCall();",
        "twoCalls();",
        "twoCalls();",
        "publicOne();",
        "keptPublic();",
        "void typed;",
        "",
      ].join("\n")),
      unit("packages/demo/test/consumer.test.ts", [
        'import { deadCall } from "../src/barrel.js";',
        "deadCall();",
        "",
      ].join("\n")),
    ], { mode: "paths", snapshotDir });
    assert.equal(verdictOf(findings, "oneCall"), "INLINE_CANDIDATE", "经 barrel 的单点调用仍归因到定义（import 感知）");
    assert.equal(findings.find((finding) => finding.symbol === "twoCalls"), undefined, "两点生产消费按健康导出处理，不按符号入账（健康导出不产出行）");
    assert.equal(verdictOf(findings, "deadCall"), "TEST_ONLY", "生产 0 消费、测试引用");
    assert.equal(verdictOf(findings, "publicOne"), "INLINE_CANDIDATE", "allowlist 命中但生产有单点消费：仍判内联（旧语义）");
    assert.equal(findings.find((finding) => finding.symbol === "keptPublic"), undefined, "keep-public 指令是拍板记录，命中不再按符号入账；反例 = 同款无指令的 oneCall 仍判内联");
    assert.equal(verdictOf(findings, "DeadType"), undefined, "新口径边界：类型别名不在八值 form 收集面（spec §3.2），不再产出 DeadType 行");
  } finally {
    fs.rmSync(snapshotDir, { recursive: true, force: true });
  }
});

test("CLI 端到端：hygiene 接线——JSON 行带 face/form，非阻断行不进 hygiene 计数，缺省扫描面缺失报错 exit 2", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "nm-style-hy-cli-"));
  try {
    fs.mkdirSync(path.join(repo, "packages/demo/src"), { recursive: true });
    fs.writeFileSync(path.join(repo, "packages/demo/src/demo.ts"), [
      "export const Store = { persist(): void {} };",
      "function helper(x: string): string { return x; }",
      "helper('a');",
      "helper('b');",
      "Store.persist();",
      "",
    ].join("\n"));
    const ok = runCli(["check", "packages/demo/src/demo.ts", "--json"], repo);
    assert.equal(ok.status, 0, "persist 是 exported 面 paths 模式 → 只报不阻断");
    const rows = JSON.parse(ok.stdout);
    const persist = rows.find((row) => row.symbol === "Store.persist");
    assert.equal(persist.verdict, "INLINE_CANDIDATE");
    assert.equal(persist.face, "exported");
    assert.equal(persist.form, "object-method");
    assert.equal(persist.blocking, false);
    assert.ok(rows.some((row) => row.rule === "hygiene"), "hygiene 行进了 JSON 输出");
    const text = runCli(["check", "packages/demo/src/demo.ts"], repo);
    assert.ok(text.stdout.includes("nm-style: PASS（signatures=0 hygiene=0"), "非阻断行不进 hygiene 阻断计数");
    assert.ok(text.stdout.includes("Store.persist"), "信息行进表格");
    const missing = runCli(["check"], repo);
    assert.equal(missing.status, 2);
    assert.ok(missing.stderr.includes("缺省扫描面"));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("CLI 端到端：--changed 行过滤 + 引用面恒全仓——唯一消费点在未改动文件时仍判 INLINE_CANDIDATE，未改动文件的死代码不报", () => {
  const repo = makeRepo({
    "packages/demo/src/consumer.ts": 'import { freshFn } from "./fresh.js";\nexport function runConsumer(): void { freshFn(); }\n',
    "packages/demo/src/dead.ts": "export function staleDead(): void {}\n",
  });
  try {
    fs.writeFileSync(path.join(repo, "packages/demo/src/fresh.ts"), "export function freshFn(): void {}\n");
    const result = runCli(["check", "--changed", "--json"], repo);
    assert.equal(result.status, 1);
    const rows = JSON.parse(result.stdout);
    const inline = rows.find((row) => row.symbol === "freshFn");
    assert.equal(inline.verdict, "INLINE_CANDIDATE", "消费点在未改动的既有文件——引用面恒全仓（spec Step 5）");
    assert.equal(inline.blocking, true, "--changed 下 exported 面 INLINE_CANDIDATE 阻断");
    assert.ok(!rows.some((row) => row.symbol === "staleDead"), "未改动文件不进扫描面");
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("index 子命令：dump symbol-index（spec §3.4 调试面），表格与 --json 两形态", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "nm-style-index-"));
  try {
    fs.mkdirSync(path.join(repo, "packages/demo/src"), { recursive: true });
    fs.writeFileSync(path.join(repo, "packages/demo/src/a.ts"), "export function alpha() {}\nexport const Box = { go() {} };\n");
    const table = runCli(["index"], repo);
    assert.equal(table.status, 0);
    assert.ok(table.stdout.includes("bare-fn") && table.stdout.includes("1 个文件"), "表格形态含 form 计数");
    const json = runCli(["index", "--json"], repo);
    assert.equal(json.status, 0);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.files, 1);
    assert.ok(parsed.symbols.some((s) => s.name === "alpha" && s.form === "bare-fn"));
    assert.ok(parsed.symbols.some((s) => s.name === "go" && s.form === "object-method"));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("对象装配拍板形态：取值属性一行取件 / 登记表行 new / 逐方法转调 / 现造工厂不报；换一种写法仍被抓到", () => {
  const src = [
    "class Holder {",
    "  private get repos() { return CoreContainer.get('repos'); }",
    "  run(): unknown { return this.repos; }",
    "  private get cached() { return this.map.get('k'); }",
    "  run2(): unknown { return this.cached; }",
    "  private get withFallback() { return CoreContainer.get('kkv') ?? null; }",
    "  run3(): unknown { return this.withFallback; }",
    "}",
    "export const Rows = { thing: () => new Thing() };",
    "void Rows.thing;",
    "export const Rows2 = { made: () => buildThing() };",
    "Rows2.made();",
    "export const Rows3 = { bound: (x: string) => new Thing(x) };",
    "Rows3.bound('a');",
    "export const makeThing = () => new Thing();",
    "makeThing();",
    "export class Service {",
    "  private get tracker() { return CoreContainer.get('tracker'); }",
    "  setActive(active: boolean): void { this.tracker.setActive(active); }",
    "  isActive(): boolean { return this.tracker.isActive(); }",
    "  workplaceAt(root: string): Workplace { return new Workplace(root); }",
    "  state(): State { return new State(CoreContainer.get('kkv')); }",
    "  pick(v: string): string { return v; }",
    "  wrap(v: string): string { return this.pick(v); }",
    "  wrap2(v: string): string { return this.pick(v + '!'); }",
    "  make2(root: string): Workplace { return new Workplace(DEFAULT_ROOT); }",
    "}",
    "const svc = new Service();",
    "svc.setActive(true);",
    "svc.isActive();",
    "svc.workplaceAt('/r');",
    "svc.state();",
    "svc.wrap('x');",
    "svc.wrap2('x');",
    "svc.make2('/r');",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/wiring.ts", src)]);
  for (const symbol of ["Holder.repos", "Rows.thing", "Service.setActive", "Service.isActive", "Service.workplaceAt", "Service.state"]) {
    assert.equal(findings.find((finding) => finding.symbol === symbol), undefined, `${symbol} 是对象装配拍板形态，不判死不判内联不判薄包装`);
  }
  assert.equal(verdictOf(findings, "Holder.cached"), "INLINE_CANDIDATE", "接收者不是取件口的取值属性仍报内联");
  assert.equal(verdictOf(findings, "Holder.withFallback"), "INLINE_CANDIDATE", "取件后带兜底/加工的取值属性仍报内联");
  assert.equal(verdictOf(findings, "Rows2.made"), "PASS_THROUGH", "行体调工厂函数（不是 new 类）仍判薄包装");
  assert.equal(verdictOf(findings, "Rows3.bound"), "PASS_THROUGH", "带参数的行体仍判薄包装");
  assert.equal(verdictOf(findings, "makeThing"), "PASS_THROUGH", "顶层 var-fn 零参 new 不是登记表行，仍判薄包装");
  assert.equal(verdictOf(findings, "Service.wrap"), "PASS_THROUGH", "同类内转发仍是薄包装");
  assert.equal(verdictOf(findings, "Service.wrap2"), "INLINE_CANDIDATE", "转调实参不派生仍报内联");
  assert.equal(verdictOf(findings, "Service.make2"), "INLINE_CANDIDATE", "现造工厂实参不来自形参仍报内联");
});

test("driver-system 拍板形态·驱动登记表常量族：api/driver 导出常量本体与成员不按符号入账；登记表转手绑定同理；出口外同款照报", () => {
  const registry = unit("packages/demo/src/api/driver/transport.ts", [
    "export const TransportRegistry = {",
    "  register(): void {},",
    "  get(): undefined { return undefined; },",
    "  clear(): void {},",
    "};",
    "",
  ].join("\n"));
  const consumer = unit("packages/demo/src/consumer.ts", [
    'import { TransportRegistry } from "./api/driver/transport.js";',
    'import { loader } from "./helpers.js";',
    "function runOne(deps: { registry: unknown }): void {}",
    "function runFour(deps: { load: unknown }): void {}",
    "function callOne(): void { runOne({ registry: TransportRegistry }); }",
    "function callTwo(): void { runOne({ registry: TransportRegistry }); }",
    "function callThree(): void { runFour({ load: loader }); }",
    "",
  ].join("\n"));
  const consumer2 = unit("packages/demo/src/consumer2.ts", [
    'import { loader } from "./helpers.js";',
    "function runFive(deps: { load: unknown }): void {}",
    "function callFour(): void { runFive({ load: loader }); }",
    "",
  ].join("\n"));
  const helpers = unit("packages/demo/src/helpers.ts", "export function loader(): void {}\n");
  const bag = unit("packages/demo/src/bag.ts", "export const Bag = { get(): number { return 1; } };\n");
  const bag2 = unit("packages/demo/src/bag2.ts", "export const Bag2 = { get(): number { return 2; } };\n");
  const findings = scan([registry, consumer, consumer2, helpers, bag, bag2], { mode: "all" });
  for (const symbol of ["TransportRegistry", "TransportRegistry.register", "TransportRegistry.get", "TransportRegistry.clear"]) {
    assert.equal(findings.find((finding) => finding.symbol === symbol), undefined, `${symbol} 是驱动登记表常量族，不按符号入账（连零引用的 DEAD 也豁免）`);
  }
  assert.equal(findings.find((finding) => finding.symbol === "callOne.registry"), undefined, "登记表常量经参数对象转手的 binding 不入账");
  assert.equal(findings.find((finding) => finding.symbol === "callTwo.registry"), undefined);
  assert.equal(verdictOf(findings, "Bag.get"), "AMBIGUOUS", "反例：出口外的对象容器同名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "Bag2.get"), "AMBIGUOUS");
  assert.equal(verdictOf(findings, "callThree.load"), "AMBIGUOUS", "反例：转手普通函数的 binding 同名多定义照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "callFour.load"), "AMBIGUOUS");
});

test("driver-system 拍板形态·登记表豁免按出口文件钉住：出口外同名常量族照常入账，不因名字整族豁免", () => {
  const exit = unit("packages/demo/src/api/driver/tokenizer.ts", [
    "export const TokenizerRegistry = {",
    "  mount(): void {},",
    "  forFamily(): null { return null; },",
    "};",
    "",
  ].join("\n"));
  const lookalike = unit("packages/demo/src/local-registry.ts", [
    "export const TokenizerRegistry = {",
    "  mount(): void {},",
    "  uniqueRow(): null { return null; },",
    "};",
    "",
  ].join("\n"));
  const findings = scan([exit, lookalike], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "TokenizerRegistry" && finding.file === "packages/demo/src/api/driver/tokenizer.ts"), undefined, "出口文件里的登记表常量本体与成员照旧整族豁免（名字表非空，豁免走出口文件锚而不是空表短路）");
  const lookalikeTop = findings.find((finding) => finding.symbol === "TokenizerRegistry" && finding.file === "packages/demo/src/local-registry.ts");
  assert.notEqual(lookalikeTop, undefined, "出口文件外的同名 namespace-object 常量照常入账：修复前它按名字整族豁免，连 finding 都没有");
  assert.equal(lookalikeTop?.verdict, "AMBIGUOUS", "与出口内登记表同名（同名多定义 2 处）→ 同名多定义分支短路落 AMBIGUOUS 信息项；豁免只对 api/driver 出口文件生效");
  assert.equal(verdictOf(findings, "TokenizerRegistry.uniqueRow"), "DEAD", "出口外同名容器的成员（成员名唯一、零引用）不受登记表豁免：exported 面照报 DEAD（修复前按容器名整族跳过）");
});

test("driver-system 拍板形态·端口契约成员：implements 接口声明过的成员名同名多定义不入账；接口外同名成员与非实现类照报", () => {
  const port = unit("packages/demo/src/port.ts", [
    "export interface StreamTransport {",
    "  readonly name: string;",
    "  postSse(): void;",
    "  write(path: string): void;",
    "}",
    "",
  ].join("\n"));
  const implA = unit("packages/demo/src/impl-a.ts", [
    'import type { StreamTransport } from "./port.js";',
    "export class FetchTransportish implements StreamTransport {",
    '  readonly name = "a";',
    "  postSse(): void {}",
    "  write(path: string): void {}",
    "  writeInTransaction(tx: Tx, path: string): void {}",
    "  driftInTransaction(tx: Tx): void {}",
    "  get(): number { return 1; }",
    "}",
    "",
  ].join("\n"));
  const implB = unit("packages/demo/src/impl-b.ts", [
    'import type { StreamTransport } from "./port.js";',
    "export class MobileTransportish implements StreamTransport {",
    '  readonly name = "b";',
    "  postSse(): void {}",
    "  get(): number { return 2; }",
    "}",
    "",
  ].join("\n"));
  const plain = unit("packages/demo/src/plain.ts", [
    "export const PlainBag = {",
    "  postSse(): void {}",
    "  writeInTransaction(tx: Tx, path: string): void {}",
    "  driftInTransaction(tx: Tx): void {}",
    "};",
    "",
  ].join("\n"));
  const findings = scan([port, implA, implB, plain], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "FetchTransportish.postSse"), undefined, "端口钉名的实现成员同名多定义是契约结果，不入账");
  assert.equal(findings.find((finding) => finding.symbol === "MobileTransportish.postSse"), undefined);
  assert.equal(findings.find((finding) => finding.symbol === "FetchTransportish.writeInTransaction"), undefined, "spec D.1 第 3 条：`<端口成员>InTransaction` 是钉死的事务形态名，实现类上的撞名不入账");
  assert.equal(verdictOf(findings, "FetchTransportish.get"), "AMBIGUOUS", "反例：同一家实现类里不在接口中的撞名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "MobileTransportish.get"), "AMBIGUOUS");
  assert.equal(verdictOf(findings, "PlainBag.postSse"), "AMBIGUOUS", "反例：非实现容器的同名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "PlainBag.writeInTransaction"), "AMBIGUOUS", "反例：非实现容器的同款事务形态名照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "FetchTransportish.driftInTransaction"), "AMBIGUOUS", "反例：接口没声明 drift 的 `<名>InTransaction` 不吃事务形态豁免，照旧 AMBIGUOUS");
});

test("driver-system 拍板形态·契约钉名成员（对象形态端口实现）：返回注解/别名链/对象形状 type alias/实参位钉名不入账；未定型对象与契约外成员照报", () => {
  const port = unit("packages/demo/src/bridge-port.ts", [
    "export interface TypedBridge {",
    "  encode(raw: string): string;",
    "  decode(raw: string): string;",
    "}",
    "",
  ].join("\n"));
  const implA = unit("packages/demo/src/bridge-a.ts", [
    'import type { TypedBridge } from "./bridge-port.js";',
    "export const BridgeA = {",
    "  create(): TypedBridge {",
    "    return {",
    "      encode: (raw) => raw,",
    "      decode: (raw) => raw,",
    "    };",
    "  },",
    "};",
    "",
  ].join("\n"));
  const implB = unit("packages/demo/src/bridge-b.ts", [
    'import type { TypedBridge } from "./bridge-port.js";',
    "type BridgeAlias = TypedBridge;",
    "export const BridgeB = {",
    "  create(): BridgeAlias {",
    "    return { encode: (raw) => raw, decode: (raw) => raw };",
    "  },",
    "};",
    "",
  ].join("\n"));
  const cache = unit("packages/demo/src/cache.ts", [
    "type ScopeCache = {",
    "  key(a: string, b: string): string;",
    "  clearAll(): void;",
    "};",
    "export const CacheFactory = {",
    "  create: (): ScopeCache => ({",
    '    key: (a, b) => `${a}:${b}`,',
    "    clearAll: () => {},",
    "  }),",
    "};",
    "",
  ].join("\n"));
  const entries = unit("packages/demo/src/core-entries.ts", [
    "export interface CoreEntries {",
    "  requestFnFor(timeoutMs: number): unknown;",
    "}",
    "",
  ].join("\n"));
  const wiringA = unit("packages/demo/src/wiring-a.ts", [
    "export const WiringA = {",
    "  create: (): void => {",
    "    install({ requestFnFor: () => null });",
    "  },",
    "};",
    "",
  ].join("\n"));
  const wiringB = unit("packages/demo/src/wiring-b.ts", [
    "export const WiringB = {",
    "  create: (): void => {",
    "    install({ requestFnFor: () => null });",
    "  },",
    "};",
    "",
  ].join("\n"));
  const plainA = unit("packages/demo/src/plain-a.ts", "const BagA = { run() {} };\n");
  const plainB = unit("packages/demo/src/plain-b.ts", "const BagB = { run() {} };\n");
  const extraA = unit("packages/demo/src/extra-a.ts", [
    'import type { TypedBridge } from "./bridge-port.js";',
    "export const ExtraA = {",
    "  make(): TypedBridge {",
    "    return { encode: (raw) => raw, decode: (raw) => raw, reload() {} };",
    "  },",
    "};",
    "",
  ].join("\n"));
  const extraB = unit("packages/demo/src/extra-b.ts", [
    'import type { TypedBridge } from "./bridge-port.js";',
    "export const ExtraB = {",
    "  make(): TypedBridge {",
    "    return { encode: (raw) => raw, decode: (raw) => raw, reload() {} };",
    "  },",
    "};",
    "",
  ].join("\n"));
  const findings = scan([port, implA, implB, cache, entries, wiringA, wiringB, plainA, plainB, extraA, extraB], { mode: "all" });
  // 返回对象的容器名走 ownerName 兜底（symbols.ts:413）："create"（方法名）/ "make"。
  for (const symbol of ["create.encode", "create.decode", "create.key", "create.clearAll", "create.requestFnFor"]) {
    assert.equal(findings.find((finding) => finding.symbol === symbol), undefined, `${symbol} 是契约钉名成员，不按符号入账（含零引用 DEAD 情形）`);
  }
  const reloads = findings.filter((finding) => finding.symbol === "make.reload");
  assert.equal(reloads.length, 2, "反例：契约位对象里不在契约中的撞名成员照旧入账（两处都报）");
  assert.ok(reloads.every((finding) => finding.verdict === "AMBIGUOUS"), "反例：不在契约中的撞名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "BagA.run"), "AMBIGUOUS", "反例：未定型对象（无注解、变量持有）的同名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "BagB.run"), "AMBIGUOUS");
});

test("driver-system 拍板形态·契约注解顶层常量：`export const X: Contract = {…}` 缺省对象不按符号入账；无注解常量与契约外成员照报", () => {
  const port = unit("packages/demo/src/labels-contract.ts", [
    "export type LabelsContract = {",
    "  ui: Readonly<Record<string, string>>;",
    "};",
    "",
  ].join("\n"));
  const defaults = unit("packages/demo/src/labels-defaults.ts", [
    'import type { LabelsContract } from "./labels-contract.js";',
    "export const DEFAULT_LABELS: LabelsContract = {",
    '  ui: { "ui.common.close": "关闭" },',
    "};",
    "",
  ].join("\n"));
  const consumer = unit("packages/demo/src/labels-bridge.ts", [
    'import { DEFAULT_LABELS } from "./labels-defaults.js";',
    'import type { LabelsContract } from "./labels-contract.js";',
    "let labels: LabelsContract = DEFAULT_LABELS;",
    "export const readLabel = (key: string): string => labels.ui[key] ?? key;",
    "",
  ].join("\n"));
  const plain = unit("packages/demo/src/plain-const.ts", [
    "export const PLAIN_BAG = {",
    '  ui: { "ui.plain.hi": "你好" },',
    "};",
    "",
  ].join("\n"));
  const extraA = unit("packages/demo/src/labels-extra-a.ts", [
    'import type { LabelsContract } from "./labels-contract.js";',
    "export const EXTRA_A: LabelsContract = {",
    "  ui: {},",
    "  reload() {},",
    "};",
    "",
  ].join("\n"));
  const extraB = unit("packages/demo/src/labels-extra-b.ts", [
    'import type { LabelsContract } from "./labels-contract.js";',
    "export const EXTRA_B: LabelsContract = {",
    "  ui: {},",
    "  reload() {},",
    "};",
    "",
  ].join("\n"));
  const findings = scan([port, defaults, consumer, plain, extraA, extraB], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "DEFAULT_LABELS"), undefined, "契约注解的缺省常量（形状被注解钉死）不按符号入账");
  assert.ok(findings.some((finding) => finding.symbol === "PLAIN_BAG"), "反例：无注解的同款常量照旧入账");
  const reloads = findings.filter((finding) => finding.symbol === "EXTRA_A.reload" || finding.symbol === "EXTRA_B.reload");
  assert.equal(reloads.length, 2, "反例：常量本体豁免不外溢，契约外成员照常入账（两处都报）");
});

test("driver-system 拍板形态·出口文件转出：class 成员的消费恰是 api/driver 出口树的装配转调不入账；引用只在非出口树与零引用照报", () => {
  const part = unit("packages/demo/src/internal/crypto.manager.ts", [
    "export class BoxCipher {",
    "  static seal(plain: string, key: Uint8Array): Uint8Array {",
    "    return new Uint8Array(Buffer.from(plain));",
    "  }",
    "  static open(data: Uint8Array, key: Uint8Array): string {",
    "    return Buffer.from(data).toString();",
    "  }",
    "  static wipe(key: Uint8Array): void { key.fill(0); }",
    "}",
    "",
  ].join("\n"));
  const exit = unit("packages/core/src/api/driver/driver-kit/box-node.ts", [
    'import { BoxCipher } from "../../../internal/crypto.manager.js";',
    "export const BoxNodeFactory = {",
    "  strategy(key: Uint8Array) {",
    "    return {",
    "      seal(plain: string): Uint8Array { return BoxCipher.seal(plain, key); },",
    "    };",
    "  },",
    "};",
    "",
  ].join("\n"));
  const consumer = unit("packages/demo/src/internal/box-consumer.manager.ts", [
    'import { BoxCipher } from "./crypto.manager.js";',
    "export const BoxConsumer = {",
    "  read(data: Uint8Array): string {",
    "    return BoxCipher.open(data, new Uint8Array(4));",
    "  },",
    "};",
    "",
  ].join("\n"));
  const findings = scan([part, exit, consumer], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "BoxCipher.seal"), undefined, "出口树的装配转调是唯一真实消费（api 面按生产口径排除），不按 DEAD/INLINE 入账");
  assert.equal(verdictOf(findings, "BoxCipher.open"), "INLINE_CANDIDATE", "反例：唯一引用来自非出口树照报内联");
  assert.equal(verdictOf(findings, "BoxCipher.wipe"), "DEAD", "反例：出口树无限定名引用的零引用成员照判 DEAD");
});

test("driver-system 拍板形态·api 编排消费：api/service 编排服务逐方法消费 internal 组件容器与其成员不入 DEAD 账；出口树转出与零引用照报", () => {
  const gate = unit("packages/core/src/internal/gate.component.ts", [
    "export const Gate = {",
    "  filtered(path: string): boolean { return path.length > 0; },",
    "};",
    "",
  ].join("\n"));
  const orchestrator = unit("packages/core/src/api/service/agent/impl/run-turn.service.ts", [
    'import { Gate } from "../../../../internal/gate.component.js";',
    "export function makeReader() {",
    "  return {",
    "    readEntry(path: string): boolean { return Gate.filtered(path); },",
    "  };",
    "};",
    "",
  ].join("\n"));
  const findings = scan([gate, orchestrator], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "Gate"), undefined, "编排服务对组件容器的引用（成员访问的容器名）是真实运行时消费（api 编排消费拍板），不按 DEAD 入账");
  assert.equal(findings.find((finding) => finding.symbol === "Gate.filtered"), undefined, "编排服务逐方法调用组件成员同理不入 DEAD 账");
  const exitOnly = unit("packages/core/src/api/driver/driver-kit/gate-node.ts", [
    'import { Gate } from "../../../internal/gate.component.js";',
    "export const GateNode = { run(): boolean { return Gate.filtered(\"x\"); } };",
    "",
  ].join("\n"));
  const exitFindings = scan([gate, exitOnly], { mode: "all" });
  assert.equal(verdictOf(exitFindings, "Gate.filtered"), "DEAD", "反例：唯一引用来自 api/driver 出口树是出口转出拍板形态（装配位不算消费），照判 DEAD");
  const aloneFindings = scan([gate], { mode: "all" });
  assert.equal(verdictOf(aloneFindings, "Gate.filtered"), "DEAD", "反例：完全零引用照判 DEAD");
  const tester = unit("packages/core/test/gate.test.ts", [
    'import { Gate } from "../src/internal/gate.component.js";',
    "Gate.filtered(\"/x\");",
    "",
  ].join("\n"));
  const testFindings = scan([gate, tester], { mode: "all" });
  assert.equal(verdictOf(testFindings, "Gate.filtered"), "TEST_ONLY", "反例：只有测试引用照报 TEST_ONLY（api 编排消费救援不吞 test 分桶）");
});

test("keep 指令裁决·撞名分支：同名多定义的成员带 keep-public 不入账；无指令、keep-local 与指令挂错成员照报 AMBIGUOUS", () => {
  const pinned = unit("packages/demo/src/bag-pinned.component.ts", [
    "export const BagPinned = {",
    "  // nm-style: keep-public — 拆层裁定 fixture：判定件留组件层，唯一调用方是取数壳。",
    "  classifySource(raw: string): string { return raw.trim(); },",
    "};",
    "",
  ].join("\n"));
  const twin = unit("packages/demo/src/bag-twin.component.ts", [
    "export const BagTwin = {",
    "  classifySource(raw: string): string { return raw.trimEnd(); },",
    "};",
    "",
  ].join("\n"));
  const findings = scan([pinned, twin], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "BagPinned.classifySource"), undefined, "撞名分支认 keep 指令（拍板记录命中即不按符号入账）：带 keep-public 的成员不报");
  assert.equal(verdictOf(findings, "BagTwin.classifySource"), "AMBIGUOUS", "撞名的另一侧没指令照报 AMBIGUOUS");
  const plainFindings = scan([
    twin,
    unit("packages/demo/src/bag-plain.component.ts", "export const BagPlain = { classifySource(raw: string): string { return raw.trim(); } };\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(plainFindings, "BagTwin.classifySource"), "AMBIGUOUS", "反例：撞名双方都没指令照报");
  assert.equal(verdictOf(plainFindings, "BagPlain.classifySource"), "AMBIGUOUS", "反例：撞名双方都没指令照报");
  const localFindings = scan([
    unit("packages/demo/src/bag-local.component.ts", "export const BagLocal = {\n  // nm-style: keep-local — 单点引用超 20 行 fixture。\n  classifySource(raw: string): string { return raw.trim(); },\n};\n"),
    twin,
  ], { mode: "all" });
  assert.equal(verdictOf(localFindings, "BagLocal.classifySource"), "AMBIGUOUS", "反例：keep-local 不救撞名（语义是单点引用内联门槛）照报");
  const misplaced = unit("packages/demo/src/bag-misplaced.component.ts", [
    "export const BagMisplaced = {",
    "  // nm-style: keep-public — 指令挂在我身上。",
    "  other(): null { return null; },",
    "  classifySource(raw: string): string { return raw.trim(); },",
    "};",
    "",
  ].join("\n"));
  const misplacedFindings = scan([misplaced, twin], { mode: "all" });
  assert.equal(verdictOf(misplacedFindings, "BagMisplaced.classifySource"), "AMBIGUOUS", "反例：指令写在别的方法上、撞名方法没指令照报");
});

test("driver-system 拍板形态·驱动小包孪生同名：同一名字跨 ≥2 个驱动实现小包的同名多定义不入账；只挂单包与非驱动包撞名照报", () => {
  const node = unit("packages/tokenizer-driver-node/src/impl/prompt-usage.ts", [
    "export function usePromptUsage(value: number): void {}",
    "export const NodeSlot = { inject(): null { return null; } };",
    "",
  ].join("\n"));
  const rn = unit("packages/tokenizer-driver-rn/src/impl/prompt-usage.ts", [
    "export function usePromptUsage(value: number): void {}",
    "export const RnSlot = { inject(): null { return null; } };",
    "",
  ].join("\n"));
  const findings = scan([node, rn], { mode: "all" });
  assert.equal(findings.find((finding) => finding.symbol === "usePromptUsage"), undefined, "同名顶层导出在两个驱动实现小包里各一份：平台孪生的钉名契约结果，不入账");
  assert.equal(verdictOf(findings, "NodeSlot.inject"), undefined, "孪生包内同型容器的撞名成员同理不入账");
  assert.equal(verdictOf(findings, "RnSlot.inject"), undefined);
  const halfTwin = unit("packages/demo/src/prompt-usage.ts", [
    "export function usePromptUsage(value: number): void {}",
    "",
  ].join("\n"));
  const halfFindings = scan([node, halfTwin], { mode: "all" });
  assert.equal(verdictOf(halfFindings, "usePromptUsage"), "AMBIGUOUS", "反例：撞名只挂一个驱动小包（另一份在非驱动包）不构成孪生契约，照旧 AMBIGUOUS");
  const plainA = unit("packages/demo/src/slot-a.ts", "export function usePromptUsage(value: number): void {}\n");
  const plainB = unit("packages/demo/src/slot-b.ts", "export function usePromptUsage(value: number): void {}\n");
  const plainFindings = scan([plainA, plainB], { mode: "all" });
  assert.equal(verdictOf(plainFindings, "usePromptUsage"), "AMBIGUOUS", "反例：两个非驱动包之间的同名多定义照旧 AMBIGUOUS");
  const memberFindings = scan([
    unit("packages/demo/src/bag-a.ts", "export const BagA = { inject(): null { return null; } };\n"),
    unit("packages/demo/src/bag-b.ts", "export const BagB = { inject(): null { return null; } };\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(memberFindings, "BagA.inject"), "AMBIGUOUS", "反例：非驱动包容器之间的撞名成员照旧 AMBIGUOUS");
  assert.equal(verdictOf(memberFindings, "BagB.inject"), "AMBIGUOUS");
});

test("driver-system 拍板形态·登记表行只会 new 类：零参 new 行撞名不入账；带参 new 与工厂函数行撞名照旧 AMBIGUOUS", () => {
  const zeroA = unit("packages/demo/src/rows-a.ts", "export const RowsA = { toolRegistry: () => new ToolRegistry() };\nvoid RowsA.toolRegistry;\n");
  const zeroB = unit("packages/demo/src/rows-b.ts", "export const RowsB = { toolRegistry: () => new OtherRegistry() };\nvoid RowsB.toolRegistry;\n");
  const zeroFindings = scan([zeroA, zeroB], { mode: "all" });
  assert.equal(verdictOf(zeroFindings, "RowsA.toolRegistry"), undefined, "行体恰为 () => new 类() 的登记表行撞名（行值经字符串键消费、按名计数不可见）不按符号入账");
  assert.equal(verdictOf(zeroFindings, "RowsB.toolRegistry"), undefined);
  const paramFindings = scan([
    unit("packages/demo/src/rows-p.ts", "export const RowsP = { toolRegistry: (x: string) => new ToolRegistry(x) };\nvoid RowsP.toolRegistry;\n"),
    unit("packages/demo/src/rows-q.ts", "export const RowsQ = { toolRegistry: () => new OtherRegistry() };\nvoid RowsQ.toolRegistry;\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(paramFindings, "RowsP.toolRegistry"), "AMBIGUOUS", "反例：带参 new 的行体不在登记表行形态内，撞名照旧 AMBIGUOUS");
  const factoryFindings = scan([
    unit("packages/demo/src/rows-f.ts", "export const RowsF = { toolRegistry: () => buildRow() };\nvoid RowsF.toolRegistry;\n"),
    unit("packages/demo/src/rows-g.ts", "export const RowsG = { toolRegistry: () => new OtherRegistry() };\nvoid RowsG.toolRegistry;\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(factoryFindings, "RowsF.toolRegistry"), "AMBIGUOUS", "反例：行体调工厂函数（不是 new 类）撞名照旧 AMBIGUOUS");
  const argNewFindings = scan([
    unit("packages/demo/src/rows-e.ts", "export const RowsE = { notConfirmed: () => new AppError('X') };\nvoid RowsE.notConfirmed;\n"),
    unit("packages/demo/src/rows-h.ts", "export const RowsH = { notConfirmed: () => new AppError('Y') };\nvoid RowsH.notConfirmed;\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(argNewFindings, "RowsE.notConfirmed"), "AMBIGUOUS", "反例：零参箭头配带实参的 new（延迟构造的错误工厂行）不在行表拍板形态内，撞名照旧 AMBIGUOUS");
});

test("对象装配拍板形态·逐方法转调 Component 容器：体单调用 命名容器.成员(形参派生/容器零参取件) 不报；本地函数转发与带加工实参照报", () => {
  const src = [
    "export const FilterToolNames = { filter(allNames: readonly string[], definition: unknown, options?: { depth?: number }): Set<string> { return new Set(); } };",
    "export const BuiltinTools = { names(): string[] { return []; } };",
    "export function localFilter(allNames: readonly string[], definition: unknown, options?: { depth?: number }): Set<string> { return new Set(); }",
    "export class AgentTools {",
    "  resolveNames(definition: unknown, options?: { depth?: number }): Set<string> {",
    "    return FilterToolNames.filter(BuiltinTools.names(), definition, options);",
    "  }",
    "}",
    "const tools = new AgentTools();",
    "tools.resolveNames({}, {});",
    "export class AgentTools2 {",
    "  resolveNames2(definition: unknown, options?: { depth?: number }): Set<string> {",
    "    return localFilter(BuiltinTools.names(), definition, options);",
    "  }",
    "}",
    "const tools2 = new AgentTools2();",
    "tools2.resolveNames2({}, {});",
    "export class AgentTools3 {",
    "  resolveNames3(definition: unknown, options?: { depth?: number }): Set<string> {",
    "    return FilterToolNames.filter(BuiltinTools.names(), definition, { depth: options?.depth ?? 0 });",
    "  }",
    "}",
    "const tools3 = new AgentTools3();",
    "tools3.resolveNames3({}, {});",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/resolve-agent-tools.ts", src)], { mode: "all" });
  assert.equal(verdictOf(findings, "AgentTools.resolveNames"), undefined, "转调已知命名容器（组件层本体）+ 形参直传 + 容器零参取件的逐方法转调不判内联");
  assert.equal(verdictOf(findings, "AgentTools2.resolveNames2"), "INLINE_CANDIDATE", "反例：接收者是本地函数（非命名容器）的转发照判内联");
  assert.equal(verdictOf(findings, "AgentTools3.resolveNames3"), "INLINE_CANDIDATE", "反例：实参带加工（对象字面量兜底）不在纯转发形态内，照判内联");
});

test("driver-system 拍板形态·「确保就绪」生命周期名：ensure 成员跨容器撞名不按符号入账；顶层 ensure 函数撞名照报", () => {
  const objectSide = unit("packages/demo/src/builtin-tools.ts", "export const BuiltinTools = { ensure(): void {} };\nBuiltinTools.ensure();\n");
  const classSide = unit("packages/demo/src/parent-dirs.ts", "export class ParentDirs { ensure(): void {} }\nnew ParentDirs().ensure();\n");
  const memberFindings = scan([objectSide, classSide], { mode: "all" });
  assert.equal(verdictOf(memberFindings, "BuiltinTools.ensure"), undefined, "ensure 是拍板（D.2 ParentDirs）与领域惯用的「确保就绪」生命周期名，跨容器同形不按符号入账");
  assert.equal(verdictOf(memberFindings, "ParentDirs.ensure"), undefined);
  const fnFindings = scan([
    unit("packages/demo/src/ensure-a.ts", "export function ensure(): void {}\nvoid ensure;\n"),
    unit("packages/demo/src/ensure-b.ts", "export function ensure(): void {}\nvoid ensure;\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(fnFindings, "ensure"), "AMBIGUOUS", "反例：顶层 ensure 函数的同名多定义（无容器成员形态）照旧 AMBIGUOUS");
});

test("driver-system 拍板形态·登记表托管类（Registry 结尾）：成员单生产引用不判内联；PASS_THROUGH、零引用与非 Registry 类照报", () => {
  const src = [
    "export function dropOne(name: string): boolean { return name.length > 0; }",
    "export class ToolRegistry {",
    "  private readonly table = new Map<string, string>();",
    "  resolveTools(names: readonly string[]): string[] {",
    "    const out: string[] = [];",
    "    for (const n of names) out.push(this.table.get(n) as string);",
    "    return out;",
    "  }",
    "  drop(name: string): boolean { return dropOne(name); }",
    "  clearAll(): void { this.table.clear(); this.table.set('x', 'y'); }",
    "}",
    "const registry = new ToolRegistry();",
    "registry.resolveTools(['a']);",
    "registry.drop('a');",
    "export class Helper {",
    "  private readonly bag = new Map<string, string>();",
    "  fetch(names: readonly string[]): string[] {",
    "    const out: string[] = [];",
    "    for (const n of names) out.push(this.bag.get(n) as string);",
    "    return out;",
    "  }",
    "}",
    "const helper = new Helper();",
    "helper.fetch(['a']);",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/tool-registry.ts", src)], { mode: "all" });
  assert.equal(verdictOf(findings, "ToolRegistry.resolveTools"), undefined, "登记表托管类的表语义 API 单生产引用不判内联（§0 有状态对象改类、由登记表托管）");
  assert.equal(verdictOf(findings, "ToolRegistry.drop"), "PASS_THROUGH", "反例：无策略薄包装形态在 ③ 先裁决，托管类救援救不了它，照报");
  assert.equal(verdictOf(findings, "ToolRegistry.clearAll"), "DEAD", "反例：托管类成员零生产引用照判 DEAD（救援只在单引用分支）");
  assert.equal(verdictOf(findings, "Helper.fetch"), "INLINE_CANDIDATE", "反例：非 Registry 结尾类的同款单引用方法照判内联");
});

test("iife 门禁夹出的 promise 执行器主体：执行器内具名函数 + void 触发不判内联；漏触发判 DEAD；执行器外与非 Promise 构造照判内联", () => {
  const executor = unit("packages/demo/src/transport.ts", [
    "export function post(): Promise<number> {",
    "  return new Promise((resolve, reject) => {",
    "    async function runBody(): Promise<void> {",
    "      resolve(1);",
    "    }",
    "    void runBody();",
    "  });",
    "}",
    "",
  ].join("\n"));
  const findings = scan([executor]);
  assert.equal(findings.find((finding) => finding.symbol === "runBody"), undefined, "执行器内的具名主体函数唯一引用是末尾 void 触发：iife 门禁（禁止内联定义即调用）逼出的形态不判内联");
  const forgotten = unit("packages/demo/src/forgotten.ts", [
    "export function post(): Promise<number> {",
    "  return new Promise((resolve, reject) => {",
    "    async function forgottenBody(): Promise<void> {",
    "      resolve(1);",
    "    }",
    "  });",
    "}",
    "",
  ].join("\n"));
  assert.equal(verdictOf(scan([forgotten]), "forgottenBody"), "DEAD", "反例：漏写 void 触发的执行器函数零引用，照判 DEAD");
  const widget = unit("packages/demo/src/widget.ts", [
    "export function make(): void {",
    "  new Widget((done: () => void) => {",
    "    function runWidget(): void {",
    "      done();",
    "    }",
    "    void runWidget();",
    "  });",
    "}",
    "",
  ].join("\n"));
  assert.equal(verdictOf(scan([widget]), "runWidget"), "INLINE_CANDIDATE", "反例：new 的不是 Promise 的同款写法照判内联");
  const plain = unit("packages/demo/src/plain.ts", [
    "function runPlain(): void {}",
    "export function caller(): void {",
    "  void runPlain();",
    "}",
    "",
  ].join("\n"));
  assert.equal(verdictOf(scan([plain]), "runPlain"), "INLINE_CANDIDATE", "反例：执行器外的单引用函数用 void 触发也照判内联（void 不当内联豁免口子）");
});

test("driver-system 拍板形态·取值属性从登记表取件与模块级 keep-public 门面：指令/形态命中不入账；换一种写法仍被抓", () => {
  const registry = unit("packages/demo/src/api/driver/cloud-sync.ts", [
    "export const ObjectStorageRegistry = {",
    "  resolve(): undefined { return undefined; },",
    "};",
    "",
  ].join("\n"));
  const manager = unit("packages/demo/src/manager.ts", [
    'import { ObjectStorageRegistry } from "./api/driver/cloud-sync.js";',
    "const stateBox = { cached: false };",
    "const stateBox2 = { cached: false };",
    "export class ConfigManager {",
    "  private get cloudSyncStorage() { return ObjectStorageRegistry.resolve(); }",
    "  read(): unknown { return this.cloudSyncStorage; }",
    "  private get wrapped() { return ObjectStorageRegistry.resolve()?.name; }",
    "  read2(): unknown { return this.wrapped; }",
    "}",
    "// nm-style: keep-public — 模块级共享状态门面（拍板保留）",
    "function markedFacade(): boolean { return stateBox.cached; }",
    "markedFacade();",
    "function plainFacade(): boolean { return stateBox2.cached; }",
    "plainFacade();",
    "new ConfigManager().read();",
    "new ConfigManager().read2();",
    "",
  ].join("\n"));
  const findings = scan([registry, manager]);
  assert.equal(findings.find((finding) => finding.symbol === "ConfigManager.cloudSyncStorage"), undefined, "取值属性从登记表常量零参取件是拍板形态，不入账");
  assert.equal(findings.find((finding) => finding.symbol === "markedFacade"), undefined, "keep-public 指令命中模块级门面不再按符号入账");
  const wrapped = findings.find((finding) => finding.symbol === "ConfigManager.wrapped");
  assert.equal(wrapped?.verdict, "INLINE_CANDIDATE", "反例：取件后还拆成员的 getter 不是「直接 return 常量.方法()」形态，照报");
  const plainRow = findings.find((finding) => finding.symbol === "plainFacade");
  assert.equal(plainRow?.verdict, "INLINE_CANDIDATE", "反例：同款模块级单引用函数无指令仍判内联");
  assert.equal(plainRow?.blocking, true);
});

test("事务接缝与仓储 SQL 载体：@Transactional 单引用与 Repository 单引用方法不报；零引用仍判 DEAD；非仓储同款照报", () => {
  const src = [
    "const Transactional = (target: unknown, key: string, descriptor: PropertyDescriptor): PropertyDescriptor => descriptor;",
    "export class Project {",
    "  @Transactional",
    "  async createInTransaction(tx: Tx, project: Row): Promise<void> { await tx.insert(project); }",
    "  @Transactional",
    "  async goneInTransaction(tx: Tx): Promise<void> { await tx.wipe(); }",
    "  async plainOnce(tx: Tx): Promise<void> { await tx.other(); }",
    "}",
    "const project = new Project();",
    "project.createInTransaction(tx, row);",
    "project.plainOnce(tx);",
    "export class BoxRepository {",
    "  async vacuum(): Promise<void> { await this.conn.execute('VACUUM'); }",
    "  async gone(): Promise<void> { return; }",
    "}",
    "new BoxRepository().vacuum();",
    "export class NotRepo {",
    "  async tidy(): Promise<void> { await this.conn.execute('VACUUM'); }",
    "}",
    "new NotRepo().tidy();",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/seams.ts", src)]);
  assert.equal(findings.find((finding) => finding.symbol === "Project.createInTransaction"), undefined, "@Transactional 单引用是事务双形态接缝，不判内联");
  assert.equal(verdictOf(findings, "Project.goneInTransaction"), "DEAD", "零引用的 @Transactional 仍判死");
  assert.equal(verdictOf(findings, "Project.plainOnce"), "INLINE_CANDIDATE", "非装饰的单引用方法照常报内联");
  assert.equal(findings.find((finding) => finding.symbol === "BoxRepository.vacuum"), undefined, "仓储方法是 SQL 载体，单引用不判内联");
  assert.equal(verdictOf(findings, "BoxRepository.gone"), "DEAD", "仓储零引用仍判死");
  assert.equal(verdictOf(findings, "NotRepo.tidy"), "INLINE_CANDIDATE", "非仓储类的同款单引用仍报内联");
});

test("driver-system 拍板形态·事务接缝 Via 委托 / 仓储与缓存类撞名 / 健康导出：不入账；换一种写法仍被抓", () => {
  const src = [
    "const Transactional = (target: unknown, key: string, descriptor: PropertyDescriptor): PropertyDescriptor => descriptor;",
    "export class SessionFilesLike {",
    "  async encodeRecord(repos: Tx, id: string): Promise<string> { return this.encodeVia(repos, id + '!'); }",
    "  @Transactional",
    "  async encodeInTransaction(repos: Tx, id: string): Promise<string> { return this.encodeVia(repos, id); }",
    "  @Transactional",
    "  private async encodeVia(repos: Tx, id: string): Promise<string> { return id; }",
    "}",
    "const files = new SessionFilesLike();",
    "files.encodeRecord(tx, 'a');",
    "files.encodeRecord(tx, 'b');",
    "files.encodeInTransaction(tx, 'a');",
    "files.encodeInTransaction(tx, 'b');",
    "export class PlainSeam {",
    "  async loadInTransaction(repos: Tx, id: string): Promise<string> { return this.loadVia(repos, id); }",
    "  private async loadVia(repos: Tx, id: string): Promise<string> { return id; }",
    "}",
    "export class EnsurerSeam {",
    "  @Transactional",
    "  async loadInTransaction(repos: Tx, id: string): Promise<void> {}",
    "}",
    "export class LoneSeam {",
    "  async soloInTransaction(repos: Tx, id: string): Promise<string> { return this.soloVia(repos, id); }",
    "  private async soloVia(repos: Tx, id: string): Promise<string> { return id; }",
    "}",
    "const plainSeam = new PlainSeam();",
    "const ensurerSeam = new EnsurerSeam();",
    "plainSeam.loadInTransaction(tx, 'a');",
    "ensurerSeam.loadInTransaction(tx, 'a');",
    "new LoneSeam().soloInTransaction(tx, 'a');",
    "export class Parentish {",
    "  @Transactional",
    "  async ensureInTransaction(tx: Tx): Promise<void> {}",
    "}",
    "export class RuleEnsurerish {",
    "  @Transactional",
    "  async ensureInTransaction(tx: Tx): Promise<void> {}",
    "}",
    "const parentish = new Parentish();",
    "parentish.ensureInTransaction(tx);",
    "export class ProviderRowsRepository {",
    "  async scrubRows(alias?: string): Promise<void> {}",
    "  async drainRows(): Promise<void> {}",
    "}",
    "export class SavedRowsRepository {",
    "  async scrubRows(alias?: string): Promise<void> {}",
    "  async drainRows(): Promise<void> {}",
    "}",
    "new ProviderRowsRepository().scrubRows('a');",
    "new SavedRowsRepository().scrubRows('b');",
    "export class WholeCache {",
    "  stats(): number { return 1; }",
    "  ownSweep(): void {}",
    "}",
    "export class ChunkCache {",
    "  stats(): number { return 2; }",
    "}",
    "export class MemoPool {",
    "  stats(): number { return 3; }",
    "}",
    "new MemoPool().stats();",
    "export const Bag = { persist(): void {} };",
    "Bag.persist();",
    "Bag.persist();",
    "",
  ].join("\n");
  const findings = scan([unit("packages/demo/src/ds-seams.ts", src)]);
  // 事务接缝（D.1 第 3 条）：@Transactional 的 InTransaction 形态委托 Via 不判薄包装；
  // 事务外形态带加工实参 + 两处消费，经引用计数放行；private Via 两形态共用不判内联。
  assert.equal(findings.find((finding) => finding.symbol === "SessionFilesLike.encodeInTransaction"), undefined, "@Transactional 的 InTransaction 形态委托 Via 是拍板接缝，不判 PASS_THROUGH");
  assert.equal(verdictOf(findings, "PlainSeam.loadInTransaction"), "AMBIGUOUS", "反例：没挂装饰器的撞名 InTransaction 形态照旧 AMBIGUOUS（接缝豁免锚是装饰器，不是名字后缀）");
  assert.equal(findings.find((finding) => finding.symbol === "EnsurerSeam.loadInTransaction"), undefined, "装饰的接缝撞名落回引用计数：并集两处生产消费放行");
  assert.equal(verdictOf(findings, "LoneSeam.soloInTransaction"), "PASS_THROUGH", "反例：唯一名的无装饰薄委托照判薄包装");
  assert.equal(findings.find((finding) => finding.symbol === "Parentish.ensureInTransaction"), undefined, "D.1-3 命名的跨类撞名接缝落回引用计数：单点调用有 @Transactional 救援，不按 AMBIGUOUS 入账");
  assert.equal(findings.find((finding) => finding.symbol === "RuleEnsurerish.ensureInTransaction"), undefined);
  assert.equal(findings.find((finding) => finding.symbol === "SessionFilesLike.encodeRecord"), undefined, "两处生产消费按健康导出处理");
  assert.equal(verdictOf(findings, "SessionFilesLike.encodeVia"), undefined, "两形态共用的 private Via 两处引用不判内联");
  // 仓储撞名落回引用计数：各一处消费（按名并集 2）不报；全零引用照判 DEAD（不再被 AMBIGUOUS 挡住）。
  assert.equal(findings.find((finding) => finding.symbol === "ProviderRowsRepository.scrubRows"), undefined, "仓储成员同名多定义落回引用计数：并集两处生产消费不报");
  assert.equal(findings.find((finding) => finding.symbol === "SavedRowsRepository.scrubRows"), undefined);
  const drains = findings.filter((finding) => finding.symbol === "ProviderRowsRepository.drainRows" || finding.symbol === "SavedRowsRepository.drainRows");
  assert.deepEqual(drains.map((finding) => finding.verdict).sort(), ["DEAD", "DEAD"], "反例：全零引用的仓储撞名照判 DEAD");
  // 缓存类撞名（分词器缓存对象化拍板）：Cache 后缀类成员同名多定义不按符号入账；非 Cache 一侧照报。
  assert.equal(findings.find((finding) => finding.symbol === "WholeCache.stats"), undefined, "缓存类成员的撞名是缓存词表同形（含纯测试观测口 stats 形态），不按符号入账");
  assert.equal(findings.find((finding) => finding.symbol === "ChunkCache.stats"), undefined);
  assert.equal(verdictOf(findings, "MemoPool.stats"), "AMBIGUOUS", "反例：撞名的非 Cache 容器一侧照旧 AMBIGUOUS");
  assert.equal(verdictOf(findings, "WholeCache.ownSweep"), "DEAD", "反例：唯一名缓存成员零引用照判 DEAD");
  // 健康导出：两点消费的 exported 成员不再出「生产消费正常」行（单点与零点仍判，见 T-HY2/T-HY3）。
  assert.equal(findings.find((finding) => finding.symbol === "Bag.persist"), undefined, "两点生产消费的健康导出不按符号入账");
});

test("driver-system 拍板形态·D.1 三方法的事务外公开腿：单点引用委托 @Transactional Via 不判内联；委托无装饰同类的同款转发照判", () => {
  const src = [
    "const Transactional = (target: unknown, key: string, descriptor: PropertyDescriptor): PropertyDescriptor => descriptor;",
    "export class SessionFilesLike {",
    "  private get repos(): Tx { return null!; }",
    "  async encodeRecord(projectId: string, sessionId: string): Promise<string | null> {",
    "    return this.encodeVia(this.repos, projectId, sessionId);",
    "  }",
    "  @Transactional",
    "  private async encodeVia(repos: Tx, projectId: string, sessionId: string): Promise<string | null> {",
    "    return null;",
    "  }",
    "  async plainWrap(projectId: string): Promise<string | null> {",
    "    return this.plainVia(this.repos, projectId);",
    "  }",
    "  private async plainVia(repos: Tx, projectId: string): Promise<string | null> {",
    "    return projectId;",
    "  }",
    "}",
    "const files = new SessionFilesLike();",
    "files.encodeRecord('p', 's');",
    "files.plainWrap('p');",
    "",
  ].join("\n");
  const findings = scan([unit("packages/core/src/internal/domain/manager/message-checkpoint/list-session-files.manager.ts", src)]);
  // 正例：公开 <名>(…) 用 this.repos 取件再委托 @Transactional Via（D.1 第 3 条的三方法公开腿，
  // SessionFiles.encodeRecord 实形——单点生产引用 + 夹 this.<取件口的实参），不判内联。
  assert.equal(findings.find((finding) => finding.symbol === "SessionFilesLike.encodeRecord"), undefined, "事务外公开腿委托 @Transactional Via 是拍板三方法形态，单点引用不判内联");
  // 反例：同款夹取件口的单点转发，被委托者没挂 @Transactional 就不是拍板共用体——照判内联。
  assert.equal(verdictOf(findings, "SessionFilesLike.plainWrap"), "INLINE_CANDIDATE", "反例：委托无装饰同类成员的单点转发照判内联");
});

test("api 面装配接缝：api 树的 call 消费救 TEST_ONLY；仅测试消费仍 TEST_ONLY；new 注册位不算接缝", () => {
  const findings = scan([
    unit("packages/core/src/api/registry/binder.ts", "export function bindRegistry(target: unknown): void {}\nexport function bindTarget(): void {}\n"),
    unit("packages/core/src/api/registry/composer.ts", "import { bindRegistry, bindTarget } from './binder.js';\nbindRegistry({});\nnew bindTarget();\n"),
    unit("packages/core/test/binder.test.ts", "import { bindRegistry, bindTarget } from '../src/api/registry/binder.js';\nbindRegistry(null);\nnew bindTarget();\n"),
  ], { mode: "all" });
  assert.equal(verdictOf(findings, "bindRegistry"), "KEEP_PUBLIC", "api 树 call 消费是装配接缝（引用面口径外），不判 TEST_ONLY");
  assert.equal(verdictOf(findings, "bindTarget"), "TEST_ONLY", "new 注册位不是接缝调用，api 树 new 不救 TEST_ONLY");
});
