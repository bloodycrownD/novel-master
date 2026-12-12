/**
 * 取值属性只许取件守卫（对象装配方案 docs/Iterations/object-wiring/spec.md §约定「取值属性
 * 只许取件」（负责人中途追加）、§守卫，2026-12-12）。
 *
 * 依赖在类内部、用的时候才取：每个依赖是一个取值属性，方法体必须正好是一行取件——
 *   return CoreInternal.get("行名");
 * 里面不许 new、不许调别的函数、不许拼参数、不许多语句。本守卫扫核心包两棵生产代码树：
 * api/service 与 internal/domain/manager（对象字面量上的 get 同口径——取值属性就是取值属性）；
 * 手机端 lib 三层的同款规则归手机端守卫管，不在本文件。
 *
 * 无账本：命中即红。「取值属性只许取件」四片与守卫并行改造中，存量违规由收口修复者清偿
 * （计算逻辑搬私有方法，取值属性只留取件）。
 * 夹具用例往临时目录写源码跑同一套收集器，证明取件形态放行，计算体、new 体、多语句体、
 * 非字面量行名、非 CoreInternal 接收者、空体各被抓到。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

/** 扫描的两棵生产代码树（方案 §守卫：核心包 api/service 与 internal/domain/manager）。 */
const SCANNED_TREES = ["api/service", "internal/domain/manager"];

interface Violation {
    rel: string;
    line: number;
    name: string;
    why: string;
}

function walkTsFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walkTsFiles(full, out);
        else if (entry.name.endsWith(".ts")) out.push(full);
    }
    return out;
}

function relPosix(rootDir: string, file: string): string {
    return relative(rootDir, file).replace(/\\/g, "/");
}

/** 取件形态判定：方法体正好一条 `return CoreInternal.get("字面量行名");`。 */
function isPickupBody(getter: ts.GetAccessorDeclaration): boolean {
    if (getter.body == null) return false;
    if (getter.body.statements.length !== 1) return false;
    const only = getter.body.statements[0];
    if (!ts.isReturnStatement(only) || only.expression == null) return false;
    const call = only.expression;
    if (!ts.isCallExpression(call) || call.arguments.length !== 1) return false;
    if (!ts.isPropertyAccessExpression(call.expression) || call.expression.name.text !== "get") return false;
    if (!ts.isIdentifier(call.expression.expression) || call.expression.expression.text !== "CoreInternal") return false;
    return ts.isStringLiteralLike(call.arguments[0]);
}

/** 收集器：两棵树逐文件解析，每个不是取件形态的 get 访问器记一条违规（带原因）。 */
function collectGetterViolations(rootDir: string): { violations: Violation[] } {
    const violations: Violation[] = [];
    for (const tree of SCANNED_TREES) {
        for (const file of walkTsFiles(join(rootDir, tree))) {
            const rel = relPosix(rootDir, file);
            const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node): void => {
                // 类成员与对象字面量的 get 访问器同为一个语法种类，一并覆盖。
                if (node.kind === ts.SyntaxKind.GetAccessor) {
                    const getter = node as ts.GetAccessorDeclaration;
                    if (getter.body == null) {
                        ts.forEachChild(node, visit);
                        return;
                    }
                    if (!isPickupBody(getter)) {
                        const statements = getter.body.statements;
                        let why: string;
                        if (statements.length !== 1) why = `方法体 ${statements.length} 条语句`;
                        else if (!ts.isReturnStatement(statements[0]) || (statements[0] as ts.ReturnStatement).expression == null) why = "方法体不是 return 语句";
                        else {
                            const expr = (statements[0] as ts.ReturnStatement).expression!;
                            if (ts.isNewExpression(expr)) why = "方法体在 new";
                            else if (!ts.isCallExpression(expr)) why = "方法体不是一行 return CoreInternal.get(\"行名\")";
                            else if (!ts.isPropertyAccessExpression(expr.expression) || expr.expression.name.text !== "get") why = "方法体在调别的函数";
                            else if (!ts.isIdentifier(expr.expression.expression) || expr.expression.expression.text !== "CoreInternal") why = "接收者不是 CoreInternal";
                            else if (expr.arguments.length !== 1) why = "取件参数不是单个行名";
                            else if (!ts.isStringLiteralLike(expr.arguments[0])) why = "行名不是字符串字面量";
                            else why = "方法体不是一行 return CoreInternal.get(\"行名\")";
                        }
                        const name = getter.name.getText(sf);
                        violations.push({ rel, line: sf.getLineAndCharacterOfPosition(getter.getStart(sf)).line + 1, name, why });
                    }
                }
                ts.forEachChild(node, visit);
            };
            ts.forEachChild(sf, visit);
        }
    }
    return { violations };
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-getter-pickup-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

describe("取值属性只许取件守卫（核心包 api/service 与 internal/domain/manager）", () => {
    it("两棵树的取值属性全部是一行取件（无账本，命中即红）", () => {
        const { violations } = collectGetterViolations(SRC_ROOT);
        const report = violations.map((v) => `${v.rel}:${v.line} get ${v.name}（${v.why}）`).join("\n");
        assert.equal(
            violations.length,
            0,
            `取值属性方法体不是一行取件：\n${report}\n` +
                "——拍板「取值属性只许取件」：方法体必须正好是 return CoreInternal.get(\"行名\")，不许 new、不许调别的函数、不许拼参数；计算逻辑搬私有方法，取值属性只留取件",
        );
    });

    it("守卫有牙（夹具）：取件形态放行，计算体、new 体、调函数体、多语句体、非字面量行名、非 CoreInternal 接收者、空体被抓", () => {
        const root = fixtureRoot({
            "api/service/alpha/impl/a.service.ts": [
                "const CoreInternal = { get(name: string): unknown { return undefined; } };",
                "const Services = { get(name: string): unknown { return undefined; } };",
                "export class AService {",
                "    private rowName(): string { return \"kkv\"; }",
                "    private make(): number { return 1; }",
                "    private get conn() { return CoreInternal.get(\"conn\"); }",
                "    private get computed() { return this.conn == null ? 0 : 1; }",
                "    private get made() { return new Set<string>(); }",
                "    private get delegated() { return this.make(); }",
                "    private get two() { const v = CoreInternal.get(\"kkv\"); return v; }",
                "    private get dynamic() { return CoreInternal.get(this.rowName()); }",
                "    private get otherPort() { return Services.get(\"kkv\"); }",
                "    private get empty() {}",
                "}",
            ].join("\n"),
            "internal/domain/manager/gamma/gamma.manager.ts": [
                "const CoreInternal = { get(name: string): unknown { return undefined; } };",
                "export const GammaManager = {",
                "    get repos() { return CoreInternal.get(\"repos\"); },",
                "    get broken() { return CoreInternal.get(\"repos\") != null; },",
                "};",
            ].join("\n"),
        });
        try {
            const { violations } = collectGetterViolations(root);
            assert.deepEqual(
                violations.map((v) => `${v.rel} get ${v.name}（${v.why}）`).sort(),
                [
                    "api/service/alpha/impl/a.service.ts get computed（方法体不是一行 return CoreInternal.get(\"行名\")）",
                    "api/service/alpha/impl/a.service.ts get delegated（方法体在调别的函数）",
                    "api/service/alpha/impl/a.service.ts get dynamic（行名不是字符串字面量）",
                    "api/service/alpha/impl/a.service.ts get empty（方法体 0 条语句）",
                    "api/service/alpha/impl/a.service.ts get made（方法体在 new）",
                    "api/service/alpha/impl/a.service.ts get otherPort（接收者不是 CoreInternal）",
                    "api/service/alpha/impl/a.service.ts get two（方法体 2 条语句）",
                    "internal/domain/manager/gamma/gamma.manager.ts get broken（方法体不是一行 return CoreInternal.get(\"行名\")）",
                ],
                "取件形态（conn、repos）放行；七种非取件形态各能被抓出，对象字面量的 get 同口径",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
