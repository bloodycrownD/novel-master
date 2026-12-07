/**
 * Workplace 能力契约：规则读写、视图物化、目录列取（workplace 域的对外端口）。
 *
 * 实现由 `service/workplace` 提供；工具 / 组装侧依赖本端口，不依赖 service。
 *
 * @module domain/model/workplace/workplace.port
 */

import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";
import type { CompiledSmartSortRule, SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "./workplace-types.js";
import type { WorkplaceRuleView } from "./workplace-rule-view.js";
import type { SmartSortRule } from "@/internal/domain/model/smart-sort-rule/smart-sort-rule.js";

/**
 * 懒加载智能排序规则 provider（spec Step 6）：仅当存在 sortField='smart'
 * 的目录规则时才被调用（查表 + 编译），与排序消费端共用基线口径——是否
 * 启用由规则编译结果决定（core/B-1 后加载侧不做启用预过滤）；三端
 * runtime 经 {@link createWorkplaceService} 工厂默认组装，零逐端接线。
 */
export type SmartRulesProvider = () => Promise<Result<readonly CompiledSmartSortRule[], AppError>>;

/**
 * 智能排序规则原始行 provider（L1 缓存签名采样用，core/B-3）：每次评估
 * 无条件全量读取（仅查表，不编译）；smart_sort_rule 表小、管理页改动低频，
 * 过度失效可接受。经 {@link createWorkplaceService} 工厂默认组装。
 */
export type SmartRuleRowsProvider = () => Promise<readonly SmartSortRule[]>;

/** 消费方 ①：工作区列表 + `{{$filetree}}` 宏，单次元数据遍历产出。 */
export interface WorkplaceLiveView {
    readonly listRows: readonly WorkplaceListRow[];
    readonly filetreeDisplay: string;
}

/** 消费方 ②：提示词持久 workplace 块（不含列表与宏树）。 */
export interface WorkplacePersistBlock {
    readonly workplaceDisplay: string;
}

/**
 * 向后兼容：列表 + 持久块 + 宏树。
 *
 * @deprecated 使用 {@link WorkplaceLiveView} / {@link WorkplacePersistBlock}。
 */
export interface WorkplaceMaterialized {
    readonly listRows: readonly WorkplaceListRow[];
    readonly workplaceDisplay: string;
    readonly filetreeDisplay: string;
}

/**
 * Workplace configuration and display operations for one workplace subtree.
 *
 * 统一路径模型（变更点 35）：无 scope 维度，服务绑定一个工作区根绝对路径
 * （{@link WorkplaceService.rootPath}），规则行以树内绝对路径为键（dir_rule 的
 * dir_path / file_rule 的 path），方法入参均为该坐标系下的绝对路径。
 */
export interface WorkplaceService {
    /** 本服务的工作区根绝对路径（规则读取 / 树评估 / 缓存键的边界）。 */
    readonly rootPath: string;

    setDirRule(input: SetDirRuleInput): Promise<Result<void, AppError>>;

    getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>>;

    /** 拉取根子树内全部目录规则行（工具侧一次取全量、内存求差集用）。 */
    listDirRules(): Promise<WorkplaceDirRule[]>;

    setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>>;

    /** 删除绝对路径及其子路径下的 workplace 纳入/目录规则（VFS 删除后清理 Explorer 幽灵目录）。 */
    deleteRules(pathPrefix: string): Promise<Result<void, AppError>>;

    /**
   * 批量重命名绝对路径及其子路径下的规则（rename 目录时用）。
   *
   * 一条 SQL UPDATE 替代逐条 get+set，70 文件目录从 ~1s 降到几 ms。
   */
    renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;

    /**
   * 向后兼容：组合 {@link materializeLiveView} 与 {@link materializePersistBlock}。
   *
   * @deprecated 新代码请使用 {@link materializeLiveView} / {@link materializePersistBlock}。
   */
    materialize(): Promise<Result<WorkplaceMaterialized, AppError>>;

    /** 消费方 ①：实时列表 + 宏树（无缓存，并发调用合并为单次 metadata）。 */
    materializeLiveView(): Promise<Result<WorkplaceLiveView, AppError>>;

    /** 消费方 ②：仅持久 workplace 块（供快照缓存与提示词）。 */
    materializePersistBlock(): Promise<Result<WorkplacePersistBlock, AppError>>;

    /**
   * 评估规则视图（不含文件正文）。
   * 供常驻工作区 assemble 在空 `rule_snapshot` 时写入快照。
   */
    evaluateRuleView(): Promise<Result<WorkplaceRuleView, AppError>>;

    /** 工作区列表行（委托 {@link materializeLiveView}）。 */
    buildListRows(): Promise<Result<WorkplaceListRow[], AppError>>;

    /**
   * 某目录的直接子项（UI 列表一次调用拿齐：纳入状态、展示状态、目录规则、
   * 文件数、mtime，顺序即排序结果）。
   *
   * 口径：目录行只出 VFS 真实目录行；文件只出 live 文件；幽灵规则路径不产行。
   * 边界：`dir` 只接受 `rootPath` 自身或它子树内的目录，子树之外（含 `rootPath`
   * 的祖先）报 `VFS_INVALID_PATH`；`dir` 不是目录行且不是根 → `VFS_NOT_FOUND`；
   * `dir` 指向文件 → `VFS_NOT_A_DIRECTORY`；根 `/` 永远合法。无目录行但前缀下
   * 有 live 文件的隐含目录放行（对齐 `vfs.list`：无行无子项才算不存在）。无规则
   * 行的目录 `rule` 为 undefined（消费侧按默认目录规则 DEFAULT_WORKPLACE_DIR_RULE 处理）。
   * 条目携带必填 `relativePath`（相对 `rootPath`，仅用于展示）。
   */
    listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>;

    /**
   * `path` 相对本服务 {@link WorkplaceService.rootPath} 的展示用相对路径（同步
   * 纯方法，无 IO）。`path` 不在 `rootPath` 之下报路径错误；`path === rootPath`
   * 返回空串。
   */
    relativePath(path: string): Result<string, AppError>;

    /**
   * 持久 workplace 块（委托 {@link materializePersistBlock}：直读 VFS 的 live materialize）。
   *
   * **聊天常驻前缀**请用 {@link assembleWorkplaceDisplay}（session kkv），勿与本方法混用。
   * CLI：仅 `vfs|project workplace display`（无 session）走此路径；`session workplace display` 走 assemble。
   */
    renderDisplay(): Promise<Result<string, AppError>>;

    /** `{{$filetree}}` 宏树（委托 {@link materializeLiveView}）。 */
    renderFileTree(): Promise<Result<string, AppError>>;
}
