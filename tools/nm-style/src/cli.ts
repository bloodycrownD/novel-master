// 用途：nm-style CLI 入口——子命令分发（check / gate / list / baseline / index）。
// 用法：nm-style <command> [args...]；--help、无参、未知命令打印用法并 exit 2。
// 退出码：0=干净；1=有发现或 gate 新增；2=用法错误；3=构建失败（由 bin 启动器给出）。
// check = signatures + hygiene（阻断矩阵见 rules）+ bare-exports（--changed 阻断 / 其余 INFO）+
//         dup-gate 透传（不阻断，只报数字）+ throw-audit 透传（不阻断，p26 R3）+ oop（--strict 阻断）。

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { collectFiles, isTestPath, parseFlags, toPosix } from "./lib/core.js";
import { addedLineFilter } from "./lib/git.js";
import { isSuppressed, loadKfp, matchEntry, type KfpEntry } from "./lib/kfp.js";
import { exitCodeFor, formatFindingsTable, locationOf, toJson, type Finding } from "./lib/report.js";
import { bareDomainFiles, bareFilesMap, bareGateCompare, isInBareDomain, scanBareDomainFiles, scanBareExports, summarizeBuckets, toolVersion } from "./rules/bare-exports.js";
import { renderClusters, viewByFile, viewLongNames, viewModifiers, viewSubjectFamilies } from "./rules/clusters.js";
import { dupBaselinePayload, dupGateCompare, salvageJudged, scanDupGroups, type DupGroups, type JudgedSections } from "./rules/dup.js";
import { scanOop } from "./rules/oop.js";
import { scanTopLevelLet } from "./rules/top-level-let.js";
import { scanChainedTernary } from "./rules/chained-ternary.js";
import { hygieneUnits, scanHygiene, type HygieneMode } from "./rules/hygiene.js";
import { rangeScanInput, scanSignatures, type SignaturesScanContext } from "./rules/signatures.js";
import { parseThrowBaseline, scanThrowAudit, throwBaselinePayload, throwGateCompare, type ThrowSite } from "./rules/throw-audit.js";
import { iifeBaselinePayload, iifeGateCompare, parseIifeBaseline, scanIife } from "./rules/immediate-invoke.js";
import { namespaceBaselinePayload, namespaceGateCompare, parseNamespaceBaseline, scanNamespace } from "./rules/namespace-decls.js";
import { branchBaselinePayload, branchGateCompare, parseBranchBaseline, scanBranchWeight } from "./rules/branch-weight.js";
import { parseTmpRuleBaseline, scanTmpRule, TMP_RULE_DESCRIPTIONS, tmpRuleBaselinePayload, tmpRuleGateCompare } from "./rules/tmp-rule.js";
import { scanNestedClosures, type NestedClosure } from "./rules/nested-closures.js";
import { buildSymbolIndex } from "./lib/symbols.js";

const USAGE_LINES = [
    "nm-style <command> [args...]",
    "",
    "commands:",
    "  check        [--changed | --all | <paths...>] [--range <spec> | --since <base>] [--strict] [--json] [--include-tests]",
    "  gate         dup | bare [--baseline <path>] [--include-tests]",
    "  list         bare --summary | --bucket <桶> | clusters --all  [--json] [--include-tests]",
    "  baseline     write dup | bare  --baseline <path>",
    "  throw-audit  [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]   # 八形态 throw 盘点（默认全量表）",
    "  iife         [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]   # 立即执行函数（IIFE）盘点（存量基线只降不升）",
    "  namespace    [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]   # TS namespace 声明盘点（存量基线只降不升）",
    "  branch       [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]   # 单分支 if 的长短放置盘点（长内容进 if、短的放外面、两边都短用三元；存量基线只降不升）",
    "  closures     [--include-tests] [--json]   # 函数内命名闭包盘点 + 捕获集分类（hoist/method/parametrize），盘点不阻断",
    "  tmp-rule     [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]   # nm-tmp-rule 里落了脚本的几条（事件只在服务层发、服务类用方法、注释不讲来历、文件名与导出对得上、测试钩子不进参数、事实不当参数传、文件名三条（组件文件名带功能后缀、common 根下不留散文件、util 只许一个词）；存量基线只降不升）",
    "  index        [--json]",
    "",
    "exit codes: 0=干净 1=有发现 2=用法错误 3=构建失败",
];

const USAGE = USAGE_LINES.join("\n");

const KNOWN_COMMANDS = new Set(["check", "gate", "list", "baseline", "index", "throw-audit", "closures", "iife", "namespace", "branch", "tmp-rule"]);

const DUP_BASELINE_NOTE = "签名重复基线 v2。新增重复组会让 gate 打红；存量允许保留（刻意重复：双端镜像对、测试 helper、接口实现）。judged 段=人工裁决的有意保留组，键消失时由下次 write 警告丢弃。";
const BARE_BASELINE_NOTE = "nm-style 裸导出基线。gate bare 判据：新增文件条目或既有文件新增函数名 → exit 1；减少是改善，不阻断。重建：nm-style baseline write bare --baseline <path>。";
const THROW_BASELINE_NOTE = "throw-audit 基线（p26 R3）。站点键 = 文件 + 站点原文空白归一（语句六形态取 throw 语句、T8 取调用原文、T7 转抛 helper 定义站点取合成文本 `never-throw helper: <名>`）；disposition：ALLOWED（白名单三类）/ BOUNDARY（合法边界转码，理由必填）/ KEEP（nm-throw: keep 存量）/ UNTRIAGED（定性不了的欠账——gate 不拦但报告显数）。gate 拦矩阵判 VIOLATION/VIOLATION-B/BOUNDARY 且未登记的站点；重建：nm-style throw-audit --write-baseline。";
const IIFE_BASELINE_NOTE = "nm-style 立即执行函数（IIFE）基线。站点键 = 文件 + 调用原文空白归一（不含 void/await/一元外壳，行号会漂、文本才是稳定身份）。gate 拦「基线里没有的键」——新增 IIFE → exit 1；基线里已有而当前消失的键是清理改善，不拦（存量只降不升）。确需保留的 IIFE 在语句上方加 nm-style: keep-iife 注释（理由必填），豁免站点不入扫描、不占基线。重建：nm-style iife --write-baseline。";
const NAMESPACE_BASELINE_NOTE = "nm-style TS namespace 声明基线。站点键 = 文件 + 限定名（祖先 namespace 名点连；关键词形态 namespace/export namespace 才算，declare 环境声明与遗留 module 形态不算，行号会漂、名字才是稳定身份）。gate 拦「基线里没有的键」——新增 namespace → exit 1；基线里已有而当前消失的键是清理改善，不拦（存量只降不升）。确需保留的 namespace 在声明上方加 nm-style: keep-namespace 注释（理由必填），豁免站点不入扫描、不占基线。重建：nm-style namespace --write-baseline。";
const BRANCH_BASELINE_NOTE = "nm-style 单分支 if 长短放置基线。站点键 = 文件 + 条件原文（空白归一）。guard = if 体里只有 return / throw 而后面的代码更长（应改成肯定条件，短的返回放最后）；ternary = if 体与其后都只有一条 return（应用三元）。gate 只拦基线里没有的键——新写出来的即 exit 1；基线里已有而当前消失的键是清理改善，不拦（存量只许下降不许上升）。确需保留的在 if 上方加 nm-style: keep-branch 注释（理由必填），豁免站点不入扫描、不占基线。重建：nm-style branch --write-baseline。";
const TMP_RULE_BASELINE_NOTE = "nm-style tmp-rule 基线：.agents/skills/nm-tmp-rule/SKILL.md 里落了脚本的几条。站点键 = 规则 + 文件 + 符号（注释那条用行号）。gate 只拦基线里没有的键——新写出来的即 exit 1；基线里已有而当前消失的键是清理改善，不拦（存量只许下降不许上升）。确需保留的在声明上方加 nm-style: keep-tmp-rule 注释（理由必填），豁免站点不入扫描、不占基线。重建：nm-style tmp-rule --write-baseline。";

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function main(): number {
    const args = process.argv.slice(2);
    const commandIndex = args.findIndex((arg) => !arg.startsWith("-"));
    const command = commandIndex >= 0 ? args[commandIndex] : null;
    if (args.length === 0 || args.includes("--help") || command == null) {
        console.log(USAGE);
        return 2;
    }
    if (!KNOWN_COMMANDS.has(command)) {
        console.error(`nm-style: 未知命令「${command}」\n\n${USAGE}`);
        return 2;
    }
    const rest = args.slice(commandIndex + 1);
    if (command === "check") return runCheck(rest);
    if (command === "gate") return runGate(rest);
    if (command === "list") return runList(rest);
    if (command === "baseline") return runBaseline(rest);
    if (command === "throw-audit") return runThrowAudit(rest);
    if (command === "iife") return runIife(rest);
    if (command === "namespace") return runNamespace(rest);
    if (command === "branch") return runBranch(rest);
    if (command === "tmp-rule") return runTmpRule(rest);
    if (command === "closures") return runClosures(rest);
    if (command === "index") return runIndex(rest);
    console.error(`nm-style: 命令「${command}」尚未实现`);
    return 2;
}

/** `--range/--since` 取值提取；--since <base> 归一为 <base>...HEAD（旧脚本语义）。缺值返回 error 供用法报错。 */
function rangeSpecOf(argv: string[]): { range: string | null; error: string | null } {
    const index = argv.findIndex((arg) => arg === "--range" || arg === "--since");
    if (index < 0) return { range: null, error: null };
    const flag = argv[index];
    const value = argv[index + 1];
    if (value == null || value.startsWith("--")) return { range: null, error: `${flag} 需要一个值（如 --range main...HEAD、--since <base>）` };
    return { range: flag === "--since" ? `${value}...HEAD` : value, error: null };
}

/** 带值选项提取（--baseline / --bucket）；缺值返回 error 供用法报错。 */
function optionValueOf(argv: string[], flag: string): { value: string | null; error: string | null } {
    const index = argv.indexOf(flag);
    if (index < 0) return { value: null, error: null };
    const value = argv[index + 1];
    if (value == null || value.startsWith("--")) return { value: null, error: `${flag} 需要一个值` };
    return { value, error: null };
}

function insideGitWorktree(): boolean {
    const result = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
    return result.status === 0 && result.stdout?.trim() === "true";
}

/** diff 通道（--changed/--range）要求 cwd=仓根：变更路径与基线快照都按 cwd 解析，子目录会静默扫 0 文件（假 PASS）。
 * 判定用 `git rev-parse --show-prefix`（cwd 相对仓根的偏移，空串=仓根）——比路径字面比对稳：Windows 上
 * git 返回长路径而 node cwd 可能是 8.3 短路径形态（fs.realpathSync 不展开短路径，比对必失手）。 */
function repoRootMismatch(): string | null {
    const result = spawnSync("git", ["rev-parse", "--show-prefix"], { encoding: "utf8" });
    if (result.status !== 0) return null; // 不在仓内——外层 insideGitWorktree 守卫已拦。
    const prefix = (result.stdout ?? "").trim();
    if (prefix === "") return null;
    return `nm-style: diff 通道（--changed/--range）需从仓根运行：当前目录相对仓根为「${prefix}」——请改从仓根执行，或用 <paths...> 显式指定扫描面。`;
}

function runCheck(argv: string[]): number {
    const flags = parseFlags(argv);
    const { range, error } = rangeSpecOf(argv);
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    let context: SignaturesScanContext;
    // mode 只影响 hygiene 的 exported 面阻断口径（spec §3.3 阻断矩阵）：--range 与 --changed 同属 diff
    // 审阅通道按严格口径；<paths> 默认目录模式（exported 面只报不阻断）；--all/无参走缺省扫描面（严格）。
    let mode: HygieneMode;
    if (range != null) {
        if (!insideGitWorktree()) {
            console.error("nm-style: --range/--since 需要 git 仓：当前目录不在 git 工作树内（cwd=被扫仓根）。");
            return 2;
        }
        const mismatch = repoRootMismatch();
        if (mismatch != null) {
            console.error(mismatch);
            return 2;
        }
        context = rangeScanInput(range, flags.includeTests);
        mode = "changed";
    } else if (flags.changed) {
        if (!insideGitWorktree()) {
            console.error("nm-style: --changed 需要 git 仓：当前目录不在 git 工作树内（cwd=被扫仓根）。");
            return 2;
        }
        const mismatch = repoRootMismatch();
        if (mismatch != null) {
            console.error(mismatch);
            return 2;
        }
        context = { entries: collectFiles(flags).map((file) => ({ file, text: null })), isAdded: addedLineFilter(true) };
        mode = "changed";
    } else if (flags.paths.length > 0) {
        context = { entries: collectFiles(flags).map((file) => ({ file, text: null })), isAdded: () => true };
        mode = flags.strict ? "strict" : "paths";
    } else {
        // 缺省扫描面（--all / 无参 → packages/core/src，spec §3.3 保旧默认）；cwd=被扫仓根契约。
        if (!fs.existsSync(path.resolve(process.cwd(), "packages/core/src"))) {
            console.error("nm-style: 缺省扫描面 packages/core/src 不存在（cwd=被扫仓根）；请用 --changed / <paths...> / --range/--since 显式指定扫描面。");
            return 2;
        }
        context = { entries: collectFiles(flags).map((file) => ({ file, text: null })), isAdded: () => true };
        mode = flags.strict ? "strict" : "all";
    }

    // hygiene 复用同一扫描面；引用面恒全仓（packages+apps ∪ 扫描面），行过滤只作用于报出。
    const hygieneFindings = scanHygiene({ entries: context.entries, units: hygieneUnits(context.entries), isAdded: context.isAdded, mode, snapshotDir: path.resolve(process.cwd(), "packages/core/test/package-exports/snapshots") });
    // top-level-let / chained-ternary / oop 与 check 同扫描面，恒排除测试路径（旧 check-oop includeTests:false 保形）；oop 仅 --strict 才阻断。
    const productionEntries = context.entries.filter((entry) => !isTestPath(toPosix(entry.file)));
    const findings = [...scanSignatures(context), ...hygieneFindings, ...scanTopLevelLet({ entries: productionEntries }), ...scanChainedTernary({ entries: productionEntries })];
    const oopFindings = scanOop({ entries: productionEntries, strict: flags.strict });
    const kfp = loadKfp();
    const reported: Finding[] = [];
    const downgraded: Array<{ finding: Finding; entry: KfpEntry }> = [];
    let suppressed = 0;
    for (const finding of [...findings, ...oopFindings]) {
        if (isSuppressed(finding.file, kfp)) {
            suppressed += 1;
            continue;
        }
        // KFP 只对阻断行降级（旧 assess 语义：非阻断行连 KFP 查找都不进）——KEEP_*/AMBIGUOUS/非严格导出面直接输出。
        if (!finding.blocking) {
            reported.push(finding);
            continue;
        }
        const entry = matchEntry(finding, kfp);
        if (entry != null) {
            downgraded.push({ finding: { ...finding, blocking: false }, entry });
            continue;
        }
        reported.push(finding);
    }

    // bare-exports 段：全域口径（spec §3.5.3）——--changed 阻断（含 HEAD 同名兜底），其余 INFO 计数；
    // 文件集=当前模式的文件集 ∩ 全域（--all/无参直接全域）；不吃 KFP/suppress。
    const bareEntries = flags.changed
        ? collectFiles(flags).map((file) => ({ file: toPosix(file), text: null as string | null })).filter((entry) => isInBareDomain(entry.file))
        : range != null
            ? context.entries.map((entry) => ({ file: toPosix(entry.file), text: entry.text })).filter((entry) => isInBareDomain(entry.file))
            : flags.paths.length > 0
                ? collectFiles(flags).map((file) => ({ file: toPosix(file), text: null as string | null })).filter((entry) => isInBareDomain(entry.file))
                : bareDomainFiles(flags.includeTests).map((file) => ({ file, text: null as string | null }));
    const bareFindings = scanBareExports({ entries: bareEntries, changed: flags.changed, isAdded: context.isAdded });
    const bareBlocked = bareFindings.filter((finding) => finding.blocking);

    // dup gate 透传：只报数字不阻断（spec §3.3「check = … + dup-gate 透传（不阻断，保持现状）」）。
    const dup = dupPassthrough();
    // throw-audit 透传同款：阻断走独立 gate（nm-style throw-audit --gate），check 只显数（p26 R3）。
    const throwAudit = throwAuditPassthrough();

    if (flags.json) {
        console.log(toJson([...reported, ...downgraded.map((item) => item.finding), ...bareBlocked]));
        return exitCodeFor(reported) === 1 || bareBlocked.length > 0 ? 1 : 0;
    }
    console.log(`== nm-style check ==（signatures + hygiene + top-level-let + chained-ternary + bare-exports + dup + oop，扫描 ${context.entries.length} 个文件）`);
    if (reported.length > 0) console.log(formatFindingsTable(reported));
    for (const { finding, entry } of downgraded) console.log(`INFO  ${locationOf(finding)}  ${finding.symbol}  [${entry.category ?? "known-false-positive"}] ${entry.reason}`);
    if (suppressed > 0) console.log(`↓↓ nm-style：${suppressed} 处命中 suppressPrefixes（${kfp.suppressPrefixes.join(", ")}），已跳过`);
    console.log("\n== bare-exports ==");
    if (flags.changed) {
        if (bareBlocked.length > 0) console.log(formatFindingsTable(bareBlocked));
        console.log(bareBlocked.length === 0 ? "bare-exports: PASS（改动文件无新增裸顶层 export function）" : `bare-exports: FIND(${bareBlocked.length})`);
    } else {
        console.log(`bare-exports: INFO(${bareFindings.length}) 存量裸顶层 export function（p24 收编对象，此处只计数不阻断；全仓清单见 nm-style list bare --summary）`);
    }
    console.log("\n== dup（gate 透传，不阻断；dup=同名+形态 组数，(+新增/-消除)）==");
    for (const line of dup.lines) console.log(line);
    console.log("\n== throw-audit（gate 透传，不阻断；八形态 throw 盘点，详见 nm-style throw-audit --gate）==");
    for (const line of throwAudit.lines) console.log(line);
    const bareSegment = flags.changed ? String(bareBlocked.length) : `INFO(${bareFindings.length})`;
    const oopSegment = flags.strict ? String(countBlockingOf(reported, "oop")) : `INFO(${oopFindings.length})`;
    const failed = reported.some((finding) => finding.blocking) || bareBlocked.length > 0;
    console.log(`\nnm-style: ${failed ? "FINDINGS" : "PASS"}（signatures=${countBlockingOf(reported, "signatures")} hygiene=${countBlockingOf(reported, "hygiene")} top-let=${countBlockingOf(reported, "top-level-let")} ternary=${countBlockingOf(reported, "chained-ternary")} bare-exports=${bareSegment} dup=${dup.summary} oop=${oopSegment} throw-audit=${throwAudit.summary}）`);
    return failed ? 1 : 0;
}

/** 汇总行按规则名数阻断条目（runCheck 的 reported 只读过滤）。 */
function countBlockingOf(reported: Finding[], rule: string): number {
    return reported.filter((finding) => finding.rule === rule && finding.blocking).length;
}

/** dup 缺省基线路径（cwd=被扫仓根）：scripts/dup-signatures-baseline.json。 */
function dupBaselineDefault(): string {
    return path.join("scripts", "dup-signatures-baseline.json");
}

/** bare 缺省基线路径（cwd=被扫仓根）：scripts/bare-exports-baseline.json。 */
function bareBaselineDefault(): string {
    return path.join("scripts", "bare-exports-baseline.json");
}

/** throw-audit 缺省基线路径（cwd=被扫仓根）：scripts/throw-audit-baseline.json。 */
function throwAuditBaselineDefault(): string {
    return path.join("scripts", "throw-audit-baseline.json");
}

/** iife 缺省基线路径（cwd=被扫仓根）：scripts/iife-baseline.json。 */
function iifeBaselineDefault(): string {
    return path.join("scripts", "iife-baseline.json");
}

/** namespace 缺省基线路径（cwd=被扫仓根）：scripts/namespace-baseline.json。 */
function namespaceBaselineDefault(): string {
    return path.join("scripts", "namespace-baseline.json");
}

/** branch 缺省基线路径（cwd=被扫仓根）：scripts/branch-baseline.json。 */
function branchBaselineDefault(): string {
    return path.join("scripts", "branch-baseline.json");
}

/** check 内的 dup 透传：跑一次 gate 比对取数字，不参与 exit code；基线缺失/损坏时降级说明。 */
function dupPassthrough(): { summary: string; lines: string[] } {
    const baselinePath = path.resolve(process.cwd(), dupBaselineDefault());
    if (!fs.existsSync(baselinePath)) return { summary: "无基线", lines: [] };
    let base: { named?: Record<string, unknown>; shaped?: Record<string, unknown> };
    try {
        base = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    } catch (error) {
        console.error(`nm-style: dup 基线解析失败，透传跳过 —— ${errorMessage(error)}`);
        return { summary: "基线损坏", lines: [] };
    }
    const current = scanDupGroups();
    const cmp = dupGateCompare(base, current);
    const added = cmp.addedNamed.length + cmp.addedShaped.length;
    const baseNamed = Object.keys(base.named ?? {}).length;
    const baseShaped = Object.keys(base.shaped ?? {}).length;
    return {
        summary: `${baseNamed}+${baseShaped}→${Object.keys(current.named).length}+${Object.keys(current.shaped).length}(+${added}/-${cmp.goneNamed.length + cmp.goneShaped.length})`,
        lines: [
            `dup-signatures: 同名 ${baseNamed}→${Object.keys(current.named).length}（新增 ${cmp.addedNamed.length} / 消除 ${cmp.goneNamed.length}）`,
            `dup-signatures: 形态 ${baseShaped}→${Object.keys(current.shaped).length}（新增 ${cmp.addedShaped.length} / 消除 ${cmp.goneShaped.length}）`,
            `dup-signatures: ${added === 0 ? "PASS（无新增重复）" : `FIND（新增 ${added} 组，需人工判定：合并 or 说明保留理由）`}`,
        ],
    };
}

function runGate(argv: string[]): number {
    const target = argv.find((arg) => !arg.startsWith("-"));
    if (target !== "dup" && target !== "bare") {
        console.error(`nm-style: gate 需要目标 dup | bare\n\n${USAGE}`);
        return 2;
    }
    const { value: baseline, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baseline ?? (target === "dup" ? dupBaselineDefault() : bareBaselineDefault()));
    if (!fs.existsSync(baselinePath)) {
        console.error(`nm-style: 基线不存在：${baselinePath}。先跑 baseline write ${target} --baseline <path>。`);
        return 2;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    } catch (error) {
        console.error(`nm-style: 基线解析失败：${baselinePath} —— ${errorMessage(error)}`);
        return 2;
    }
    return target === "dup" ? gateDup(parsed, baselinePath) : gateBare(parsed, argv.includes("--include-tests"));
}

function gateDup(baseline: unknown, baselinePath: string): number {
    const base = (baseline ?? {}) as { named?: Record<string, unknown>; shaped?: Record<string, unknown> };
    const current = scanDupGroups();
    const cmp = dupGateCompare(base, current);
    const baseNamed = Object.keys(base.named ?? {}).length;
    const baseShaped = Object.keys(base.shaped ?? {}).length;
    console.log(`dup-signatures: 同名 ${baseNamed}→${Object.keys(current.named).length}（新增 ${cmp.addedNamed.length} / 消除 ${cmp.goneNamed.length}）`);
    console.log(`dup-signatures: 形态 ${baseShaped}→${Object.keys(current.shaped).length}（新增 ${cmp.addedShaped.length} / 消除 ${cmp.goneShaped.length}）`);
    if (cmp.addedNamed.length) {
        console.log("\n[新增同名重复]——要么合并，要么在报告说明为什么必须各留一份：");
        for (const key of cmp.addedNamed) {
            console.log(`  ${key}`);
            for (const site of current.named[key]) console.log(`     ${site}`);
        }
    }
    if (cmp.addedShaped.length) {
        console.log("\n[新增同形态重复]（名字不同但参数一模一样，最可能是改名复制）：");
        for (const key of cmp.addedShaped.slice(0, 20)) {
            console.log(`  ${key}`);
            for (const site of current.shaped[key]) console.log(`     ${site}`);
        }
    }
    if (cmp.goneNamed.length) console.log(`\n[已消除同名重复] ${cmp.goneNamed.length} 组：${cmp.goneNamed.join(", ")}`);
    if (cmp.goneShaped.length) console.log(`[已消除同形态重复] ${cmp.goneShaped.length} 组`);
    const bad = cmp.addedNamed.length + cmp.addedShaped.length;
    console.log(`\ndup-signatures: ${bad === 0 ? "PASS（无新增重复）" : `FIND（新增 ${bad} 组，需人工判定：合并 or 说明保留理由）`}（基线 ${baselinePath}）`);
    return bad === 0 ? 0 : 1;
}

function gateBare(baseline: unknown, includeTests: boolean): number {
    const base = (baseline ?? {}) as { includeTests?: unknown; files?: Record<string, string[]> };
    if (typeof base.includeTests === "boolean" && base.includeTests !== includeTests) {
        console.error(`nm-style: bare-exports 注意——基线 includeTests=${base.includeTests}，本次 includeTests=${includeTests}，口径不一致`);
    }
    const current = bareFilesMap(includeTests);
    const cmp = bareGateCompare(base.files, current);
    const addedNamesTotal = cmp.addedNames.reduce((n, item) => n + item.names.length, 0);
    console.log(`bare-exports: 基线 ${cmp.baseFileCount} 文件 → 当前 ${cmp.curFileCount} 文件（新增文件 ${cmp.addedFiles.length} / 新增函数 ${addedNamesTotal} / 改善 ${cmp.removedCount}）`);
    if (cmp.addedFiles.length) {
        console.log("\n[新增裸导出文件]");
        for (const item of cmp.addedFiles) console.log(`  ${item.file}: ${item.names.join(", ")}`);
    }
    if (cmp.addedNames.length) {
        console.log("\n[既有文件新增裸导出]");
        for (const item of cmp.addedNames) console.log(`  ${item.file}: +${item.names.join(", +")}`);
    }
    const bad = cmp.addedFiles.length + addedNamesTotal;
    console.log(`\nbare-exports: ${bad === 0 ? "PASS（无新增裸导出）" : `FIND（新增 ${bad} 处，p24 期间新顶层 export function 必须直接进 namespace；确需裸导出加 nm-style: keep-bare 注释）`}`);
    return bad === 0 ? 0 : 1;
}

function runList(argv: string[]): number {
    const target = argv.find((arg) => !arg.startsWith("-"));
    if (target !== "bare" && target !== "clusters") {
        console.error(`nm-style: list 需要目标 bare | clusters\n\n${USAGE}`);
        return 2;
    }
    const includeTests = argv.includes("--include-tests");
    if (target === "bare") {
        const { value: bucket, error } = optionValueOf(argv, "--bucket");
        if (error != null) {
            console.error(`nm-style: ${error}`);
            return 2;
        }
        if (!argv.includes("--summary") && bucket == null && !argv.includes("--json")) {
            console.error(`nm-style: list bare 需要 --summary | --bucket <桶> | --json 之一\n\n${USAGE}`);
            return 2;
        }
        const entries = scanBareDomainFiles(includeTests);
        if (argv.includes("--json")) return printBareJson(entries, includeTests);
        if (bucket != null) {
            console.log(renderBucket(entries, bucket));
            return 0;
        }
        console.log(renderSummary(entries));
        return 0;
    }
    if (!argv.includes("--all")) {
        console.error(`nm-style: list clusters 需要 --all（四视图全量）\n\n${USAGE}`);
        return 2;
    }
    const entries = scanBareDomainFiles(includeTests);
    if (argv.includes("--json")) {
        const payload = {
            repo: process.cwd(),
            includeTests,
            totals: { files: entries.length, functions: entries.reduce((n, f) => n + f.functions.length, 0) },
            subjects: viewSubjectFamilies(entries),
            modifiers: viewModifiers(entries).map(([modifier, sites]) => ({ modifier, sites })),
            longNames: viewLongNames(entries),
            byFile: viewByFile(entries),
        };
        console.log(JSON.stringify(payload, null, 2));
        return 0;
    }
    console.log(renderClusters(entries));
    return 0;
}

/** list bare --summary 文本（与 worktree list-bare-exports.mjs printSummary 同版式）。 */
function renderSummary(entries: ReturnType<typeof scanBareDomainFiles>): string {
    const buckets = [...summarizeBuckets(entries).entries()].sort((a, b) => b[1].functions - a[1].functions || a[0].localeCompare(b[0]));
    const totalFn = entries.reduce((n, f) => n + f.functions.length, 0);
    const lines = [`裸顶层 export function：${entries.length} 个文件 / ${totalFn} 个函数（按函数数降序）`, "", `${"域桶".padEnd(40)} ${"文件".padStart(6)} ${"函数".padStart(6)}`];
    for (const [name, b] of buckets) lines.push(`${name.padEnd(40)} ${String(b.files).padStart(6)} ${String(b.functions).padStart(6)}`);
    lines.push(`${"TOTAL".padEnd(40)} ${String(entries.length).padStart(6)} ${String(totalFn).padStart(6)}`);
    return lines.join("\n");
}

/** list bare --bucket <桶> 文本（与 worktree printBucket 同版式）。 */
function renderBucket(entries: ReturnType<typeof scanBareDomainFiles>, bucket: string): string {
    const hit = entries.filter((f) => f.bucket === bucket).sort((a, b) => b.functions.length - a.functions.length || a.file.localeCompare(b.file));
    const totalFn = hit.reduce((n, f) => n + f.functions.length, 0);
    const lines = [`桶 ${bucket}：${hit.length} 个文件 / ${totalFn} 个函数（按函数数降序）`];
    if (hit.length === 0) return [...lines, "（该桶没有裸导出，或桶名写错——可用 --summary 查看全部桶名）"].join("\n");
    for (const f of hit) lines.push(`${f.file.padEnd(78)} ${String(f.functions.length).padStart(3)}  ${f.functions.map((fn) => fn.name).join(", ")}`);
    return lines.join("\n");
}

/** list bare --json（与 worktree --json 同结构）。 */
function printBareJson(entries: ReturnType<typeof scanBareDomainFiles>, includeTests: boolean): number {
    const buckets = Object.fromEntries([...summarizeBuckets(entries).entries()].sort((a, b) => b[1].functions - a[1].functions).map(([k, v]) => [k, v]));
    const payload = {
        repo: process.cwd(),
        includeTests,
        totals: { files: entries.length, functions: entries.reduce((n, f) => n + f.functions.length, 0) },
        buckets,
        files: entries.map((f) => ({ file: f.file, bucket: f.bucket, count: f.functions.length, functions: f.functions.map((fn) => fn.name) })),
    };
    console.log(JSON.stringify(payload, null, 2));
    return 0;
}

function runBaseline(argv: string[]): number {
    if (argv[0] !== "write") {
        console.error(`nm-style: baseline 只支持 write（baseline write dup | bare --baseline <path>）\n\n${USAGE}`);
        return 2;
    }
    const target = argv[1];
    if (target !== "dup" && target !== "bare") {
        console.error(`nm-style: baseline write 需要目标 dup | bare\n\n${USAGE}`);
        return 2;
    }
    const { value: baseline, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    if (baseline == null) {
        console.error("nm-style: baseline write 必须显式 --baseline <path>（防误写，不提供缺省路径）");
        return 2;
    }
    return target === "dup" ? writeDupBaseline(path.resolve(process.cwd(), baseline)) : writeBareBaseline(path.resolve(process.cwd(), baseline), argv.includes("--include-tests"));
}

function writeDupBaseline(baselinePath: string): number {
    const current: DupGroups = scanDupGroups();
    let judged: JudgedSections = { named: {}, shaped: {} };
    let salvaged = 0;
    if (fs.existsSync(baselinePath)) {
        try {
            // 抢救旧文件里的人工裁决（judgedAfterP17 / judgedAfterP18 / 旧 v2 judged 三层都认）。
            const rescued = salvageJudged(JSON.parse(fs.readFileSync(baselinePath, "utf8")), current);
            judged = rescued.judged;
            salvaged = Object.keys(judged.named).length + Object.keys(judged.shaped).length;
            for (const { section, key } of rescued.dropped) console.error(`nm-style: judged 裁决键「${key}」（${section}）已不在当前扫描，salvage 丢弃`);
        } catch (error) {
            console.error(`nm-style: 旧基线解析失败，judged salvage 跳过 —— ${errorMessage(error)}`);
        }
    }
    const payload = dupBaselinePayload(current, judged, DUP_BASELINE_NOTE);
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    console.log(`已写基线：${payload.namedGroups} 组同名 / ${payload.shapedGroups} 组同形态（judged 并入 ${salvaged} 条）→ ${baselinePath}`);
    return 0;
}

function writeBareBaseline(baselinePath: string, includeTests: boolean): number {
    const files = bareFilesMap(includeTests);
    const payload = { note: BARE_BASELINE_NOTE, toolVersion: toolVersion(), generatedAt: new Date().toISOString(), includeTests, files };
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    const totalFn = Object.values(files).reduce((n, v) => n + v.length, 0);
    console.log(`已写基线：${Object.keys(files).length} 文件 / ${totalFn} 函数 → ${baselinePath}`);
    return 0;
}

/**
 * `throw-audit [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]`（p26 R3）。
 * 默认打八形态全量表；--gate 与 baseline 比对（未登记 VIOLATION/VIOLATION-B/BOUNDARY → exit 1，
 * UNTRIAGED 不拦但首行显数）；--write-baseline 落盘当前站点（旧 disposition 按 key salvage）。
 */
/** closures 子命令：局部命名闭包盘点（不阻断），按建议桶分组输出。 */
function runClosures(argv: string[]): number {
    const flags = parseFlags(argv);
    const closures = scanNestedClosures(flags.includeTests);
    const order: NestedClosure["suggestion"][] = ["hoist", "method", "method+params", "parametrize", "parametrize-shared"];
    const buckets = new Map<string, NestedClosure[]>();
    for (const closure of closures) {
        const list = buckets.get(closure.suggestion) ?? [];
        list.push(closure);
        buckets.set(closure.suggestion, list);
    }
    if (argv.includes("--json")) {
        console.log(JSON.stringify({ total: closures.length, buckets: Object.fromEntries([...buckets.entries()].map(([k, v]) => [k, v.length])), sites: closures }, null, 2));
        return 0;
    }
    console.log(`== closures（函数内命名闭包盘点，${closures.length} 处；盘点不阻断——逐处定性后参数化/提升，豁免用 nm-style: keep-closure）==`);
    const TITLES: Record<string, string> = {
        hoist: "[零捕获] 提升为模块级函数（纯搬）",
        method: "[捕 this] 提为私有方法",
        "method+params": "[捕 this+变量] 私有方法 + 参数化",
        parametrize: "[可参数化] 捕获集进签名后提升为模块级函数",
        "parametrize-shared": "[变异捕获] 参数化是引用共享，建议对象槽/holder",
    };
    for (const key of order) {
        const list = buckets.get(key) ?? [];
        if (list.length === 0) continue;
        console.log(`
${TITLES[key]}——${list.length} 处`);
        for (const closure of list) {
            const cap = closure.captures.length > 0 ? ` 捕获[${closure.captures.join(", ")}]` : "";
            const mut = closure.mutated.length > 0 ? ` 变异[${closure.mutated.join(", ")}]` : "";
            const esc = closure.escapes ? " 逃逸" : "";
            console.log(`  ${closure.file}:${closure.line}  ${closure.name}（外层 ${closure.owner}）${cap}${mut}${esc}`);
        }
    }
    console.log(`
closures: ${closures.length} 处（${order.map((k) => `${k}=${(buckets.get(k) ?? []).length}`).join(" ")}）`);
    return 0;
}

function runThrowAudit(argv: string[]): number {
    const flags = parseFlags(argv);
    const { value: baselineOpt, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baselineOpt ?? throwAuditBaselineDefault());
    const write = argv.includes("--write-baseline");
    const gate = argv.includes("--gate");
    if (write && gate) {
        console.error("nm-style: --write-baseline 与 --gate 不能同用（先定性落盘，再跑 gate）");
        return 2;
    }
    const sites = scanThrowAudit(flags.includeTests);

    if (write) {
        let old = null;
        if (fs.existsSync(baselinePath)) {
            try {
                old = parseThrowBaseline(fs.readFileSync(baselinePath, "utf8"));
            } catch (parseError) {
                console.error(`nm-style: 旧 throw-audit 基线解析失败，disposition salvage 跳过 —— ${errorMessage(parseError)}`);
            }
        }
        const payload = throwBaselinePayload(sites, old, THROW_BASELINE_NOTE, flags.includeTests);
        const dropped = old == null ? [] : Object.keys(old.sites).filter((key) => !(key in payload.sites));
        for (const key of dropped) console.error(`nm-style: 基线条目「${key}」已不在当前扫描，salvage 丢弃（已修复或语句改写）`);
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
        const byDisposition = new Map<string, number>();
        for (const entry of Object.values(payload.sites)) byDisposition.set(entry.disposition, (byDisposition.get(entry.disposition) ?? 0) + 1);
        const tally = [...byDisposition.entries()].sort().map(([d, n]) => `${d}=${n}`).join(" ");
        console.log(`已写基线：${sites.length} 站点（${tally}，UNTRIAGED 项须人工定性补 reason）→ ${baselinePath}`);
        return 0;
    }

    if (flags.json) {
        console.log(JSON.stringify({ sites }, null, 2));
        return 0;
    }

    let baseline: ReturnType<typeof parseThrowBaseline> | null = null;
    if (gate) {
        if (!fs.existsSync(baselinePath)) {
            console.error(`nm-style: 基线不存在：${baselinePath}。先跑 nm-style throw-audit --write-baseline。`);
            return 2;
        }
        try {
            baseline = parseThrowBaseline(fs.readFileSync(baselinePath, "utf8"));
        } catch (parseError) {
            console.error(`nm-style: throw-audit 基线解析失败：${baselinePath} —— ${errorMessage(parseError)}`);
            return 2;
        }
    }

    console.log(`== nm-style throw-audit ==（八形态 ${sites.length} 站点；T1=unwrap throw / T2=createAbortError / T3=new AppError / T4=new Error / T5=new 自定义错误类 / T6=再抛或其它表达式 / T7=never 转抛 helper 定义 / T8=转抛 helper 调用点）`);
    const byForm = new Map<string, number>();
    const byVerdict = new Map<string, number>();
    for (const site of sites) {
        byForm.set(site.form, (byForm.get(site.form) ?? 0) + 1);
        byVerdict.set(site.verdict, (byVerdict.get(site.verdict) ?? 0) + 1);
    }
    console.log(`形态：${[...byForm.entries()].sort().map(([f, n]) => `${f}=${n}`).join(" ")}　判定：${[...byVerdict.entries()].sort().map(([v, n]) => `${v}=${n}`).join(" ")}`);

    if (baseline != null) {
        const cmp = throwGateCompare(baseline, sites);
        console.log(`UNTRIAGED=${cmp.untriaged.length}（定性欠账，gate 不拦、显数防膨胀）　已登记=${cmp.registered}　基线消失=${cmp.dropped.length}（改善）`);
        if (cmp.dropped.length > 0) for (const key of cmp.dropped) console.log(`  [已消除] ${key}`);
        if (cmp.keepWithoutReason.length > 0) {
            console.log(`[KEEP 缺理由] ${cmp.keepWithoutReason.length} 处（nm-throw: keep 注释未带理由，须补）：`);
            for (const site of cmp.keepWithoutReason) console.log(`  ${throwSiteLine(site)}`);
        }
        if (cmp.blockers.length > 0) {
            console.log(`\n[未登记的 VIOLATION/VIOLATION-B/BOUNDARY] ${cmp.blockers.length} 处——VIOLATION 修 return，BOUNDARY 登记 baseline 补理由：`);
            for (const site of cmp.blockers) console.log(`  ${throwSiteLine(site)}`);
            console.log(`\nthrow-audit: FIND（未登记 ${cmp.blockers.length} 处；UNTRIAGED ${cmp.untriaged.length}）（基线 ${baselinePath}）`);
            return 1;
        }
        console.log(`\nthrow-audit: PASS（无未登记站点；UNTRIAGED ${cmp.untriaged.length} 待还）（基线 ${baselinePath}）`);
        return 0;
    }

    for (const site of sites) console.log(`  ${throwSiteLine(site)}`);
    console.log(`\n处置：VIOLATION=所在函数返回 Result/Outcome，改 return；BOUNDARY=合法边界转码，须 baseline 登记理由；VIOLATION-B=该层应改返 Result（T7 转抛 helper 的唯一修法是删 helper 改 Result 直返）；KEEP/ALLOWED=已豁免。定性落盘：nm-style throw-audit --write-baseline。`);
    return 0;
}

/** 站点单行文本：形态 位置 函数 返回形态 catch/keep 摘要 判定。 */
function throwSiteLine(site: ThrowSite): string {
    const marks = [site.hasCatch ? "catch" : "-", site.keep != null ? `keep:${site.keep || "缺理由"}` : "-"].join(" ");
    const ret = site.retText === "" ? site.ret : `${site.ret}(${site.retText})`;
    return `${site.form}  ${site.file}:${site.line}  ${site.fn}  ${ret}  ${marks}  ${site.verdict}`;
}

/** check 内的 throw-audit 透传：报数字不阻断（阻断走 nm-style throw-audit --gate）；基线缺失/损坏时降级说明。 */
function throwAuditPassthrough(): { summary: string; lines: string[] } {
    const baselinePath = path.resolve(process.cwd(), throwAuditBaselineDefault());
    if (!fs.existsSync(baselinePath)) return { summary: "无基线", lines: [] };
    let baseline: ReturnType<typeof parseThrowBaseline>;
    try {
        baseline = parseThrowBaseline(fs.readFileSync(baselinePath, "utf8"));
    } catch (error) {
        console.error(`nm-style: throw-audit 基线解析失败，透传跳过 —— ${errorMessage(error)}`);
        return { summary: "基线损坏", lines: [] };
    }
    const cmp = throwGateCompare(baseline, scanThrowAudit(false));
    return {
        summary: `blockers=${cmp.blockers.length}/UNTRIAGED=${cmp.untriaged.length}`,
        lines: [
            `throw-audit: 未登记 ${cmp.blockers.length} 处（VIOLATION/BOUNDARY 须修或登记）、UNTRIAGED ${cmp.untriaged.length} 处（定性欠账，显数防膨胀）、已消除 ${cmp.dropped.length} 处`,
            `throw-audit: ${cmp.blockers.length === 0 ? "PASS（无未登记站点）" : "FIND（跑 nm-style throw-audit --gate 看明细）"}`,
        ],
    };
}
/**
 * `iife [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]`：立即执行函数（IIFE）规则。
 * 默认打全量盘点表（不阻断）；--gate 与 baseline 比对（基线里没有的键 → exit 1，键消失=清理改善不拦）；
 * --write-baseline 落盘当前站点（无人工定性字段，键消失直接丢弃）。
 */
function runIife(argv: string[]): number {
    const flags = parseFlags(argv);
    const { value: baselineOpt, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baselineOpt ?? iifeBaselineDefault());
    const write = argv.includes("--write-baseline");
    const gate = argv.includes("--gate");
    if (write && gate) {
        console.error("nm-style: --write-baseline 与 --gate 不能同用（先落盘基线，再跑 gate）");
        return 2;
    }
    const sites = scanIife(flags.includeTests);

    if (write) {
        let old: ReturnType<typeof parseIifeBaseline> | null = null;
        if (fs.existsSync(baselinePath)) {
            try {
                old = parseIifeBaseline(fs.readFileSync(baselinePath, "utf8"));
            } catch (parseError) {
                console.error(`nm-style: 旧 iife 基线解析失败，按重建处理 —— ${errorMessage(parseError)}`);
            }
        }
        const payload = iifeBaselinePayload(sites, IIFE_BASELINE_NOTE, flags.includeTests);
        if (old != null) {
            for (const key of Object.keys(old.sites)) {
                if (!(key in payload.sites)) console.error(`nm-style: 基线条目「${key}」已不在当前扫描，重建丢弃（已清理）`);
            }
        }
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
        console.log(`已写基线：${sites.length} 站点 → ${baselinePath}`);
        return 0;
    }

    if (flags.json) {
        console.log(JSON.stringify({ sites }, null, 2));
        return 0;
    }

    let baseline: ReturnType<typeof parseIifeBaseline> | null = null;
    if (gate) {
        if (!fs.existsSync(baselinePath)) {
            console.error(`nm-style: 基线不存在：${baselinePath}。先跑 nm-style iife --write-baseline。`);
            return 2;
        }
        try {
            baseline = parseIifeBaseline(fs.readFileSync(baselinePath, "utf8"));
        } catch (parseError) {
            console.error(`nm-style: iife 基线解析失败：${baselinePath} —— ${errorMessage(parseError)}`);
            return 2;
        }
    }

    console.log(`== nm-style iife ==（立即执行函数 ${sites.length} 站点；callee 是内联函数定义即命中——void/await/一元/裸调四外壳，回调实参位不命中）`);
    const byForm = new Map<string, number>();
    for (const site of sites) byForm.set(site.form, (byForm.get(site.form) ?? 0) + 1);
    console.log(`形态：${[...byForm.entries()].sort().map(([f, n]) => `${f}=${n}`).join(" ")}`);

    if (baseline != null) {
        const cmp = iifeGateCompare(baseline, sites);
        console.log(`新增=${cmp.added.length}　基线消失=${cmp.dropped.length}（清理改善）`);
        if (cmp.dropped.length > 0) for (const key of cmp.dropped) console.log(`  [已清理] ${key}`);
        if (cmp.added.length > 0) {
            console.log(`\n[未登记的立即执行函数] ${cmp.added.length} 处——改成具名函数提升/直接 await 调用；确需保留加 nm-style: keep-iife 注释（理由必填）后重建基线：`);
            for (const site of cmp.added) console.log(`  ${site.form}  ${site.file}:${site.line}`);
            console.log(`\niife: FIND（新增 ${cmp.added.length} 处）（基线 ${baselinePath}）`);
            return 1;
        }
        console.log(`\niife: PASS（无新增站点）（基线 ${baselinePath}）`);
        return 0;
    }

    for (const site of sites) console.log(`  ${site.form}  ${site.file}:${site.line}  ${site.text.slice(0, 100)}`);
    console.log(`\niife: ${sites.length} 站点（盘点不阻断；存量走基线只降不升，gate：nm-style iife --gate）`);
    return 0;
}

/**
 * `namespace [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]`：TS namespace 声明规则。
 * 默认打全量盘点表（不阻断）；--gate 与 baseline 比对（基线里没有的键 → exit 1，键消失=清理改善不拦）；
 * --write-baseline 落盘当前站点（无人工定性字段，键消失直接丢弃）。
 */
function runNamespace(argv: string[]): number {
    const flags = parseFlags(argv);
    const { value: baselineOpt, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baselineOpt ?? namespaceBaselineDefault());
    const write = argv.includes("--write-baseline");
    const gate = argv.includes("--gate");
    if (write && gate) {
        console.error("nm-style: --write-baseline 与 --gate 不能同用（先落盘基线，再跑 gate）");
        return 2;
    }
    const sites = scanNamespace(flags.includeTests);

    if (write) {
        let old: ReturnType<typeof parseNamespaceBaseline> | null = null;
        if (fs.existsSync(baselinePath)) {
            try {
                old = parseNamespaceBaseline(fs.readFileSync(baselinePath, "utf8"));
            } catch (parseError) {
                console.error(`nm-style: 旧 namespace 基线解析失败，按重建处理 —— ${errorMessage(parseError)}`);
            }
        }
        const payload = namespaceBaselinePayload(sites, NAMESPACE_BASELINE_NOTE, flags.includeTests);
        if (old != null) {
            for (const key of Object.keys(old.sites)) {
                if (!(key in payload.sites)) console.error(`nm-style: 基线条目「${key}」已不在当前扫描，重建丢弃（已清理）`);
            }
        }
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
        console.log(`已写基线：${sites.length} 站点 → ${baselinePath}`);
        return 0;
    }

    if (flags.json) {
        console.log(JSON.stringify({ sites }, null, 2));
        return 0;
    }

    let baseline: ReturnType<typeof parseNamespaceBaseline> | null = null;
    if (gate) {
        if (!fs.existsSync(baselinePath)) {
            console.error(`nm-style: 基线不存在：${baselinePath}。先跑 nm-style namespace --write-baseline。`);
            return 2;
        }
        try {
            baseline = parseNamespaceBaseline(fs.readFileSync(baselinePath, "utf8"));
        } catch (parseError) {
            console.error(`nm-style: namespace 基线解析失败：${baselinePath} —— ${errorMessage(parseError)}`);
            return 2;
        }
    }

    console.log(`== nm-style namespace ==（TS namespace 声明 ${sites.length} 站点；关键词形态 namespace/export namespace 才算——declare 环境声明、遗留 module 形态、object namespace（目标形态）不算）`);
    const byForm = new Map<string, number>();
    for (const site of sites) byForm.set(site.form, (byForm.get(site.form) ?? 0) + 1);
    console.log(`形态：${[...byForm.entries()].sort().map(([f, n]) => `${f}=${n}`).join(" ")}`);

    if (baseline != null) {
        const cmp = namespaceGateCompare(baseline, sites);
        console.log(`新增=${cmp.added.length}　基线消失=${cmp.dropped.length}（清理改善）`);
        if (cmp.dropped.length > 0) for (const key of cmp.dropped) console.log(`  [已清理] ${key}`);
        if (cmp.added.length > 0) {
            console.log(`\n[未登记的 namespace 声明] ${cmp.added.length} 处——收编进 object namespace（export const Xxx = { … } as const）；确需保留加 nm-style: keep-namespace 注释（理由必填）后重建基线：`);
            for (const site of cmp.added) console.log(`  ${site.form}  ${site.file}:${site.line}  ${site.header}`);
            console.log(`\nnamespace: FIND（新增 ${cmp.added.length} 处）（基线 ${baselinePath}）`);
            return 1;
        }
        console.log(`\nnamespace: PASS（无新增站点）（基线 ${baselinePath}）`);
        return 0;
    }

    for (const site of sites) console.log(`  ${site.form}  ${site.file}:${site.line}  ${site.header}`);
    console.log(`\nnamespace: ${sites.length} 站点（盘点不阻断；存量走基线只降不升，gate：nm-style namespace --gate）`);
    return 0;
}


/** tmp-rule 缺省基线路径（cwd=被扫仓库根）：scripts/tmp-rule-baseline.json。 */
function tmpRuleBaselineDefault(): string {
    return path.join("scripts", "tmp-rule-baseline.json");
}

/**
 * `tmp-rule [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]`：nm-tmp-rule 里落了脚本的几条。
 * 默认打全量盘点表（不阻断）；--gate 与 baseline 比对（基线里没有的键 → exit 1，键消失=清理改善不拦）；
 * --write-baseline 落盘当前站点。
 */
function runTmpRule(argv: string[]): number {
    const flags = parseFlags(argv);
    const { value: baselineOpt, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baselineOpt ?? tmpRuleBaselineDefault());
    const write = argv.includes("--write-baseline");
    const gate = argv.includes("--gate");
    if (write && gate) {
        console.error("nm-style: --write-baseline 与 --gate 不能同用（先落盘基线，再跑 gate）");
        return 2;
    }
    const sites = scanTmpRule(flags.includeTests);

    if (write) {
        let old: ReturnType<typeof parseTmpRuleBaseline> | null = null;
        if (fs.existsSync(baselinePath)) {
            try {
                old = parseTmpRuleBaseline(fs.readFileSync(baselinePath, "utf8"));
            } catch (parseError) {
                console.error(`nm-style: 旧 tmp-rule 基线解析失败，按重建处理 —— ${errorMessage(parseError)}`);
            }
        }
        const payload = tmpRuleBaselinePayload(sites, TMP_RULE_BASELINE_NOTE, flags.includeTests);
        if (old != null) {
            for (const key of Object.keys(old.sites)) {
                if (!(key in payload.sites)) console.error(`nm-style: 基线条目「${key}」已不在当前扫描，重建丢弃（已清理）`);
            }
        }
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
        console.log(`已写基线：${sites.length} 站点 → ${baselinePath}`);
        return 0;
    }

    if (flags.json) {
        console.log(JSON.stringify({ sites }, null, 2));
        return 0;
    }

    let baseline: ReturnType<typeof parseTmpRuleBaseline> | null = null;
    if (gate) {
        if (!fs.existsSync(baselinePath)) {
            console.error(`nm-style: 基线不存在：${baselinePath}。先跑 nm-style tmp-rule --write-baseline。`);
            return 2;
        }
        try {
            baseline = parseTmpRuleBaseline(fs.readFileSync(baselinePath, "utf8"));
        } catch (parseError) {
            console.error(`nm-style: tmp-rule 基线解析失败：${baselinePath} —— ${errorMessage(parseError)}`);
            return 2;
        }
    }

    console.log(`== nm-style tmp-rule ==（nm-tmp-rule 落了脚本的几条，共 ${sites.length} 站点）`);
    const byRule = new Map<string, number>();
    for (const site of sites) byRule.set(site.rule, (byRule.get(site.rule) ?? 0) + 1);
    for (const [rule, count] of [...byRule.entries()].sort()) console.log(`  ${rule}=${count}  ${TMP_RULE_DESCRIPTIONS[rule as keyof typeof TMP_RULE_DESCRIPTIONS]}`);

    if (baseline != null) {
        const cmp = tmpRuleGateCompare(baseline, sites);
        console.log(`新增=${cmp.added.length}（基线消失=${cmp.dropped.length}，清理改善）`);
        if (cmp.dropped.length > 0) for (const key of cmp.dropped) console.log(`  [已清理] ${key}`);
        if (cmp.added.length > 0) {
            console.log(`\n[未登记的新站点] ${cmp.added.length} 处——按下面每行括号里的规矩改；确需保留的在声明上方加 nm-style: keep-tmp-rule 注释（理由必填）后重建基线`);
            for (const site of cmp.added) console.log(`  ${site.rule}  ${site.file}:${site.line}  ${site.symbol}  ${site.header}`);
            console.log(`\ntmp-rule: FIND（新增 ${cmp.added.length} 处）（基线 ${baselinePath}）`);
            return 1;
        }
        console.log(`\ntmp-rule: PASS（无新增站点）（基线 ${baselinePath}）`);
        return 0;
    }

    for (const site of sites) console.log(`  ${site.rule}  ${site.file}:${site.line}  ${site.symbol}  ${site.header}`);
    console.log(`\ntmp-rule: ${sites.length} 站点（只盘点不阻断；门禁走 nm-style tmp-rule --gate）`);
    return 0;
}

/**
 * `branch [--gate] [--write-baseline] [--baseline <path>] [--include-tests] [--json]`：单分支 if 长短放置规则。
 * 默认打全量盘点表（不阻断）；--gate 与 baseline 比对（基线里没有的键 → exit 1，键消失=清理改善不拦）；
 * --write-baseline 落盘当前站点（无人工定性字段，键消失直接丢弃）。
 */
function runBranch(argv: string[]): number {
    const flags = parseFlags(argv);
    const { value: baselineOpt, error } = optionValueOf(argv, "--baseline");
    if (error != null) {
        console.error(`nm-style: ${error}`);
        return 2;
    }
    const baselinePath = path.resolve(process.cwd(), baselineOpt ?? branchBaselineDefault());
    const write = argv.includes("--write-baseline");
    const gate = argv.includes("--gate");
    if (write && gate) {
        console.error("nm-style: --write-baseline 与 --gate 不能同用（先落盘基线，再跑 gate）");
        return 2;
    }
    const sites = scanBranchWeight(flags.includeTests);

    if (write) {
        let old: ReturnType<typeof parseBranchBaseline> | null = null;
        if (fs.existsSync(baselinePath)) {
            try {
                old = parseBranchBaseline(fs.readFileSync(baselinePath, "utf8"));
            } catch (parseError) {
                console.error(`nm-style: 旧 branch 基线解析失败，按重建处理 —— ${errorMessage(parseError)}`);
            }
        }
        const payload = branchBaselinePayload(sites, BRANCH_BASELINE_NOTE, flags.includeTests);
        if (old != null) {
            for (const key of Object.keys(old.sites)) {
                if (!(key in payload.sites)) console.error(`nm-style: 基线条目「${key}」已不在当前扫描，重建丢弃（已清理）`);
            }
        }
        fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
        fs.writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
        console.log(`已写基线：${sites.length} 站点 → ${baselinePath}`);
        return 0;
    }

    if (flags.json) {
        console.log(JSON.stringify({ sites }, null, 2));
        return 0;
    }

    let baseline: ReturnType<typeof parseBranchBaseline> | null = null;
    if (gate) {
        if (!fs.existsSync(baselinePath)) {
            console.error(`nm-style: 基线不存在：${baselinePath}。先跑 nm-style branch --write-baseline。`);
            return 2;
        }
        try {
            baseline = parseBranchBaseline(fs.readFileSync(baselinePath, "utf8"));
        } catch (parseError) {
            console.error(`nm-style: branch 基线解析失败：${baselinePath} —— ${errorMessage(parseError)}`);
            return 2;
        }
    }

    console.log(`== nm-style branch ==（分支写法 ${sites.length} 站点；长内容进 if、短的放外面、两边都短用三元、长三元改 if）`);
    const byForm = new Map<string, number>();
    for (const site of sites) byForm.set(site.form, (byForm.get(site.form) ?? 0) + 1);
    console.log(`形态：${[...byForm.entries()].sort().map(([f, n]) => `${f}=${n}`).join(" ")}`);

    if (baseline != null) {
        const cmp = branchGateCompare(baseline, sites);
        console.log(`新增=${cmp.added.length}（基线消失=${cmp.dropped.length}，清理改善）`);
        if (cmp.dropped.length > 0) for (const key of cmp.dropped) console.log(`  [已清理] ${key}`);
        if (cmp.added.length > 0) {
            console.log(`\n[未登记的分支写法] ${cmp.added.length} 处——guard：长的主体进肯定条件的 if、短的返回放最后；ternary：两边都只有一条 return，写成 return cond ? a : b; long-ternary：三元太长或折了行，改成 if / else。确需保留的在语句上方加 nm-style: keep-branch 注释（理由必填）后重建基线`);
            for (const site of cmp.added) console.log(`  ${site.form}  ${site.file}:${site.line}  ${site.form === "long-ternary" ? `(${site.bodyLines} 行)` : `(if 体 ${site.bodyLines} 行 / 其后 ${site.restLines} 行)`}  ${site.header}`);
            console.log(`\nbranch: FIND（新增 ${cmp.added.length} 处）（基线 ${baselinePath}）`);
            return 1;
        }
        console.log(`\nbranch: PASS（无新增站点）（基线 ${baselinePath}）`);
        return 0;
    }

    for (const site of sites) console.log(`  ${site.form}  ${site.file}:${site.line}  (if 体 ${site.bodyLines} 行 / 其后 ${site.restLines} 行)  ${site.header}`);
    console.log(`\nbranch: ${sites.length} 站点（只盘点不阻断；门禁走 nm-style branch --gate）`);
    return 0;
}


/** `index [--json]`：调试——dump 当前仓（packages+apps 口径树，与 hygiene 引用面同宇宙）的 symbol-index。 */
function runIndex(argv: string[]): number {
    const flags = parseFlags(argv);
    const units = hygieneUnits([]);
    const index = buildSymbolIndex(units);
    if (flags.json) {
        console.log(JSON.stringify({ files: units.length, symbols: index.symbols, bindings: index.bindings }, null, 2));
        return 0;
    }
    const byForm = new Map<string, number>();
    for (const symbol of index.symbols) byForm.set(symbol.form, (byForm.get(symbol.form) ?? 0) + 1);
    console.log(`== nm-style index ==（${units.length} 个文件，${index.symbols.length} 个符号，${index.bindings.length} 条绑定）`);
    for (const [form, count] of [...byForm].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${form.padEnd(16)} ${count}`);
    return 0;
}

process.exit(main());
