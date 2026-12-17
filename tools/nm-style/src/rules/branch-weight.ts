/**
 * branch-weight 规则：单分支 `if` 的长短放置盘点 + baseline 门禁。
 *
 * 负责人 2026-12-15 定的写法：长内容放 `if` 里面，短内容放外面——不按「提前返回 / 后返回」
 * 机械分。落到一个不带 else 的 `if (cond) { … }` 上，按它和它后面同一层剩余语句的行数比：
 *   - `guard`（守卫倒挂）：if 体里只有 return / throw，而后面的代码比 if 体长——短的占了 if、
 *     长的留在外面。应改成肯定条件 `if (!cond) { …长的… }`，短的返回放到最后；
 *   - `ternary`（该用三元）：if 体只有一条 return，后面也只剩一条 return——两边都短，
 *     应写成 `return cond ? a : b;`。写出来会超过 LONG_TERNARY_COLUMNS 的不算短，不报。
 *   - `long-ternary`（长三元，负责人 2026-12-16 定）：return / 变量初始化 / 赋值里的三元，写成一行会超过
 *     LONG_TERNARY_COLUMNS，或者已经折成多行——应改成 if / else。短的二元取舍（两边都是一个名字、
 *     一个字面量）保留三元。
 * 行数 = 首行到末行（注释与空行算在内，它们也是读的人要扫过去的行）；「后面的代码」以同一
 * 语句块里 if 之后到块尾为界，且最后一条必须是 return / throw（否则后面那段不是一个分支，
 * 无从对调：`if (busy) return err; this.add(id);` 不算）。
 *
 * 不收的形态：带 else / else if 的（两边各有归属）；if 后面没有语句的；
 * if 体里不全是 return / throw 的（`if (ok) { …长的… } return 失败;` 正是目标形态）。
 *
 * 行内豁免：所在语句带 `nm-style: keep-branch` 前导注释（对齐 keep-* 惯例），豁免须在注释里
 * 写明理由；豁免站点不入扫描结果，也就不占基线——日后删掉注释，站点重现，gate 照拦。
 *
 * 形态豁免（负责人 2026-12-15 定）：只是把上一步的错原样交还的 `if (!x.ok) { return Result.err(x.error); }`
 * 可以提前返回，不收。失败分支没有自己的逻辑，挡在开头不打扰主线；这类判断连着写几层也比
 * 肯定条件嵌套清楚。
 *
 * baseline（scripts/branch-baseline.json）：站点键 = 文件 + 条件原文（空白归一；条件即身份，
 * 行号会漂），与 namespace / iife / throw-audit 同一套机制。gate 只拦「基线里没有的键」
 * （新写出来的倒挂 → exit 1）；基线里已有而当前消失的键是清理改善，不拦（存量只许下降不许上升）。
 *
 * 扫描面：与 throw-audit / iife / namespace 同口径（packages + apps + tools 全量；test 路径
 * --include-tests 才收）。
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { toolVersion } from "./bare-exports.js";
import { throwAuditFiles } from "./throw-audit.js";

// ---------- 公开类型 ----------

export type BranchForm = "guard" | "ternary" | "long-ternary";

export interface BranchSite {
    form: BranchForm;
    /** 仓根相对 posix 路径。 */
    file: string;
    line: number;
    /** if 头或长三元所在行的原文（空白归一）——报告用，不进键。 */
    header: string;
    /** if 体行数与其后那段的行数（guard 的报告用；ternary / long-ternary 填实际行数，其余为 0）。 */
    bodyLines: number;
    restLines: number;
    /** 站点键：guard / ternary 是 `${file}#${条件原文空白归一}`，long-ternary 是 `${file}#ternary#${整条语句原文空白归一}`。 */
    key: string;
}

export const EXEMPT_MARK = "nm-style: keep-branch";

export interface BranchBaselineEntry {
    form: BranchForm;
    line: number;
}

export interface BranchBaseline {
    note?: string;
    toolVersion?: string;
    generatedAt?: string;
    includeTests?: boolean;
    sites: Record<string, BranchBaselineEntry>;
}

export interface BranchGateResult {
    /** 当前扫到而基线里没有的站点（gate 拦这些）。 */
    added: BranchSite[];
    /** 基线里有而当前扫描没有的键（已清理，改善）。 */
    dropped: string[];
}

// ---------- 单站点判定 ----------

/** 以 return / throw 结束流程的语句。 */
/** 「两边都短」的行数上限：if 体与其后那段各不超过这么多行才算该用三元。 */
const SHORT_LINES = 3;

/** 一行三元超过这个列数就算长（长三元改 if）；return cond ? a : b 的整行按这个量。 */
export const LONG_TERNARY_COLUMNS = 160;

function isTerminal(statement: ts.Statement): boolean {
    return ts.isReturnStatement(statement) || ts.isThrowStatement(statement);
}

/** 节点首行到末行的行数（含两端的注释与空行）。 */
function lineCount(sourceFile: ts.SourceFile, start: ts.Node, end: ts.Node): number {
    const first = sourceFile.getLineAndCharacterOfPosition(start.getStart(sourceFile)).line;
    const last = sourceFile.getLineAndCharacterOfPosition(end.getEnd()).line;
    return last - first + 1;
}

/** if 语句所在语句的前导注释里是否带豁免标记（`// nm-style: keep-branch — 理由`）。 */
function isExempt(sourceFile: ts.SourceFile, node: ts.Node): boolean {
    const ranges = ts.getLeadingCommentRanges(sourceFile.text, node.getFullStart()) ?? [];
    return ranges.some((range) => sourceFile.text.slice(range.pos, range.end).includes(EXEMPT_MARK));
}

function conditionKey(sourceFile: ts.SourceFile, node: ts.IfStatement): string {
    return node.expression.getText(sourceFile).replace(/\s+/g, " ");
}

/** if 体里的语句（花括号块取块内语句，单语句取它自己）。 */
function bodyOf(node: ts.IfStatement): readonly ts.Statement[] {
    return ts.isBlock(node.thenStatement) ? node.thenStatement.statements : [node.thenStatement];
}

/** 多路分派的一员：不带 else、体里只是 return / throw 的 if（命令分发、逐个条件各走各的）。 */
function isDispatchArm(statement: ts.Statement): boolean {
    const body = ts.isIfStatement(statement) && statement.elseStatement == null ? bodyOf(statement) : [];
    return body.length > 0 && body.every(isTerminal);
}

/**
 * 只是「上一步没成功，把错原样交还」的判断：`if (!x.ok) { return Result.err(x.error); }`、
 * 事务回调里的 `return new Failed(x.error)`（或 `return x;`、不带花括号的同款）。负责人 2026-12-15 定：
 * 这种可以提前返回——失败分支没有自己的逻辑，挡在开头不打扰主线；两边都短的也不必改三元。
 */
function isErrorPassThrough(node: ts.IfStatement): boolean {
    const condition = node.expression;
    if (!ts.isPrefixUnaryExpression(condition) || condition.operator !== ts.SyntaxKind.ExclamationToken) return false;
    const checked = condition.operand;
    if (!ts.isPropertyAccessExpression(checked) || checked.name.text !== "ok") return false;
    const body = bodyOf(node);
    if (body.length !== 1 || !ts.isReturnStatement(body[0]) || body[0].expression == null) return false;
    const returned: ts.Expression = body[0].expression;
    const failed = checked.expression.getText();
    const sameError = (wrapped: ts.Expression) => ts.isPropertyAccessExpression(wrapped) && wrapped.name.text === "error" && wrapped.expression.getText() === failed;
    if (ts.isCallExpression(returned) || ts.isNewExpression(returned)) {
        const callee = returned.expression;
        const isFailure = (ts.isPropertyAccessExpression(callee) && callee.name.text === "err") || (ts.isIdentifier(callee) && callee.text === "Failed");
        return isFailure && returned.arguments?.length === 1 && sameError(returned.arguments[0]);
    }
    return returned.getText() === failed;
}

/**
 * return / 变量初始化 / 赋值最外层的三元是不是长的：所在语句折了行，或一行超过 LONG_TERNARY_COLUMNS。
 */
function judgeLongTernary(sourceFile: ts.SourceFile, statement: ts.Statement, file: string): BranchSite | null {
    let ternary: ts.ConditionalExpression | undefined;
    if (ts.isReturnStatement(statement) && statement.expression != null && ts.isConditionalExpression(statement.expression)) {
        ternary = statement.expression;
    } else if (ts.isVariableStatement(statement)) {
        const init = statement.declarationList.declarations[0]?.initializer;
        ternary = init != null && ts.isConditionalExpression(init) ? init : undefined;
    } else if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) && statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isConditionalExpression(statement.expression.right)) {
        ternary = statement.expression.right;
    }
    if (ternary == null) return null;
    const text = statement.getText(sourceFile);
    const lines = text.split(/\r?\n/);
    if (lines.length === 1 && sourceFile.text.split(/\r?\n/)[sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line].length <= LONG_TERNARY_COLUMNS) return null;
    const line = sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1;
    return { form: "long-ternary", file, line, header: lines[0].trim().slice(0, 120), bodyLines: lines.length, restLines: 0, key: `${file}#ternary#${text.replace(/\s+/g, " ")}` };
}

/** 一个不带 else 的 if 与它后面同层的剩余语句比长短；合规或不在收编范围返回 null。prev 是同层紧挨着它的前一条语句。 */
function judge(sourceFile: ts.SourceFile, node: ts.IfStatement, prev: ts.Statement | undefined, rest: readonly ts.Statement[], file: string): BranchSite | null {
    if (node.elseStatement != null || isErrorPassThrough(node)) return null;
    const body = bodyOf(node);
    if (body.length === 0 || rest.length === 0 || !body.every(isTerminal)) return null;
    // 多路分派（命令分发：一个单分支 if 接一个）不是两条分支对调——前面挨着分派的一员、或后面紧跟分派的一员，都跳过
    if (prev != null && isDispatchArm(prev)) return null;
    if (rest.length > 1 && isDispatchArm(rest[0])) return null;
    const last = rest[rest.length - 1];
    if (!isTerminal(last)) return null;
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const base = {
        file,
        line,
        header: sourceFile.text.split(/\r?\n/)[line - 1].trim().slice(0, 120),
        bodyLines: lineCount(sourceFile, body[0], body[body.length - 1]),
        restLines: lineCount(sourceFile, rest[0], last),
        key: `${file}#${conditionKey(sourceFile, node)}`,
    };
    // 两边都短才算该用三元：各不超过 SHORT_LINES 行（折行的长 return 不算短，交给下面的长短比对）。
    const shortReturnPair = ts.isReturnStatement(body[0]) && rest.length === 1 && ts.isReturnStatement(last) && base.bodyLines <= SHORT_LINES && base.restLines <= SHORT_LINES;
    if (shortReturnPair) {
        const joined = `${node.expression.getText(sourceFile)} ? ${body[0].getText(sourceFile)} : ${last.getText(sourceFile)}`.replace(/\s+/g, " ");
        return joined.length <= LONG_TERNARY_COLUMNS - 12 ? { form: "ternary", ...base } : null;
    }
    return base.restLines > base.bodyLines ? { form: "guard", ...base } : null;
}

function siteOrder(a: BranchSite, b: BranchSite): number {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
}

// ---------- 扫描 ----------

/** 单文件扫描（text 直接解析，供测试内存构造）。 */
export function branchSitesOfText(file: string, text: string): BranchSite[] {
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const sites: BranchSite[] = [];
    const collect = (node: ts.Node): void => {
        if (ts.isBlock(node) || ts.isSourceFile(node)) {
            const statements = node.statements;
            statements.forEach((statement, index) => {
                if (isExempt(sourceFile, statement)) return;
                if (ts.isIfStatement(statement)) {
                    const site = judge(sourceFile, statement, statements[index - 1], statements.slice(index + 1), file);
                    if (site != null) sites.push(site);
                    return;
                }
                const longTernary = judgeLongTernary(sourceFile, statement, file);
                if (longTernary != null) sites.push(longTernary);
            });
        }
        ts.forEachChild(node, collect);
    };
    collect(sourceFile);
    return sites.sort(siteOrder);
}

/** 全仓扫描（扫描面与 throw-audit / iife / namespace 同口径：packages+apps+tools，git 跟踪 + 未跟踪；test 路径默认排除）。 */
export function scanBranchWeight(includeTests = false): BranchSite[] {
    const sites: BranchSite[] = [];
    for (const rel of throwAuditFiles(includeTests)) {
        let text: string;
        try {
            text = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
        } catch {
            continue; // 未跟踪且已删除的暂存文件等
        }
        sites.push(...branchSitesOfText(rel, text));
    }
    return sites.sort(siteOrder);
}

// ---------- baseline 与 gate ----------

export function branchGateCompare(baseline: BranchBaseline, current: readonly BranchSite[]): BranchGateResult {
    const result: BranchGateResult = { added: [], dropped: [] };
    const seen = new Set<string>();
    for (const site of current) {
        seen.add(site.key);
        if (baseline.sites[site.key] == null) result.added.push(site);
    }
    result.dropped = Object.keys(baseline.sites).filter((key) => !seen.has(key)).sort();
    return result;
}

/** write-baseline payload：当前站点全量入表（无人工定性字段，键消失即丢弃）。 */
export function branchBaselinePayload(current: readonly BranchSite[], note: string, includeTests: boolean): BranchBaseline {
    const sites: Record<string, BranchBaselineEntry> = {};
    for (const site of current) sites[site.key] = { form: site.form, line: site.line };
    return { note, toolVersion: toolVersion(), generatedAt: new Date().toISOString(), includeTests, sites };
}

/** baseline JSON 解析（容错：sites 缺失/形状不对按空表处理，调用方决定是否报错）。 */
export function parseBranchBaseline(raw: string): BranchBaseline {
    const parsed = JSON.parse(raw) as Partial<BranchBaseline>;
    const sites: Record<string, BranchBaselineEntry> = {};
    for (const [key, entry] of Object.entries(parsed.sites ?? {})) {
        if (entry == null || typeof entry !== "object") continue;
        sites[key] = { form: entry.form, line: entry.line };
    }
    return { note: parsed.note, toolVersion: parsed.toolVersion, generatedAt: parsed.generatedAt, includeTests: parsed.includeTests, sites };
}
