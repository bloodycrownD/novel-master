/**
 * 文件历史 IPC handlers（变更点 36/37）：按树内绝对路径列版本序列 / 单文件还原。
 *
 * 统一路径模型下请求即绝对路径，无 scope 维度；合并展示与墓碑还原语义都在
 * core 的 `FileHistory`（`domain/vfs/logic/file-history.ts`），本 handler 只是
 * 错误边界 + DTO 出口。界面入口（历史面板 / 还原对话框）归 Step 14。
 *
 * @module ipc/handlers/file-history
 */
import type { IpcResult, VfsFileHistoryListRequest, VfsFileHistoryListResult, VfsFileHistoryRestoreRequest, VfsFileHistoryRestoreResult } from "../../../../shared/ipc-types.js";
import { VfsRuntimeFactory } from "@novel-master/core/factory";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";

/** 文件历史 IPC 出口集合（变更点 36/37）：错误边界 + DTO 出口，实现都在 core 的 `FileHistory`。 */
export const FileHistoryIpc = {
    async list(req: VfsFileHistoryListRequest): Promise<IpcResult<VfsFileHistoryListResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const listed = await VfsRuntimeFactory.createFileHistory({ conn: built.value.conn }).listHistory(req.path);
            if (!listed.ok) return IpcResults.err(FormatIpcError.format(listed.error));
            return IpcResults.ok({ path: req.path, entries: listed.value });
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async restore(req: VfsFileHistoryRestoreRequest): Promise<IpcResult<VfsFileHistoryRestoreResult>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
            const restored = await VfsRuntimeFactory.createFileHistory({ conn: built.value.conn }).restoreToVersion(req.path, req.version);
            if (!restored.ok) return IpcResults.err(FormatIpcError.format(restored.error));
            return IpcResults.ok({ restoredVersion: restored.value.restoredVersion });
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
