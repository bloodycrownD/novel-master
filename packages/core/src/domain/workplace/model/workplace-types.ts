/**
 * Workplace domain enums and DTOs.
 *
 * @module domain/workplace/model/workplace-types
 */

/** Directory rule on/off. */
export type RuleState = "rule_on" | "rule_off";

/** File inclusion mode. */
export type InclusionMode = "auto" | "show" | "hide";

/** Computed file display state. */
export type DisplayState = "hidden" | "full" | "header" | "filename";

/** Directory sort field. */
export type SortField = "name" | "created" | "updated" | "smart";

/** Directory sort direction. */
export type SortOrder = "asc" | "desc";

/** Fill policy for auto files outside head/tail set. */
export type FillPolicy = "hidden" | "filename" | "header" | "full";

/** Persisted directory rule row（dir_path 键 = 目录绝对路径，与 vfs_entry 同坐标系）。 */
export interface WorkplaceDirRule {
    readonly dirPath: string;
    readonly ruleEnabled: boolean;
    readonly sortField: SortField;
    readonly sortOrder: SortOrder;
    readonly headCount: number;
    readonly tailCount: number;
    readonly fillPolicy: FillPolicy;
}

/** Persisted file rule row（path 键 = 文件绝对路径）。 */
export interface WorkplaceFileRule {
    readonly path: string;
    readonly inclusionMode: InclusionMode;
}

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
 * `listDir` 单行：某目录的直接子项。
 *
 * 目录只出真实目录行（VFS 目录行缺失的隐含目录不产行），文件只出 live 文件；
 * 幽灵规则路径（有规则无条目）不产生任何行。
 */
export type WorkplaceDirEntry =
    | { kind: "file"; path: string; mtimeMs: number; inclusionMode: InclusionMode; displayState: DisplayState }
    | { kind: "dir"; path: string; mtimeMs: number; rule: WorkplaceDirRule | undefined; fileCount: number };

/** Input for setting a directory rule via service（dirPath 为目录绝对路径）。 */
export interface SetDirRuleInput {
    readonly dirPath: string;
    readonly ruleEnabled?: boolean;
    readonly sortField?: SortField;
    readonly sortOrder?: SortOrder;
    readonly headCount?: number;
    readonly tailCount?: number;
    readonly fillPolicy?: FillPolicy;
}

/** Input for setting a file rule（path 为文件绝对路径）。 */
export interface SetFileRuleInput {
    readonly path: string;
    readonly inclusionMode: InclusionMode;
}
