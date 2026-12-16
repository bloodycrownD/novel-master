/**
 * nm-tmp-rule 里能落脚本的那几条（`.agents/skills/nm-tmp-rule/SKILL.md`）。一条规则一个检查，各出各的站点；
 * 带基线的门禁口径与 branch / namespace 相同：存量登记在 `scripts/tmp-rule-baseline.json`，只拦新增，基线只许降不许升。
 *
 * 收在这里的都是「看到了就是违规」的形状；要读代码下判断的条目（一个能力是原子还是复合、一个抽象有没有
 * 自己的含义、事件名起得是不是一个领域一簇）不收，那些仍然靠人审。
 *
 * 规则与出处的对应：
 * - manager-publish  3.9：领域事件由服务层发，管理器不碰事件总线
 * - service-arrow-prop 1.5：服务类用方法，不用「属性存一个箭头函数」
 * - comment-history  nm-code-style：注释只写代码表达不了的约束，不写来历
 * - file-export-name  nm-code-style：文件名按类别起，要和它导出的东西对得上
 * - test-hook-param  2.1：测试钩子不混进生产方法的参数
 * - fact-as-param    3.10：管理器方法只收调用方才知道的东西，自己查得到的事实不让调用方传
 *
 * 行内豁免：所在声明上方带 `nm-style: keep-tmp-rule — 理由` 注释（理由必填）。
 *
 * @module rules/tmp-rule
 */

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { toolVersion } from "./bare-exports.js";
import { throwAuditFiles } from "./throw-audit.js";

export type TmpRuleId = "manager-publish" | "service-arrow-prop" | "comment-history" | "file-export-name" | "test-hook-param" | "fact-as-param" | "manager-row-name";

/** 各规则的一句话判据（打印与基线注释用）。 */
export const TMP_RULE_DESCRIPTIONS: Record<TmpRuleId, string> = {
    "manager-publish": "管理器目录里发领域事件：事件由服务层发（nm-tmp-rule 3.9）",
    "service-arrow-prop": "服务类用「属性存一个箭头函数」而不是方法（nm-tmp-rule 1.5）",
    "comment-history": "注释里讲来历：日期、期数、原文件名（nm-code-style）",
    "file-export-name": "文件名和它导出的符号对不上（nm-code-style）",
    "test-hook-param": "测试钩子混进生产方法的参数（nm-tmp-rule 2.1）",
    "fact-as-param": "管理器方法的参数里带了它自己查得到的事实（nm-tmp-rule 3.10）",
    "manager-row-name": "管理器的登记行名不是「类名首字母小写」，或没进行表 / 事务范围名单",
};

export interface TmpRuleSite {
    readonly rule: TmpRuleId;
    readonly file: string;
    readonly line: number;
    /** 出问题的符号或语句（入键，改名即视为新站点）。 */
    readonly symbol: string;
    readonly header: string;
    readonly key: string;
}

export interface TmpRuleBaselineEntry {
    readonly line: number;
}

export interface TmpRuleBaseline {
    note?: string;
    toolVersion?: string;
    generatedAt?: string;
    includeTests?: boolean;
    sites: Record<string, TmpRuleBaselineEntry>;
}

export interface TmpRuleGateResult {
    readonly added: TmpRuleSite[];
    readonly dropped: string[];
}

const EXEMPT_MARKER = "nm-style: keep-tmp-rule";

/** 「管理器自己查得到的事实」在参数里的典型名字。 */
const FACT_PARAM_NAMES = new Set(["contentHash", "mtimeMs", "headVersion", "entryKind", "content_hash", "mtime_ms", "head_version", "entry_kind"]);

const isGenerated = (file: string): boolean => file.includes("/generated/") || file.endsWith(".d.ts");

const inDir = (file: string, ...dirs: string[]): boolean => dirs.some((dir) => file.includes(dir));

const lineOf = (sourceFile: ts.SourceFile, node: ts.Node): number => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

const headerOf = (sourceFile: ts.SourceFile, line: number): string => (sourceFile.text.split(/\r?\n/)[line - 1] ?? "").trim().slice(0, 140);

/** 节点（或它所在的成员 / 声明）上方是否带豁免注释；豁免必须写理由。 */
function isExempt(sourceFile: ts.SourceFile, node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node; current != null; current = current.parent) {
        const ranges = ts.getLeadingCommentRanges(sourceFile.text, current.getFullStart()) ?? [];
        for (const range of ranges) {
            const text = sourceFile.text.slice(range.pos, range.end);
            if (text.includes(EXEMPT_MARKER) && /keep-tmp-rule\s*—\s*\S/.test(text)) return true;
        }
        if (ts.isSourceFile(current.parent)) break;
    }
    return false;
}

/** 往上找最近的「有名字的东西」：方法、属性、函数、类、变量声明。 */
function enclosingSymbolName(sourceFile: ts.SourceFile, node: ts.Node): string {
    for (let current: ts.Node | undefined = node; current != null && !ts.isSourceFile(current); current = current.parent) {
        const named = current as { name?: ts.Node };
        if (named.name != null && typeof (named.name as ts.Node).kind === "number" && (ts.isFunctionLike(current) || ts.isClassLike(current) || ts.isPropertyDeclaration(current) || ts.isVariableDeclaration(current) || ts.isMethodDeclaration(current))) {
            return named.name.getText(sourceFile);
        }
    }
    return "<top>";
}

function site(rule: TmpRuleId, file: string, sourceFile: ts.SourceFile, node: ts.Node, symbol: string): TmpRuleSite {
    const line = lineOf(sourceFile, node);
    return { rule, file, line, symbol, header: headerOf(sourceFile, line), key: `${rule}|${file}#${symbol}` };
}

// ---------- 各规则 ----------

function scanManagerPublish(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    if (!inDir(file, "/internal/domain/manager/")) return;
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "publish") {
            const first = node.arguments[0];
            const eventText = first?.getText(sourceFile) ?? "";
            if (/^EVENT_[A-Z_]+$/.test(eventText) || /^"[A-Z]+:[A-Z_]+"$/.test(eventText)) {
                if (!isExempt(sourceFile, node)) out.push(site("manager-publish", file, sourceFile, node, enclosingSymbolName(sourceFile, node)));
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

function scanServiceArrowProp(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    const isCoreService = inDir(file, "/api/service/") && inDir(file, "/impl/");
    const isMobileService = inDir(file, "apps/mobile/src/lib/service/");
    if (!isCoreService && !isMobileService) return;
    const visit = (node: ts.Node): void => {
        if (ts.isPropertyDeclaration(node) && node.initializer != null && ts.isArrowFunction(node.initializer) && node.name != null) {
            const isPrivate = (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Private) !== 0 || (ts.isPrivateIdentifier(node.name));
            const isStatic = (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0;
            if (!isPrivate && !isStatic && !isExempt(sourceFile, node)) out.push(site("service-arrow-prop", file, sourceFile, node, node.name.getText(sourceFile)));
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

/** 讲来历的注释：日期、期数、「原某某文件」。 */
function scanCommentHistory(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    const historyPattern = /20\d\d-\d\d-\d\d|20\d\d ?年|第[一二三四五六七八九十\d]+期|[一二三四五六七八九十\d]期(迁移|裁决|拍板|错误)|原 [A-Za-z0-9_./-]+\.(ts|tsx|manager)/;
    const visit = (node: ts.Node): void => {
        for (const range of ts.getLeadingCommentRanges(sourceFile.text, node.getFullStart()) ?? []) {
            const text = sourceFile.text.slice(range.pos, range.end);
            if (!historyPattern.test(text)) continue;
            const line = sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1;
            const symbol = enclosingSymbolName(sourceFile, node);
            // 键用注释原文而不是行号：行号随上方代码增删会漂，原文才是稳定身份。
            const identity = text.replace(/\s+/g, " ").slice(0, 160);
            out.push({ rule: "comment-history", file, line, symbol, header: headerOf(sourceFile, line), key: `comment-history|${file}#${symbol}#${identity}` });
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

/** 虚词不参与「文件名和导出对不对得上」的比对（to / of / for 这类只起连接作用）。 */
const STOP_TOKENS = new Set(["to", "of", "for", "and", "the", "in", "on", "by", "from", "with", "a", "an"]);

const toTokens = (text: string): string[] => text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 1 && !STOP_TOKENS.has(token));

/** 文件名的每个主干词都要在某个导出符号里出现；有一个词没出现，即文件名和内容对不上。 */
function scanFileExportName(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    if (isGenerated(file) || file.endsWith("/index.ts") || file.endsWith(".test.ts") || file.endsWith(".d.ts")) return;
    const stem = path.basename(file).replace(/\.(ts|tsx|mts|cts)$/, "").replace(/\.(manager|service|port|repository|calculator|checker|model|impl)$/, "");
    const fileTokens = toTokens(stem);
    const exported = sourceFile.statements.flatMap((statement) => {
        if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.map((d) => (ts.isIdentifier(d.name) ? d.name.text : "")).filter(Boolean);
        if ("name" in statement && statement.name != null && ts.isIdentifier(statement.name as ts.Node)) return [(statement.name as ts.Identifier).text];
        return [];
    }).filter((name) => !/^[a-z]+$/.test(name) || name.toUpperCase() === name);
    // 文件不导出有名字的东西（只导出值或什么都不导出）时不判。
    if (exported.length === 0 || fileTokens.length === 0) return;
    const exportTokens = new Set(exported.flatMap(toTokens));
    if (exportTokens.size === 0) return;
    const stale = fileTokens.filter((token) => !exportTokens.has(token));
    if (stale.length === 0) return;
    const first = sourceFile.statements.find((statement) => "name" in statement);
    if (first != null && !isExempt(sourceFile, first)) out.push(site("file-export-name", file, sourceFile, first, `${exported.join(",")}（文件名里的「${stale.join("/")}」没出现在导出里）`));
}

function scanTestHookParam(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    if (!inDir(file, "/manager/", "/service/", "/lib/service/", "/lib/repository/") || isGenerated(file)) return;
    const visit = (node: ts.Node): void => {
        if (ts.isParameter(node) && !isExempt(sourceFile, node)) {
            const typeText = node.type?.getText(sourceFile) ?? "";
            if (/TestHook|ForTest|TestSeam|TestOnly|testHook|createWorkplaceRepo/.test(typeText)) out.push(site("test-hook-param", file, sourceFile, node, enclosingSymbolName(sourceFile, node)));
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

function scanFactAsParam(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[]): void {
    if (!inDir(file, "/internal/domain/manager/") || isGenerated(file)) return;
    const visit = (node: ts.Node): void => {
        if (ts.isParameter(node) && node.name != null && ts.isIdentifier(node.name) && FACT_PARAM_NAMES.has(node.name.text) && !isExempt(sourceFile, node)) {
            out.push(site("fact-as-param", file, sourceFile, node, `${enclosingSymbolName(sourceFile, node)}.${node.name.text}`));
        }
        if (ts.isParameter(node) && node.type != null && ts.isTypeLiteralNode(node.type) && !isExempt(sourceFile, node)) {
            for (const member of node.type.members) {
                if (ts.isPropertySignature(member) && member.name != null && ts.isIdentifier(member.name) && FACT_PARAM_NAMES.has(member.name.text)) {
                    out.push(site("fact-as-param", file, sourceFile, member, `${enclosingSymbolName(sourceFile, node)}.${member.name.text}`));
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

/** 登记行表（行名自检读它的行键和事务范围名单）。 */
const ROW_TABLE_FILE = "packages/core/src/api/registry/core-rows.ts";
const rowTableText = (): string => {
    try {
        return fs.readFileSync(path.resolve(process.cwd(), ROW_TABLE_FILE), "utf8");
    } catch {
        return "";
    }
};

/**
 * 管理器的登记行名自检：子类声明的 `protected readonly row` 必须「类名首字母小写」，且行表里有这个行、
 * 事务范围名单（CORE_SCOPE_KEYS）里登记了它。写死在源码里的字符串压缩器不会动，所以这条用语法树查，
 * 不在运行时读类名。
 */
function scanManagerRowName(sourceFile: ts.SourceFile, file: string, out: TmpRuleSite[], rowTable: string): void {
    const scopeKeys = rowTable.match(/CORE_SCOPE_KEYS[^=]*=\s*\[([^\]]*)\]/)?.[1] ?? "";
    const visit = (node: ts.Node): void => {
        if (ts.isClassDeclaration(node) && node.name != null && !isExempt(sourceFile, node)) {
            const rowMember = node.members.find((member) => ts.isPropertyDeclaration(member) && member.initializer != null && member.name != null && ts.isIdentifier(member.name) && member.name.text === "row");
            if (rowMember != null && ts.isPropertyDeclaration(rowMember) && rowMember.initializer != null) {
                // `protected readonly row = "x" as const` 的初始化式是 as 表达式时取它里面那个字面量。
                const literal = ts.isAsExpression(rowMember.initializer) ? rowMember.initializer.expression : rowMember.initializer;
                if (ts.isStringLiteral(literal)) {
                const row = literal.text;
                const expected = node.name.text.charAt(0).toLowerCase() + node.name.text.slice(1);
                if (row !== expected) {
                    out.push(site("manager-row-name", file, sourceFile, rowMember, `${node.name.text}.row：「${row}」应为「${expected}」`));
                } else if (rowTable.length > 0 && (!new RegExp(`^\\s{4}${row}:`, "m").test(rowTable) || !scopeKeys.includes(`"${row}"`))) {
                    out.push(site("manager-row-name", file, sourceFile, rowMember, `${node.name.text}.row：「${row}」没登记进行表或事务范围名单`));
                }
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
}

// ---------- 扫描 ----------

/** 单文件扫描（text 直接解析，供测试内存构造）。file 用仓库相对路径（正斜杠）；rowTable 是登记行表的原文，默认读仓库里那份。 */
export function tmpRuleSitesOfText(file: string, text: string, rowTable?: string): TmpRuleSite[] {
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const out: TmpRuleSite[] = [];
    scanManagerPublish(sourceFile, file, out);
    scanServiceArrowProp(sourceFile, file, out);
    scanCommentHistory(sourceFile, file, out);
    scanFileExportName(sourceFile, file, out);
    scanTestHookParam(sourceFile, file, out);
    scanFactAsParam(sourceFile, file, out);
    scanManagerRowName(sourceFile, file, out, file === ROW_TABLE_FILE ? sourceFile.text : (rowTable ?? rowTableText()));
    // 同一段前导注释会挂在语句和它里面的声明两个节点上，按键去重。
    const seen = new Set<string>();
    const unique: TmpRuleSite[] = [];
    for (const site of out) {
        if (seen.has(site.key)) continue;
        seen.add(site.key);
        unique.push(site);
    }
    return unique.sort(siteOrder);
}

/** 全仓扫描（扫描面与 branch / namespace 同口径：packages+apps+tools，git 跟踪 + 未跟踪；test 路径默认排除）。 */
export function scanTmpRule(includeTests = false): TmpRuleSite[] {
    const sites: TmpRuleSite[] = [];
    for (const rel of throwAuditFiles(includeTests)) {
        let text: string;
        try {
            text = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
        } catch {
            continue;
        }
        sites.push(...tmpRuleSitesOfText(rel.split(path.sep).join("/"), text));
    }
    return sites.sort((a, b) => compareText(a.key, b.key));
}

/** 字典序比较；规则模块的站点按「规则 + 文件 + 符号」的键排序，基线 diff 才稳定。 */
function compareText(a: string, b: string): number {
    if (a < b) return -1;
    if (b < a) return 1;
    return 0;
}

function siteOrder(a: TmpRuleSite, b: TmpRuleSite): number {
    const byFile = compareText(a.file, b.file);
    return byFile !== 0 ? byFile : a.line - b.line;
}

// ---------- baseline 与 gate ----------

export function tmpRuleGateCompare(baseline: TmpRuleBaseline, current: readonly TmpRuleSite[]): TmpRuleGateResult {
    const added: TmpRuleSite[] = [];
    const seen = new Set<string>();
    for (const site of current) {
        seen.add(site.key);
        if (baseline.sites[site.key] == null) added.push(site);
    }
    return { added, dropped: Object.keys(baseline.sites).filter((key) => !seen.has(key)).sort() };
}

export function tmpRuleBaselinePayload(current: readonly TmpRuleSite[], note: string, includeTests: boolean): TmpRuleBaseline {
    const sites: Record<string, TmpRuleBaselineEntry> = {};
    for (const site of current) sites[site.key] = { line: site.line };
    return { note, toolVersion: toolVersion(), generatedAt: new Date().toISOString(), includeTests, sites };
}

export function parseTmpRuleBaseline(raw: string): TmpRuleBaseline {
    const parsed = JSON.parse(raw) as Partial<TmpRuleBaseline>;
    const sites: Record<string, TmpRuleBaselineEntry> = {};
    for (const [key, entry] of Object.entries(parsed.sites ?? {})) {
        if (entry == null || typeof entry !== "object") continue;
        sites[key] = { line: entry.line };
    }
    return { note: parsed.note, toolVersion: parsed.toolVersion, generatedAt: parsed.generatedAt, includeTests: parsed.includeTests, sites };
}
