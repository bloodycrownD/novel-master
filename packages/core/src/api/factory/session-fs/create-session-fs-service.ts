/**
 * Session FS 服务工厂。
 *
 * @module service/session-fs/create-session-fs-service
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { MessageCheckpointFactory } from "@/api/factory/message-checkpoint/message-checkpoint-factory.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import type { RollbackProbe } from "@/internal/domain/manager/message-checkpoint/rollback-flow.manager.js";
import { DefaultSessionFsService } from "@/api/service/session-fs/impl/session-fs.service.js";
import type { SessionFsService } from "@/api/service/session-fs/port/session-fs.port.js";

/**
 * {@link SessionFsServiceFactory.create} 可选装配项（均缺省 = 现状行为）。
 *
 * 本地定义而非复用 message-checkpoint 的 `MessageRollbackServiceOptions`：
 * session-fs 只透传回滚服务的两个装配项，不必把上一层的 options 类型暴露
 * 进自己的公开 API（避免跨层耦合）。
 */
interface SessionFsServiceOptions {
    /** 回滚链分段打点探针（mobile 在 __DEV__ 下注入；desktop/cli 不注入）。 */
    readonly probe?: RollbackProbe;
    /** plan 拉取列表行解析的片间让步（mobile 传 createQuantumYield(16)）。 */
    readonly yieldFn?: () => Promise<void>;
}

/** Session FS 服务工厂。 */
export const SessionFsServiceFactory = {
    /** 为给定连接创建 {@link SessionFsService}（options 透传给回滚服务装配）。 */
    create({ conn }: { readonly conn: TdbcConnection }, options?: SessionFsServiceOptions): SessionFsService {
        return new DefaultSessionFsService({
            messageRollback: MessageCheckpointFactory.createRollback({ conn }, {
                probe: options?.probe,
                yieldFn: options?.yieldFn,
            }),
            // R20 锚点消息读口：rollbackWithDraft 事务前自取锚点附件快照用。
            messages: new SqliteMessageRepository(conn),
        });
    },
} as const;
