/**
 * 事务写法定稿守卫（对象装配方案 docs/Iterations/object-wiring/spec.md §红线「事务入口」拍板⑨，
 * 事务写法定稿 2026-12-12：事务入口只剩 execute 一个，executeForResult 形态废除）。
 *
 * 管理器的事务写法四条，扫 internal/domain/manager 生产代码树，命中即红：
 * ① 参数带 TxRepositories 的方法必须有事务标注——`@Transactional` 装饰器（infra/tdbc/
 *    transactional.ts 的空标注，按 import 解析识别，本地同名声明不算）或方法签名上方紧邻
 *    注释块（含 JSDoc）/签名行尾注释里的 `// nm-tx: transactional` 标记，两种形态都认；
 * ② 带标注的方法参数里必须有 TxRepositories——与①对查：标注与事务取件口参数必须成对出现，
 *    「标了不收 TxRepositories」与「收了 TxRepositories 没标注」两个方向的漂移都红；
 * ③ 不许出现 executeForResult——成败中断都写成 execute 回调返回 Outcome（四分支平级），
 *    Result 形态的事务入口已废除；
 * ④ 事务回调里不许 throw——`this.repos.execute(...)` 与本地转手（`const repos = this.repos`
 *    后的 `repos.execute(...)`）的最后一个函数实参里，任何 throw 语句（含回调内嵌套闭包里的）
 *    即红：回调冒出的异常会被入口 catch 收成 INFRA_UNEXPECTED_ERROR，业务分支就丢了。
 *    嵌套 repos.execute 的回调归内层这条规则管，不重复记到外层。
 *
 * 覆盖边界：①② 只查类方法与对象字面量方法（含无体的重载签名）——模块级函数只在本文件内
 * 被事务回调直接调用、外面够不着，装饰器语义也挂不上属性箭头成员；④ 的回调以最后一个函数
 * 实参为界，回调经具名引用传入（this.repos.execute(this.cb)）没有词法回调体，查不到。
 *
 * 无账本：命中即红。事务入口迁移六片与守卫并行改造中，存量违规由收口修复者清偿。
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明四条各能抓到、
 * 合法形态（标注与参数成对、execute 回调返回 Outcome、回调外与无关方法里的 throw、
 * 模块级函数）放行。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");
/** 扫描树：核心包管理器目录（拍板⑨的「核心包管理器」）。 */
const MANAGER_TREE = "internal/domain/manager";
/** 注释标记形态（与装饰器二选一）。 */
const TX_MARKER = "nm-tx: transactional";
/** repos.execute 的接收者：行名 repos（this.repos，或 const repos = this.repos 后的本地转手）。 */
const REPOS_RECEIVER_RE = /^(?:[\w$]+\.)*repos$/;

interface Violation {
    rel: string;
    line: number;
    rule: string;
    detail: string;
}

interface TxFormViolations {
    /** ① 参数带 TxRepositories 缺标注。 */
    unmarked: Violation[];
    /** ② 带标注缺 TxRepositories 参数。 */
    unparammed: Violation[];
    /** ③ executeForResult。 */
    execForResult: Violation[];
    /** ④ 事务回调里的 throw。 */
    callbackThrows: Violation[];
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

interface ImportBindings {
    named: Map<string, { imported: string; module: string }>;
    namespaces: Map<string, string>;
}

/** 具名与命名空间 import 的本地名 →（原名字，模块说明符），装饰器与 TxRepositories 按它解析别名。 */
function collectImportBindings(sf: ts.SourceFile): ImportBindings {
    const named = new Map<string, { imported: string; module: string }>();
    const namespaces = new Map<string, string>();
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && node.importClause?.namedBindings != null) {
            const module = node.moduleSpecifier.text;
            if (ts.isNamespaceImport(node.importClause.namedBindings)) namespaces.set(node.importClause.namedBindings.name.text, module);
            else for (const el of node.importClause.namedBindings.elements) named.set(el.name.text, { imported: (el.propertyName ?? el.name).text, module });
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { named, namespaces };
}

/** 参数类型里是否引用 TxRepositories（直名、import 别名、限定名尾段都算；嵌在联合/交叉/包裹类型里也算）。 */
function resolvesToTxRepositories(typeNode: ts.TypeNode | undefined, named: ImportBindings["named"]): boolean {
    if (typeNode == null) return false;
    let found = false;
    const visit = (node: ts.Node): void => {
        if (found) return;
        if (ts.isTypeReferenceNode(node)) {
            if (ts.isIdentifier(node.typeName)) {
                if (node.typeName.text === "TxRepositories" || named.get(node.typeName.text)?.imported === "TxRepositories") found = true;
            } else if (node.typeName.right.text === "TxRepositories") found = true;
        }
        if (!found) ts.forEachChild(node, visit);
    };
    visit(typeNode);
    return found;
}

/** 装饰器是否事务标注：@Transactional 或别名/命名空间形态，且来源模块说明符含 transactional（本地同名不算）。 */
function isTransactionalDecorator(expr: ts.Expression, bindings: ImportBindings): boolean {
    if (ts.isIdentifier(expr)) {
        const binding = bindings.named.get(expr.text);
        return binding != null && binding.imported === "Transactional" && binding.module.includes("transactional");
    }
    if (ts.isPropertyAccessExpression(expr) && expr.name.text === "Transactional" && ts.isIdentifier(expr.expression)) {
        const module = bindings.namespaces.get(expr.expression.text);
        return module != null && module.includes("transactional");
    }
    return false;
}

/** 签名上方紧邻注释/空白块或签名行尾注释里的 nm-tx: transactional 标记（startLine 是方法名所在行）。 */
function hasTxMarker(lines: string[], startLine: number): boolean {
    for (let i = startLine - 1; i >= 0; i -= 1) {
        const trimmed = lines[i].trim();
        const commentish = trimmed === "" || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("*/");
        if (!commentish) break;
        if (lines[i].includes(TX_MARKER)) return true;
    }
    const commentAt = lines[startLine].indexOf("//");
    return commentAt >= 0 && lines[startLine].slice(commentAt).includes(TX_MARKER);
}

function decoratorsOf(member: ts.Node): readonly ts.Decorator[] {
    return ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : [];
}

/** repos 上的 execute 调用：属性名 execute、接收者是行名 repos（this.repos 或本地转手）。 */
function isReposExecuteCall(sf: ts.SourceFile, node: ts.CallExpression): boolean {
    return ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "execute" && REPOS_RECEIVER_RE.test(node.expression.expression.getText(sf));
}

/** 事务回调：最后一个函数实参（箭头或函数表达式）。 */
function callbackArg(call: ts.CallExpression): ts.ArrowFunction | ts.FunctionExpression | undefined {
    for (let i = call.arguments.length - 1; i >= 0; i -= 1) {
        const arg = call.arguments[i];
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) return arg;
    }
    return undefined;
}

/** ④ 回调体里收集 throw（含嵌套闭包里的；嵌套 repos.execute 的回调归内层管，不重复记到外层）。 */
function collectCallbackThrows(rel: string, lineAt: (node: ts.Node) => number, callback: ts.ArrowFunction | ts.FunctionExpression, sf: ts.SourceFile, out: TxFormViolations): void {
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && isReposExecuteCall(sf, node)) return;
        if (ts.isThrowStatement(node)) out.callbackThrows.push({ rel, line: lineAt(node), rule: "④ 事务回调 throw", detail: node.getText(sf).split("\n")[0] });
        ts.forEachChild(node, visit);
    };
    if (ts.isBlock(callback.body)) ts.forEachChild(callback.body, visit);
}

/** 收集器：manager 树逐文件解析，四条规则各记各的违规。 */
function collectManagerTxFormViolations(rootDir: string): TxFormViolations {
    const out: TxFormViolations = { unmarked: [], unparammed: [], execForResult: [], callbackThrows: [] };
    for (const file of walkTsFiles(join(rootDir, MANAGER_TREE))) {
        const rel = relPosix(rootDir, file);
        const src = readFileSync(file, "utf8");
        const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
        const lines = src.split("\n");
        const bindings = collectImportBindings(sf);
        const lineAt = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const visit = (node: ts.Node): void => {
            if (ts.isPropertyAccessExpression(node) && node.name.text === "executeForResult") {
                out.execForResult.push({ rel, line: lineAt(node), rule: "③ executeForResult", detail: node.getText(sf) });
            }
            if (ts.isCallExpression(node) && isReposExecuteCall(sf, node)) {
                const callback = callbackArg(node);
                if (callback != null) collectCallbackThrows(rel, lineAt, callback, sf, out);
            }
            if (ts.isMethodDeclaration(node)) {
                // 违规报到签名行（方法名所在行）：带装饰器的方法 getStart 落在装饰器上，按方法名定位。
                const methodLine = sf.getLineAndCharacterOfPosition(node.name.getStart(sf)).line + 1;
                const hasTxParam = node.parameters.some((p) => resolvesToTxRepositories(p.type, bindings.named));
                const marked = decoratorsOf(node).some((d) => isTransactionalDecorator(d.expression, bindings)) || hasTxMarker(lines, methodLine - 1);
                const name = node.name.getText(sf);
                if (hasTxParam && !marked) out.unmarked.push({ rel, line: methodLine, rule: "① 参数带 TxRepositories 缺标注", detail: name });
                if (marked && !hasTxParam) out.unparammed.push({ rel, line: methodLine, rule: "② 标注缺 TxRepositories 参数", detail: name });
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    return out;
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-manager-tx-form-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function render(violations: Violation[]): string {
    return violations.map((v) => `${v.rel}:${v.line} ${v.rule}（${v.detail}）`).join("\n");
}

describe("事务写法定稿守卫（管理器事务标注与回调形态）", () => {
    it("①②③④：internal/domain/manager 全树零违规（无账本，命中即红）", () => {
        const { unmarked, unparammed, execForResult, callbackThrows } = collectManagerTxFormViolations(SRC_ROOT);
        assert.equal(
            unmarked.length + unparammed.length + execForResult.length + callbackThrows.length,
            0,
            `管理器事务写法违规：\n${render(unmarked)}\n${render(unparammed)}\n${render(execForResult)}\n${render(callbackThrows)}\n` +
                "——事务写法定稿：① 参数带 TxRepositories 的方法加 @Transactional（infra/tdbc/transactional）或签名上方 // nm-tx: transactional；" +
                "② 标注与 TxRepositories 参数成对出现；③ executeForResult 已废除，成败中断写成 execute 回调返回 Outcome（四分支平级）；" +
                "④ 事务回调不许 throw——回调冒出的异常会被入口收成 INFRA_UNEXPECTED_ERROR，业务分支就丢了",
        );
    });

    it("守卫有牙（夹具）①：参数带 TxRepositories 没标注被抓；注释标记、装饰器、JSDoc 下标记、别名形态放行；模块级函数在覆盖边界外", () => {
        const root = fixtureRoot({
            "internal/domain/manager/g/g.manager.ts": [
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import { Transactional } from "@/internal/infra/tdbc/transactional.js";',
                "export class GManager {",
                "    async seed(tx: TxRepositories, id: string): Promise<void> { void tx; void id; }",
                "    // nm-tx: transactional",
                "    async seedMarked(tx: TxRepositories): Promise<void> { void tx; }",
                "    @Transactional",
                "    async seedDecorated(tx: TxRepositories): Promise<void> { void tx; }",
                "    /** 删除链。 */",
                "    // nm-tx: transactional",
                "    async seedDoc(tx: TxRepositories): Promise<void> { void tx; }",
                "}",
            ].join("\n"),
            "internal/domain/manager/h/h.manager.ts": [
                'import type { TxRepositories as TxRepos } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import { Transactional as Tx } from "@/internal/infra/tdbc/transactional.js";',
                "export class HManager {",
                "    async go(tx: TxRepos): Promise<void> { void tx; }",
                "    @Tx",
                "    async ok(tx: TxRepos): Promise<void> { void tx; }",
                "}",
            ].join("\n"),
            "internal/domain/manager/g/helper.manager.ts": [
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                "export async function moduleHelper(tx: TxRepositories): Promise<void> { void tx; }",
            ].join("\n"),
        });
        try {
            const { unmarked, unparammed } = collectManagerTxFormViolations(root);
            assert.deepEqual(
                unmarked.map((v) => `${v.rel}:${v.line} ${v.detail}`).sort(),
                ["internal/domain/manager/g/g.manager.ts:4 seed", "internal/domain/manager/h/h.manager.ts:4 go"],
                "未标注的 TxRepositories 方法各能被抓出（别名参数同口径）；注释标记、装饰器、JSDoc 下标记、别名装饰器形态放行；模块级函数在覆盖边界外不报",
            );
            assert.equal(unparammed.length, 0, "① 的夹具不产生 ② 违规");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具）②：带标注缺 TxRepositories 参数被抓（装饰器与注释标记两形态都抓），成对出现放行", () => {
        const root = fixtureRoot({
            "internal/domain/manager/k/k.manager.ts": [
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import { Transactional } from "@/internal/infra/tdbc/transactional.js";',
                "export class KManager {",
                "    @Transactional",
                "    async badDecorated(id: string): Promise<void> { void id; }",
                "    // nm-tx: transactional",
                "    async badMarked(): Promise<void> {}",
                "    @Transactional",
                "    async good(tx: TxRepositories): Promise<void> { void tx; }",
                "}",
            ].join("\n"),
        });
        try {
            const { unmarked, unparammed } = collectManagerTxFormViolations(root);
            assert.deepEqual(
                unparammed.map((v) => `${v.rel}:${v.line} ${v.detail}`).sort(),
                ["internal/domain/manager/k/k.manager.ts:5 badDecorated", "internal/domain/manager/k/k.manager.ts:7 badMarked"],
                "装饰器与注释标记两形态的「缺 TxRepositories 参数」各能被抓出；成对的 good 放行",
            );
            assert.equal(unmarked.length, 0, "② 的夹具不产生 ① 违规");
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具）③④：executeForResult 抓到；回调 throw（this.repos 与本地转手、嵌套闭包）抓到，嵌套事务回调归内层；无 throw 回调、回调外 throw、无关方法放行", () => {
        const root = fixtureRoot({
            "internal/domain/manager/m/m.manager.ts": [
                "export class MManager {",
                "    async go(repos: { execute(fn: unknown): unknown; executeForResult(fn: unknown): unknown }): Promise<void> {",
                "        await repos.executeForResult(async (tx) => { void tx; });",
                "        await repos.execute(async (tx) => { void tx; });",
                "        await this.repos.execute(async (tx) => { if (tx == null) throw new Error(\"bad\"); });",
                "        const repos = this.repos;",
                "        await repos.execute(async (tx) => { const wrap = () => { throw new Error(\"nested\"); }; await wrap(); });",
                "        await this.repos.execute(async (tx) => { await this.repos.execute(async (inner) => { if (inner == null) throw new Error(\"inner\"); }); });",
                "        try { await this.repos.execute(async (tx) => { void tx; }); } catch { throw new Error(\"outside\"); }",
                "    }",
                "    async plain(): Promise<void> { throw new Error(\"plain\"); }",
                "    private get repos() { return { execute(fn: unknown): unknown { return undefined; } }; }",
                "}",
            ].join("\n"),
        });
        try {
            const { execForResult, callbackThrows } = collectManagerTxFormViolations(root);
            assert.deepEqual(
                execForResult.map((v) => `${v.rel}:${v.line}`),
                ["internal/domain/manager/m/m.manager.ts:3"],
                "executeForResult 调用被抓出（接收者不限）；execute 调用放行",
            );
            assert.deepEqual(
                callbackThrows.map((v) => `${v.rel}:${v.line} ${v.detail}`).sort(),
                [
                    "internal/domain/manager/m/m.manager.ts:5 throw new Error(\"bad\");",
                    "internal/domain/manager/m/m.manager.ts:7 throw new Error(\"nested\");",
                    "internal/domain/manager/m/m.manager.ts:8 throw new Error(\"inner\");",
                ],
                "this.repos.execute 与本地转手 repos.execute 的回调里 throw 各被抓出（嵌套闭包里的也算）；嵌套事务回调的 throw 记到内层一处；回调外与无关方法的 throw 放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
