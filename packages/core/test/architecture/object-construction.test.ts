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
 * ③ create 开头的导出函数按**引用面**判定，不按名字判定（守卫要抓的是「用工厂函数
 *    装配带依赖的对象」，不是 create 这个前缀）：函数体（含它调到的同文件私有辅助）
 *    里出现下列任一引用才算工厂造对象——new 了非纯数据类、调取件口
 *    （CoreContainer.get / CoreServices.get）、引用 internal 下的运行时值、引用登记表
 *    行表；只收数据参数并返回闭包的纯函数（createTranslator 形状）不是对象构造，放行。
 *
 * 无账本：三种写法没有存量豁免，命中即红，由收口修复者按方案清偿。
 * 夹具用例往临时目录写源码跑同一套收集器证明三种写法各能被抓到、合法形态不误报。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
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

/** 纯数据 new 豁免名单：实例是纯数据容器的内置类，new 它们不是「装配带依赖的对象」。 */
const PURE_DATA_NEW = new Set(["Map", "Set", "WeakMap", "WeakSet", "Date", "RegExp", "Array", "Promise", "Error", "URL", "URLSearchParams"]);

/** 说明符是否指向 internal 树：别名形直判前缀；相对形解析后落在 <src>/internal 下即中（G-A ② 同款双形口径）。 */
function specifierPointsIntoInternal(specifier: string, fileDir: string, srcRoot: string): boolean {
    if (specifier.startsWith("@/internal")) return true;
    if (!specifier.startsWith(".")) return false;
    const rel = relative(srcRoot, resolve(fileDir, specifier));
    return !rel.startsWith("..") && rel.split(/[\\/]/)[0] === "internal";
}

/** create 工厂③的判定材料：同文件函数表（可达私有辅助）与「internal 运行时值 / 登记表行表」的值绑定名。 */
interface FactoryScanScope {
    sameFileFns: Map<string, ts.FunctionDeclaration>;
    internalValueNames: Set<string>;
    rowTableNames: Set<string>;
}

function buildFactoryScanScope(sf: ts.SourceFile, fileDir: string, srcRoot: string): FactoryScanScope {
    const sameFileFns = new Map<string, ts.FunctionDeclaration>();
    const internalValueNames = new Set<string>();
    const rowTableNames = new Set<string>();
    const visit = (node: ts.Node): void => {
        if (ts.isFunctionDeclaration(node) && node.name != null && node.body != null) {
            sameFileFns.set(node.name.text, node);
        }
        if (ts.isImportDeclaration(node) && node.importClause != null && !node.importClause.isTypeOnly) {
            const specifier = (node.moduleSpecifier as ts.StringLiteral).text;
            const intoInternal = specifierPointsIntoInternal(specifier, fileDir, srcRoot);
            const intoRowTable = !intoInternal && specifier.includes("core-rows");
            if (intoInternal || intoRowTable) {
                const target = intoInternal ? internalValueNames : rowTableNames;
                if (node.importClause.name != null) target.add(node.importClause.name.text);
                const named = node.importClause.namedBindings;
                if (named != null && ts.isNamedImports(named)) {
                    for (const el of named.elements) {
                        if (el.isTypeOnly) continue;
                        target.add(el.name.text);
                    }
                }
                if (named != null && ts.isNamespaceImport(named)) target.add(named.name.text);
            }
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { sameFileFns, internalValueNames, rowTableNames };
}

/**
 * create 工厂③的引用面判定：函数体与其可达的同文件私有辅助里出现「装配对象」引用即红——
 * ① new 非纯数据类（PURE_DATA_NEW 内置纯数据容器放行）；② 调取件口 CoreContainer.get /
 * CoreServices.get；③ 引用 internal 下的运行时值绑定；④ 引用登记表行表绑定。
 * 返回判红引用的描述（null = 纯函数放行：只收数据参数、返回闭包，createTranslator 形状）。
 */
function scanCreateFactoryBody(fn: ts.FunctionDeclaration, sf: ts.SourceFile, scope: FactoryScanScope): string | null {
    if (fn.body == null || fn.name == null) return null;
    const visited = new Set<string>([fn.name.text]);
    let finding: string | null = null;
    const walk = (node: ts.Node): void => {
        if (finding != null) return;
        // ② 调取件口
        if (ts.isCallExpression(node) && /^(CoreContainer|CoreServices)\.get$/.test(node.expression.getText(sf))) {
            finding = `取件口调用 ${node.expression.getText(sf)}`;
            return;
        }
        // ① new 非纯数据类（属性访问形 new ns.Widget 一律算非纯数据）
        if (ts.isNewExpression(node)) {
            const calleeText = node.expression.getText(sf);
            const isPureData = ts.isIdentifier(node.expression) && PURE_DATA_NEW.has(node.expression.text);
            if (!isPureData) {
                finding = `new ${calleeText}`;
                return;
            }
        }
        // ③④ internal 运行时值 / 登记表行表引用
        if (ts.isIdentifier(node)) {
            if (scope.internalValueNames.has(node.text)) {
                finding = `internal 运行时值 ${node.text}`;
                return;
            }
            if (scope.rowTableNames.has(node.text)) {
                finding = `登记表行表 ${node.text}`;
                return;
            }
        }
        // 可达的同文件私有辅助：一并计入引用面（判定按「实际引用了什么」）
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
            const helper = scope.sameFileFns.get(node.expression.text);
            if (helper != null && !visited.has(node.expression.text)) {
                visited.add(node.expression.text);
                if (helper.body != null) helper.body.forEachChild(walk);
            }
        }
        ts.forEachChild(node, walk);
    };
    fn.body.forEachChild(walk);
    return finding;
}

/** 收集器：三棵树逐文件解析，三种构造写法各记一条违规（解析不查类型，夹具无需可编译）。 */
function collectConstructionViolations(rootDir: string): { violations: Violation[] } {
    const violations: Violation[] = [];
    for (const tree of SCANNED_TREES) {
        for (const file of walkTsFiles(join(rootDir, tree))) {
            const rel = relPosix(rootDir, file);
            const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const typeOnlyNames = collectLocalTypeOnlyNames(sf);
            const factoryScope = buildFactoryScanScope(sf, dirname(file), SRC_ROOT);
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
                // ③ create 工厂按引用面判定：体引用 new 非纯数据类 / 取件口 / internal 运行时值 /
                //    登记表行表才红；纯数据闭包工厂（createTranslator 形状）不属对象构造，放行。
                if (ts.isFunctionDeclaration(node) && hasExportModifier(node) && node.name != null && /^create/.test(node.name.text)) {
                    const finding = scanCreateFactoryBody(node, sf, factoryScope);
                    if (finding != null) {
                        violations.push({ rel, line: lineOf(node), kind: "create 工厂", name: `${node.name.text}：${finding}` });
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
                "——按对象装配方案取消：实例进登记表行（core-rows 行体 new）、对象字面量收 namespace、类型转发补 type 标记；" +
                "create 开头的导出工厂按引用面判定（体引用 new 非纯数据类 / 取件口 / internal 运行时值 / 登记表行表才红）——" +
                "只收数据参数并返回闭包的纯函数不是对象构造，放行",
        );
        // create 工厂③按引用面判定的既判案例：i18n 的 createTranslator 是纯数据闭包工厂
        // （只收 catalog 数据参数、不 new 带依赖类、不取任何行），必须放行。
        assert.ok(
            !violations.some((v) => v.name.startsWith("createTranslator")),
            "createTranslator（纯数据闭包工厂）不属对象构造，必须放行",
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
            // ③ create 工厂按引用面判定：牙 a（new 带依赖类）与牙 b（取件口调用）被抓；
            //    牙 c（只收数据参数返回闭包）与非 create 函数、类导出放行。
            "internal/domain/manager/gamma/gamma.manager.ts": [
                "import { CoreContainer } from \"@/api/registry/core-container.js\";",
                "export interface Widget { tick(): void }",
                "class WidgetImpl implements Widget { constructor(private readonly svc: GammaService) {} tick(): void {} }",
                // 牙 a：体里 new 带依赖参数的类——工厂造对象，红。
                "export function createWidget(svc: GammaService): Widget { return new WidgetImpl(svc); }",
                // 牙 b：体里调取件口——装配从登记表取件，红。
                "export function createGammaRepo() { return CoreContainer.get(\"gammaRepo\"); }",
                // 牙 c：只收数据参数并返回闭包（createTranslator 形状）——纯函数，绿。
                "export function createGreeter(prefix: string) { return (name: string) => prefix + \" \" + name; }",
                // 纯数据 new 豁免：create* 体里只 new 内置纯数据容器也放行。
                "export function createBucket() { const seen = new Map<string, number>(); return () => seen.size; }",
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
                    "internal/domain/manager/gamma/gamma.manager.ts create 工厂:createGammaRepo：取件口调用 CoreContainer.get",
                    "internal/domain/manager/gamma/gamma.manager.ts create 工厂:createWidget：new WidgetImpl",
                ],
                "三种构造写法各能被抓到（create 工厂按引用面：new 带依赖类与取件口都红），合法形态（纯闭包工厂、纯数据 new、命名空间对象、类型转发、非 create 函数、类导出）一个不误报",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
