/**
 * 消息 transcript 副作用契约：tail 截断 / 置位（chat 域的对外端口）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/message/port/message-transcript-effects.port
 */
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/**
 * 消息 transcript 副作用统一入口（tail 截断 / 置位）。
 *
 * `SetMessageFloorResult` 类型本体在 `domain/manager/message/message-floor-compensation`，
 * 本文件保留既有导入路径（消费方不变）。
 */
export type { SetMessageFloorResult } from "@/internal/domain/manager/message/message-floor-compensation.manager.js";

/** 消息 tail 截断 / 置位的统一副作用服务。 */
export interface MessageTranscriptEffectsService {
    /**
   * 截断 tail：deleteByParams + tail checkpoint 清理（共享 `TruncateTail.truncate`）。
   * 不做 VFS reconcile；不 capture worktree 块；版本行回收交删锚点链提交后的清理
   * 安排（变更点 24，sweepRevisions 参数已退役）。
   * 与 `MessageManager.truncateAfter` 同口径失效 prompt token 缓存。
   */
    truncateMessagesAfter(sessionId: string, afterSeq: number): Promise<void>;

    /** hide 前缀 + show 后缀；不 truncate；不 capture worktree 块。 */
    setMessageFloorAtMessage(
        projectId: string,
        sessionId: string,
        messageId: string
    ): Promise<Result<SetMessageFloorResult, AppError>>;
}
