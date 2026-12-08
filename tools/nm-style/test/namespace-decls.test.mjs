// T-NS1~T-NS7：namespace-decls 规则——正例（namespace / export namespace，顶层与嵌套各算一处、
// 限定名点连）、反例（declare namespace、declare global 体内、declare module "x"、遗留 module
// 关键词形态、object namespace 目标形态）、keep-namespace 豁免（内外层各带各的）、gate 基线
// 只降不升（新增拦、消失=改善）、write-baseline/parse 往返；外加 CLI e2e（write→gate 全绿 →
// 新增 exit 1 → 清理后 gate 更绿）与用法错误（--write-baseline 与 --gate 互斥、gate 无基线 exit 2）。
// git 依赖用例在包内 gitignored 的 tmp-git-test/ 下构造（子目录名带 tns- 前缀），用完即删。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { namespaceSitesOfText, namespaceGateCompare, namespaceBaselinePayload, parseNamespaceBaseline } from "../dist/rules/namespace-decls.js";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(PKG_ROOT, "bin", "nm-style.mjs");
const TMP_ROOT = path.join(PKG_ROOT, "tmp-git-test");

// ---------- 正例 fixture ----------

const PLAIN_NS = "namespace Helpers {\n  export function sort(a, b) {\n    return 0;\n  }\n}\n";
const EXPORT_NS = "export namespace Tokens {\n  export const color = \"#fff\";\n}\n";
const NESTED_NS = "namespace Outer {\n  namespace Inner {\n    export const v = 1;\n  }\n}\n";
const NS_IN_BODY = "export namespace Shell {\n  export namespace Panel {\n    export const width = 10;\n  }\n}\n";

// ---------- 反例 fixture（环境声明 / 遗留形态 / 目标形态） ----------

const DECLARE_NS = "declare namespace NodeJS {\n  interface Timeout {\n    refresh(): void;\n  }\n}\n";
const DECLARE_GLOBAL_NS = "declare global {\n  namespace ReactNavigation {\n    interface RootParamList {\n      id: string;\n    }\n  }\n}\n";
const DECLARE_MODULE = "declare module \"vendor-lib\" {\n  export function run(): void;\n}\n";
const LEGACY_MODULE = "module TEXT {\n  export const t = 1;\n}\n";
const OBJECT_NAMESPACE = "export const Tokens = {\n  color: \"#fff\",\n} as const;\n";
const COMMENT_MENTION = "// 工具函数按类别收进 object namespace（目标形态），不是关键词 namespace\nexport const Utils = { id: 1 } as const;\n";

const NS_NOTE_SNAPSHOT = "nm-style TS namespace 声明基线。";

const scan = (text) => namespaceSitesOfText("packages/core/src/sample.ts", text);

test("T-NS1 正例：namespace / export namespace 都命中，form=local/export，键=文件#限定名，头原文空白归一", () => {
  const local = scan(PLAIN_NS);
  assert.equal(local.length, 1);
  assert.equal(local[0].form, "local");
  assert.equal(local[0].name, "Helpers");
  assert.equal(local[0].key, "packages/core/src/sample.ts#Helpers");
  assert.equal(local[0].line, 1);
  const exported = scan(EXPORT_NS);
  assert.equal(exported.length, 1);
  assert.equal(exported[0].form, "export");
  assert.equal(exported[0].header, "export namespace Tokens");
});

test("T-NS2 嵌套 namespace 各算一处，限定名从外到内点连（Outer.Inner / Shell.Panel）", () => {
  const nested = scan(NESTED_NS);
  assert.deepEqual(nested.map((s) => s.name), ["Outer", "Outer.Inner"], "外层与内层各一处，限定名点连");
  assert.equal(nested[1].key, "packages/core/src/sample.ts#Outer.Inner");
  assert.equal(nested[1].line, 2);
  assert.deepEqual(scan(NS_IN_BODY).map((s) => s.name), ["Shell", "Shell.Panel"]);
});

test("T-NS3 反例：declare namespace、declare global 体内、declare module \"x\"、遗留 module 形态、object namespace（目标形态）、注释提到 namespace，一律不报", () => {
  for (const text of [DECLARE_NS, DECLARE_GLOBAL_NS, DECLARE_MODULE, LEGACY_MODULE, OBJECT_NAMESPACE, COMMENT_MENTION]) {
    assert.deepEqual(scan(text), [], `不应命中：${text.split("\n")[0]}`);
  }
});

test("T-NS4 keep-namespace 前导注释豁免：豁免哪个声明哪个消失，内外层各带各的", () => {
  // 外层带豁免：外层消失，内层不受牵连（限定名仍点连完整路径）。
  const outerExempt = "// nm-style: keep-namespace — 双端镜像对，理由写在现场\n" + NESTED_NS;
  assert.deepEqual(scan(outerExempt).map((s) => s.name), ["Outer.Inner"]);
  // 内层带豁免：只豁免内层，外层照报。
  const innerExempt = "namespace Outer {\n  // nm-style: keep-namespace — 第三方类型的运行时寄主，理由写在现场\n  namespace Inner {\n    export const v = 1;\n  }\n}\n";
  assert.deepEqual(scan(innerExempt).map((s) => s.name), ["Outer"]);
  assert.equal(scan(EXPORT_NS).length, 1, "不带豁免的照常命中");
});

test("T-NS5 gate 基线只降不升：登记全 → added=0；清理掉一条 → added=0 且 dropped=1（改善不拦）；新增未登记 → added=1（拦）", () => {
  const src = PLAIN_NS + EXPORT_NS;
  const sites = scan(src);
  assert.equal(sites.length, 2);
  const payload = namespaceBaselinePayload(sites, "note", false);
  let cmp = namespaceGateCompare(payload, sites);
  assert.equal(cmp.added.length, 0, "基线登记全，无新增");
  assert.equal(cmp.dropped.length, 0);
  // 存量只降：清理掉 export 那条 → gate 不拦，dropped 显改善。
  const afterCleanup = sites.filter((s) => s.form !== "export");
  cmp = namespaceGateCompare(payload, afterCleanup);
  assert.equal(cmp.added.length, 0, "存量减少是改善，gate 不拦");
  assert.deepEqual(cmp.dropped, [sites[1].key], "消失的键在 dropped 里");
  // 只升：当前多出基线外的站点 → 每条声明一条新增。
  const newer = namespaceSitesOfText("packages/core/src/sample.ts", src + NESTED_NS);
  cmp = namespaceGateCompare(payload, newer);
  assert.deepEqual(cmp.added.map((s) => s.name), ["Outer", "Outer.Inner"], "新加的嵌套声明各算一条新增");
  assert.equal(cmp.dropped.length, 0);
});

test("T-NS6 write-baseline payload 与 parse 往返：键/form/line 全保留；解析容错（sites 缺失按空表）", () => {
  const sites = scan(PLAIN_NS + NESTED_NS);
  const payload = namespaceBaselinePayload(sites, NS_NOTE_SNAPSHOT, true);
  const parsed = parseNamespaceBaseline(JSON.stringify(payload));
  assert.deepEqual(Object.keys(parsed.sites).sort(), sites.map((s) => s.key).sort());
  for (const site of sites) {
    assert.equal(parsed.sites[site.key].form, site.form);
    assert.equal(parsed.sites[site.key].line, site.line);
  }
  assert.equal(parsed.includeTests, true);
  assert.deepEqual(Object.keys(parseNamespaceBaseline("{}").sites), [], "sites 缺失按空表");
});

// ---------- CLI e2e ----------

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function makeNamespaceRepo(name, files) {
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

function runNamespaceCli(args, cwd) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8" });
}

const REPO_CLEAN = "export function run(): number { return 1; }\n";
const REPO_NS = "export namespace Legacy {\n  export const v = 1;\n}\n";
const REPO_SRC = {
  "packages/core/src/clean.ts": REPO_CLEAN,
  "packages/core/src/legacy.ts": REPO_NS,
  "packages/core/test/skip.test.ts": "namespace TestOnly {}\n",
  "apps/desktop/dist/skip.ts": "namespace DistOnly {}\n",
};

test("T-NS7 CLI：write-baseline → gate 全绿；新增未登记 namespace → exit 1；清理存量 → gate 更绿显改善；用法错误 exit 2", () => {
  const repo = makeNamespaceRepo("tns-gate", REPO_SRC);
  const write = runNamespaceCli(["namespace", "--write-baseline"], repo);
  assert.equal(write.status, 0, write.stderr);
  const baselinePath = path.join(repo, "scripts", "namespace-baseline.json");
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  const keys = Object.keys(baseline.sites);
  assert.equal(keys.length, 1, "只收 packages+apps+tools 的 src 面（dist 与 test 排除）");
  assert.equal(keys[0], "packages/core/src/legacy.ts#Legacy");
  let gate = runNamespaceCli(["namespace", "--gate"], repo);
  assert.equal(gate.status, 0, gate.stdout + gate.stderr);
  assert.ok(gate.stdout.includes("PASS"));
  // 新增一个未登记 namespace → exit 1，报出位置。
  fs.writeFileSync(path.join(repo, "packages/core/src/new.ts"), "namespace Newer {\n  export const v = 2;\n}\n");
  gate = runNamespaceCli(["namespace", "--gate"], repo);
  assert.equal(gate.status, 1);
  assert.ok(gate.stdout.includes("packages/core/src/new.ts"), "报出未登记站点位置");
  // 清理存量（legacy.ts 的 namespace 收编成 object namespace，new.ts 一并移除）→ gate 更绿，dropped 显改善。
  fs.writeFileSync(path.join(repo, "packages/core/src/legacy.ts"), "export const Legacy = {\n  v: 1,\n} as const;\n");
  fs.rmSync(path.join(repo, "packages/core/src/new.ts"));
  gate = runNamespaceCli(["namespace", "--gate"], repo);
  assert.equal(gate.status, 0, gate.stdout + gate.stderr);
  assert.ok(gate.stdout.includes("基线消失=1"), "消失的键显数为改善");
  // 默认盘点不阻断；用法错误各归各位。
  assert.equal(runNamespaceCli(["namespace"], repo).status, 0, "默认全量表只出报告");
  assert.equal(runNamespaceCli(["namespace", "--write-baseline", "--gate"], repo).status, 2, "--write-baseline 与 --gate 互斥");
  const fresh = makeNamespaceRepo("tns-fresh", REPO_SRC);
  assert.equal(runNamespaceCli(["namespace", "--gate"], fresh).status, 2, "gate 无基线 exit 2");
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fresh, { recursive: true, force: true });
});
