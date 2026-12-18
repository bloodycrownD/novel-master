/**
 * Workplace 规则评估与展示派生（纯函数）。
 *
 * 输入是工作区根下的全部条目元信息与编译好的智能排序规则；评估一次产出 DFS
 * 排序行与中间数据，`listDir` / `buildListRows` 再从评估结果纯推导。
 *
 * @module api/common/workplace/workplace-eval
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Number } from "@/api/common/util/number.js";
import { Path } from "@/api/common/util/path.js";
import { SmartSort, type SmartSortKeyCache } from "@/api/common/workplace/smart-sort.js";
import { WorkplaceTree } from "@/api/common/workplace/workplace-tree.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";
import type { SmartSortRule } from "@/api/model/smart-sort-rule/smart-sort-rule.js";
import type { VfsEntryMeta, VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";
import type {
    CompiledSmartSortRule,
    DisplayState,
    FillPolicy,
    InclusionMode,
    RuleState,
    SortDirPathsOptions,
    SortField,
    SortFilesForDirOptions,
    SortOrder,
    WorkplaceDirEntry,
    WorkplaceFileSortMeta,
    WorkplaceListRow,
    WorkplaceRuleRow,
} from "@/api/model/workplace/workplace.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";

/** 每个目录一次性的排序产物：auto 排名 + 完整子文件序列。 */
interface DirSortPlan {
    /** auto 纳入文件在排序后的名次（0 起）；非 auto 文件不在表中。 */
    readonly autoIndexByFile: ReadonlyMap<string, number>;
    /** auto 纳入文件总数。 */
    readonly autoCount: number;
    /** 排序后的全部直接子文件（列表行顺序，walkDir 用）。 */
    readonly sortedFiles: readonly string[];
}

/** 评估内部游标上下文（由 evaluate 从条目元信息装配）。 */
interface WorkplaceEvalContext {
    readonly rootPath: string;
    readonly dirRuleMap: ReadonlyMap<string, VfsEntryRule>;
    readonly fileRuleMap: ReadonlyMap<string, VfsEntryRule>;
    readonly fileSet: ReadonlySet<string>;
    readonly mtimeByPath: ReadonlyMap<string, number>;
    readonly allDirs: ReadonlySet<string>;
    readonly dirPathSet: ReadonlySet<string>;
    readonly smartRules: readonly CompiledSmartSortRule[];
    readonly dirMtimeByPath: ReadonlyMap<string, number>;
}

/** walkDir 的评估参数。 */
type WalkDirParams = {
    readonly ctx: WorkplaceEvalContext;
    readonly dirPath: string;
    readonly rows: WorkplaceRuleRow[];
    readonly displayByPath: ReadonlyMap<string, DisplayState>;
    readonly planByDir: ReadonlyMap<string, DirSortPlan>;
};

const INCLUSION_ORDER: readonly InclusionMode[] = ["auto", "show", "hide"];

/** 单文件排序元组（auto 名单与全量名单两处排序共用；mtime 缺省 0）。 */
function fileSortMeta(ctx: WorkplaceEvalContext, p: string): WorkplaceFileSortMeta {
    return { logicalPath: p, mtimeMs: ctx.mtimeByPath.get(p) ?? 0 };
}

function resolveRuleState(dirPath: string, ctx: WorkplaceEvalContext): RuleState {
    if (dirPath !== ctx.rootPath) {
        const rule = ctx.dirRuleMap.get(dirPath);
        return rule?.kind === "directory" && rule.enabled ? "rule_on" : "rule_off";
    }
    return "rule_on";
}

function resolveInclusion(filePath: string, ctx: WorkplaceEvalContext): InclusionMode {
    const rule = ctx.fileRuleMap.get(filePath);
    return rule?.kind === "file" ? rule.inclusionMode : "auto";
}

/** 递归 DFS 遍历：rows / displayByPath / planByDir 三个游标在此阶段共享。 */
function walkDir(p: WalkDirParams): Result<void, AppError> {
    const { ctx, dirPath, rows, displayByPath, planByDir } = p;
    rows.push({ kind: "dir", path: dirPath, ruleState: resolveRuleState(dirPath, ctx) });

    const dirRule = ctx.dirRuleMap.get(dirPath) ?? null;
    const children = WorkplaceTree.directChildDirs(dirPath, ctx.allDirs);
    if (!children.ok) {
        return Result.err(children.error);
    }
    const subdirs = WorkplaceEval.sortDirPaths(children.value, dirRule, { smartRules: ctx.smartRules, dirMtimeByPath: ctx.dirMtimeByPath });
    for (const sub of subdirs) {
        const walked = walkDir({ ...p, dirPath: sub });
        if (!walked.ok) {
            return Result.err(walked.error);
        }
    }

    const sortedFiles = planByDir.get(dirPath)?.sortedFiles ?? [];
    for (const filePath of sortedFiles) {
        rows.push({
            kind: "file",
            path: filePath,
            inclusionMode: resolveInclusion(filePath, ctx),
            displayState: displayByPath.get(filePath) ?? "hidden",
        });
    }
    return Result.ok(undefined);
}

export const WorkplaceEval = {
    compareStrings(a: string, b: string, order: SortOrder): number {
        const cmp = a.localeCompare(b);
        return order === "asc" ? cmp : -cmp;
    },

    compareNumbers(a: number, b: number, order: SortOrder): number {
        const cmp = a - b;
        return order === "asc" ? cmp : -cmp;
    },

    /** Decorate-sort-undecorate: pre-extract ordinals once per basename (D5). */
    decorateSmartCache(basenames: readonly string[], rules: readonly CompiledSmartSortRule[]): SmartSortKeyCache {
        const cache: SmartSortKeyCache = new Map();
        for (const base of basenames) {
            if (!cache.has(base)) {
                cache.set(base, SmartSort.extractSortKeyDetail(base, rules)?.nums ?? null);
            }
        }
        return cache;
    },

    /**
     * Sorts direct child files using directory rule (or name asc default).
     */
    sortFilesForDir(files: readonly WorkplaceFileSortMeta[], dirRule: VfsEntryRule | null, opts?: SortFilesForDirOptions): WorkplaceFileSortMeta[] {
        const directoryRule = dirRule?.kind === "directory" ? dirRule : null;
        const sortField: SortField = directoryRule?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField;
        const sortOrder: SortOrder = directoryRule?.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder;
        let smartCache: SmartSortKeyCache | undefined;
        if (sortField === "smart") {
            smartCache = WorkplaceEval.decorateSmartCache(files.map((f) => Path.basename(f.logicalPath)), opts?.smartRules ?? []);
        }
        const sorted = [...files];
        sorted.sort((a, b) => {
            switch (sortField) {
                case "name":
                    return WorkplaceEval.compareStrings(Path.basename(a.logicalPath), Path.basename(b.logicalPath), sortOrder);
                case "created":
                case "updated":
                    return WorkplaceEval.compareNumbers(a.mtimeMs, b.mtimeMs, sortOrder);
                case "smart":
                    return SmartSort.compareBasenames(Path.basename(a.logicalPath), Path.basename(b.logicalPath), sortOrder, smartCache);
            }
        });
        return sorted;
    },

    /** 单文件展示态判定：hide/show 短路、目录未启用即隐藏、head/tail 优先窗口命中即 full、否则按 fillPolicy。 */
    evaluateFileDisplay(params: { readonly inclusion: InclusionMode; readonly parentRuleOn: boolean; readonly dirRule: VfsEntryRule | null; readonly indexInSortedAutoFiles: number; readonly autoFileCount: number; readonly logicalPath: string }): DisplayState {
        if (params.inclusion === "hide") {
            return "hidden";
        }
        if (params.inclusion === "show") {
            return "full";
        }
        if (!params.parentRuleOn) {
            return "hidden";
        }
        const dirRule = params.dirRule?.kind === "directory" ? params.dirRule : null;
        const head = dirRule?.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount;
        const tail = dirRule?.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount;
        const fill: FillPolicy = dirRule?.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy;
        const priority = Number.headTailIndices(params.autoFileCount, head, tail);
        if (priority.has(params.indexInSortedAutoFiles)) {
            return "full";
        }
        if (fill === "hidden") {
            return "hidden";
        }
        if (fill === "full") {
            return "full";
        }
        if (fill === "filename") {
            return "filename";
        }
        const base = params.logicalPath.slice(params.logicalPath.lastIndexOf("/") + 1);
        const dot = base.lastIndexOf(".");
        const ext = (dot >= 0 ? base.slice(dot) : "").toLowerCase();
        return ext !== ".md" && ext !== ".markdown" ? "hidden" : "header";
    },

    /**
     * Sorts sibling directory paths using the parent directory's rule.
     *
     * `name` keeps the legacy basename lexicographic order; `created`/`updated`
     * compare directory mtimes from `opts.dirMtimeByPath` (missing map / orphan
     * path degrades to name order); `smart` orders by extracted ordinals
     * (missing rules degrade to natural order). Direction applies uniformly.
     */
    sortDirPaths(paths: readonly string[], parentDirRule: VfsEntryRule | null, opts?: SortDirPathsOptions): string[] {
        const directoryRule = parentDirRule?.kind === "directory" ? parentDirRule : null;
        const sortOrder: SortOrder = directoryRule?.sortOrder ?? "asc";
        const sortField: SortField = directoryRule?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField;
        let smartCache: SmartSortKeyCache | undefined;
        if (sortField === "smart") {
            smartCache = WorkplaceEval.decorateSmartCache(paths.map((p) => Path.basename(p)), opts?.smartRules ?? []);
        }
        const sorted = [...paths];
        sorted.sort((a, b) => {
            let cmp: number;
            switch (sortField) {
                case "created":
                case "updated": {
                    const mtimeA = opts?.dirMtimeByPath?.get(a);
                    const mtimeB = opts?.dirMtimeByPath?.get(b);
                    if (mtimeA != null && mtimeB != null && mtimeA !== mtimeB) {
                        cmp = WorkplaceEval.compareNumbers(mtimeA, mtimeB, sortOrder);
                    } else {
                        // 缺 mtime（缺省 map / 孤儿路径）或 mtime 相等 → basename 字典序
                        cmp = WorkplaceEval.compareStrings(Path.basename(a), Path.basename(b), sortOrder);
                    }
                    break;
                }
                case "smart":
                    cmp = SmartSort.compareBasenames(Path.basename(a), Path.basename(b), sortOrder, smartCache);
                    break;
                default:
                    cmp = WorkplaceEval.compareStrings(Path.basename(a), Path.basename(b), sortOrder);
            }
            return cmp !== 0 ? cmp : WorkplaceEval.compareStrings(a, b, sortOrder);
        });
        return sorted;
    },

    /** 下一纳入态（auto → show → hide → auto 循环）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode {
        return INCLUSION_ORDER[(INCLUSION_ORDER.indexOf(current) + 1) % INCLUSION_ORDER.length]!;
    },

    /** 把智能排序规则列表编译成评估输入：跳过停用规则，按输入顺序保留启用规则。 */
    compileSmartSortRules(rules: readonly SmartSortRule[]): Result<CompiledSmartSortRule[], AppError<"SMART_SORT_RULE_INVALID_PATTERN">> {
        const compiled: CompiledSmartSortRule[] = [];
        for (const rule of rules) {
            if (!rule.enabled) {
                continue;
            }
            try {
                const regex = new RegExp(rule.pattern, rule.flags);
                compiled.push({ ruleId: rule.ruleId, name: rule.name, regex, captureKind: rule.captureKind });
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : String(e);
                return Result.err(new AppError("SMART_SORT_RULE_INVALID_PATTERN", { detail: `Invalid regular expression in rule ${rule.ruleId}: ${msg}`, ruleId: rule.ruleId }));
            }
        }
        return Result.ok(compiled);
    },

    /**
     * 评估工作区规则视图：根路径 + 根下全部条目元信息 + 预编译智能排序规则。
     *
     * 一次遍历按父目录分组，每个目录只排序两次（auto 名单 / 全量名单），名次与
     * 序列缓存在 Map 中——排序成本 O(N·logN)。
     */
    evaluate(rootPath: string, entries: readonly VfsEntryMeta[], smartRules: readonly CompiledSmartSortRule[]): Result<WorkplaceRuleView, AppError> {
        const fileSet = new Set<string>();
        const dirPathSet = new Set<string>();
        const dirRuleMap = new Map<string, VfsEntryRule>();
        const fileRuleMap = new Map<string, VfsEntryRule>();
        const mtimeByPath = new Map<string, number>();
        const dirMtimeByPath = new Map<string, number>();
        for (const meta of entries) {
            const resolved = Path.normalize(meta.path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const path = resolved.value;
            if (meta.kind === "directory") {
                dirPathSet.add(path);
                dirRuleMap.set(path, meta.rule);
                dirMtimeByPath.set(path, meta.mtimeMs);
            } else {
                fileSet.add(path);
                fileRuleMap.set(path, meta.rule);
                mtimeByPath.set(path, meta.mtimeMs);
            }
        }
        const fileCountByDir = new Map<string, number>();
        for (const file of fileSet) {
            const parent = Path.dirname(file);
            if (!parent.ok) {
                continue;
            }
            fileCountByDir.set(parent.value, (fileCountByDir.get(parent.value) ?? 0) + 1);
        }
        const allDirs = WorkplaceTree.buildDirSet({
            rootPath,
            filePaths: [...fileSet],
            configuredPaths: [...dirRuleMap.keys(), ...fileRuleMap.keys()],
        });
        if (!allDirs.ok) {
            return Result.err(allDirs.error);
        }
        for (const dir of dirPathSet) {
            allDirs.value.add(dir);
        }
        const ctx: WorkplaceEvalContext = {
            rootPath,
            dirRuleMap,
            fileRuleMap,
            fileSet,
            mtimeByPath,
            allDirs: allDirs.value,
            dirPathSet,
            smartRules,
            dirMtimeByPath,
        };

        const filesByDir = new Map<string, string[]>();
        for (const filePath of ctx.fileSet) {
            // 根 `/` 的 dirname 是自身，无父目录。
            const parent = Path.dirname(filePath);
            if (!parent.ok) {
                continue;
            }
            const bucket = filesByDir.get(parent.value);
            if (bucket != null) {
                bucket.push(filePath);
            } else {
                filesByDir.set(parent.value, [filePath]);
            }
        }

        const planByDir = new Map<string, DirSortPlan>();
        for (const [dir, files] of filesByDir) {
            const dirRule = ctx.dirRuleMap.get(dir) ?? null;
            const autoIndexByFile = new Map<string, number>();
            // auto 名单单独排序：名次与总数
            const autoMetas: WorkplaceFileSortMeta[] = [];
            for (const p of files) {
                if (resolveInclusion(p, ctx) === "auto") {
                    autoMetas.push(fileSortMeta(ctx, p));
                }
            }
            const sortedAuto = WorkplaceEval.sortFilesForDir(autoMetas, dirRule, { smartRules: ctx.smartRules });
            const autoCount = sortedAuto.length;
            for (let i = 0; i < sortedAuto.length; i++) {
                autoIndexByFile.set(sortedAuto[i]!.logicalPath, i);
            }
            // 全量名单排序：列表行顺序
            const sortedFiles = WorkplaceEval.sortFilesForDir(files.map((p) => fileSortMeta(ctx, p)), dirRule, { smartRules: ctx.smartRules }).map((m) => m.logicalPath);
            planByDir.set(dir, { autoIndexByFile, autoCount, sortedFiles });
        }

        // 各文件 path → 展示档位（宏树后缀与列表 file 行共用）。
        const displayByPath = new Map<string, DisplayState>();
        for (const filePath of ctx.fileSet) {
            const parentRes = Path.dirname(filePath);
            if (!parentRes.ok) {
                continue;
            }
            const parent = parentRes.value;
            const inclusion = resolveInclusion(filePath, ctx);
            const parentRuleOn = resolveRuleState(parent, ctx) === "rule_on";
            const dirRule = ctx.dirRuleMap.get(parent) ?? null;
            const plan = planByDir.get(parent);
            // 非 auto 文件不在 auto 名次表中 → 与旧实现 findIndex<0 → 0 的兜底一致
            const rawIndex = plan?.autoIndexByFile.get(filePath) ?? -1;
            displayByPath.set(filePath, WorkplaceEval.evaluateFileDisplay({ inclusion, parentRuleOn, dirRule, indexInSortedAutoFiles: rawIndex < 0 ? 0 : rawIndex, autoFileCount: plan?.autoCount ?? 0, logicalPath: filePath }));
        }

        const rows: WorkplaceRuleRow[] = [];
        const walked = walkDir({ ctx, dirPath: rootPath, rows, displayByPath, planByDir });
        if (!walked.ok) {
            return Result.err(walked.error);
        }
        return Result.ok({
            rootPath,
            rows,
            displayByPath,
            dirPathSet,
            fileSet,
            allDirs: ctx.allDirs,
            dirRuleMap,
            fileRuleMap,
            mtimeByPath,
            dirMtimeByPath,
            fileCountByDir,
            smartRules,
        });
    },

    /** 从评估结果推导平铺列表行。 */
    buildListRows(view: WorkplaceRuleView): WorkplaceListRow[] {
        return [...view.rows];
    },

    /**
     * 从评估结果推导某目录的直接子项（顺序即排序结果）。
     *
     * 边界口径：根永远合法；文件 → VFS_NOT_A_DIRECTORY；非真实目录行且前缀下
     * 无 live 文件 → VFS_NOT_FOUND；隐含目录（无目录行但有 live 文件）放行。
     */
    listDir(view: WorkplaceRuleView, dir: string): Result<WorkplaceDirEntry[], AppError> {
        const resolved = Path.normalize(dir);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const normalized = resolved.value;
        if (Path.hasPrefix(normalized, view.rootPath)) {
            const childPrefix = `${normalized}/`;
            let hasLiveChild = false;
            for (const file of view.fileSet) {
                if (file.startsWith(childPrefix)) {
                    hasLiveChild = true;
                    break;
                }
            }
            if (normalized !== view.rootPath && !view.dirPathSet.has(normalized)) {
                if (view.fileSet.has(normalized)) {
                    return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: normalized }));
                }
                if (!hasLiveChild) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized }));
                }
            }
            // DFS 的直接子项在 rows 里不连续，逐行过滤保序；目录行再按 dirPathSet 滤掉
            // 隐含目录。`row.path === normalized` 把根行自己挡在外面。
            const entries: WorkplaceDirEntry[] = [];
            for (const row of view.rows) {
                const rowParent = Path.dirname(row.path);
                if (row.path === normalized || !rowParent.ok || rowParent.value !== normalized) {
                    continue;
                }
                const relative = Path.relative(view.rootPath, row.path);
                if (!relative.ok) {
                    return Result.err(relative.error);
                }
                if (row.kind === "dir") {
                    if (!view.dirPathSet.has(row.path)) {
                        continue;
                    }
                    entries.push({ kind: "dir", path: row.path, relativePath: relative.value, mtimeMs: view.dirMtimeByPath.get(row.path) ?? 0, ruleState: row.ruleState, fileCount: view.fileCountByDir.get(row.path) ?? 0 });
                } else {
                    entries.push({ kind: "file", path: row.path, relativePath: relative.value, mtimeMs: view.mtimeByPath.get(row.path) ?? 0, inclusionMode: row.inclusionMode, displayState: row.displayState });
                }
            }
            return Result.ok(entries);
        }
        return Result.err(new AppError("VFS_INVALID_PATH", { path: normalized, detail: `Directory ${normalized} is outside workplace root ${view.rootPath}` }));
    },
} as const;
