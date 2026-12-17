/**
 * 工作区服务端口：只留组装提示词需要读库的查询（评估视图、实时视图、持久块、
 * 宏树文本）。纯计算（排序、评估、列表行、目录子项、标签、纳入循环等）直接从
 * `@novel-master/core/common` 的 `WorkplaceEval` / `WorkplaceLabels` 取用。
 * 规则本身的读写不在这里：读规则走文件树服务 VfsService，改规则走 VfsMetaService。
 *
 * @module api/service/workplace/port/workplace.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/api/model/workplace/workplace-views.js";

/** 工作区服务：组装提示词用的读库查询。 */
export interface WorkplaceService {
    /** 评估规则视图（不含文件正文）。 */
    evaluateRuleView(rootPath: string): Promise<Result<WorkplaceRuleView, AppError>>;

    /** 工作区列表 + `{{$filetree}}` 宏树。 */
    materializeLiveView(rootPath: string): Promise<Result<WorkplaceLiveView, AppError>>;

    /** 给模型看的持久 workplace 块文本。 */
    materializePersistBlock(rootPath: string): Promise<Result<WorkplacePersistBlock, AppError>>;

    /** 给模型看的 `{{$filetree}}` 宏树文本。 */
    renderFileTree(rootPath: string): Promise<Result<string, AppError>>;
}
