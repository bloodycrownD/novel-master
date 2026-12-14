/**
 * 取值属性只许取件守卫（对象装配方案 docs/Iterations/object-wiring/spec.md §约定「取值属性
 * 只许取件」（负责人中途追加）、§守卫，2026-12-12）。
 *
 * 依赖在类内部、用的时候才取：每个依赖是一个取值属性，方法体必须正好是一行取件——
 *   return CoreContainer.get("行名");
 * 或（仅 ManagerBase 子类）return this.container.get("行名");
 * 里面不许 new、不许调别的函数、不许拼参数、不许多语句。本守卫扫核心包两棵生产代码树：
 * api/service 与 internal/domain/manager（对象字面量上的 get 同口径——取值属性就是取值属性）；
 * 手机端 lib 三层的同款规则归手机端守卫管，不在本文件。
 *
 * 无账本：命中即红。「取值属性只许取件」四片与守卫并行改造中，存量违规由收口修复者清偿
 * （计算逻辑搬私有方法，取值属性只留取件）。
 * 夹具用例往临时目录写源码跑同一套收集器，证明取件形态放行，计算体、new 体、多语句体、
 * 非字面量行名、非 CoreContainer 接收者、空体各被抓到。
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

/** 取件形态判定：返回 null 即取件，否则给违规原因。合法形态（driver-system 一轮扩两种）：
 * ① `CoreContainer.get("行名")`（原形态）；② 驱动登记表零参直取 `Registry.get()` / `Registry.resolve()`
 * （A.1/A.6：驱动登记表是导出常量，不进服务登记表，取件经登记表常量）；③ 网络传输未登记时的
 * 全局 fetch 兜底定式 `Registry.get()?.fetch ?? globalThis.fetch`（A.1 拍板：没登记用运行环境
 * 自带的全局 fetch，兜底写在取件里、不做任何计算）；④ `this.container.get("行名")`，只许出现在
 * 继承 ManagerBase 的类里（事务范围容器一轮：基类的 container 默认是核心容器，事务内实例换成
 * 事务范围容器——同样是取件，取件口跟着实例走）。 */
const DRIVER_REGISTRY_NAMES = new Set(["TransportRegistry", "ObjectStorageRegistry", "TokenizerRegistry", "TdbcRegistry", "SkspRegistry"]);

/** 管理器基类名：它的子类可以用 this.container 取件（见形态④）。 */
const MANAGER_BASE_NAME = "ManagerBase";

/** 取件口是不是 `this.container`（形态④的接收者；是否出自 ManagerBase 子类由调用方另判）。 */
function isThisContainer(recv: ts.Expression): boolean {
    return ts.isPropertyAccessExpression(recv) && recv.expression.kind === ts.SyntaxKind.ThisKeyword && recv.name.text === "container";
}

/** 所在类是否继承 ManagerBase（沿父节点找到最近的类声明，看 extends / implements 列表里有没有它）。 */
function inManagerBaseSubclass(node: ts.Node): boolean {
    for (let cur: ts.Node | undefined = node.parent; cur != null; cur = cur.parent) {
        if (!ts.isClassDeclaration(cur)) continue;
        return (cur.heritageClauses ?? []).some((clause) => clause.types.some((type) => ts.isIdentifier(type.expression) && type.expression.text === MANAGER_BASE_NAME));
    }
    return false;
}

function pickupWhy(expr: ts.Expression, inSubclass: boolean): string | null {
    if (ts.isCallExpression(expr)) {
        if (!ts.isPropertyAccessExpression(expr.expression)) return "方法体在调别的函数";
        const recv = expr.expression.expression;
        const method = expr.expression.name.text;
        if (ts.isIdentifier(recv) && DRIVER_REGISTRY_NAMES.has(recv.text)) {
            if (method !== "get" && method !== "resolve") return "方法体在调别的函数";
            if (expr.arguments.length !== 0) return "登记表取件不许拼参数";
            return null;
        }
        if (method !== "get") return "方法体在调别的函数";
        if (isThisContainer(recv)) {
            if (!inSubclass) return "this.container 取件只许出现在继承 ManagerBase 的类里";
        } else if (!ts.isIdentifier(recv) || recv.text !== "CoreContainer") return "接收者不是 CoreContainer";
        if (expr.arguments.length !== 1) return "取件参数不是单个行名";
        if (!ts.isStringLiteralLike(expr.arguments[0])) return "行名不是字符串字面量";
        return null;
    }
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
        const { left, right } = expr;
        const leftOk = ts.isPropertyAccessExpression(left)
            && ts.isCallExpression(left.expression)
            && ts.isPropertyAccessExpression(left.expression.expression)
            && left.expression.expression.name.text === "get"
            && ts.isIdentifier(left.expression.expression.expression)
            && DRIVER_REGISTRY_NAMES.has(left.expression.expression.expression.text)
            && left.expression.arguments.length === 0
            && left.name.text === "fetch";
        const rightOk = ts.isPropertyAccessExpression(right)
            && ts.isIdentifier(right.expression)
            && right.expression.text === "globalThis"
            && right.name.text === "fetch";
        if (leftOk && rightOk) return null;
        return "方法体不是登记表取件加全局 fetch 兜底的定式";
    }
    return "方法体不是一行 return CoreContainer.get(\"行名\")";
}

function isPickupBody(getter: ts.GetAccessorDeclaration): boolean {
    if (getter.body == null) return false;
    if (getter.body.statements.length !== 1) return false;
    const only = getter.body.statements[0];
    if (!ts.isReturnStatement(only) || only.expression == null) return false;
    return pickupWhy(only.expression, inManagerBaseSubclass(getter)) == null;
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
                            why = ts.isNewExpression(expr) ? "方法体在 new" : (pickupWhy(expr, inManagerBaseSubclass(getter)) ?? "方法体不是一行取件");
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
                "——拍板「取值属性只许取件」：方法体必须正好是一行取件（return CoreContainer.get(\"行名\")，或驱动登记表零参直取 Registry.get()/resolve()，或网络传输的全局 fetch 兜底定式），不许 new、不许调别的函数、不许拼参数；计算逻辑搬私有方法，取值属性只留取件",
        );
    });

    it("守卫有牙（夹具）：取件形态（CoreContainer、驱动登记表、ManagerBase 子类的 this.container 三种）放行，计算体、new 体、调函数体、多语句体、非字面量行名、非取件接收者、拼参数的登记表取件、空体被抓", () => {
        const root = fixtureRoot({
            "api/service/alpha/impl/a.service.ts": [
                "const CoreContainer = { get(name: string): unknown { return undefined; } };",
                "const Services = { get(name: string): unknown { return undefined; } };",
                "const TransportRegistry = { get: () => undefined };",
                "const ObjectStorageRegistry = { resolve: () => undefined };",
                "const TdbcRegistry = { list: () => [] };",
                "export class AService {",
                "    private rowName(): string { return \"kkv\"; }",
                "    private make(): number { return 1; }",
                "    private get conn() { return CoreContainer.get(\"conn\"); }",
                "    private get transportFetch() { return TransportRegistry.get()?.fetch ?? globalThis.fetch; }",
                "    private get storage() { return ObjectStorageRegistry.resolve(); }",
                "    private get computed() { return this.conn == null ? 0 : 1; }",
                "    private get made() { return new Set<string>(); }",
                "    private get delegated() { return this.make(); }",
                "    private get two() { const v = CoreContainer.get(\"kkv\"); return v; }",
                "    private get dynamic() { return CoreContainer.get(this.rowName()); }",
                "    private get otherPort() { return Services.get(\"kkv\"); }",
                "    private get storageArg() { return ObjectStorageRegistry.resolve(this.make()); }",
                "    private get listed() { return TdbcRegistry.list(); }",
                "    private get empty() {}",
                "}",
            ].join("\n"),
            "internal/domain/manager/gamma/gamma.manager.ts": [
                "const CoreContainer = { get(name: string): unknown { return undefined; } };",
                "export const GammaManager = {",
                "    get repos() { return CoreContainer.get(\"repos\"); },",
                "    get broken() { return CoreContainer.get(\"repos\") != null; },",
                "};",
                "export class DeltaManager extends ManagerBase {",
                "    private rowName(): string { return \"kkv\"; }",
                "    private get repos() { return this.container.get(\"repos\"); },",
                "    private get dyn() { return this.container.get(this.rowName()); },",
                "}",
                "export class EpsilonManager {",
                "    private get repos() { return this.container.get(\"repos\"); },",
                "}",
            ].join("\n"),
        });
        try {
            const { violations } = collectGetterViolations(root);
            assert.deepEqual(
                violations.map((v) => `${v.rel} get ${v.name}（${v.why}）`).sort(),
                [
                    "api/service/alpha/impl/a.service.ts get computed（方法体不是一行 return CoreContainer.get(\"行名\")）",
                    "api/service/alpha/impl/a.service.ts get delegated（方法体在调别的函数）",
                    "api/service/alpha/impl/a.service.ts get dynamic（行名不是字符串字面量）",
                    "api/service/alpha/impl/a.service.ts get empty（方法体 0 条语句）",
                    "api/service/alpha/impl/a.service.ts get listed（方法体在调别的函数）",
                    "api/service/alpha/impl/a.service.ts get made（方法体在 new）",
                    "api/service/alpha/impl/a.service.ts get otherPort（接收者不是 CoreContainer）",
                    "api/service/alpha/impl/a.service.ts get storageArg（登记表取件不许拼参数）",
                    "api/service/alpha/impl/a.service.ts get two（方法体 2 条语句）",
                    "internal/domain/manager/gamma/gamma.manager.ts get broken（方法体不是一行 return CoreContainer.get(\"行名\")）",
                    "internal/domain/manager/gamma/gamma.manager.ts get dyn（行名不是字符串字面量）",
                    "internal/domain/manager/gamma/gamma.manager.ts get repos（this.container 取件只许出现在继承 ManagerBase 的类里）",
                ],
                "取件形态（conn、repos 两处、transportFetch、storage、DeltaManager.repos）放行；非取件形态各能被抓出，对象字面量的 get 同口径，this.container 只认 ManagerBase 子类",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
