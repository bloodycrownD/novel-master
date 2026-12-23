/**
 * Session FS 服务的装配选项类型（登记表 `sessionFs` 行的可选条目
 * `sessionFsOptions` 的成员形）。
 * 定义逐字搬自 api/factory/session-fs/create-session-fs-service.ts 的本地
 * interface（工厂目录退役后归此并转出）。
 *
 * @module api/model/session/session-fs-options
 */

import type { RollbackProbe } from "@/internal/domain/manager/message-checkpoint/message-rollback.manager.js";

/**
 * Session FS 可选装配项（均缺省 = 现状行为）。
 *
 * session-fs 只透传回滚服务的探针装配项；片间让步函数由登记表 `yieldFn` 条目承载，
 * 不把回滚管理器的 options 类型暴露进公开 API。
 */
export interface SessionFsServiceOptions {
    /** 回滚链分段打点探针（mobile 在 __DEV__ 下注入；desktop/cli 不注入）。 */
    readonly probe?: RollbackProbe;
}
