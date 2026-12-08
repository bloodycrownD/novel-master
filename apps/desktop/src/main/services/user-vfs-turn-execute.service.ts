/**
 * 会话用户 VFS 操作经 UserVfsTurnService 执行（pending，不 markDirty）。
 *
 * @module services/user-vfs-turn-execute.service
 */
import { type UserVfsTurnExecuteResult } from "@novel-master/core/service/chat";
import { Result } from "@novel-master/core/common";
import { ComposerAttachmentsSuggestForwarder } from "../ipc/forward-composer-attachments-suggest.js";
import { ProjectComposerStatusService } from "./project-composer-status.service.js";

export const UserVfsTurnExecuteService = {
    /**
   * 经 userVfsTurn 执行；失败沿 `Result` 返回，由调用方转码（handlers/vfs.ts 各
   * handler 的 `ipcErr(formatIpcError(...))`；vfs-batch 侧经 core BatchIngestWriter
   * 协议聚进 Report.failed——错误通道迁移七期起 writer 端口收
   * `Result<void, AppError>`）。错误侧照 core port 契约保持
   * `unknown`（`user-vfs-turn.port.ts` 的 UserVfsTurnExecuteResult：合成 tool 失败
   * 是异构形态），转码统一走 formatIpcError。成功后轻量 refresh：读 main 侧
   * annotate store 投影推送（无净 diff preview）。
   */
    async executeSessionOp(sessionId: string, run: () => Promise<UserVfsTurnExecuteResult | null>): Promise<Result<void, unknown>> {
        const result = await run();
        // `null`（save 的 no-op：内容无变化）原样成功返回——调用方跳过执行与推送。
        if (result == null) return Result.ok(undefined);
        if (!result.ok) return Result.err(result.error);
        const attachments = await ProjectComposerStatusService.forSession(sessionId);
        ComposerAttachmentsSuggestForwarder.notify({
            sessionId,
            attachments,
        });
        return Result.ok(undefined);
    },
} as const;
