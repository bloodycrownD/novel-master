/**
 * namespace-decls 规则：TS `namespace` 声明（关键词形态）盘点 + baseline 门禁。
 *
 * 判据是结构 + 关键字：ModuleDeclaration 且名字是标识符，且声明关键词在源码里就是
 * `namespace`——即 `namespace X {}` / `export namespace X {}`，任意位置（顶层 / namespace 体内）
 * 都命中。关键词切片取 node.getStart()（首 token，跳过注释 trivia）到 name.getStart()，注释里
 * 出现「namespace」字样不影响判定。两类相邻形态刻意不收：
 *   - 遗留 `module X {}`：关键词不是 namespace（生成物 schema.generated.ts 里是 module 形态，天然不碰）；
 *   - 点号形式 `namespace A.B {}` 解析为外层 A + 内层 B 两个 ModuleDeclaration，内层的关键词
 *     切片里没有 namespace 字样，只记外层一处——一条声明语句一个站点。
 * 环境声明（ambient）也不命中：自身或任一祖先 ModuleDeclaration 带 declare 修饰符的
 * （`declare namespace X {}`、`declare global { namespace ReactNavigation { … } }`）是纯类型
 * 声明合并，不产生运行时 namespace 对象；`declare module "x" {}`（名字是字符串字面量）同理。
 * 目标形态 object namespace（`export const Xxx = { … } as const`）不是 ModuleDeclaration，天然不命中。
 *
 * 行内豁免：所在语句带 `nm-style: keep-namespace` 前导注释（对齐 keep-* 惯例），豁免须在注释里
 * 写明理由；豁免站点不入扫描结果，也就不占基线——日后删掉注释，站点重现，gate 照拦。
 *
 * baseline（scripts/namespace-baseline.json）：站点键 = 文件 + 限定名（祖先 namespace 名从外到内
 * 点连，`A.B`；名字即身份，行号会漂、改名/搬走本来就是站点更替），与 iife/throw-audit 同一套
 * 机制。gate 只拦「基线里没有的键」（新增 namespace → exit 1）；基线里已有而当前消失的键是
 * 清理改善，不拦——并行清理存量时 gate 只会更绿（存量只许下降不许上升）。
 *
 * 扫描面：与 throw-audit/iife 同口径（packages + apps + tools 全量，git ls-files + 未跟踪新文件；
 * 排除 dist、node_modules、.d.ts；test 路径 --include-tests 才收）。
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { toolVersion } from "./bare-exports.js";
import { throwAuditFiles } from "./throw-audit.js";

// ---------- 公开类型 ----------

export type NamespaceForm = "export" | "local";

export interface NamespaceSite {
    form: NamespaceForm;
    /** 仓根相对 posix 路径。 */
    file: string;
    line: number;
    /** 限定名：祖先 namespace 名从外到内点连（`A.B`），`declare global` 外壳的名字不进限定名。 */
    name: string;
    /** 声明头原文（空白归一，`export namespace X`）——报告用，不进键。 */
    header: string;
    /** 站点键：`${file}#${name}`。 */
    key: string;
}

export const EXEMPT_MARK = "nm-style: keep-namespace";

export interface NamespaceBaselineEntry {
    form: NamespaceForm;
    line: number;
}

export interface NamespaceBaseline {
    note?: string;
    toolVersion?: string;
    generatedAt?: string;
    includeTests?: boolean;
    sites: Record<string, NamespaceBaselineEntry>;
}

export interface NamespaceGateResult {
    /** 当前扫描有而基线没有的站点（gate 拦这些）。 */
    added: NamespaceSite[];
    /** 基线有而当前扫描没有的键（已清理，改善）。 */
    dropped: string[];
}

// ---------- 单站点判定 ----------

/** 环境（ambient）判定：自身或任一祖先 ModuleDeclaration 带 declare 修饰符——`declare namespace`、`declare global` 体内、`declare module` 体内都算。 */
function isAmbient(node: ts.ModuleDeclaration): boolean {
    for (let current: ts.Node | undefined = node; current != null; current = current.parent) {
        if (ts.isModuleDeclaration(current) && ts.getModifiers(current)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) return true;
    }
    return false;
}

/** 声明关键词判定：从首 token（跳过注释 trivia）切到名字起点，看是不是 `namespace`。遗留 `module` 与点号形式的内层段都切不出 namespace，不命中。 */
function keywordIsNamespace(sourceFile: ts.SourceFile, node: ts.ModuleDeclaration): boolean {
    return /\bnamespace\b/.test(sourceFile.text.slice(node.getStart(sourceFile), node.name.getStart(sourceFile)));
}

/** 限定名：祖先 ModuleDeclaration 的标识符名从外到内点连（隔层是 ModuleBlock，穿过去）；`declare global` 的名字（global）不是名字成分，不进。 */
function qualifiedNameOf(node: ts.ModuleDeclaration): string {
    const parts: string[] = [node.name.text];
    for (let current: ts.Node | undefined = node.parent; current != null; current = current.parent) {
        if (ts.isModuleBlock(current)) continue;
        if (!ts.isModuleDeclaration(current)) break;
        if (ts.isIdentifier(current.name) && current.name.text !== "global") parts.unshift(current.name.text);
    }
    return parts.join(".");
}

/** 节点所在语句的前导注释里是否带豁免标记（`// nm-style: keep-namespace — 理由`）。 */
function isExempt(sourceFile: ts.SourceFile, node: ts.Node): boolean {
    let statement: ts.Node = node;
    while (!ts.isStatement(statement) && statement.parent != null) statement = statement.parent;
    const ranges = ts.getLeadingCommentRanges(sourceFile.text, statement.getFullStart()) ?? [];
    return ranges.some((range) => sourceFile.text.slice(range.pos, range.end).includes(EXEMPT_MARK));
}

function buildSite(node: ts.ModuleDeclaration, sf: ts.SourceFile, file: string): NamespaceSite {
    const exported = ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    const name = qualifiedNameOf(node);
    return {
        form: exported ? "export" : "local",
        file,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        name,
        header: sf.text.slice(node.getStart(sf), node.name.getEnd()).replace(/\s+/g, " "),
        key: `${file}#${name}`,
    };
}

function siteOrder(a: NamespaceSite, b: NamespaceSite): number {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
}

// ---------- 扫描 ----------

/** 单文件扫描（text 直解析，供测试内存构造）。ModuleDeclaration 本身就是语句：keep-namespace 注释逐声明生效，嵌套内外层可各带各的豁免。 */
export function namespaceSitesOfText(file: string, text: string): NamespaceSite[] {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const sites: NamespaceSite[] = [];
    const collect = (node: ts.Node): void => {
        if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name) && !isAmbient(node) && keywordIsNamespace(sf, node) && !isExempt(sf, node)) sites.push(buildSite(node, sf, file));
        ts.forEachChild(node, collect);
    };
    collect(sf);
    return sites.sort(siteOrder);
}

/** 全仓扫描（扫描面与 throw-audit/iife 同口径：packages+apps+tools，git+未跟踪，test 路径默认排除）。 */
export function scanNamespace(includeTests = false): NamespaceSite[] {
    const sites: NamespaceSite[] = [];
    for (const rel of throwAuditFiles(includeTests)) {
        let text: string;
        try {
            text = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
        } catch {
            continue; // 未跟踪又已删除的暂存文件等
        }
        sites.push(...namespaceSitesOfText(rel, text));
    }
    return sites.sort(siteOrder);
}

// ---------- baseline 与 gate ----------

export function namespaceGateCompare(baseline: NamespaceBaseline, current: readonly NamespaceSite[]): NamespaceGateResult {
    const result: NamespaceGateResult = { added: [], dropped: [] };
    const seen = new Set<string>();
    for (const site of current) {
        seen.add(site.key);
        if (baseline.sites[site.key] == null) result.added.push(site);
    }
    result.dropped = Object.keys(baseline.sites).filter((key) => !seen.has(key)).sort();
    return result;
}

/** write-baseline payload：当前站点全量入表（无人工定性字段，键消失即丢弃）。 */
export function namespaceBaselinePayload(current: readonly NamespaceSite[], note: string, includeTests: boolean): NamespaceBaseline {
    const sites: Record<string, NamespaceBaselineEntry> = {};
    for (const site of current) sites[site.key] = { form: site.form, line: site.line };
    return { note, toolVersion: toolVersion(), generatedAt: new Date().toISOString(), includeTests, sites };
}

/** baseline JSON 解析（容错：sites 缺失/形状不对按空表处理，调用方决定是否报错）。 */
export function parseNamespaceBaseline(raw: string): NamespaceBaseline {
    const parsed = JSON.parse(raw) as Partial<NamespaceBaseline>;
    const sites: Record<string, NamespaceBaselineEntry> = {};
    for (const [key, entry] of Object.entries(parsed.sites ?? {})) {
        if (entry == null || typeof entry !== "object") continue;
        sites[key] = { form: entry.form, line: entry.line };
    }
    return { note: parsed.note, toolVersion: parsed.toolVersion, generatedAt: parsed.generatedAt, includeTests: parsed.includeTests, sites };
}
