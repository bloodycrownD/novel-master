// T-BW1~T-BW10：branch-weight 规则——guard 正例、ternary 正例、目标形态与带 else 的负例、
// 行数口径、keep-branch 豁免、键的稳定性、基线比对与解析、从磁盘读取同样生效。
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { branchBaselinePayload, branchGateCompare, branchSitesOfText, parseBranchBaseline, scanBranchWeight } from "../dist/rules/branch-weight.js";

const GUARD = [
    "async function rename(id: string, name: string) {",
    "    const trimmed = name.trim();",
    "    if (trimmed.length === 0) {",
    '        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));',
    "    }",
    "    const existing = await this.getById(id);",
    "    const updatedAtMs = Date.now();",
    '    const updated = await this.repo.update(id, { name: trimmed, updatedAtMs });',
    "    return updated ? Result.ok(existing) : Result.err(notFound(id));",
    "}",
    "",
].join("\n");
const TARGET_FORM = [
    "async function rename(id: string, name: string) {",
    "    const trimmed = name.trim();",
    "    if (trimmed.length !== 0) {",
    "        const existing = await this.getById(id);",
    "        const updatedAtMs = Date.now();",
    '        const updated = await this.repo.update(id, { name: trimmed, updatedAtMs });',
    "        return updated ? Result.ok(existing) : Result.err(notFound(id));",
    "    }",
    '    return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));',
    "}",
    "",
].join("\n");
const TERNARY = "function get(id: string) {\n    const row = find(id);\n    if (row != null) {\n        return Result.ok(row);\n    }\n    return Result.err(notFound(id));\n}\n";
const WITH_ELSE = "function get(id: string) {\n    const row = find(id);\n    if (row != null) {\n        return Result.ok(row);\n    } else {\n        return Result.err(notFound(id));\n    }\n}\n";
const LONG_REST_RETURN = "function view(props: Props) {\n    if (!props.visible) {\n        return null;\n    }\n    return (\n        <Dialog>\n            <Title text={props.title} />\n            <Body />\n        </Dialog>\n    );\n}\n";
const NOT_A_BRANCH_AFTER = "function add(id: string) {\n    if (this.busy.has(id)) {\n        return Result.err(new AppError(\"BUSY\"));\n    }\n    this.busy.add(id);\n}\n";
const BODY_NOT_TERMINAL_ONLY = "function run() {\n    if (ready) {\n        log();\n        return go();\n    }\n    return skip();\n}\n";
const THROW_GUARD = "function load(raw: string | null) {\n    if (raw == null) throw new AppError(\"EMPTY\");\n    const parsed = JSON.parse(raw);\n    const checked = check(parsed);\n    return save(checked);\n}\n";
const DISPATCH = "function run(command: string) {\n    if (command === \"a\") return runA();\n    if (command === \"b\") return runB();\n    return usage();\n}\n";
const EXEMPT = TERNARY.replace("    if (row != null) {", "    // nm-style: keep-branch — 这里的理由写在现场\n    if (row != null) {");
const LOOP_BODY = "function first(items: string[]) {\n    for (const item of items) {\n        if (item === \"\") {\n            continue;\n        }\n        if (item.startsWith(\"x\")) {\n            return item;\n        }\n    }\n    return \"\";\n}\n";

const scan = (text) => branchSitesOfText("packages/core/src/sample.tsx", text);

test("T-BW1 守卫倒挂（短的 return 占着 if、后面更长）→ guard", () => {
    const findings = scan(GUARD);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].form, "guard");
    assert.equal(findings[0].line, 3);
    assert.equal(findings[0].bodyLines, 1);
    assert.equal(findings[0].restLines, 4);
    assert.equal(findings[0].key, "packages/core/src/sample.tsx#trimmed.length === 0");
});

test("T-BW2 目标形态（长的主体进肯定条件的 if、短的返回放最后）不报", () => {
    assert.equal(scan(TARGET_FORM).length, 0);
});

test("T-BW3 两边都只有一条短 return → ternary", () => {
    const findings = scan(TERNARY);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].form, "ternary");
});

test("T-BW4 带 else 的不收；其后不是分支（最后一条不是 return / throw）不收；if 体里不全是 return / throw 的不收", () => {
    assert.equal(scan(WITH_ELSE).length, 0);
    assert.equal(scan(NOT_A_BRANCH_AFTER).length, 0);
    assert.equal(scan(BODY_NOT_TERMINAL_ONLY).length, 0);
});

test("T-BW5 折行的长 return 不算短：不报 ternary，按长短比报 guard", () => {
    const findings = scan(LONG_REST_RETURN);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].form, "guard");
    assert.equal(findings[0].restLines, 6);
});

test("T-BW6 throw 结尾的守卫同样算（不带花括号的单语句 if 体也算）；循环体里的 continue / break 不算 if 体", () => {
    assert.equal(scan(THROW_GUARD)[0]?.form, "guard");
    assert.equal(scan(LOOP_BODY).length, 0);
});

test("T-BW11 多路分派（一个单分支 if 后面紧跟另一个）不算两条分支，不报", () => {
    assert.equal(scan(DISPATCH).length, 0);
});

test("T-BW12 只是原样交还上一步错误的判断可以提前返回：guard 与 ternary 都不收；带自己逻辑的失败分支照收", () => {
    const passThrough = "async function set(id: string) {\n    const found = await this.get(id);\n    if (!found.ok) {\n        return Result.err(found.error);\n    }\n    const updated = await this.repo.update(id, { value: found.value });\n    await this.cache.clear(id);\n    return Result.ok(found.value);\n}\n";
    assert.equal(scan(passThrough).length, 0);
    const bare = passThrough.replace("    if (!found.ok) {\n        return Result.err(found.error);\n    }\n", "    if (!found.ok) return Result.err(found.error);\n");
    assert.equal(scan(bare).length, 0);
    const sameValue = passThrough.replace("return Result.err(found.error);", "return found;");
    assert.equal(scan(sameValue).length, 0);
    // 事务回调里的同款：分支用 new Failed(x.error)
    const outcomeForm = passThrough.replace("return Result.err(found.error);", "return new Failed(found.error);");
    assert.equal(scan(outcomeForm).length, 0);
    const outcomeOwnError = passThrough.replace("return Result.err(found.error);", 'return new Failed(new AppError("MISSING"));');
    assert.equal(scan(outcomeOwnError)[0]?.form, "guard");
    const bothShort = "function get(id: string) {\n    const row = load(id);\n    if (!row.ok) {\n        return row;\n    }\n    return Result.ok(row.value);\n}\n";
    assert.equal(scan(bothShort).length, 0);
    // 失败分支里造了新的错、或条件不是「没成功」：仍是普通分支，照收
    const ownError = passThrough.replace("return Result.err(found.error);", 'return Result.err(new AppError("MISSING"));');
    assert.equal(scan(ownError)[0]?.form, "guard");
    const notOk = passThrough.replace("if (!found.ok) {", "if (found.value == null) {");
    assert.notEqual(scan(notOk).length, 0);
});

test("T-BW7 keep-branch 前导注释豁免", () => {
    assert.equal(scan(EXEMPT).length, 0);
});

test("T-BW8 键 = 文件 + 条件原文（空白归一），条件跨行也稳定", () => {
    const wrapped = "function get(a: string, b: string) {\n    if (\n        a.length > 0 &&\n        b.length > 0\n    ) {\n        return a;\n    }\n    return b;\n}\n";
    const key = scan(wrapped)[0].key;
    assert.equal(key, "packages/core/src/sample.tsx#a.length > 0 && b.length > 0");
});

test("T-BW9 基线：没登记的键是新增、登记后消失的键是 dropped；payload 与解析往返一致", () => {
    const sites = scan(GUARD);
    const baseline = branchBaselinePayload([], "note", false);
    const cmp = branchGateCompare(baseline, sites);
    assert.equal(cmp.added.length, 1);
    const written = branchBaselinePayload(sites, "note", false);
    const parsed = parseBranchBaseline(JSON.stringify(written));
    assert.equal(parsed.sites[sites[0].key]?.form, "guard");
    assert.equal(parsed.sites[sites[0].key]?.line, 3);
    assert.deepEqual(branchGateCompare(parsed, sites).added, []);
    assert.deepEqual(branchGateCompare(parsed, []).dropped, [sites[0].key]);
    assert.deepEqual(parseBranchBaseline("{}").sites, {});
});

test("T-BW10 从磁盘读取的内容与内存构造判定一致；全仓扫描函数可用", () => {
    // scanBranchWeight 按仓根相对路径读文件，依赖被扫仓的目录结构；这里验证磁盘内容走同一判定
    const dir = mkdtempSync(path.join(os.tmpdir(), "nm-style-bw-"));
    const file = path.join(dir, "from-disk.ts");
    writeFileSync(file, GUARD);
    assert.equal(branchSitesOfText(file, readFileSync(file, "utf8"))[0]?.form, "guard");
    assert.equal(typeof scanBranchWeight, "function");
});

// T-BW13~T-BW16：长三元（负责人 2026-12-16 定：长三元改成 if）。
const LONG_ARM = "Result.ok({kind, enabled: rule.enabled, sortField: rule.sortField, sortOrder: rule.sortOrder, headCount: rule.headCount, tailCount: rule.tailCount, fillPolicy: rule.fillPolicy, other: rule.other})";
const LONG_ONE_LINE = `function f(rule: unknown): unknown {\n    return rule.kind === "directory" ? ${LONG_ARM} : {kind: "file", other: rule.other, inclusionMode: "auto", more: 1, tail: 2};\n}\n`;
const LONG_WRAPPED = `function f(rule: unknown): unknown {\n    return rule.kind === "directory"\n        ? Result.ok(rule)\n        : Result.err(rule);\n}\n`;
const SHORT_TERNARY = `function f(flag: boolean): number {\n    return flag ? 1 : 2;\n}\n`;
const LONG_INIT = `function f(rule: unknown): unknown {\n    const text = rule.kind === "directory" ? JSON.stringify({enabled: rule.enabled, sort: {field: rule.sortField, order: rule.sortOrder}, take: {head: rule.headCount, tail: rule.tailCount}}) : JSON.stringify({inclusion: rule.inclusionMode, other: rule.other, third: rule.third});\n    return text;\n}\n`;
const WIDE_PAIR = `function f(a: string, b: string): string {\n    if (a === "x") {\n        return b + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";\n    }\n    return b + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";\n}\n`;

test("T-BW13 单行超过 160 列的 return 三元 → long-ternary", () => {
    const findings = scan(LONG_ONE_LINE);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].form, "long-ternary");
    assert.equal(findings[0].bodyLines, 1);
    assert.equal(findings[0].key.includes("#ternary#"), true);
});

test("T-BW14 折成多行的三元 → long-ternary；变量初始化里的长三元同样收", () => {
    assert.equal(scan(LONG_WRAPPED)[0]?.form, "long-ternary");
    assert.equal(scan(LONG_WRAPPED)[0]?.bodyLines, 3);
    assert.equal(scan(LONG_INIT).map((s) => s.form).join(","), "long-ternary");
});

test("T-BW15 短三元不收；带 keep-branch 注释的长三元不收", () => {
    assert.equal(scan(SHORT_TERNARY).length, 0);
    assert.equal(scan(LONG_ONE_LINE.replace("    return rule.kind", "    // nm-style: keep-branch — 测试豁免\n    return rule.kind")).length, 0);
});

test("T-BW16 两边各一条 return 但拼成三元会超宽：不报 ternary（写出来就是长三元）", () => {
    assert.equal(scan(WIDE_PAIR).length, 0);
});
