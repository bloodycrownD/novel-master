/**
 * 服务层不碰存储守卫（事务写法定稿，负责人要求 2026-12-12：这类违规靠守卫自动抓，不靠文字规矩）。
 *
 * 服务是只面向应用的门面，存储细节（仓储、连接、事务取件口）不许出现在 api/service 的任何
 * .ts 里。按「引用了什么」判（import 解析到目标文件、标识符按 AST 引用判），不按
 * 「出现了哪个字符串」判。扫 api/service 全树（port 与域 index 同口径），命中任一条即红：
 * ① import internal/domain/repository 任何文件——export-from 再导出与动态 import 同算，
 *    type-only 不豁免（服务连仓储的数据类型都不许直取，类型归 model 或本域 port 面）；
 * ② import internal/infra/tdbc 任何文件——连接、事务入口端口、TxRepositories 都是存储细节；
 * ③ import internal/domain/manager 树里声明的仓储类（类名以 Repository 结尾的类；服务取
 *    管理器合法，取管理器树里的仓储类不行）；
 * ④ 名字以 Repository 结尾的类的 new（import 别名解析后按原名字判，本地声明的同名类也算）；
 * ⑤ 标识符 TdbcConnection、TxRepositories 出现（类型位置与 import 子句里都算）；
 * ⑥ 取连接条目 CoreContainer.get("conn")（行名字面量判；CoreContainer 取服务行/管理器行合法）；
 * ⑦ .transaction( 调用；⑧ .execute( 调用（服务里出现这两种成员调用即碰存储）。
 *
 * 与既有守卫的口径关系（三份守卫扫的树与判的形态互不重叠，不重复计同一件事）：
 * manager-no-connection.test.ts 用同样的直连写法判 internal/domain/manager（管理器经内部行
 * repos，连接细节归那边管）；manager-transaction-form.test.ts 管管理器的事务标注与回调形态；
 * service-layer-boundary.test.ts 管层间 import 方向与服务互调，不判存储标识符。
 *
 * 无账本：命中即红，不许为变绿缩面或加豁免；存量违规由收口修复者清偿
 * （服务改经管理器/repos 取件，类型引用归位 model）。
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明八条各能抓到、合法形态放行。
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";

const CORE_ROOT = join(import.meta.dirname, "../..");
const SRC_ROOT = join(CORE_ROOT, "src");
/** 扫描树：核心包服务层。 */
const SERVICE_TREE = "api/service";

interface Violation {
    rel: string;
    line: number;
    rule: string;
    detail: string;
}

interface StorageScan {
    violations: Violation[];
    dangling: number;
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

/** 解析 import 说明符到真实文件（@/ 别名形与相对形，.js 映射 .ts，目录映射 index.ts）。 */
function resolveTarget(rootDir: string, fromFile: string, spec: string): string | null {
    const base = spec.startsWith("@/") ? join(rootDir, spec.slice(2)) : resolve(dirname(fromFile), spec);
    const candidates = /\.js$/.test(base) ? [base.replace(/\.js$/, ".ts")] : [base + ".ts", join(base, "index.ts")];
    return candidates.find((c) => existsSync(c)) ?? null;
}

interface ImportBindings {
    named: Map<string, { imported: string; module: string }>;
}

/** 具名 import 的本地名 →（原名字，模块说明符），new 与 CoreContainer 按它解析别名。 */
function collectImportBindings(sf: ts.SourceFile): ImportBindings {
    const named = new Map<string, { imported: string; module: string }>();
    const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && node.importClause?.namedBindings != null && ts.isNamedImports(node.importClause.namedBindings)) {
            for (const el of node.importClause.namedBindings.elements) named.set(el.name.text, { imported: (el.propertyName ?? el.name).text, module: node.moduleSpecifier.text });
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { named };
}

/** manager 树里声明的仓储类名（类名以 Repository 结尾；以类声明的名字为准，不按文件位置猜）。 */
function collectManagerRepoClassNames(rootDir: string): Set<string> {
    const names = new Set<string>();
    for (const file of walkTsFiles(join(rootDir, "internal/domain/manager"))) {
        const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const visit = (node: ts.Node): void => {
            if (ts.isClassDeclaration(node) && node.name != null && /Repository$/.test(node.name.text)) names.add(node.name.text);
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    return names;
}

/** import 面的三条：说明符解析到 repo 树（①）、tdbc 树（②）、绑定名是 manager 树的仓储类（③）。 */
function collectImportFaceViolations(rel: string, sf: ts.SourceFile, lineAt: (node: ts.Node) => number, rootDir: string, file: string, managerRepoNames: Set<string>): { violations: Violation[]; dangling: number } {
    const violations: Violation[] = [];
    let dangling = 0;
    const scanSpec = (spec: string, node: ts.Node): void => {
        if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@/")) return;
        const target = resolveTarget(rootDir, file, spec);
        if (target == null) {
            dangling += 1;
            return;
        }
        const targetRel = relPosix(rootDir, target);
        const line = lineAt(node);
        if (targetRel.startsWith("internal/domain/repository/")) violations.push({ rel, line, rule: "① import internal/domain/repository", detail: spec });
        if (targetRel.startsWith("internal/infra/tdbc/")) violations.push({ rel, line, rule: "② import internal/infra/tdbc", detail: spec });
        for (const name of importBoundNames(node)) {
            if (managerRepoNames.has(name)) violations.push({ rel, line, rule: "③ import manager 仓储类", detail: `${name} ← ${spec}` });
        }
    };
    const visit = (node: ts.Node): void => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier != null && ts.isStringLiteralLike(node.moduleSpecifier)) scanSpec(node.moduleSpecifier.text, node);
        // 动态 import（TS6 公开 API 没有 isImportCall，按 CallExpression + ImportKeyword 判）
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) scanSpec(node.arguments[0].text, node);
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return { violations, dangling };
}

/** import/export 子句里引用的原名字（export-from 再导出同算；命名空间形态无具名绑定）。 */
function importBoundNames(node: ts.Node): string[] {
    const clause = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : ts.isExportDeclaration(node) ? node.exportClause : undefined;
    if (clause == null || ts.isNamespaceImport(clause) || ts.isNamespaceExport(clause)) return [];
    return (clause as ts.NamedImports | ts.NamedExports).elements.map((el) => (el.propertyName ?? el.name).text);
}

/** 标识符与调用面的五条：Repository 结尾的 new（④）、TdbcConnection / TxRepositories（⑤）、CoreContainer.get("conn")（⑥）、.transaction(（⑦）、.execute(（⑧）。 */
function collectUsageFaceViolations(rel: string, sf: ts.SourceFile, lineAt: (node: ts.Node) => number, bindings: ImportBindings): Violation[] {
    const violations: Violation[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node)) {
            if (node.text === "TdbcConnection") violations.push({ rel, line: lineAt(node), rule: "⑤ 标识符 TdbcConnection", detail: node.text });
            if (node.text === "TxRepositories") violations.push({ rel, line: lineAt(node), rule: "⑤ 标识符 TxRepositories", detail: node.text });
        }
        if (ts.isNewExpression(node)) {
            const callee = node.expression;
            const local = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
            if (local != null) {
                const name = bindings.named.get(local)?.imported ?? local;
                if (/Repository$/.test(name)) violations.push({ rel, line: lineAt(node), rule: "④ new Repository 结尾类", detail: `new ${name}(` });
            }
        }
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const call = node.expression;
            if (call.name.text === "get" && ts.isIdentifier(call.expression) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) {
                const receiver = call.expression.text;
                if ((receiver === "CoreContainer" || bindings.named.get(receiver)?.imported === "CoreContainer") && node.arguments[0].text === "conn") {
                    violations.push({ rel, line: lineAt(node), rule: "⑥ 取连接条目", detail: node.getText(sf) });
                }
            }
            if (call.name.text === "transaction") violations.push({ rel, line: lineAt(node), rule: "⑦ .transaction(", detail: `${call.expression.getText(sf)}.transaction(` });
            if (call.name.text === "execute") violations.push({ rel, line: lineAt(node), rule: "⑧ .execute(", detail: `${call.expression.getText(sf)}.execute(` });
        }
        ts.forEachChild(node, visit);
    };
    ts.forEachChild(sf, visit);
    return violations;
}

/** 收集器：api/service 全树逐文件解析，八条规则各记各的违规。 */
function collectServiceStorageViolations(rootDir: string): StorageScan {
    const violations: Violation[] = [];
    let dangling = 0;
    const managerRepoNames = collectManagerRepoClassNames(rootDir);
    for (const file of walkTsFiles(join(rootDir, SERVICE_TREE))) {
        const rel = relPosix(rootDir, file);
        const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        const lineAt = (node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const imported = collectImportFaceViolations(rel, sf, lineAt, rootDir, file, managerRepoNames);
        violations.push(...imported.violations);
        dangling += imported.dangling;
        violations.push(...collectUsageFaceViolations(rel, sf, lineAt, collectImportBindings(sf)));
    }
    return { violations, dangling };
}

function fixtureRoot(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "nm-service-no-storage-"));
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

describe("服务层不碰存储守卫（api/service 零存储触碰）", () => {
    it("①～⑧：api/service 全树零存储触碰（import 与标识符，无账本，命中即红）", () => {
        const { violations, dangling } = collectServiceStorageViolations(SRC_ROOT);
        assert.equal(
            violations.length,
            0,
            `api/service 出现存储触碰（悬空 import ${dangling} 条未判）：\n${render(violations)}\n` +
                "——服务是只面向应用的门面：仓储/连接/TxRepositories 都是存储细节；服务改经管理器或 repos 取件，类型引用归位 model 或本域 port 面",
        );
    });

    it("守卫有牙（夹具）：八类存储触碰各能抓到；取服务行/管理器行的合法服务形态与数据类型 port 引用放行", () => {
        const root = fixtureRoot({
            "internal/domain/repository/x/impl/thing.repository.ts": "export class ThingRepository {}\n",
            "internal/infra/tdbc/ports/connection.port.ts": "export interface TdbcConnection { run(s: string): unknown; }\n",
            "internal/infra/tdbc/ports/repository-manager.port.ts": "export interface TxRepositories { get(): unknown; }\n",
            "internal/domain/manager/m/m.manager.ts": [
                "export class SomeManager {}",
                "export class ManagerThingRepository {}",
            ].join("\n"),
            "api/registry/core-container.ts": "export const CoreContainer = { get(name: string): unknown { return undefined; } };\n",
            "api/service/alpha/impl/dirty.service.ts": [
                'import { ThingRepository } from "@/internal/domain/repository/x/impl/thing.repository.js";',
                'import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";',
                'import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";',
                'import { ManagerThingRepository } from "@/internal/domain/manager/m/m.manager.js";',
                "export class DirtyService {",
                "    private conn?: TdbcConnection;",
                "    make(): void {",
                "        const r = new ThingRepository();",
                "        void r;",
                "        void new ManagerThingRepository();",
                "        void this.conn?.transaction((tx) => tx);",
                "        void ({} as { execute(): unknown }).execute();",
                "    }",
                "}",
            ].join("\n"),
            "api/service/beta/impl/conn-pickup.service.ts": [
                'import { CoreContainer } from "@/api/registry/core-container.js";',
                "export class ConnPickupService {",
                '    private get conn() { return CoreContainer.get("conn"); }',
                "}",
            ].join("\n"),
            "api/service/beta/impl/clean.service.ts": [
                'import { CoreContainer } from "@/api/registry/core-container.js";',
                'import type { SomeManager } from "@/internal/domain/manager/m/m.manager.js";',
                'import type { Project } from "../port/beta.port.js";',
                "export class CleanService {",
                '    private get sessions() { return CoreContainer.get("sessionRuntimeService"); }',
                "    make(m: SomeManager, p: Project): string { void this.sessions; void m; return p.id; }",
                "}",
            ].join("\n"),
            "api/service/beta/port/beta.port.ts": "export interface Project { id: string; }\n",
        });
        try {
            const { violations, dangling } = collectServiceStorageViolations(root);
            assert.equal(dangling, 0, "夹具树里 import 全部可解析（dangling 为 0）");
            assert.deepEqual(
                violations.map((v) => `${v.rel}:${v.line} ${v.rule}`).sort(),
                [
                    "api/service/alpha/impl/dirty.service.ts:1 ① import internal/domain/repository",
                    "api/service/alpha/impl/dirty.service.ts:10 ④ new Repository 结尾类",
                    "api/service/alpha/impl/dirty.service.ts:11 ⑦ .transaction(",
                    "api/service/alpha/impl/dirty.service.ts:12 ⑧ .execute(",
                    "api/service/alpha/impl/dirty.service.ts:2 ② import internal/infra/tdbc",
                    "api/service/alpha/impl/dirty.service.ts:2 ⑤ 标识符 TdbcConnection",
                    "api/service/alpha/impl/dirty.service.ts:3 ② import internal/infra/tdbc",
                    "api/service/alpha/impl/dirty.service.ts:3 ⑤ 标识符 TxRepositories",
                    "api/service/alpha/impl/dirty.service.ts:4 ③ import manager 仓储类",
                    "api/service/alpha/impl/dirty.service.ts:6 ⑤ 标识符 TdbcConnection",
                    "api/service/alpha/impl/dirty.service.ts:8 ④ new Repository 结尾类",
                    "api/service/beta/impl/conn-pickup.service.ts:3 ⑥ 取连接条目",
                ],
                "八类形态各能被抓出：repo/tdbc import（type-only 同抓）、manager 树仓储类 import、Repository 结尾的 new、TdbcConnection/TxRepositories 标识符（import 子句与类型位置都算，与 import 规则同点各记一条）、取连接条目、.transaction(、.execute(；取服务行的合法 CoreContainer.get 与 manager 数据类 import 放行",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
