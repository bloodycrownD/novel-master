/**
 * 用户 VFS 用例端口契约：execute 即时执行合成 tool（chat 域的对外端口）。
 *
 * 原 port.ts 拆分落位（core-api-internal 接口布局统一）。
 *
 * 实现由 `api/service/chat/impl` 提供；工具与编排侧依赖本端口，不依赖 service。
 *
 * @module api/service/chat/port/user-vfs-turn.port
 */
import type { UserVfsTurnExecuteResult, UserVfsTurnOp } from "@/internal/domain/model/chat/user-vfs-turn-op.js";

/**
 * 用户 VFS 用例端口：execute 即时执行合成 tool（磁盘写链路）。
 *
 * 三 types（UserVfsTurnToolSpec / UserVfsTurnOp / UserVfsTurnExecuteResult）的
 * 定义本体已迁 `internal/domain/model/chat/user-vfs-turn-op`（chat 与 vfs 两域
 * 共用，落 model 消除跨域类型引用）；本文件保留既有导入路径（消费方不变）。
 */
export type { UserVfsTurnToolSpec, UserVfsTurnOp, UserVfsTurnExecuteResult } from "@/internal/domain/model/chat/user-vfs-turn-op.js";

/**
 * 用户 VFS 操作编排：即时 ToolRunner 执行（写盘 + 失败回滚 restore）。
 */
export interface UserVfsTurnService {
    /**
   * 执行合成 tool；写盘失败按 partialFailure 回滚 restore。
   */
    executeOp(
        sessionId: string,
        op: UserVfsTurnOp
    ): Promise<UserVfsTurnExecuteResult>;
}
