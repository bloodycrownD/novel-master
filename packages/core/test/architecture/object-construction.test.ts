/**
 * 对象构造守卫（对象装配方案 docs/Iterations/object-wiring/spec.md §守卫，2026-12-12）。
 *
 * 方案目标「登记表是唯一出口」：服务、管理器都进登记表，模块级单例、工厂函数、
 * 换名转发全部取消（红线「不许模块级导出实例、不许工厂函数造对象、不许换名转发」）。
 * 本守卫扫 api/service、api/common、internal/domain/manager 三棵生产代码树，三种写法
 * 命中即红：
 * ① 模块级 `export const X(: 类型)? = new ...`——实例从模块顶上导出。对象字面量命名
 *    空间（`export const NS = { ... } as const`）是合法形态，不在命中面；
 * ② 值引用的换名转发 `export { a as b }`（含 `export { a as b } from ...` 再导出形态）。
 *    带 type 标记的类型转发（`export type { a as b }`、`export { type a as b }`）与
 *    本地 interface/type alias 的改名义不是值引用，放行；同名再导出（barrel 常态）
 *    不是换名，放行；
 * ③ `export function createXxx`——工厂函数造对象。
 *
 * 无账本：三种写法没有存量豁免，命中即红，由收口修复者按方案清偿。
 * 夹具用例往临时目录写源码跑同一套收集器，证明三种写法各能被抓到、合法形态不误报。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

/** 扫描的三棵生产代码树（方案 §守卫：api/service、api/common、internal/domain/manager）。 */
const SCANNED_TREES = ["api/service", "api/common", "internal/domain/manager"];

type ConstructionKind = "模块级实例导出" | "换名转发" | "create 工厂";

interface Violation {
    rel: string;
    line: number;
    kind: ConstructionKind;
    name: string;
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

function hasExportModifier(node: ts.Node): boolean {
    return ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
}

/** 文件内只当类型用的名字（本地 interface / type alias、import type 引入）：改名义不是值引用。 */
function collectLocalTypeOnlyNames(sf: ts.SourceFile): Set<string> {
    const names = new Set<string>();
    const visit = (node: ts.Node): void => {
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) names.add(node.name.text);
        if (ts.isImportClause(node) && node.isTypeOnly && node.namedBindings != null && ts.isNamedImports(node.namedBindings)) {
            for (const el of node.namedBindings.elements) names.add(el.name.text);
        }
        if (ts.isImportSpecifier(node) && node.isTypeOnly) names.add(node.name.text);
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return names;
}

/** 收集器：三棵树逐文件解析，三种构造写法各记一条违规（解析不查类型，夹具无需可编译）。 */
function collectConstructionViolations(rootDir: string): { violations: Violation[] } {
    const violations: Violation[] = [];
    for (const tree of SCANNED_TREES) {
        for (const file of walkTsFiles(join(rootDir, tree))) {
            const rel = relPosix(rootDir, file);
            const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const typeOnlyNames = collectLocalTypeOnlyNames(sf);
            const lineOf = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            const visit = (node: ts.Node): void => {
                // ① 模块级实例导出：export const/let/var X(: T)? = new ...
                if (ts.isVariableStatement(node) && hasExportModifier(node)) {
                    for (const d of node.declarationList.declarations) {
                        if (ts.isIdentifier(d.name) && d.initializer != null && ts.isNewExpression(d.initializer)) {
                            violations.push({ rel, line: lineOf(node), kind: "模块级实例导出", name: `${d.name.text} = new ${d.initializer.expression.getText(sf)}` });
                        }
                    }
                }
                // ② 值引用换名转发：export { a as b }（含 from 再导出；type 标记与本地类型名义放行）
                if (ts.isExportDeclaration(node) && node.exportClause != null && ts.isNamedExports(node.exportClause)) {
                    for (const el of node.exportClause.elements) {
                        if (node.isTypeOnly || el.isTypeOnly || el.propertyName == null) continue;
                        if (typeOnlyNames.has(el.propertyName.text)) continue;
                        violations.push({ rel, line: lineOf(node), kind: "换名转发", name: `${el.propertyName.text} as ${el.name.text}` });
                    }
                }
                // ③ 工厂函数：export function createXxx
                if (ts.isFunctionDeclaration(node) && hasExportModifier(node) && node.name != null && /^create/.test(node.name.text)) {
                    violations.push({ rel, line: lineOf(node), kind: "create 工厂", name: node.name.text });
                }
                ts.forEachChild(node, visit);
            };
            ts.forEachChild(sf, visit);
        }
    }
    return { violations };
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-object-construction-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

describe("对象构造守卫（登记表是唯一出口）", () => {
    it("三棵树三种构造写法零命中（无账本，命中即红）", () => {
        const { violations } = collectConstructionViolations(SRC_ROOT);
        const report = violations.map((v) => `${v.rel}:${v.line} ${v.kind}：${v.name}`).join("\n");
        assert.equal(
            violations.length,
            0,
            `api/service、api/common、internal/domain/manager 出现对象构造违规：\n${report}\n` +
                "——按对象装配方案取消：实例进登记表行（core-rows 行体 new）、对象字面量收 namespace、createXxx 工厂换类或登记行、类型转发补 type 标记",
        );
    });

    it("守卫有牙（夹具）：三种写法各被抓到，命名空间对象、类型转发、同名再导出与普通导出放行", () => {
        const root = fixtureRoot({
            // ① 模块级实例导出被抓；同文件的命名空间对象、非 create 前缀函数与类导出放行
            "api/service/beta/impl/legacy.service.ts": [
                "export class Thing {}",
                "export const legacyThing: Thing = new Thing();",
                "export const LegacyNs = { pick(): number { return 1; } } as const;",
                "export function makeThing(): Thing { return new Thing(); }",
                "export class OtherThing {}",
            ].join("\n"),
            // ② 值引用换名转发被抓；type 标记的类型改名义放行
            "api/common/alpha/rename-forward.ts": [
                "export const svc = { run(): void {} };",
                "export type Shape = { a: number };",
                "export { svc as svcAlias };",
                "export { type Shape as ShapeAlias };",
                "export { Shape as ShapeAliasBare };",
                "import type { Shape as ImportedShape } from \"./rename-forward.js\";",
                "export { type ImportedShape as ReexportedShape };",
            ].join("\n"),
            // ② 的 from 再导出形态同口径被抓
            "api/common/alpha/reexport.ts": "export { svc as reexported } from \"./rename-forward.js\";\n",
            // ③ create 工厂被抓；普通函数与管理器类导出放行
            "internal/domain/manager/gamma/gamma.manager.ts": [
                "export interface Widget { tick(): void }",
                "export function createWidget(): Widget { return { tick() {} }; }",
                "export function widget(): void {}",
                "export class GammaManager {}",
            ].join("\n"),
        });
        try {
            const { violations } = collectConstructionViolations(root);
            assert.deepEqual(
                violations.map((v) => `${v.rel} ${v.kind}:${v.name}`).sort(),
                [
                    "api/common/alpha/reexport.ts 换名转发:svc as reexported",
                    "api/common/alpha/rename-forward.ts 换名转发:svc as svcAlias",
                    "api/service/beta/impl/legacy.service.ts 模块级实例导出:legacyThing = new Thing",
                    "internal/domain/manager/gamma/gamma.manager.ts create 工厂:createWidget",
                ],
                "三种构造写法各能被抓到，合法形态（命名空间对象、类型转发、非 create 函数、类导出）一个不误报",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
