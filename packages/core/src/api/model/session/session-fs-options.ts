/**
 * Session FS 服务的装配选项类型（登记表 `sessionFs` 行的可选条目
 * `sessionFsOptions` 的成员形）。
 * 定义逐字搬自 api/factory/session-fs/create-session-fs-service.ts 的本地
 * interface（工厂目录退役后归此并转出）。
 *
 * @module api/model/session/session-fs-options
 */

import type { RollbackProbe } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";

/**
 * {@link SessionFsServiceFactory.create} 可选装配项（均缺省 = 现状行为）。
 *
 * 本地定义而非复用 message-checkpoint 的 `MessageRollbackServiceOptions`：
 * session-fs 只透传回滚服务的两个装配项，不必把上一层的 options 类型暴露
 * 进自己的公开 API（避免跨层耦合）。
 */
export interface SessionFsServiceOptions {
    /** 回滚链分段打点探针（mobile 在 __DEV__ 下注入；desktop/cli 不注入）。 */
    readonly probe?: RollbackProbe;
    /** plan 拉取列表行解析的片间让步（mobile 传 createQuantumYield(16)）。 */
    readonly yieldFn?: () => Promise<void>;
}
