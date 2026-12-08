/**
 * immediate-invoke 规则：立即执行的函数（IIFE）盘点 + baseline 门禁。
 *
 * 判据是结构不是文本：CallExpression 的 callee（剥掉括号 / 类型断言 / 非空断言外壳后）本身是
 * 函数定义（ArrowFunction / FunctionExpression），即「定义完立刻调用」。四种外壳形态都算：
 *   - void (async () => { … })();
 *   - (async () => { … })(); / (function () { … })(); / (() => { … })();
 *   - await (async () => { … })();
 *   - !(function () { … })(); 等一元前缀外壳（! + - ~ typeof）。
 * 不误伤回调：useEffect / useCallback / 事件处理器 / IPC 处理器（含 handler 表数组元素）里的
 * 箭头都在「实参位」，不在 callee 位，判据天然不命中；定义而不调用的
 * `const handler = async () => { … }` 同样不命中。IIFE 的结果再当实参传
 * （`run((async () => { … })())`）仍算——函数确实被立即调用了；IIFE 体内部的再嵌套 IIFE
 * 各自算一处（下探不剪枝）。判据命中在任何位置（语句 / 初始化器 / 实参）都成立。
 *
 * 行内豁免：所在语句带 `nm-style: keep-iife` 前导注释（对齐 keep-* 惯例），豁免须在注释里
 * 写明理由；豁免站点不入扫描结果，也就不占基线——日后删掉注释，站点重现，gate 照拦。
 *
 * baseline（scripts/iife-baseline.json）：站点键 = 文件 + 调用原文空白归一（不含 void/await/
 * 一元外壳——外壳加减不影响身份；行号会漂，文本才是稳定身份），与 throw-audit 同一套机制。
 * gate 只拦「基线里没有的键」（新增 IIFE → exit 1）；基线里已有而当前消失的键是清理改善，
 * 不拦——并行清理存量时 gate 只会更绿（存量只许下降不许上升）。
 *
 * 扫描面：与 throw-audit 同口径（packages + apps + tools 全量，git ls-files + 未跟踪新文件；
 * 排除 dist、node_modules、.d.ts；test 路径 --include-tests 才收）。
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { toolVersion } from "./bare-exports.js";
import { throwAuditFiles } from "./throw-audit.js";

// ---------- 公开类型 ----------

export type IifeForm = "void" | "await" | "unary" | "call";

export interface IifeSite {
    form: IifeForm;
    /** 仓根相对 posix 路径。 */
    file: string;
    line: number;
    /** 调用表达式原文（空白归一，不含 void/await/一元外壳）——站点身份成分。 */
    text: string;
    /** 站点键：`${file}#${text}`。 */
    key: string;
}

export const EXEMPT_MARK = "nm-style: keep-iife";

export interface IifeBaselineEntry {
    form: IifeForm;
    line: number;
}

export interface IifeBaseline {
    note?: string;
    toolVersion?: string;
    generatedAt?: string;
    includeTests?: boolean;
    sites: Record<string, IifeBaselineEntry>;
}

export interface IifeGateResult {
    /** 当前扫描有而基线没有的站点（gate 拦这些）。 */
    added: IifeSite[];
    /** 基线有而当前扫描没有的键（已清理，改善）。 */
    dropped: string[];
}

// ---------- 单站点判定 ----------

/** 剥掉括号 / 类型断言 / 非空断言外壳，看表达式本体。 */
function unwrapShell(node: ts.Expression): ts.Expression {
    let current = node;
    while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isTypeAssertionExpression(current) || ts.isNonNullExpression(current)) current = current.expression;
    return current;
}

/** 外壳形态：从调用节点向上穿括号 / 断言，看最外层包的是 void、await、一元前缀还是直接落地。 */
function formOf(call: ts.CallExpression): IifeForm {
    let outer: ts.Node = call;
    while (outer.parent != null && (ts.isParenthesizedExpression(outer.parent) || ts.isAsExpression(outer.parent) || ts.isNonNullExpression(outer.parent))) outer = outer.parent;
    const parent = outer.parent;
    if (parent != null && ts.isVoidExpression(parent)) return "void";
    if (parent != null && ts.isAwaitExpression(parent)) return "await";
    if (parent != null && ts.isPrefixUnaryExpression(parent)) return "unary";
    return "call";
}

/** 节点所在语句的前导注释里是否带豁免标记（`// nm-style: keep-iife — 理由`）。 */
function isExempt(sourceFile: ts.SourceFile, node: ts.Node): boolean {
    let statement: ts.Node = node;
    while (!ts.isStatement(statement) && statement.parent != null) statement = statement.parent;
    const ranges = ts.getLeadingCommentRanges(sourceFile.text, statement.getFullStart()) ?? [];
    return ranges.some((range) => sourceFile.text.slice(range.pos, range.end).includes(EXEMPT_MARK));
}

function buildSite(call: ts.CallExpression, sf: ts.SourceFile, file: string): IifeSite {
    const text = call.getText(sf).replace(/\s+/g, " ");
    return {
        form: formOf(call),
        file,
        line: sf.getLineAndCharacterOfPosition(call.getStart(sf)).line + 1,
        text,
        key: `${file}#${text}`,
    };
}

// ---------- 扫描 ----------

/** 单文件扫描（text 直解析，供测试内存构造）。命中不剪枝：IIFE 体内部的再嵌套 IIFE 各算一处。 */
export function iifeSitesOfText(file: string, text: string): IifeSite[] {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const sites: IifeSite[] = [];
    const collect = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
            const callee = unwrapShell(node.expression);
            if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) {
                if (!isExempt(sf, node)) sites.push(buildSite(node, sf, file));
            }
        }
        ts.forEachChild(node, collect);
    };
    collect(sf);
    return sites.sort((a, b) => (a.file !== b.file ? (a.file < b.file ? -1 : 1) : a.line - b.line));
}

/** 全仓扫描（扫描面与 throw-audit 同口径：packages+apps+tools，git+未跟踪，test 路径默认排除）。 */
export function scanIife(includeTests = false): IifeSite[] {
    const sites: IifeSite[] = [];
    for (const rel of throwAuditFiles(includeTests)) {
        let text: string;
        try {
            text = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
        } catch {
            continue; // 未跟踪又已删除的暂存文件等
        }
        sites.push(...iifeSitesOfText(rel, text));
    }
    return sites.sort((a, b) => (a.file !== b.file ? (a.file < b.file ? -1 : 1) : a.line - b.line));
}

// ---------- baseline 与 gate ----------

export function iifeGateCompare(baseline: IifeBaseline, current: readonly IifeSite[]): IifeGateResult {
    const result: IifeGateResult = { added: [], dropped: [] };
    const seen = new Set<string>();
    for (const site of current) {
        seen.add(site.key);
        if (baseline.sites[site.key] == null) result.added.push(site);
    }
    result.dropped = Object.keys(baseline.sites).filter((key) => !seen.has(key)).sort();
    return result;
}

/** write-baseline payload：当前站点全量入表（无人工定性字段，键消失即丢弃）。 */
export function iifeBaselinePayload(current: readonly IifeSite[], note: string, includeTests: boolean): IifeBaseline {
    const sites: Record<string, IifeBaselineEntry> = {};
    for (const site of current) sites[site.key] = { form: site.form, line: site.line };
    return { note, toolVersion: toolVersion(), generatedAt: new Date().toISOString(), includeTests, sites };
}

/** baseline JSON 解析（容错：sites 缺失/形状不对按空表处理，调用方决定是否报错）。 */
export function parseIifeBaseline(raw: string): IifeBaseline {
    const parsed = JSON.parse(raw) as Partial<IifeBaseline>;
    const sites: Record<string, IifeBaselineEntry> = {};
    for (const [key, entry] of Object.entries(parsed.sites ?? {})) {
        if (entry == null || typeof entry !== "object") continue;
        sites[key] = { form: entry.form, line: entry.line };
    }
    return { note: parsed.note, toolVersion: parsed.toolVersion, generatedAt: parsed.generatedAt, includeTests: parsed.includeTests, sites };
}
