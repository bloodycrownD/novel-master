/**
 * Workplace domain enums and DTOs.
 *
 * @module domain/model/workplace/workplace
 */

import type { SmartSortCaptureKind } from "@/api/model/smart-sort-rule/smart-sort-rule.js";

/** Directory rule on/off. */
export type RuleState = "rule_on" | "rule_off";

/** File inclusion mode. */
export type InclusionMode = "auto" | "show" | "hide";

/** Computed file display state. */
export type DisplayState = "hidden" | "full" | "header" | "filename";

/** 可写入 file_cache 的展示档位（不含 hidden）。 */
export type WorkplaceDisplayStatus = Exclude<DisplayState, "hidden">;

/** 运行时编译后的智能排序规则（regex 由 `new RegExp(pattern, flags)` 构建）。 */
export interface CompiledSmartSortRule {
    /** Stable rule id (e.g. `builtin-zh-chapter`). */
    readonly ruleId: string;
    /** Human-readable rule name. */
    readonly name: string;
    /** Pre-compiled pattern; each capture group is one ordinal component (D6). */
    readonly regex: RegExp;
    /** 捕获数字档位（D13）：smart = 捕获组→数字管道；fixed = 哨兵元组。 */
    readonly captureKind: SmartSortCaptureKind;
}

/** Directory sort field. */
export type SortField = "name" | "created" | "updated" | "smart";

/** Directory sort direction. */
export type SortOrder = "asc" | "desc";

/** Fill policy for auto files outside head/tail set. */
export type FillPolicy = "hidden" | "filename" | "header" | "full";

/** RuleEngine DFS 单行：目录行。 */
type WorkplaceDirRuleRow = {
    readonly kind: "dir";
    readonly path: string;
    readonly ruleState: RuleState;
};

/** RuleEngine DFS 单行：文件行。 */
type WorkplaceFileRuleRow = {
    readonly kind: "file";
    readonly path: string;
    readonly inclusionMode: InclusionMode;
    readonly displayState: DisplayState;
};

/** RuleEngine DFS 单行；dir / file 分支字段互斥。 */
export type WorkplaceRuleRow = WorkplaceDirRuleRow | WorkplaceFileRuleRow;

/** 消费方 ① 列表行；与 {@link WorkplaceRuleRow} 结构一致。 */
export type WorkplaceListRow = WorkplaceRuleRow;

/**
 * 某目录直接子项的列表行。
 *
 * 目录只出真实目录行（VFS 目录行缺失的隐含目录不产行），文件只出 live 文件。
 *
 * `relativePath` 是必填展示字段（相对服务 `rootPath`），仅用于展示——操作一律
 * 回传 `path`。
 */
export type WorkplaceDirEntry =
    | { kind: "file"; path: string; relativePath: string; mtimeMs: number; inclusionMode: InclusionMode; displayState: DisplayState }
    | { kind: "dir"; path: string; relativePath: string; mtimeMs: number; ruleState: RuleState; fileCount: number };

/** 目录内文件排序的元数据输入。 */
export interface WorkplaceFileSortMeta {
    readonly logicalPath: string;
    readonly mtimeMs: number;
}

/** `sortFilesForDir` 的可选输入：预编译智能排序规则；缺省时 smart 退化为自然排序。 */
export interface SortFilesForDirOptions {
    readonly smartRules?: readonly CompiledSmartSortRule[];
}

/** `sortDirPaths` 的可选输入：预编译智能排序规则与目录 mtime 映射。 */
export interface SortDirPathsOptions {
    readonly smartRules?: readonly CompiledSmartSortRule[];
    readonly dirMtimeByPath?: ReadonlyMap<string, number>;
}
