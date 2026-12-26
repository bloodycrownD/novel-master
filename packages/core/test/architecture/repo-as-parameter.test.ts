/**
 * 仓储不当参数传守卫（负责人 2026-12-13 指出 ParentDirs.ensure(repo, …) 与 ensureProjectDirs(vfs, …)
 * 这类写法后补；规矩见对象装配方案：依赖经取值属性取，调用时才知道的值才是方法参数，事务取件口
 * 只许出现在标了 @Transactional 的方法上）。
 *
 * 规则一：domain 的 manager、component、model 与 api 的 service、model 里，任何函数或方法的参数
 * 都不许是仓储类型。仓储类型按定义位置认——类型解析之后，声明落在 internal/domain/repository/<功能>/
 * 的 port/ 或 impl/ 下就是仓储（含别名及其类型实参、泛型盒/数组/Record/Pick/Omit/元组拆实参、
 * extends 基链、交叉类型里的成员、解构字段的类型；参数不解构时，参数对象成员里的仓储同抓；
 * 回调类型定义在扫描目录外时参数上只剩类型引用，沿类型解析挖到回调签名的参数、收仓储同抓）。
 * 取件口 TxRepositories 本身不是仓储类型，放行——整只收取件口是 @Transactional 的合法形态，
 * 不深入其成员；从它解构出来的字段类型是仓储，照抓。
 *
 * 规则二：component 与 model 是纯逻辑层，不许在类型上声明返回 Promise 的函数成员或函数参数
 * （`getExisting: () => Promise<…>` 与方法签名 `load(): Promise<…>`）——闭包包着仓储递进来也是
 * 当参数传。用 TypeScript 语法树认（接口、对象类型字面量、类型别名的成员）：联合或括号裹着的
 * 函数形态（`load?: (() => Promise<…>) | null`、`load(): Promise<…> | null`）与同文件类型别名
 * 指到的函数形态（`type Fetcher = () => Promise<…>` 后 `fetch: Fetcher`）照抓；接口 extends 到
 * 异步基口也抓，基口住在 manager、repo 这些不扫的目录按裸名字跟继承链，记在声明行上。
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
const REPO_DECL_RE = /(^|\/)internal\/domain\/repository\/[^/]+\/(port|impl)\//;

/** 规则一的存量欠账：还有函数把仓储声明成参数的文件。 */
const TYPED_LEDGER = new Set<string>([
    // 2026-12-14 对账清账：其余 39 键已逐条对照源码核实归位（参数只剩取件口
    // repos/tx: TxRepositories、业务 DTO 与窄切片；component/compaction-conditions
    // 三件套整迁 api/service/compaction-conditions/impl 且新址归位），键已删。
    // 2026-12-25 随 chat/session/message/compaction-conditions 服务化迁移与 agent 链
    // 重构登记：查询/更新 DTO 经 Omit<Pick<RepoQuery,…>> 别名实参携带仓储树声明的行类型
    // （SessionQuery 等住在 repository/<域>/port），参数按机械规则命中；类型归位欠账
    // 由收口清偿（把查询 DTO 的声明真源搬出仓储树后删键）。
    "api/service/chat/impl/session-runtime.service.ts",
    "api/service/chat/port/runtime-slice.port.ts",
    "api/service/compaction-conditions/impl/compaction-conditions.service.ts",
    "api/service/compaction-conditions/port/conditions.service.port.ts",
    "api/service/message/impl/message-runtime.service.ts",
    "api/service/session/impl/session.service.ts",
    "api/service/session/port/session.port.ts",
    "internal/domain/manager/agent/agent-runner.manager.ts",
    "internal/domain/manager/agent/chat-agent-session.manager.ts",
    "internal/domain/manager/agent/ephemeral-overlay-agent-session.manager.ts",
    "internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.ts",
    "internal/domain/manager/message/message.manager.ts",
    "internal/domain/manager/model/llm-protocol.manager.ts",
    "internal/domain/manager/session/session.manager.ts",
]);

/** 规则二的存量欠账：类型上还带着异步函数成员的纯逻辑层文件。 */
const ASYNC_MEMBER_LEDGER = new Set<string>([
    // 2026-12-14 对账清账：22 键已逐条对照源码核实归位——留址的成员已改纯数据/同步探针；
    // 其余整迁登记在案（abort→api/common/cancel、kkv→api/common、persistent-state→
    // repo 端口、sksp→api/driver、vfs 历史绑定→service 端口、触发器→api/service/impl、
    // tool/kkv-reader/vfs/workplace 能力接口→manager、纯数据留 api/model），键已删。
    // 2026-12-25 随 agent 流式半行合并器登记：coalescer 类型带 async 写会话成员
    // （节流落库是 IO），归位欠账由收口清偿。
    "internal/domain/component/agent/agent-stream-row.coalescer.ts",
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
        for (const declaration of type.aliasSymbol.getDeclarations()?.filter(ts.isTypeAliasDeclaration) ?? []) {
            const target = checker.getTypeFromTypeNode(declaration.type);
            if (isRepoType(checker, target, srcRoot, depth + 1)) return true;
            // 目标可能是实例化过的映射类型（Record/Pick/Omit 这类别名盒），成员枚举不出来——按语法拆别名声明的类型实参。
            if (ts.isTypeReferenceNode(declaration.type)) {
                for (const argument of declaration.type.typeArguments ?? []) {
                    if (isRepoType(checker, checker.getTypeFromTypeNode(argument), srcRoot, depth + 1)) return true;
                }
            }
        }
    }
    // 别名实参：Pick<Repo, …> 这类工具类型实例化成匿名映射类型，实参挂在 aliasTypeArguments 上。
    if (type.aliasTypeArguments !== undefined && type.aliasTypeArguments.some((argument) => isRepoType(checker, argument, srcRoot, depth + 1))) return true;
    // 泛型引用拆实参：Box<Repo>、Record<string, Repo>、Repo[]（Array 引用）、元组。
    const reference = type as ts.Type & { readonly target?: ts.Type; readonly typeArguments?: readonly ts.Type[] };
    if (reference.target !== undefined && reference.typeArguments !== undefined) {
        if (isRepoType(checker, reference.target, srcRoot, depth + 1)) return true;
        if (reference.typeArguments.some((argument) => isRepoType(checker, argument, srcRoot, depth + 1))) return true;
    }
    const symbol = type.symbol;
    if (symbol === undefined) return false;
    const declarations = symbol.getDeclarations() ?? [];
    const declaredInRepoDir = declarations.some(
        (declaration) =>
            (ts.isInterfaceDeclaration(declaration) || ts.isClassDeclaration(declaration)) &&
            REPO_DECL_RE.test(relative(srcRoot, declaration.getSourceFile().fileName).replace(/\\/g, "/")),
    );
    if (declaredInRepoDir) return true;
    // extends 基链：interface RepoView extends VfsEntryPort 的视图类型跟到基口。
    for (const declaration of declarations) {
        if (!ts.isInterfaceDeclaration(declaration) && !ts.isClassDeclaration(declaration)) continue;
        for (const heritage of declaration.heritageClauses ?? []) {
            for (const typeExpr of heritage.types) {
                if (isRepoType(checker, checker.getTypeFromTypeNode(typeExpr), srcRoot, depth + 1)) return true;
            }
        }
    }
    return false;
}

/** 取件口 TxRepositories（name+alias 双查）：整只收取件口是 @Transactional 的合法形态，
 *  不深入其成员找仓储；成员里的仓储只在解构时按字段认，照抓。 */
function isTxRepositories(checker: ts.TypeChecker, type: ts.Type): boolean {
    if (type.symbol?.name === "TxRepositories") return true;
    if (type.aliasSymbol !== undefined) {
        if (type.aliasSymbol.name === "TxRepositories") return true;
        const targets = type.aliasSymbol.getDeclarations()?.filter(ts.isTypeAliasDeclaration).map((declaration) => checker.getTypeFromTypeNode(declaration.type)) ?? [];
        if (targets.some((target) => target.symbol?.name === "TxRepositories")) return true;
    }
    if (type.isUnion()) return type.types.some((member) => isTxRepositories(checker, member));
    return false;
}

/** 回调（函数类型或带调用签名的类型）的参数里是不是收着仓储：闭包包着仓储递进来，与把仓储
 *  直接声明成参数同性质。回调类型定义在扫描目录外时，参数上只剩类型引用（`h: Handler`），
 *  isRepoType 不挖函数成员的签名参数，只能沿类型解析跟别名目标、拆签名参数；回调参数收
 *  取件口 TxRepositories 照放行。 */
function signatureParamCarriesRepo(checker: ts.TypeChecker, type: ts.Type, srcRoot: string, depth = 0): boolean {
    if (depth > 4) return false;
    if (type.isUnionOrIntersection()) return type.types.some((member) => signatureParamCarriesRepo(checker, member, srcRoot, depth + 1));
    if (type.aliasSymbol !== undefined) {
        for (const declaration of type.aliasSymbol.getDeclarations()?.filter(ts.isTypeAliasDeclaration) ?? []) {
            if (signatureParamCarriesRepo(checker, checker.getTypeFromTypeNode(declaration.type), srcRoot, depth + 1)) return true;
        }
    }
    return checker.getSignaturesOfType(type, ts.SignatureKind.Call).some((signature) =>
        signature.parameters.some((parameter) => {
            const parameterType = checker.getTypeOfSymbol(parameter);
            return !isTxRepositories(checker, parameterType) && isRepoType(checker, parameterType, srcRoot);
        }),
    );
}

/** 参数对象成员上收仓储：成员本身是仓储，或成员是回调且回调参数收仓储。 */
function memberCarriesRepo(checker: ts.TypeChecker, type: ts.Type, srcRoot: string): boolean {
    return isRepoType(checker, type, srcRoot) || signatureParamCarriesRepo(checker, type, srcRoot);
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
            if (symbol !== undefined) {
                const fieldType = checker.getTypeOfSymbolAtLocation(symbol, element);
                if (isRepoType(checker, fieldType, srcRoot) || signatureParamCarriesRepo(checker, fieldType, srcRoot)) typed.push(lineOf(element));
            }
        }
        return;
    }
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol === undefined || param.type === undefined) return;
    const type = checker.getTypeOfSymbolAtLocation(symbol, param);
    const paramItself = isRepoType(checker, type, srcRoot);
    // 参数不解构时深入参数对象成员（VfsTreeCopyParams.repo 这类：仓储藏在命名参数对象里；回调
    // 成员沿签名参数挖，回调类型定义在扫描目录外时参数上只剩引用）；整只 TxRepositories
    // 取件口放行，不深入。参数本身就是回调（裸函数别名/带调用签名的接口）时回调参数同挖。
    const memberCarries = !paramItself && !isTxRepositories(checker, type) && checker.getPropertiesOfType(type).some((property) => memberCarriesRepo(checker, checker.getTypeOfSymbol(property), srcRoot));
    const callbackCarries = !paramItself && !isTxRepositories(checker, type) && signatureParamCarriesRepo(checker, type, srcRoot);
    if (paramItself || memberCarries || callbackCarries) typed.push(lineOf(param));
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

/** 返回类型是不是 Promise：联合与括号也拆开看（`Promise<X> | null` 同样是异步成员）。 */
function isPromiseType(node: ts.TypeNode): boolean {
    if (ts.isParenthesizedTypeNode(node)) return isPromiseType(node.type);
    if (ts.isUnionTypeNode(node)) return node.types.some(isPromiseType);
    return ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Promise";
}

/** 同文件里的类型别名声明表：别名成员（`fetch: Fetcher`）跟到目标才认得出函数形态。 */
function fileAliasDecls(source: ts.SourceFile): Map<string, ts.TypeAliasDeclaration> {
    const aliases = new Map<string, ts.TypeAliasDeclaration>();
    const visit = (node: ts.Node): void => {
        if (ts.isTypeAliasDeclaration(node)) aliases.set(node.name.text, node);
        ts.forEachChild(node, visit);
    };
    visit(source);
    return aliases;
}

/** 类型节点里的函数类型节点：括号与联合拆开看（`(() => Promise<X>) | null`），同文件别名跟到
 *  目标（`type Fetcher = () => Promise<void>`），seen 防别名互指成环。 */
function fnTypeNodes(node: ts.TypeNode | undefined, aliases: ReadonlyMap<string, ts.TypeAliasDeclaration>, seen: ReadonlySet<string>): readonly ts.FunctionTypeNode[] {
    if (node === undefined) return [];
    if (ts.isParenthesizedTypeNode(node)) return fnTypeNodes(node.type, aliases, seen);
    if (ts.isUnionTypeNode(node)) return node.types.flatMap((member) => fnTypeNodes(member, aliases, seen));
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
        const alias = aliases.get(node.typeName.text);
        if (alias !== undefined && !seen.has(alias.name.text)) return fnTypeNodes(alias.type, aliases, new Set([...seen, alias.name.text]));
    }
    return ts.isFunctionTypeNode(node) ? [node] : [];
}

/** 类型成员的行号：返回 Promise 的函数类型成员（含联合里的函数、同文件别名指到的函数形态）。 */
function asyncMemberLines(typeNode: ts.Node, aliases: ReadonlyMap<string, ts.TypeAliasDeclaration>): number[] {
    const members = ts.isInterfaceDeclaration(typeNode) || ts.isTypeAliasDeclaration(typeNode) || ts.isTypeLiteralNode(typeNode) ? (typeNode as { members?: ts.NodeArray<ts.TypeElement> }).members : undefined;
    if (members === undefined) return [];
    const lines: number[] = [];
    for (const member of members) {
        if (ts.isPropertySignature(member)) {
            if (fnTypeNodes(member.type, aliases, new Set()).some((fn) => isPromiseType(fn.type))) lines.push(lineOf(member));
        } else if (ts.isMethodSignature(member)) {
            // 方法签名形态 `load(): Promise<X>`——与属性箭头形态同性质。
            const type = member.type;
            if (type !== undefined && isPromiseType(type)) lines.push(lineOf(member));
        }
    }
    return lines;
}

/** 接口继承链信息：基口可能住在 manager、repo 这些不扫的目录里，按裸名字跨文件跟 extends
 *  （规则二没有类型检查器，纯语法认；接口重名按最后声明算，是这套认法的已知边界）。 */
interface InterfaceDeclInfo {
    ownAsyncLines: number[];
    baseNames: string[];
}

function interfaceBaseNames(declaration: ts.InterfaceDeclaration): string[] {
    const names: string[] = [];
    for (const clause of declaration.heritageClauses ?? []) for (const type of clause.types) if (ts.isIdentifier(type.expression)) names.push(type.expression.text);
    return names;
}

/** 继承链上有没有异步基口：基口自身带异步成员即中，再往它的基口递（seen 防基口互指成环）。 */
function inheritsAsync(baseNames: readonly string[], interfaces: ReadonlyMap<string, InterfaceDeclInfo>, seen: ReadonlySet<string>): boolean {
    return baseNames.some((name) => {
        if (seen.has(name)) return false;
        const info = interfaces.get(name);
        if (info === undefined) return false;
        if (info.ownAsyncLines.length > 0) return true;
        return inheritsAsync(info.baseNames, interfaces, new Set([...seen, name]));
    });
}

/** 规则二的收集器：纯逻辑层里在类型上声明了异步函数成员的文件与行号；接口还跟 extends——
 *  空接口继承异步基口同样是把异步递进纯逻辑层，记在接口声明行上。 */
function collectAsyncMembers(srcRoot: string, dirs: readonly string[] = ASYNC_MEMBER_DIRS): RepoParamHit[] {
    const sources = new Map<string, ts.SourceFile>();
    const interfaces = new Map<string, InterfaceDeclInfo>();
    for (const file of [...walkTsFiles(join(srcRoot, "internal")), ...walkTsFiles(join(srcRoot, "api"))]) {
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        sources.set(file, source);
        const aliases = fileAliasDecls(source);
        const visit = (node: ts.Node): void => {
            if (ts.isInterfaceDeclaration(node)) interfaces.set(node.name.text, {ownAsyncLines: asyncMemberLines(node, aliases), baseNames: interfaceBaseNames(node)});
            ts.forEachChild(node, visit);
        };
        visit(source);
    }
    const hits: RepoParamHit[] = [];
    for (const dir of dirs) {
        for (const file of walkTsFiles(join(srcRoot, dir))) {
            const source = sources.get(file) ?? ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
            const aliases = fileAliasDecls(source);
            const lines: number[] = [];
            const visit = (node: ts.Node): void => {
                if (ts.isInterfaceDeclaration(node)) {
                    lines.push(...asyncMemberLines(node, aliases));
                    if (inheritsAsync(interfaceBaseNames(node), interfaces, new Set())) lines.push(lineOf(node));
                } else if (ts.isTypeAliasDeclaration(node) || ts.isTypeLiteralNode(node)) {
                    lines.push(...asyncMemberLines(node, aliases));
                }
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
    "internal/domain/repository/vfs/port/vfs-entry.port.ts": "export interface VfsEntryPort {\n    findByPath(path: string): Promise<string | null>;\n}\n",
    "internal/domain/repository/vfs/index.ts": "export type { VfsEntryPort } from \"./port/vfs-entry.port.js\";\n",
    "internal/infra/tdbc/ports/repository-manager.port.ts": "import type { VfsEntryPort } from \"@/internal/domain/repository/vfs/index.js\";\n\nexport interface TxRepositories {\n    vfs: VfsEntryPort;\n    limit: number;\n}\n",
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
                    'import type { VfsEntryPort } from "@/internal/domain/repository/vfs/index.js";',
                    "type Alias = VfsEntryPort;",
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

    it("守卫有牙（规则一补牙）：泛型盒/Record/Pick/Omit/元组/数组/extends/参数对象成员都抓到，整只 TxRepositories 取件口放行", () => {
        const fixture: Record<string, string> = {
            ...FIXTURE_REPOS,
            "internal/domain/manager/vfs/b.manager.ts": [
                'import type { VfsEntryPort } from "@/internal/domain/repository/vfs/index.js";',
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                "type Box<T> = { value: T };",
                "type RepoBox = Box<VfsEntryPort>;",
                "type Lookup = Record<string, VfsEntryPort>;",
                'type ById = Pick<VfsEntryPort, "findByPath">;',
                'type Rest = Omit<VfsEntryPort, "findByPath">;',
                "type Pair = [VfsEntryPort, number];",
                "interface RepoView extends VfsEntryPort {}",
                "type Opts = { repo: VfsEntryPort; limit: number };",
                "export const B = {",
                "    a: async (box: RepoBox): Promise<void> => {},",
                "    b: async (lookup: Lookup): Promise<void> => {},",
                "    c: async (byId: ById): Promise<void> => {},",
                "    h: async (rest: Rest): Promise<void> => {},",
                "    i: async (pair: Pair): Promise<void> => {},",
                "    d: async (view: RepoView): Promise<void> => {},",
                "    e: async (opts: Opts): Promise<void> => {},",
                "    f: async (list: readonly VfsEntryPort[]): Promise<void> => {},",
                "    g: async (tx: TxRepositories): Promise<void> => {},",
                "};",
                "",
            ].join("\n"),
        };
        withFixture(fixture, (root) => {
            assert.deepEqual(
                paramHits(root, ["internal/domain/manager"]).typed,
                [{ file: "internal/domain/manager/vfs/b.manager.ts", lines: [12, 13, 14, 15, 16, 17, 18, 19] }],
                "泛型盒/Record/Pick/Omit/元组/extends 视图/参数对象成员/数组各形态都要被抓到；整只 TxRepositories 取件口放行（g 不入列）",
            );
        });
    });

    it("守卫有牙（规则一 callback 补牙）：回调类型定义在扫描目录外，manager 收它的参数照样抓到；同文件定义的对照组按类型声明行抓", () => {
        const fixture: Record<string, string> = {
            ...FIXTURE_REPOS,
            "internal/infra/callbacks/callbacks.port.ts": [
                'import type { VfsEntryPort } from "@/internal/domain/repository/vfs/index.js";',
                "",
                "export type Handler = { run: (repo: VfsEntryPort) => Promise<void> };",
                "export type HandlerFn = (repo: VfsEntryPort) => Promise<void>;",
                "",
            ].join("\n"),
            "internal/domain/manager/vfs/c.manager.ts": [
                'import type { Handler, HandlerFn } from "@/internal/infra/callbacks/callbacks.port.js";',
                "",
                "export const C = {",
                "    handle: async (h: Handler): Promise<void> => {},",
                "    run: async (fn: HandlerFn): Promise<void> => {},",
                "};",
                "",
            ].join("\n"),
            "internal/domain/manager/vfs/d.manager.ts": [
                'import type { VfsEntryPort } from "@/internal/domain/repository/vfs/index.js";',
                "type Local = { run: (repo: VfsEntryPort) => Promise<void> };",
                "export const D = {",
                "    handle: async (h: Local): Promise<void> => {},",
                "};",
                "",
            ].join("\n"),
        };
        withFixture(fixture, (root) => {
            assert.deepEqual(
                paramHits(root, ["internal/domain/manager"]).typed,
                [
                    { file: "internal/domain/manager/vfs/c.manager.ts", lines: [4, 5] },
                    { file: "internal/domain/manager/vfs/d.manager.ts", lines: [2, 4] },
                ],
                "回调类型（对象成员函数与裸函数别名）定义在 infra 等非扫描目录时，manager 里收它的参数要按参数行抓到；定义在扫描目录内时类型声明行与参数行都抓",
            );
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

    it("守卫有牙（规则二补牙）：方法签名形态 load(): Promise<X> 被抓到，同步方法放行", () => {
        withFixture(
            {
                "internal/domain/component/chat/methods.ts": "interface Loader {\n    load(): Promise<string>;\n    sync(): string;\n    ready: () => Promise<boolean>;\n}\n",
            },
            (root) => {
                assert.deepEqual(collectAsyncMembers(root), [{ file: "internal/domain/component/chat/methods.ts", lines: [2, 4] }], "方法签名与属性箭头两种形态都抓到；同步方法放行");
            },
        );
    });

    it("守卫有牙（规则二再补牙）：联合裹着的函数、同文件别名的函数、extends 到不扫目录的异步基口都抓到", () => {
        withFixture(
            {
                "internal/domain/manager/chat/async-port.manager.ts": "export interface ManagerAsyncPort {\n    work(): Promise<void>;\n}\n",
                "internal/domain/component/chat/unions.ts": "interface Opt {\n    load?: (() => Promise<string>) | null;\n    pull(): Promise<string> | null;\n}\n",
                "internal/domain/component/chat/alias.ts": "type Fetcher = () => Promise<void>;\ninterface Client {\n    fetch: Fetcher;\n    sync: () => void;\n}\n",
                "internal/domain/component/chat/extends.ts": 'import type { ManagerAsyncPort } from "@/internal/domain/manager/chat/async-port.manager.js";\n\ninterface View extends ManagerAsyncPort {}\n',
            },
            (root) => {
                assert.deepEqual(
                    collectAsyncMembers(root),
                    [
                        { file: "internal/domain/component/chat/alias.ts", lines: [3] },
                        { file: "internal/domain/component/chat/extends.ts", lines: [3] },
                        { file: "internal/domain/component/chat/unions.ts", lines: [2, 3] },
                    ],
                    "联合里的函数属性与方法返回联合带 Promise、别名函数成员、extends 异步基口（基口住不扫的 manager）都抓到，各自记成员行/声明行；同步成员放行",
                );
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
