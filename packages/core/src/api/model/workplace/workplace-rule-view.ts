/**
 * 工作区规则评估产物：排好序的条目行 + 推导目录直接子项与平铺列表行所需的数据。
 *
 * @module domain/model/workplace/workplace-rule-view
 */

import type { VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";
import type { CompiledSmartSortRule, DisplayState, WorkplaceRuleRow } from "./workplace.js";

/** 一次纯规则评估的完整结果（不含文件正文）。 */
export interface WorkplaceRuleView {
    /** 评估所依据的工作区根绝对路径。 */
    readonly rootPath: string;
    /** DFS 顺序的全量条目行：目录行带规则状态，文件行带纳入方式与展示态。 */
    readonly rows: readonly WorkplaceRuleRow[];
    /** 各文件 path → 计算后的展示档位（键集 = fileSet）。 */
    readonly displayByPath: ReadonlyMap<string, DisplayState>;
    /** 真实目录行路径集合（不含仅由文件或规则推出的隐含目录）。 */
    readonly dirPathSet: ReadonlySet<string>;
    /** live 文件路径集合。 */
    readonly fileSet: ReadonlySet<string>;
    /** 全部目录路径集合（真实目录、隐含目录与根）。 */
    readonly allDirs: ReadonlySet<string>;
    /** 目录 path → 目录规则。 */
    readonly dirRuleMap: ReadonlyMap<string, VfsEntryRule>;
    /** 文件 path → 文件规则。 */
    readonly fileRuleMap: ReadonlyMap<string, VfsEntryRule>;
    /** 文件 path → mtime（毫秒）。 */
    readonly mtimeByPath: ReadonlyMap<string, number>;
    /** 目录 path → mtime（毫秒）。 */
    readonly dirMtimeByPath: ReadonlyMap<string, number>;
    /** 目录 path → 直接子文件数。 */
    readonly fileCountByDir: ReadonlyMap<string, number>;
    /** 本次评估使用的预编译智能排序规则。 */
    readonly smartRules: readonly CompiledSmartSortRule[];
}
