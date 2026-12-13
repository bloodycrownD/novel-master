/**
 * 仓储不当参数传守卫（负责人 2026-12-13 指出 ParentDirs.ensure(repo, …) 与 ensureProjectDirs(vfs, …)
 * 这类写法后补；规矩见对象装配方案：依赖经取值属性取，调用时才知道的值才是方法参数，事务取件口
 * 只许出现在标了 @Transactional 的方法上）。
 *
 * 规则一：domain 的 manager、component、model 与 api 的 service、model 里，任何函数或方法的参数
 * 都不许是仓储类型。仓储类型按定义位置认——类型解析之后，声明落在 internal/domain/repo/<功能>/
 * 的 port/ 或 impl/ 下就是仓储（含别名、交叉类型里的成员、解构字段的类型）。取件口 TxRepositories
 * 本身不是仓储类型，放行；从它解构出来的字段类型是仓储，照抓。
 *
 * 规则二：component 与 model 是纯逻辑层，不许在类型上声明返回 Promise 的函数成员或函数参数
 * （`getExisting: () => Promise<…>`）——闭包包着仓储递进来也是当参数传。用 TypeScript 语法树认
 * （接口、对象类型字面量、类型别名的成员）。
 *
 * 规则三：没写类型标注的解构参数（`writeGap(deps, { checkpointRepo: writeRepo })`）在语法树上
 * 只有字段名，类型解析不出来，只能按字段名或别名以 Repository、Repo 结尾来认。
 *
 * 三条规则各一本账（service-layer-boundary.test.ts ③ 同款）：存量逐条记账、新增即红、条目修好
 * 不删键也红。键是文件路径（相对 src），报错信息里列出全部行号。
 *
 * 夹具用例往临时目录写源码跑同一套收集器，证明守卫有牙。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");

const SCAN_DIRS = ["internal/domain/manager", "internal/domain/component", "internal/domain/model", "api/service", "api/model"];
const ASYNC_MEMBER_DIRS = ["internal/domain/component", "internal/domain/model", "api/model"];
const REPO_DECL_RE = /(^|\/)internal\/domain\/repo\/[^/]+\/(port|impl)\//;

/** 规则一的存量欠账：还有函数把仓储声明成参数的文件。 */
const TYPED_LEDGER = new Set<string>([
    "internal/domain/manager/agent/agent-runner.manager.ts",
    "internal/domain/manager/chat/project.manager.ts",
    "internal/domain/manager/chat/session-copy-machine.manager.ts",
    "internal/domain/manager/chat/session.manager.ts",
    "internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.ts",
    "internal/domain/manager/tokenizer/prompt-usage.manager.ts",
    "internal/domain/manager/workplace/load-or-fill-file-cache.manager.ts",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts",
    "internal/domain/manager/skills/skills.manager.ts",
    "internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.ts",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts",
    "internal/domain/manager/vfs/revision-aware.manager.ts",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts",
    "internal/domain/manager/vfs/vfs-zip-io.manager.ts",
]);

/** 规则二的存量欠账：类型上还带着异步函数成员的纯逻辑层文件。 */
const ASYNC_MEMBER_LEDGER = new Set<string>([
    "api/model/session/session-fs-options.ts",
    "internal/domain/component/chat/rename-chat-entity.ts",
    "internal/domain/component/common/coordinated-write.ts",
]);

/** 规则三的存量欠账：没写类型的解构参数里还收着仓储字段的文件。 */
const UNANNOTATED_LEDGER = new Set<string>();

interface RepoParamHit {
    file: string;
    lines: number[];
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

function toHit(srcRoot: string, file: string, lines: number[]): RepoParamHit {
    return { file: relative(srcRoot, file).replace(/\\/g, "/"), lines };
}

function lineOf(node: ts.Node): number {
    return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function buildProgram(srcRoot: string): ts.Program {
    return ts.createProgram([...walkTsFiles(join(srcRoot, "internal")), ...walkTsFiles(join(srcRoot, "api"))], {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        baseUrl: srcRoot,
        paths: { "@/*": ["./*"] },
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowImportingTsExtensions: true,
        esModuleInterop: true,
    });
}

/**
 * 类型解析之后是不是仓储：只认声明在仓储目录 port/ 或 impl/ 下的具名接口与类（端口与实现类）。
 * 仓储方法返回的行、条目这类值对象虽然也写在那些文件里，但它们不是「能存能取的东西」，不算。
 * 别名跟到目标，联合与交叉逐个成员看。
 */
function isRepoType(checker: ts.TypeChecker, type: ts.Type, srcRoot: string, depth = 0): boolean {
    if (depth > 8) return false;
    if (type.isUnionOrIntersection()) return type.types.some((member) => isRepoType(checker, member, srcRoot, depth + 1));
    if (type.aliasSymbol !== undefined) {
        const targets = type.aliasSymbol
            .getDeclarations()
            ?.filter(ts.isTypeAliasDeclaration)
            .map((declaration) => checker.getTypeFromTypeNode(declaration.type)) ?? [];
        return targets.some((target) => isRepoType(checker, target, srcRoot, depth + 1));
    }
    const symbol = type.symbol;
    if (symbol === undefined) return false;
    return (symbol.getDeclarations() ?? []).some(
        (declaration) =>
            (ts.isInterfaceDeclaration(declaration) || ts.isClassDeclaration(declaration)) &&
            REPO_DECL_RE.test(relative(srcRoot, declaration.getSourceFile().fileName).replace(/\\/g, "/")),
    );
}

function paramLines(checker: ts.TypeChecker, param: ts.ParameterDeclaration, srcRoot: string, unannotated: number[], typed: number[]): void {
    const name = param.name;
    if (ts.isObjectBindingPattern(name)) {
        for (const element of name.elements) {
            if (!ts.isBindingElement(element)) continue;
            const symbol = checker.getSymbolAtLocation(element.name);
            if (param.type === undefined) {
                const field = element.propertyName ?? element.name;
                const textOf = (node: ts.Node): string => (ts.isIdentifier(node) ? node.text : ts.isStringLiteral(node) ? node.text : "");
                if (/(Repository|Repo)$/.test(textOf(field)) || /(Repository|Repo)$/.test(textOf(element.name))) unannotated.push(lineOf(element));
                continue;
            }
            if (symbol !== undefined && isRepoType(checker, checker.getTypeOfSymbolAtLocation(symbol, element), srcRoot)) typed.push(lineOf(element));
        }
        return;
    }
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol === undefined || param.type === undefined) return;
    if (isRepoType(checker, checker.getTypeOfSymbolAtLocation(symbol, param), srcRoot)) typed.push(lineOf(param));
}

function paramHits(srcRoot: string, dirs: readonly string[]): { typed: RepoParamHit[]; unannotated: RepoParamHit[] } {
    const program = buildProgram(srcRoot);
    const checker = program.getTypeChecker();
    const typed: RepoParamHit[] = [];
    const unannotated: RepoParamHit[] = [];
    for (const dir of dirs) {
        for (const file of walkTsFiles(join(srcRoot, dir))) {
            const source = program.getSourceFile(file) ?? ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const typedLines: number[] = [];
            const unannotatedLines: number[] = [];
            const visit = (node: ts.Node): void => {
                if (ts.isParameter(node)) paramLines(checker, node, srcRoot, unannotatedLines, typedLines);
                ts.forEachChild(node, visit);
            };
            visit(source);
            if (typedLines.length > 0) typed.push(toHit(srcRoot, file, typedLines));
            if (unannotatedLines.length > 0) unannotated.push(toHit(srcRoot, file, unannotatedLines));
        }
    }
    const byFile = (a: RepoParamHit, b: RepoParamHit): number => a.file.localeCompare(b.file);
    return { typed: typed.sort(byFile), unannotated: unannotated.sort(byFile) };
}

function isPromiseType(node: ts.TypeNode): boolean {
    return ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Promise";
}

/** 类型成员的行号：返回 Promise 的函数类型成员。 */
function asyncMemberLines(typeNode: ts.TypeNode): number[] {
    const members = ts.isInterfaceDeclaration(typeNode) || ts.isTypeAliasDeclaration(typeNode) || ts.isTypeLiteralNode(typeNode) ? (typeNode as { members?: ts.NodeArray<ts.TypeElement> }).members : undefined;
    if (members === undefined) return [];
    const lines: number[] = [];
    for (const member of members) {
        if (!ts.isPropertySignature(member)) continue;
        const type = member.type;
        if (type !== undefined && ts.isFunctionTypeNode(type) && isPromiseType(type.type)) lines.push(lineOf(member));
    }
    return lines;
}

/** 规则二的收集器：纯逻辑层里在类型上声明了异步函数成员的文件与行号。 */
function collectAsyncMembers(srcRoot: string, dirs: readonly string[] = ASYNC_MEMBER_DIRS): RepoParamHit[] {
    const hits: RepoParamHit[] = [];
    for (const dir of dirs) {
        for (const file of walkTsFiles(join(srcRoot, dir))) {
            const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const lines: number[] = [];
            const visit = (node: ts.Node): void => {
                if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isTypeLiteralNode(node)) lines.push(...asyncMemberLines(node));
                ts.forEachChild(node, visit);
            };
            visit(source);
            if (lines.length > 0) hits.push(toHit(srcRoot, file, lines));
        }
    }
    return hits.sort((a, b) => a.file.localeCompare(b.file));
}

function assertNoAdded(hits: readonly RepoParamHit[], ledger: ReadonlySet<string>, message: string): void {
    assert.deepEqual(hits.filter((hit) => !ledger.has(hit.file)), [], message);
}

function assertNoStale(hits: readonly RepoParamHit[], ledger: ReadonlySet<string>): void {
    const present = new Set(hits.map((hit) => hit.file));
    assert.deepEqual([...ledger].filter((key) => !present.has(key)), [], "这些文件已经不再把仓储当参数传，请从账本里删键");
}

function withFixture(files: Record<string, string>, run: (root: string) => void): void {
    const tmp = mkdtempSync(join(tmpdir(), "nm-repo-param-"));
    try {
        for (const [rel, text] of Object.entries(files)) {
            const full = join(tmp, rel);
            mkdirSync(join(full, ".."), { recursive: true });
            writeFileSync(full, text);
        }
        run(tmp);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}

const FIXTURE_REPOS = {
    "internal/domain/repo/vfs/port/vfs-entry.port.ts": "export interface VfsEntryRepository {\n    findByPath(path: string): Promise<string | null>;\n}\n",
    "internal/domain/repo/vfs/index.ts": "export type { VfsEntryRepository } from \"./port/vfs-entry.port.js\";\n",
};

describe("仓储不当参数传", () => {
    const hits = paramHits(SRC_ROOT, SCAN_DIRS);

    it("规则一：没有账外的文件把仓储声明成参数", () => {
        assertNoAdded(hits.typed, TYPED_LEDGER, "仓储不许当参数传：依赖经取值属性取（this.repos.get(…)），事务里用取件口 tx.get(…)");
    });

    it("规则一：账本里的条目都还在欠账", () => {
        assertNoStale(hits.typed, TYPED_LEDGER);
    });

    it("规则二：纯逻辑层没有账外的文件在类型上声明异步函数成员", () => {
        const asyncHits = collectAsyncMembers(SRC_ROOT);
        assertNoAdded(asyncHits, ASYNC_MEMBER_LEDGER, "component 与 model 不许收返回 Promise 的函数：异步 IO 是数据访问，经取值属性取，不递进纯逻辑层");
        assertNoStale(asyncHits, ASYNC_MEMBER_LEDGER);
    });

    it("规则三：没写类型的解构参数里没有账外的仓储字段", () => {
        assertNoAdded(hits.unannotated, UNANNOTATED_LEDGER, "仓储不许藏在解构参数里传：写明类型，依赖经取值属性取");
        assertNoStale(hits.unannotated, UNANNOTATED_LEDGER);
    });

    it("守卫有牙（规则一）：仓储类型的参数、别名、交叉类型、解构字段都抓到，名字像仓储但不是的放行", () => {
            const fixture: Record<string, string> = {
                ...FIXTURE_REPOS,
                "internal/domain/manager/vfs/a.manager.ts": [
                    'import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/index.js";',
                    "type Alias = VfsEntryRepository;",
                    "type Mixed = Alias & { tag: string };",
                    "type Tx = { vfs: Alias; limit: number };",
                    "export const A = {",
                    "    a: async (repo: Alias): Promise<void> => {},",
                    "    b: async (repo: Mixed): Promise<void> => {},",
                    "    c: async ({ vfs, limit }: Tx): Promise<void> => {},",
                    "    d: async ({ limit }: Tx): Promise<void> => {},",
                    "    e: async (repo: FakeRepository, id: string): Promise<void> => {},",
                    "};",
                    "type FakeRepository = { findByPath(path: string): string };",
                    "",
                ].join("\n"),
            };
            withFixture(fixture, (root) => {
                assert.deepEqual(paramHits(root, ["internal/domain/manager"]).typed, [{ file: "internal/domain/manager/vfs/a.manager.ts", lines: [6, 7, 8] }]);
        });
    });

    it("守卫有牙（规则二）：返回 Promise 的函数成员被抓到，同步函数成员放行", () => {
        withFixture(
            {
                "internal/domain/component/chat/args.ts": "interface Args<T> {\n    id: string;\n    getExisting: () => Promise<Result<T, AppError>>;\n    update: (id: string) => Promise<boolean>;\n}\nexport type Pair = { tag: (id: string) => string };\n",
                "internal/domain/component/chat/pure.ts": "export interface Rule {\n    matches: (name: string) => boolean;\n}\n",
            },
            (root) => {
                assert.deepEqual(collectAsyncMembers(root), [{ file: "internal/domain/component/chat/args.ts", lines: [3, 4] }]);
            },
        );
    });

    it("守卫有牙（规则三）：没写类型的解构参数里仓储字段被抓到，普通字段放行", () => {
        withFixture(
            {
                "internal/domain/manager/chat/a.manager.ts": "export const A = {\n    write: async (deps: unknown, { checkpointRepo: writeRepo, signal }): Promise<void> => {},\n    read: async ({ limit, offset }): Promise<void> => {},\n};\n",
            },
            (root) => {
                assert.deepEqual(paramHits(root, ["internal/domain/manager"]).unannotated, [{ file: "internal/domain/manager/chat/a.manager.ts", lines: [2] }]);
            },
        );
    });
});
