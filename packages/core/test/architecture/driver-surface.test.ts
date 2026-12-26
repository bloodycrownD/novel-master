/**
 * 驱动出口表面守卫（driver-system spec §0 已拍板 + §A.4，2026-12-13）。
 *
 * 三条规则（A.4 逐条落守卫，守卫按「引用了什么」写）：
 * ① api/driver/ 下每个文件只许出现接口、类型、错误类和登记表常量：错误类（extends Error）
 *    以外的类声明判红（A.4 牙口点名的前出口写法——BaseSqliteSecretStore 抽象基类、
 *    FamilyRegistryContainer 带 Map 状态的管理器类——都靠这一刀抓回）；同文件声明的类被
 *    new、或引 manager/ / repo/ 实现目录，判红。类表达式（`export const X = class …`）与
 *    出口常量对象字面量里的实现成员（async 函数成员、`fetch: globalThis.fetch` 一类外部值
 *    捕获）是同一性质的换写法，同样判红；登记表常量的合法成员（同步方法、getter、字面量
 *    数据）放行。出口文件里 new 任何 import 进来的类也判红（2026-12-13 负责人裁定：
 *    字符折算估算是被多个管理器复用的原子能力，归管理器层，驱动登记表不预注册默认工厂，
 *    没挂驱动时家族表就是空的）——刀口是「出口文件里住实现」「引内部实现目录」与
 *    「出口里自己造实现实例」，`new Map()` 这类运行环境自带的不在刀口内。
 * ② 核心包 internal/ 与 api/service/ 里不许出现具体平台调用：XMLHttpRequest、react-native、
 *    node:crypto——只许在驱动小包、应用端 driver/ 目录和 api/driver/driver-kit/ 里（sksp-node 的
 *    node:crypto 在 src/api/driver/driver-kit/，结构性不进这两棵扫描树）。牙口：原 llm-sse-transport
 *    的 XMLHttpRequest 分支写法必须被抓到。
 * ③ 依赖方向反转（A.1）：api/driver 下的文件只许引用 api/common 与 api/model（同目录兄弟
 *    端口文件是端口对端口，sksp 引 tdbc 的 Row 形状已在上波落位，一并放行）；引 internal/
 *    或 api/service/ 判红。「核心包源码只许从 api/driver 取端口和登记表」由 ① 结构性保证
 *    ——api/driver 里只有端口、类型、错误类与登记表可被 import。
 *
 * 全树零命中断言已打开（不静默跳过、不缩范围）；AesGcm 的 node:crypto 已于 2026-12-14 收口
 * 归位 api/driver/driver-kit/sksp-crypto.ts（主代理裁定，负责人合并时交代），internal/ 下不再有
 * 任何平台调用。夹具用例往临时目录写同一形态的树跑同一套收集器，证明守卫有牙
 * （common-surface / domain-layer-direction 同款做法）。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const SRC_ROOT = join(import.meta.dirname, "../../src");

/** 平台调用形态（按「调用/导入」匹配，不咬纯注释提及——A.4 判的是调用，文档注释提到不算）：
 * XMLHttpRequest 按标识符（RN 环境探测的代码形态）；react-native 与 node:crypto 按模块
 * 说明符（import/export from、require()、动态 import()、裸 import）。 */
const PLATFORM_TOKEN_RE = [
    /\bXMLHttpRequest\b/,
    /["']react-native["']/,
    /(?:from|require|import)\s*\(?\s*["']node:crypto["']/,
] as const;

interface Violation {
    rel: string;
    line: number;
    rule: string;
    what: string;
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

const IMPORT_SPEC_RE = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+[\w$]+|\*\s*|[\w$]+)\s*(?:,\s*(?:\{[^}]*\}|[\w$]+))?\s*from\s*["']([^"']+)["']/g;
const BARE_IMPORT_RE = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;

function importSpecs(src: string): { spec: string; line: number }[] {
    const found: { spec: string; index: number }[] = [];
    for (const re of [IMPORT_SPEC_RE, BARE_IMPORT_RE]) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(src)) !== null) found.push({ spec: m[1], index: m.index });
    }
    // 说明符匹配锚在前一行末尾的换行符上（(?:^|\n)），锚位本身算下一行的第 1 个字符。
    return found.sort((a, b) => a.index - b.index).map(({ spec, index }) => ({ spec, line: src.slice(0, index).split("\n").length + (src[index] === "\n" ? 1 : 0) }));
}

function resolveTarget(rootDir: string, fromFile: string, spec: string): string | null {
    const base = spec.startsWith("@/") ? join(rootDir, spec.slice(2)) : resolve(dirname(fromFile), spec);
    const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", join(base, "index.ts")];
    return candidates.find((c) => existsSync(c)) ?? null;
}

function hasErrorHeritage(sf: ts.SourceFile, cls: ts.ClassDeclaration | ts.ClassExpression): boolean {
    for (const heritage of cls.heritageClauses ?? []) {
        if (heritage.token !== ts.SyntaxKind.ExtendsKeyword) continue;
        for (const typeExpr of heritage.types) {
            const name = typeExpr.expression.getText(sf);
            if (name === "Error") return true;
        }
    }
    return false;
}

/**
 * ① 的成员级刀口（登记表常量对象字面量里不许出现的实现形态）：async 函数成员（出口常量
 * 做登记转手，不做 IO）与外部值捕获成员（`fetch: globalThis.fetch` 这类引用初始化、简写
 * 成员 `{ fetch }`——把运行环境能力当数据成员带进出口）。同步方法、getter、字面量数据放行。
 */
function objectLiteralImplementationWhat(member: ts.ObjectLiteralElementLike): string | null {
    if (ts.isPropertyAssignment(member)) {
        const name = member.name?.getText() ?? "(anonymous)";
        const init = member.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
            return (init.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ? `${name}：async 函数成员` : null;
        }
        if (ts.isIdentifier(init) || ts.isPropertyAccessExpression(init)) return `${name}：捕获外部值（${init.getText()}）`;
        return null;
    }
    if (ts.isShorthandPropertyAssignment(member)) return `${member.name.getText()}：简写成员捕获外部值`;
    if (ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member)) {
        const name = member.name?.getText() ?? "(anonymous)";
        return (member.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ? `${name}：async 函数成员` : null;
    }
    return null;
}

/** ① 的收集器：api/driver/*.ts 逐文件——非错误类的类声明、同文件类被 new、引 manager/ 或 repo/ 实现目录的 import，各记一条。 */
function collectDriverExitViolations(rootDir: string): Violation[] {
    const violations: Violation[] = [];
    const driverDir = join(rootDir, "api/driver");
    for (const file of walkTsFiles(driverDir)) {
        const rel = relPosix(rootDir, file);
        // 例外（2026-12-13，由负责人亲自放置）：api/driver/driver-kit/ 是负责人从 src/driver-kit/
        // 搬入本目录的实现底座子包（BaseSqliteSecretStore 抽象基类、SkspNodeFactory 工厂类与
        // 引 manager 实现的 import 住这里），①「出口只放端口」的刀口不适用于这个子目录；
        // api/driver 其余文件的限制一个字不改。
        if (rel.startsWith("api/driver/driver-kit/")) continue;
        const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const localClassNames = new Set<string>();
        const importedNames = new Set<string>();
        for (const st of sf.statements) {
            if (ts.isClassDeclaration(st) && st.name != null) localClassNames.add(st.name.text);
            if (ts.isImportDeclaration(st) && st.importClause != null) {
                if (st.importClause.name != null) importedNames.add(st.importClause.name.text);
                const bindings = st.importClause.namedBindings;
                if (bindings != null && ts.isNamedImports(bindings)) for (const element of bindings.elements) importedNames.add(element.name.text);
                if (bindings != null && ts.isNamespaceImport(bindings)) importedNames.add(bindings.name.text);
            }
        }
        for (const { spec, line } of importSpecs(sf.text)) {
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) continue;
            const targetRel = relPosix(rootDir, target);
            if (/^internal\/domain\/(manager|repository|repo)\//.test(targetRel)) {
                violations.push({ rel, line, rule: "引实现目录", what: `${rel}(${line}) -> ${spec}` });
            }
        }
        for (const statement of sf.statements) {
            if (!ts.isVariableStatement(statement) || (ts.getCombinedModifierFlags(statement as unknown as ts.Declaration) & ts.ModifierFlags.Export) === 0) continue;
            for (const declaration of statement.declarationList.declarations) {
                let init = declaration.initializer;
                while (init != null && (ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isNonNullExpression(init))) init = init.expression;
                if (init == null || !ts.isObjectLiteralExpression(init)) continue;
                for (const member of init.properties) {
                    const what = objectLiteralImplementationWhat(member);
                    if (what != null) {
                        violations.push({ rel, line: sf.getLineAndCharacterOfPosition(member.getStart(sf)).line + 1, rule: "实现常量", what: `${rel}: const ${declaration.name.getText()} = { … }（${what}）` });
                    }
                }
            }
        }
        const visit = (node: ts.Node): void => {
            if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && !hasErrorHeritage(sf, node)) {
                const name = node.name?.text ?? "(anonymous)";
                violations.push({ rel, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, rule: "实现类", what: `${rel}: class ${name}（错误类以外的类不许住驱动出口）` });
            }
            if (ts.isNewExpression(node)) {
                const target = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) ? node.expression.expression.text : null;
                if (target != null && (localClassNames.has(target) || importedNames.has(target))) {
                    violations.push({ rel, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, rule: "new 实现类", what: `${rel}: new ${node.expression.getText()}()` });
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    return violations;
}

/** ② 的收集器：internal/** 与 api/service/** 逐行扫平台调用（XMLHttpRequest / react-native / node:crypto）。 */
function collectPlatformCallViolations(rootDir: string): Violation[] {
    const violations: Violation[] = [];
    for (const tree of ["internal", "api/service"]) {
        for (const file of walkTsFiles(join(rootDir, tree))) {
            const rel = relPosix(rootDir, file);
            const lines = readFileSync(file, "utf8").split("\n");
            lines.forEach((lineText, index) => {
                for (const re of PLATFORM_TOKEN_RE) {
                    if (re.test(lineText)) {
                        violations.push({ rel, line: index + 1, rule: "平台调用", what: `${rel}(${index + 1})：${lineText.trim()}` });
                        break;
                    }
                }
            });
        }
    }
    return violations;
}

/** ③ 的收集器：api/driver/*.ts 的 import 解析只许落 api/common、api/model、api/driver（兄弟端口文件）；引 internal/、api/service/ 或其他 src 子树判红。 */
function collectDriverImportFaceViolations(rootDir: string): Violation[] {
    const violations: Violation[] = [];
    const driverDir = join(rootDir, "api/driver");
    for (const file of walkTsFiles(driverDir)) {
        const rel = relPosix(rootDir, file);
        // 例外（2026-12-13，由负责人亲自放置）：api/driver/driver-kit/ 两个文件是负责人从
        // src/driver-kit/ 亲自搬入的实现底座子包，它们引用核心包 internal 模块（TdbcTemplate /
        // SqlTemplateParser / 生成的 sksp mapper / AesGcm）是这次放置的直接结果——只豁免
        // 这个子目录；api/driver 其余文件「只许引 api/common 与 api/model（含兄弟端口文件）」
        // 的限制一个字不改，「引 internal 会被抓到」的牙口由下方夹具用例继续钉住。
        if (rel.startsWith("api/driver/driver-kit/")) continue;
        for (const { spec, line } of importSpecs(readFileSync(file, "utf8"))) {
            const target = resolveTarget(rootDir, file, spec);
            if (target == null) continue; // 悬空 import 由编译期与 test 树存在性守卫兜底
            const targetRel = relPosix(rootDir, target);
            if (targetRel.startsWith("api/common/") || targetRel.startsWith("api/model/") || targetRel.startsWith("api/driver/")) continue;
            // 负责人裁定（common 归位）：createDriverRegistry 搬回 internal/infra/driver-registry.ts，api/driver 三个出口薄转登记表必须引它；只放行这一个文件，其余 internal 仍红。
            if (targetRel === "internal/infra/driver-registry.ts") continue;
            violations.push({ rel, line, rule: "引用面越界", what: `${rel}(${line}) -> ${spec}（落 ${targetRel}）` });
        }
    }
    return violations;
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-driver-surface-"));
    for (const [rel, src] of Object.entries(files)) {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, src);
    }
    return root;
}

function withCollectors(files: Record<string, string>): { exit: string[]; platform: string[]; face: string[] } {
    const root = fixtureRoot(files);
    try {
        return {
            exit: collectDriverExitViolations(root).map((v) => v.what).sort(),
            platform: collectPlatformCallViolations(root).map((v) => v.what).sort(),
            face: collectDriverImportFaceViolations(root).map((v) => v.what).sort(),
        };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

describe("驱动出口表面守卫（driver-system A.4）", () => {
    it("①：api/driver 全部文件只放端口、类型、错误类与登记表常量（实现类、new 实现类、引 manager/repo 实现目录为零）", () => {
        const violations = collectDriverExitViolations(SRC_ROOT);
        const report = violations.map((v) => v.what).join("\n");
        assert.equal(
            violations.length,
            0,
            `api/driver 出现端口以外的实现（A.4①）：\n${report}\n——驱动只是「各平台不一样的能力」，出口只放端口与登记入口；实现住驱动小包与应用端 driver/ 目录`,
        );
    });

    it("②：internal/** 与 api/service/** 零平台调用（XMLHttpRequest / react-native / node:crypto；平台件只许住驱动小包、应用端 driver/ 与 api/driver/driver-kit/）", () => {
        const violations = collectPlatformCallViolations(SRC_ROOT);
        const report = violations.map((v) => v.what).join("\n");
        assert.equal(
            violations.length,
            0,
            `核心包内部出现具体平台调用（A.4②）：\n${report}\n——平台件撤到驱动小包、应用端 driver/ 目录或 api/driver/driver-kit/（sksp-node 与其加密件 AesGcm 的 node:crypto 在 src/api/driver/driver-kit/，不在扫描树内）`,
        );
    });

    it("③：api/driver 的 import 只落 api/common、api/model 与同目录端口文件（依赖方向反转：出口不引 internal 与 api/service）", () => {
        const violations = collectDriverImportFaceViolations(SRC_ROOT);
        const report = violations.map((v) => v.what).join("\n");
        assert.equal(
            violations.length,
            0,
            `api/driver 出现引用面越界（A.4③，原「api 声明面可引 internal 转出」对 driver 出口反转）：\n${report}\n——端口、错误类、登记表直接写在出口文件里，只许引 api/common 与 api/model（同目录兄弟端口文件是端口对端口，放行）`,
        );
    });
});

describe("驱动出口表面守卫有牙（夹具）", () => {
    it("①：前出口写法（BaseSqliteSecretStore 式基类、FamilyRegistryContainer 式带状态类、引 repo 实现目录）各被抓到，端口/类型/错误类/登记表放行", () => {
        const { exit } = withCollectors({
            "api/common/driver-registry.ts": "export function createDriverRegistry<T>(opts: { label: string }): { register(d: T): void; get(name: string): T | undefined } { return { register: () => {}, get: () => undefined }; }",
            "internal/domain/repository/workplace/impl/sqlite-workplace.repository.ts": "export class SqliteWorkplaceRepository {}",
            "api/driver/tdbc.ts": `import { SqliteWorkplaceRepository } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
export interface TdbcConnection { close(): Promise<void> }
export type SqlValue = null | number | string;
export class BaseSqliteSecretStore { store() {} }
export class FamilyRegistryContainer { private drivers = new Map<string, string>(); }
export class TdbcError extends Error {}
export const TdbcRegistry = { register() {}, get() { return undefined; } };`,
        });
        assert.deepEqual(
            exit,
            [
                "api/driver/tdbc.ts: class BaseSqliteSecretStore（错误类以外的类不许住驱动出口）",
                "api/driver/tdbc.ts: class FamilyRegistryContainer（错误类以外的类不许住驱动出口）",
                "api/driver/tdbc.ts(1) -> @/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js",
            ].sort(),
            "非错误类（两种前出口写法）与 repo 实现目录 import 都要被抓到；接口/类型/错误类/登记表常量放行",
        );
    });

    it("①③：登记表直引内部实现被 ③ 抓到，干净出口三面全零", () => {
        // 2026-12-26 对账：夹具假 internal 模块原指 sksp-factory.manager（sksp 已随
        // a7617f343 退役）。本文件同时被 test 树 import 存在性守卫扫描——模板串里的
        // @/ 说明符必须能在真 src 解析到，故改指现存的 agent.manager 路径。夹具语义
        // 不变：api/driver 面文件直引 internal 实现目录要被 ①③ 抓到。
        const { exit, face, platform } = withCollectors({
            "api/common/driver-registry.ts": "export function createDriverRegistry<T>(opts: { label: string }): { register(d: T): void; get(name: string): T | undefined } { return { register: () => {}, get: () => undefined }; }",
            "api/common/errors/app-error.ts": "export class AppError extends Error {}",
            "api/driver/tdbc.ts": "export type Row = Record<string, string>;",
            "api/model/cloud-sync/cloud-sync-config.ts": "export interface CloudSyncConfig { bucket: string }",
            "internal/domain/manager/agent/agent.manager.ts": "export const AgentManagerImpl = {};",
            "api/driver/agent-driver.ts": `import { createDriverRegistry } from "@/api/common/driver-registry.js";
import { AppError } from "@/api/common/errors/app-error.js";
import type { Row } from "@/api/driver/tdbc.js";
import { AgentManagerImpl } from "@/internal/domain/manager/agent/agent.manager.js";
import type { CloudSyncConfig } from "@/api/model/cloud-sync/cloud-sync-config.js";
export class AgentDriverError extends Error {}
export interface SecretStore { get(ref: string): Promise<string | null> }
export const AgentDriverRegistry = createDriverRegistry<SecretStore & { name: string }>({ label: "AGENT" });`,
        });
        assert.deepEqual(
            face,
            ["api/driver/agent-driver.ts(4) -> @/internal/domain/manager/agent/agent.manager.js（落 internal/domain/manager/agent/agent.manager.ts）"],
            "api/driver 引 internal 实现要被 ③ 抓到；api/common、api/model、兄弟端口文件放行",
        );
        assert.equal(exit.some((w) => w.includes("AgentDriverError")), false, "错误类 extends Error 放行");
        assert.deepEqual(
            exit,
            ["api/driver/agent-driver.ts(4) -> @/internal/domain/manager/agent/agent.manager.js"],
            "引 manager 实现目录同时被 ①（引实现目录）抓到；类/接口/登记表零实现形态命中",
        );
        assert.deepEqual(platform, [], "无平台调用");
    });

    it("①：对象字面量实现常量与类表达式两种换写法被抓到，出口里 new 外部类被抓到，登记表常量的合法成员放行", () => {
        const { exit, face, platform } = withCollectors({
            "api/common/tokenizer/heuristic-counter.ts": "export class HeuristicTokenCounter {}",
            "api/driver/transport.ts": `export interface HttpTransport { readonly name: string; fetch: typeof globalThis.fetch; postSse(params: unknown): Promise<void> }
export const RogueTransport = { name: "rogue", fetch: globalThis.fetch, async postSse() {} };`,
            "api/driver/tdbc.ts": "export const Impl = class Impl { open() {} };\nnew Impl();",
            "api/driver/nmtp.ts": `import { HeuristicTokenCounter } from "@/api/common/tokenizer/heuristic-counter.js";
import * as Common from "@/api/common/index.js";
import DefaultPiece from "@/api/common/tokenizer/heuristic-token-count.js";
export interface TokenCounter { countText(text: string): number }
export const TokenizerRegistry = {
    approximation: new Common.HeuristicTokenCounter(),
    defaultPiece: new DefaultPiece(),
    slots: new Map<string, string>(),
    driverName: "",
    get override(): undefined { return undefined; },
    mount(deps: unknown): void { void new HeuristicTokenCounter(); },
};`,
        });
        assert.deepEqual(
            exit,
            [
                "api/driver/tdbc.ts: class Impl（错误类以外的类不许住驱动出口）",
                "api/driver/transport.ts: const RogueTransport = { … }（fetch：捕获外部值（globalThis.fetch））",
                "api/driver/transport.ts: const RogueTransport = { … }（postSse：async 函数成员）",
                "api/driver/nmtp.ts: new HeuristicTokenCounter()",
                "api/driver/nmtp.ts: new DefaultPiece()",
                "api/driver/nmtp.ts: new Common.HeuristicTokenCounter()",
            ].sort(),
            "类表达式（class 不经声明直接挂常量）与出口常量对象字面量的实现成员（外部值捕获、async 函数成员）都要被抓到；出口里 new import 进来的类（具名导入、默认导入、命名空间导入成员各一种）要被抓到；登记表常量的合法成员（new Map()、字面量数据、getter、同步方法）放行",
        );
        assert.deepEqual(face, [], "无越界引用");
        assert.deepEqual(platform, [], "无平台调用");
    });

    it("②：XMLHttpRequest / react-native / node:crypto 三种平台调用各被抓到，干净文件放行", () => {
        const { platform } = withCollectors({
            "api/service/llm-protocol/impl/xhr.service.ts": "const ctor = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;",
            "api/service/llm-protocol/impl/rn.service.ts": "import { Platform } from \"react-native\";",
            "internal/domain/manager/sksp/aes-gcm.manager.ts": "import { createCipheriv } from \"node:crypto\";",
            "internal/domain/component/net/clean.ts": "export const clean = 1;",
        });
        assert.deepEqual(
            platform,
            [
                "api/service/llm-protocol/impl/rn.service.ts(1)：import { Platform } from \"react-native\";",
                "api/service/llm-protocol/impl/xhr.service.ts(1)：const ctor = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;",
                "internal/domain/manager/sksp/aes-gcm.manager.ts(1)：import { createCipheriv } from \"node:crypto\";",
            ].sort(),
            "三种平台调用形态都要被抓到；干净文件放行（llm-sse-transport 的 XMLHttpRequest 分支即此形态）",
        );
    });
});
