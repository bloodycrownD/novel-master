/**
 * 事务写法守卫（事务范围容器一轮改版，2026-12-14：空装饰器 @Transactional 已删——方法落不落
 * 进事务取决于实例取自哪个容器，标注没有意义了；开事务只剩 Transactional.execute 一个入口）。
 *
 * 扫 internal/domain/manager 生产代码树：
 * ① 参数带 TxRepositories 的方法是欠账：逐条登记在下方 TX_PARAM_DEBT（键 = 文件相对路径#
 * 方法名），账外新增即红、账内条目失效（方法已迁走或改名）也红——迁完一个删一个键，只降不升；
 * ② 开事务只认 Transactional.execute：别的接收者上的 execute（旧写法 this.repos.execute、
 *    本地转手 repos.execute、get("repositoryManager").execute）即红；@Transactional 装饰器再出现即红；
 * ③ 不许出现 executeForResult——成败中断都写成 execute 回调返回 Outcome（四分支平级）；
 * ④ 事务回调里不许 throw——Transactional.execute 的最后一个函数实参里，任何 throw 语句
 *    （含回调内嵌套闭包里的）即红：回调冒出的异常会被入口 catch 收成 INFRA_UNEXPECTED_ERROR，
 *    业务分支就丢了。嵌套 execute 的回调归内层这条规则管，不重复记到外层。
 *
 * 覆盖边界：① 只查类方法（含无体的重载签名）——模块级函数只在本文件内被事务回调直接调用、
 * 外面够不着；④ 的回调以最后一个函数实参为界，回调经具名引用传入（execute(this.cb)）
 * 没有词法回调体，查不到。
 *
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明四条各能抓到、合法形态（账内的
 * TxRepositories 参数、execute 回调返回 Outcome、回调外与无关方法里的 throw、模块级函数）放行。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");
/** 扫描树：核心包管理器目录。 */
const MANAGER_TREE = "internal/domain/manager";

/** ① 的欠账：参数还带 TxRepositories 的管理器方法（调用方在别人的事务回调里把取件口按参数递进来）。迁到事务范围容器（实例取自回调给的容器，签名不带事务参数）之后删键。 */
const TX_PARAM_DEBT: readonly string[] = [
    "internal/domain/manager/chat/fork-copy-seeder.manager.ts#prepareTarget",
    "internal/domain/manager/chat/fork-copy-seeder.manager.ts#seedMessages",
    "internal/domain/manager/chat/message-deletion-chain.manager.ts#deleteInTransaction",
    "internal/domain/manager/chat/session-copy-machine.manager.ts#placeholderCopyingVia",
    "internal/domain/manager/chat/session-copy-machine.manager.ts#purgeSessionData",
    "internal/domain/manager/chat/session-copy-machine.manager.ts#sourceAliveVia",
    "internal/domain/manager/session/session.manager.ts#collectSubtreeIdsInTransaction",
    "internal/domain/manager/maintenance/purge-deleted.manager.ts#clear",
    "internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.ts#writeGap",
    "internal/domain/manager/message-checkpoint/backfill-missing-revision.manager.ts#backfillIfNeededInTransaction",
    "internal/domain/manager/message-checkpoint/backfill-missing-revision.manager.ts#backfillIfNeededVia",
    "internal/domain/manager/message-checkpoint/checkpoint-capture.manager.ts#captureInTransaction",
    "internal/domain/manager/message-checkpoint/ensure-directory-chain.manager.ts#ensure",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts#encodeRecordInTransaction",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts#encodeRecordVia",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts#listHeadsInTransaction",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts#listHeadsVia",
    "internal/domain/manager/message-checkpoint/restore-path.manager.ts#restoreToRevision",
    "internal/domain/manager/message-checkpoint/revive-deleted-entry.manager.ts#revive",
    "internal/domain/manager/message-checkpoint/rollback-flow.manager.ts#reconcileVfsPaths",
    "internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.ts#truncate",
    "internal/domain/manager/skills/skills.manager.ts#skillDirExistsInTransaction",
    "internal/domain/manager/skills/skills.manager.ts#skillDirExistsVia",
    "internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.ts#renumberInTransaction",
    "internal/domain/manager/template/initialize-session-workspace.manager.ts#initialize",
    "internal/domain/manager/template/push-session-workspace.manager.ts#push",
    "internal/domain/manager/vfs/ensure-import-dir-rules.manager.ts#ensureInTransaction",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts#ensureDirInTransaction",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts#ensureInTransaction",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts#ensureRowsVia",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts#ensureVia",
    "internal/domain/manager/vfs/revision-aware.manager.ts#appendDeletedRevisionsForSubtree",
    "internal/domain/manager/vfs/revision-aware.manager.ts#deleteInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#hardDeleteInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#mkdirInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#readInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#renamePathInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#renamePrefixInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#resetHeadToVersionInTransaction",
    "internal/domain/manager/vfs/revision-aware.manager.ts#writeInTransaction",
    "internal/domain/manager/vfs/live-head-revision-seed.manager.ts#insertFileSeedingInTransaction",
    "internal/domain/manager/vfs/live-head-revision-seed.manager.ts#insertFreshFilesBatchInTransaction",
    "internal/domain/manager/vfs/live-head-revision-seed.manager.ts#seedUnderPrefixInTransaction",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts#copyTreeInTransaction",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts#deletePrefixInTransaction",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts#replaceSubtreeInTransaction",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts#resolvePlainContentMapVia",
    "internal/domain/manager/vfs/vfs.manager.ts#mkdirInTransaction",
    "internal/domain/manager/vfs/vfs.manager.ts#readInTransaction",
    "internal/domain/manager/vfs/write-with-revision.manager.ts#writeInTransaction",
];

interface Violation {
    rel: string;
    line: number;
    rule: string;
    detail: string;
}

interface TxFormViolations {
    /** ① 账外的 TxRepositories 参数方法。 */
    unledgered: Violation[];
    /** ① 账内失效的键。 */
    stale: string[];
    /** ② 开事务不经过 Transactional.execute；装饰器回潮。 */
    wrongEntry: Violation[];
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
}

/** 具名 import 的本地名 →（原名字，模块说明符），TxRepositories 与装饰器按它解析别名。 */
function collectImportBindings(sf: ts.SourceFile): ImportBindings {
    const named = new Map<string, { imported: string; module: string }>();
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && node.importClause?.namedBindings != null && !ts.isNamespaceImport(node.importClause.namedBindings)) {
            const module = node.moduleSpecifier.text;
            for (const el of node.importClause.namedBindings.elements) named.set(el.name.text, { imported: (el.propertyName ?? el.name).text, module });
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { named };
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

/** 调用是不是 Transactional.execute（直名或 import 别名，来源模块说明符含 transactional）。 */
function isTransactionalExecute(sf: ts.SourceFile, node: ts.CallExpression, named: ImportBindings["named"]): boolean {
    if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "execute" || !ts.isIdentifier(node.expression.expression)) return false;
    const name = node.expression.expression.text;
    const binding = named.get(name);
    return name === "Transactional" || (binding != null && binding.imported === "Transactional" && binding.module.includes("transactional"));
}

/** ② 旧入口：接收者以 repos 结尾（this.repos、本地转手 repos）或 get("repositoryManager") 上的 execute。 */
function isReposExecuteCall(sf: ts.SourceFile, node: ts.CallExpression): boolean {
    if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "execute") return false;
    const recv = node.expression.expression.getText(sf);
    return /(?:^|\.)repos$/.test(recv) || /^[\w$.]*get\("repos"\)$/.test(recv);
}

/** 装饰器是不是 @Transactional（直名或别名，来源模块说明符含 transactional）。 */
function isTransactionalDecorator(expr: ts.Expression, named: ImportBindings["named"]): boolean {
    if (!ts.isIdentifier(expr)) return false;
    const binding = named.get(expr.text);
    return expr.text === "Transactional" || (binding != null && binding.imported === "Transactional" && binding.module.includes("transactional"));
}

/** 事务回调：最后一个函数实参（箭头或函数表达式）。 */
function callbackArg(call: ts.CallExpression): ts.ArrowFunction | ts.FunctionExpression | undefined {
    for (let i = call.arguments.length - 1; i >= 0; i -= 1) {
        const arg = call.arguments[i];
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) return arg;
    }
    return undefined;
}

/** ④ 回调体里收集 throw（含嵌套闭包里的；嵌套 execute 的回调归内层管，不重复记到外层）。 */
function collectCallbackThrows(rel: string, lineAt: (node: ts.Node) => number, callback: ts.ArrowFunction | ts.FunctionExpression, sf: ts.SourceFile, named: ImportBindings["named"], out: TxFormViolations): void {
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && (isReposExecuteCall(sf, node) || isTransactionalExecute(sf, node, named))) return;
        if (ts.isThrowStatement(node)) out.callbackThrows.push({ rel, line: lineAt(node), rule: "④ 事务回调 throw", detail: node.getText(sf).split("\n")[0] });
        ts.forEachChild(node, visit);
    };
    if (ts.isBlock(callback.body)) ts.forEachChild(callback.body, visit);
}

/** 收集器：manager 树逐文件解析，四条规则各记各的违规。 */
function collectManagerTxFormViolations(rootDir: string, ledger: readonly string[] = TX_PARAM_DEBT): TxFormViolations {
    const out: TxFormViolations = { unledgered: [], stale: [], wrongEntry: [], execForResult: [], callbackThrows: [] };
    const seen = new Set<string>();
    for (const file of walkTsFiles(join(rootDir, MANAGER_TREE))) {
        const rel = relPosix(rootDir, file);
        const src = readFileSync(file, "utf8");
        const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
        const named = collectImportBindings(sf).named;
        const lineAt = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const visit = (node: ts.Node): void => {
            if (ts.isPropertyAccessExpression(node) && node.name.text === "executeForResult") {
                out.execForResult.push({ rel, line: lineAt(node), rule: "③ executeForResult", detail: node.getText(sf) });
            }
            if (ts.isCallExpression(node) && isReposExecuteCall(sf, node)) {
                out.wrongEntry.push({ rel, line: lineAt(node), rule: "② 开事务只认 Transactional.execute", detail: node.getText(sf).split("\n")[0] });
            }
            if (ts.isCallExpression(node) && isTransactionalExecute(sf, node, named)) {
                const callback = callbackArg(node);
                if (callback != null) collectCallbackThrows(rel, lineAt, callback, sf, named, out);
            }
            if (ts.isMethodDeclaration(node)) {
                // 违规报到签名行（方法名所在行）。
                const methodLine = sf.getLineAndCharacterOfPosition(node.name.getStart(sf)).line + 1;
                const name = node.name.getText(sf);
                for (const decorator of ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []) {
                    if (isTransactionalDecorator(decorator.expression, named)) out.wrongEntry.push({ rel, line: methodLine, rule: "② 空装饰器 @Transactional 已删", detail: name });
                }
                if (!node.parameters.some((p) => resolvesToTxRepositories(p.type, named))) {
                    ts.forEachChild(node, visit);
                    return;
                }
                const key = `${rel}#${name}`;
                seen.add(key);
                if (!ledger.includes(key)) out.unledgered.push({ rel, line: methodLine, rule: "① 参数带 TxRepositories（账外）", detail: name });
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    out.stale = ledger.filter((key) => !seen.has(key));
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

describe("事务写法守卫（事务入口与回调形态）", () => {
    it("①②③④：internal/domain/manager 全树——TxRepositories 参数方法全部登记在 TX_PARAM_DEBT（账外为 0、账内无失效条目），开事务只经 Transactional.execute，无 executeForResult，回调不 throw", () => {
        const { unledgered, stale, wrongEntry, execForResult, callbackThrows } = collectManagerTxFormViolations(SRC_ROOT);
        assert.equal(unledgered.length, 0, `账外的 TxRepositories 参数方法：\n${render(unledgered)}\n——新方法不要按参数收事务取件口：让它所在的管理器进范围名单（CORE_SCOPE_KEYS、继承 ManagerBase），事务里按行名取事务内实例`);
        assert.deepEqual(stale, [], "TX_PARAM_DEBT 里有失效条目（方法已迁走或改名）：迁完就删键");
        assert.equal(wrongEntry.length, 0, `开事务的旧入口：\n${render(wrongEntry)}\n——开事务只认 Transactional.execute（infra/tdbc/transactional）；空装饰器 @Transactional 已删`);
        assert.equal(execForResult.length, 0, `executeForResult：\n${render(execForResult)}\n——成败中断写成 execute 回调返回 Outcome（四分支平级）`);
        assert.equal(callbackThrows.length, 0, `事务回调 throw：\n${render(callbackThrows)}\n——回调冒出的异常会被入口收成 INFRA_UNEXPECTED_ERROR，业务分支就丢了`);
    });

    it("守卫有牙（夹具）①②：账外的 TxRepositories 参数方法被抓，账内的放行，账内失效的键被报出；旧入口与装饰器被抓，Transactional.execute 放行", () => {
        const root = fixtureRoot({
            "internal/domain/manager/g/g.manager.ts": [
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import type { TxRepositories as TxRepos } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import { Transactional } from "@/internal/infra/tdbc/transactional.js";',
                "export class GManager {",
                "    async ledgered(tx: TxRepositories): Promise<void> { void tx; }",
                "    async fresh(tx: TxRepos): Promise<void> { void tx; }",
                "    async ok(): Promise<void> { await Transactional.execute(async (scope) => { void scope; return { kind: \"completed\" as const, value: 1 }; }); }",
                "}",
            ].join("\n"),
            "internal/domain/manager/h/h.manager.ts": [
                'import { Transactional } from "@/internal/infra/tdbc/transactional.js";',
                "export class HManager {",
                "    async go(repos: { execute(fn: unknown): unknown }): Promise<void> { await repos.execute(async (tx) => { void tx; }); }",
                "    @Transactional",
                "    async marked(): Promise<void> {}",
                "}",
            ].join("\n"),
            "internal/domain/manager/g/helper.manager.ts": [
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                "export async function moduleHelper(tx: TxRepositories): Promise<void> { void tx; }",
            ].join("\n"),
        });
        try {
            const { unledgered, stale, wrongEntry } = collectManagerTxFormViolations(root, [
                "internal/domain/manager/g/g.manager.ts#ledgered",
                "internal/domain/manager/g/g.manager.ts#gone",
            ]);
            assert.deepEqual(unledgered.map((v) => `${v.rel}:${v.line} ${v.detail}`), ["internal/domain/manager/g/g.manager.ts:6 fresh"], "账外的 TxRepositories 参数方法被抓出（别名参数同口径）；账内的 ledgered 放行");
            assert.deepEqual(stale, ["internal/domain/manager/g/g.manager.ts#gone"], "账内失效的键被报出");
            assert.deepEqual(
                wrongEntry.map((v) => `${v.rel}:${v.line} ${v.rule}（${v.detail}）`).sort(),
                ["internal/domain/manager/h/h.manager.ts:3 ② 开事务只认 Transactional.execute（repos.execute(async (tx) => { void tx; })）", "internal/domain/manager/h/h.manager.ts:5 ② 空装饰器 @Transactional 已删（marked）"],
                "旧入口 repos.execute 与 @Transactional 装饰器各被抓出；Transactional.execute 放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });

    it("守卫有牙（夹具）③④：executeForResult 抓到；回调 throw（嵌套闭包）抓到，嵌套事务回调归内层；无 throw 回调、回调外 throw、无关方法放行", () => {
        const root = fixtureRoot({
            "internal/domain/manager/m/m.manager.ts": [
                'import { Transactional } from "@/internal/infra/tdbc/transactional.js";',
                "export class MManager {",
                "    async go(repos: { execute(fn: unknown): unknown; executeForResult(fn: unknown): unknown }): Promise<void> {",
                "        await repos.executeForResult(async (tx) => { void tx; });",
                "        await Transactional.execute(async (scope) => { void scope; });",
                "        await Transactional.execute(async (scope) => { if (scope == null) throw new Error(\"bad\"); });",
                "        await Transactional.execute(async (scope) => { const wrap = () => { throw new Error(\"nested\"); }; await wrap(); });",
                "        await Transactional.execute(async (scope) => { await Transactional.execute(async (inner) => { if (inner == null) throw new Error(\"inner\"); }); });",
                "        try { await Transactional.execute(async (scope) => { void scope; }); } catch { throw new Error(\"outside\"); }",
                "    }",
                "    async plain(): Promise<void> { throw new Error(\"plain\"); }",
                "}",
            ].join("\n"),
        });
        try {
            const { execForResult, callbackThrows } = collectManagerTxFormViolations(root, []);
            assert.deepEqual(execForResult.map((v) => `${v.rel}:${v.line}`), ["internal/domain/manager/m/m.manager.ts:4"], "executeForResult 调用被抓出（接收者不限）；execute 调用放行");
            assert.deepEqual(
                callbackThrows.map((v) => `${v.rel}:${v.line} ${v.detail}`).sort(),
                [
                    "internal/domain/manager/m/m.manager.ts:6 throw new Error(\"bad\");",
                    "internal/domain/manager/m/m.manager.ts:7 throw new Error(\"nested\");",
                    "internal/domain/manager/m/m.manager.ts:8 throw new Error(\"inner\");",
                ],
                "Transactional.execute 的回调里 throw 各被抓出（嵌套闭包里的也算）；嵌套事务回调的 throw 记到内层一处；回调外与无关方法的 throw 放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
