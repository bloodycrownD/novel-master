/**
 * 仓储不当参数传守卫（负责人 2026-12-13 指出 ParentDirs.ensure(repo, …) 与 ensureProjectDirs(vfs, …)
 * 这类写法后补；规矩见对象装配方案：依赖经取值属性取，调用时才知道的值才是方法参数，事务取件口
 * 只许出现在标了 @Transactional 的方法上）。
 *
 * 规则：domain 的 manager、component、model 与 api 的 service、model 里，任何函数或方法的参数
 * 都不许声明成仓储类型（类型名以 Repository 或 Repo 结尾，含箭头函数的参数）。事务回调的
 * 取件口参数类型是 TxRepositories，不在此列。
 *
 * 按账本模式落地（service-layer-boundary.test.ts ③ 同款）：存量逐条记账、新增即红、条目修好不删键也红。
 * 键是文件路径（相对 src），一个文件里可能有几处，报错信息里列出全部行号。
 * 参数解构里的仓储字段（`{ checkpointRepo: writeRepo }`）没有类型标注，按字段名或别名以 Repository、Repo
 * 结尾来认，用 TypeScript 语法树遍历参数的对象绑定模式（第三条规则，同样记账本）。
 *
 * 第二条规则管闭包包着仓储的写法：component 与 model 是纯逻辑层，不许在类型上声明返回 Promise 的
 * 函数成员或函数参数（`getExisting: () => Promise<…>`、`update: (…) => Promise<boolean>`）。
 * 返回 Promise 的函数就是异步 IO，递进纯逻辑层等于把数据访问当参数传。用 TypeScript 语法树认
 * （接口、对象类型字面量、类型别名的成员，以及函数类型参数），nm-style 的签名审查同一套办法。
 * 同样记账本。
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

/** 参数列表里「参数名: 仓储类型」的写法。 */
const REPO_PARAM_RE = /[(,]\s*[A-Za-z_$][\w$]*\??\s*:\s*[A-Za-z_$][\w$]*Repository\b|[(,]\s*[A-Za-z_$][\w$]*\??\s*:\s*[A-Z][\w$]*Repo\b/g;

/** 存量欠账：每个键是一个还有仓储当参数的文件（相对 src 的路径）。 */
const LEDGER = new Set<string>([
    "internal/domain/manager/chat/project.manager.ts",
    "internal/domain/manager/chat/session-copy-machine.manager.ts",
    "internal/domain/manager/chat/session.manager.ts",
    "internal/domain/manager/message-checkpoint/list-session-files.manager.ts",
    "internal/domain/manager/skills/skills.manager.ts",
    "internal/domain/manager/smart-sort-rule/smart-sort-rule.manager.ts",
    "internal/domain/manager/vfs/ensure-parent-dirs.manager.ts",
    "internal/domain/manager/vfs/revision-aware.manager.ts",
    "internal/domain/manager/vfs/vfs-tree-copy.manager.ts",
    "internal/domain/manager/vfs/vfs-zip-io.manager.ts",
]);

/** 第二条规则的存量欠账：类型上还带着异步函数成员或参数的纯逻辑层文件。 */
const ASYNC_MEMBER_LEDGER = new Set<string>([
    "api/model/session/session-fs-options.ts",
    "internal/domain/component/chat/rename-chat-entity.ts",
    "internal/domain/component/common/coordinated-write.ts",
]);

const ASYNC_MEMBER_DIRS = ["internal/domain/component", "internal/domain/model", "api/model"];

/** 第三条规则的存量欠账：参数解构里还收着仓储字段的文件。 */
const DESTRUCTURED_LEDGER = new Set<string>([
    "internal/domain/manager/message-checkpoint/backfill-baseline-checkpoints.manager.ts",
]);

function isPromiseType(node: ts.TypeNode): boolean {
    return ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Promise";
}

/** 类型成员的行号：返回 Promise 的函数类型成员，或类型是这种函数的成员。 */
function asyncMemberLines(typeNode: ts.TypeNode): number[] {
    const members = ts.isInterfaceDeclaration(typeNode) || ts.isTypeAliasDeclaration(typeNode) || ts.isTypeLiteralNode(typeNode) ? (typeNode as { members?: ts.NodeArray<ts.TypeElement> }).members : undefined;
    if (members === undefined) return [];
    const lines: number[] = [];
    for (const member of members) {
        if (!ts.isPropertySignature(member)) continue;
        const type = member.type;
        if (type === undefined) continue;
        if (ts.isFunctionTypeNode(type) && isPromiseType(type.type)) lines.push(lineOf(member));
    }
    return lines;
}

function lineOf(node: ts.Node): number {
    return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

/** 收集纯逻辑层里在类型上声明了异步函数成员的文件与行号。 */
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
            if (lines.length > 0) hits.push({ file: relative(srcRoot, file).replace(/\\/g, "/"), lines });
        }
    }
    return hits.sort((a, b) => a.file.localeCompare(b.file));
}

/**
 * 收集参数解构里的仓储字段：`writeGap(deps, { checkpointRepo: writeRepo })` 这种写法仓储不出现在类型标注上，
 * 但解构出来的字段名在语法树上（参数的对象绑定模式），字段名或别名以 Repository、Repo 结尾即判。
 */
function collectDestructuredRepoParams(srcRoot: string, dirs: readonly string[] = SCAN_DIRS): RepoParamHit[] {
    const hits: RepoParamHit[] = [];
    const isRepoName = (name: string): boolean => /(Repository|Repo)$/.test(name);
    for (const dir of dirs) {
        for (const file of walkTsFiles(join(srcRoot, dir))) {
            const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const lines: number[] = [];
            const visit = (node: ts.Node): void => {
                if (ts.isParameter(node) && ts.isObjectBindingPattern(node.name)) {
                    for (const element of node.name.elements) {
                        if (ts.isBindingElement(element)) {
                            const field = element.propertyName ?? element.name;
                            const alias = element.name;
                            if ((ts.isIdentifier(field) && isRepoName(field.text)) || (ts.isIdentifier(alias) && isRepoName(alias.text))) {
                                lines.push(lineOf(element));
                            }
                        }
                    }
                }
                ts.forEachChild(node, visit);
            };
            visit(source);
            if (lines.length > 0) hits.push({ file: relative(srcRoot, file).replace(/\\/g, "/"), lines });
        }
    }
    return hits.sort((a, b) => a.file.localeCompare(b.file));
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

interface RepoParamHit {
    file: string;
    lines: number[];
}

/** 收集把仓储声明成参数的文件与行号，键是相对 src 根的路径。 */
function collectRepoParams(srcRoot: string, dirs: readonly string[] = SCAN_DIRS): RepoParamHit[] {
    const hits: RepoParamHit[] = [];
    for (const dir of dirs) {
        for (const file of walkTsFiles(join(srcRoot, dir))) {
            const lines: number[] = [];
            readFileSync(file, "utf8").split("\n").forEach((text, index) => {
                if (text.match(REPO_PARAM_RE) !== null) lines.push(index + 1);
            });
            if (lines.length > 0) hits.push({ file: relative(srcRoot, file).replace(/\\/g, "/"), lines });
        }
    }
    return hits.sort((a, b) => a.file.localeCompare(b.file));
}

describe("仓储不当参数传", () => {
    it("没有账外的文件把仓储声明成参数", () => {
        const added = collectRepoParams(SRC_ROOT).filter((hit) => !LEDGER.has(hit.file));
        assert.deepEqual(added, [], "仓储不许当参数传：依赖经取值属性取（this.repos.get(…)），事务里用取件口 tx.get(…)");
    });

    it("账本里的条目都还在欠账，没有已归位却忘了删键的", () => {
        const present = new Set(collectRepoParams(SRC_ROOT).map((hit) => hit.file));
        const stale = [...LEDGER].filter((key) => !present.has(key));
        assert.deepEqual(stale, [], "这些文件已经不再把仓储当参数传，请从账本里删键");
    });

    it("纯逻辑层没有账外的文件在类型上声明异步函数成员", () => {
        const added = collectAsyncMembers(SRC_ROOT).filter((hit) => !ASYNC_MEMBER_LEDGER.has(hit.file));
        assert.deepEqual(added, [], "component 与 model 不许收返回 Promise 的函数：异步 IO 是数据访问，经取值属性取，不递进纯逻辑层");
    });

    it("异步函数成员账本里的条目都还在欠账", () => {
        const present = new Set(collectAsyncMembers(SRC_ROOT).map((hit) => hit.file));
        const stale = [...ASYNC_MEMBER_LEDGER].filter((key) => !present.has(key));
        assert.deepEqual(stale, [], "这些文件已经不在类型上声明异步函数成员，请从账本里删键");
    });

    it("守卫有牙：仓储类型的参数被抓到，取件口与普通参数放行", () => {
        const tmp = mkdtempSync(join(tmpdir(), "nm-repo-params-"));
        try {
            const write = (rel: string, text: string) => {
                const full = join(tmp, rel);
                mkdirSync(join(full, ".."), { recursive: true });
                writeFileSync(full, text);
            };
            write("internal/domain/manager/vfs/a.manager.ts", "export const A = {\n    ensure: async (repo: VfsEntryRepository, filePath: string): Promise<void> => {},\n    run: async (tx: TxRepositories): Promise<void> => {},\n};\n");
            write("internal/domain/manager/vfs/b.manager.ts", "async function load(entryRepo: SqliteVfsEntryRepository, id: string): Promise<void> {}\n");
            write("internal/domain/component/c.ts", "export const byId = (id: string, repos: TxRepositories): void => {};\n");
            assert.deepEqual(collectRepoParams(tmp), [
                { file: "internal/domain/manager/vfs/a.manager.ts", lines: [2] },
                { file: "internal/domain/manager/vfs/b.manager.ts", lines: [1] },
            ]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    it("参数解构里没有账外的仓储字段", () => {
        const added = collectDestructuredRepoParams(SRC_ROOT).filter((hit) => !DESTRUCTURED_LEDGER.has(hit.file));
        assert.deepEqual(added, [], "仓储不许藏在解构参数里传：依赖经取值属性取（this.repos.get(…)），事务里用取件口 tx.get(…)");
    });

    it("解构参数账本里的条目都还在欠账", () => {
        const present = new Set(collectDestructuredRepoParams(SRC_ROOT).map((hit) => hit.file));
        const stale = [...DESTRUCTURED_LEDGER].filter((key) => !present.has(key));
        assert.deepEqual(stale, [], "这些文件已经不在解构参数里收仓储，请从账本里删键");
    });

    it("守卫有牙：返回 Promise 的函数成员被抓到，同步函数成员放行", () => {
        const tmp = mkdtempSync(join(tmpdir(), "nm-async-members-"));
        try {
            const write = (rel: string, text: string) => {
                const full = join(tmp, rel);
                mkdirSync(join(full, ".."), { recursive: true });
                writeFileSync(full, text);
            };
            write("internal/domain/component/chat/args.ts", "interface Args<T> {\n    id: string;\n    getExisting: () => Promise<Result<T, AppError>>;\n    update: (id: string) => Promise<boolean>;\n}\nexport type Pair = { tag: (id: string) => string };\n");
            write("internal/domain/component/chat/pure.ts", "export interface Rule {\n    matches: (name: string) => boolean;\n}\n");
            assert.deepEqual(collectAsyncMembers(tmp), [{ file: "internal/domain/component/chat/args.ts", lines: [3, 4] }]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });

    it("守卫有牙：解构参数里的仓储字段被抓到，取件口与普通字段放行", () => {
        const tmp = mkdtempSync(join(tmpdir(), "nm-destructured-"));
        try {
            const write = (rel: string, text: string) => {
                const full = join(tmp, rel);
                mkdirSync(join(full, ".."), { recursive: true });
                writeFileSync(full, text);
            };
            write("internal/domain/manager/chat/a.manager.ts", "export const A = {\n    write: async (deps: unknown, { checkpointRepo: writeRepo, signal }: Args): Promise<void> => {},\n    read: async ({ limit, offset }: Page): Promise<void> => {},\n};\n");
            write("internal/domain/manager/chat/b.manager.ts", "async function run({ vfs }: Tx): Promise<void> {}\n");
            assert.deepEqual(collectDestructuredRepoParams(tmp), [{ file: "internal/domain/manager/chat/a.manager.ts", lines: [2] }]);
        } finally {
            rmSync(tmp, { recursive: true, force: true });
        }
    });
});
