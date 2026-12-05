/**
 * 将 main 进程 VFS / worktree 变更通知推送给 renderer，触发 Explorer 实时刷新。
 *
 * 统一路径模型下载荷为受影响目录的绝对路径集合（write/mkdir/delete 报单目录、
 * rename 报新旧两个父目录、batchIngest 报涉及目录去重集合）；renderer 按
 * 「任一 changedDirs 命中所关心子树前缀」匹配刷新，推导分派在各 handler 完成
 * （直接 `notify({ changedDirs })`）。
 */
import { IPC_CHANNELS, type WorkspaceMutatedPayload } from "../../../shared/ipc-types.js";
import { EventForwarder } from "./event-forwarder.js";

/** 注册 renderer webContents 解析器（与 agent stream 转发共用同一窗口策略）。 */
export const WorkspaceMutatedForwarder = {
    ...EventForwarder.create<WorkspaceMutatedPayload>(IPC_CHANNELS.WORKSPACE_MUTATED),
} as const;
