/**
 * Session 工作区回滚服务端口。
 *
 * @module api/service/session-fs/port/session-fs
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** 会话工作区回滚入口：恢复工作区、删除消息并处理批注草稿。 */
export interface SessionFsService {
    /** 回滚到一条消息：工作区恢复到这条消息的快照，删掉这条消息和它后面的全部消息。 */
    rollbackTo(messageId: string): Promise<Result<void, AppError>>;

    /** 只删对话：删掉这条消息和它后面的全部消息，工作区文件不动。 */
    truncateFrom(messageId: string): Promise<Result<void, AppError>>;

    /** 回滚失败分流：工作区恢复失败（含 cause 链）时才能降级为只删对话。 */
    isVfsDegradable(error: unknown): boolean;
}
