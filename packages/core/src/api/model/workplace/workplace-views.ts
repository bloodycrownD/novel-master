/**
 * Workplace 展示数据契约（`@novel-master/core/model/workplace`）。
 *
 * 自原 `internal/domain/model/workplace/workplace.ts` 逐字搬出：能力接口
 * {@link WorkplacePort} 归位 `internal/domain/manager/workplace/workplace.manager.ts`
 * （管理器层的原子能力接口，WorkplaceManager 实现），本文件只留不带 Promise
 * 成员的纯数据。
 *
 * @module api/model/workplace/workplace-views
 */

import type { WorkplaceListRow } from "@/api/model/workplace/workplace-types.js";

/** 消费方 ①：工作区列表 + `{{$filetree}}` 宏，单次元数据遍历产出。 */
export interface WorkplaceLiveView {
    readonly listRows: readonly WorkplaceListRow[];
    readonly filetreeDisplay: string;
}

/** 消费方 ②：提示词持久 workplace 块（不含列表与宏树）。 */
export interface WorkplacePersistBlock {
    readonly workplaceDisplay: string;
}
