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
import type { UserVfsSaveParams } from "@/api/model/vfs/vfs-save.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * 用户 VFS 用例端口：execute 即时执行合成 tool（磁盘写链路）。
 *
 * 三 types（UserVfsTurnToolSpec / UserVfsTurnOp / UserVfsTurnExecuteResult）的
 * 定义本体已迁 `internal/domain/model/chat/user-vfs-turn-op`（chat 与 vfs 两域
 * 共用，落 model 消除跨域类型引用）；本文件保留既有导入路径（消费方不变）。
 */
export type { UserVfsTurnToolSpec, UserVfsTurnOp, UserVfsTurnExecuteResult } from "@/internal/domain/model/chat/user-vfs-turn-op.js";
export type { UserVfsSaveParams } from "@/api/model/vfs/vfs-save.js";

/**
 * 用户 VFS 操作编排：即时 ToolRunner 执行（写盘 + 失败回滚 restore）。
 *
 * 会话操作方法（createFile/mkdir/rename/moveBatch/save/delete）在实现内合一
 * 「build op + executeSessionOp」两步——参数与原两步一致（layer-exports-plan
 * §4-93）；allocToolIds 与 save mapping 逐位不变。
 */
export interface UserVfsTurnService {
    /**
   * 执行合成 tool；写盘失败按 partialFailure 回滚 restore。
   */
    executeOp(
        sessionId: string,
        op: UserVfsTurnOp
    ): Promise<UserVfsTurnExecuteResult>;

    /** 新建文件（write）：参数同原 buildCreateFile + executeSessionOp 两步。 */
    createFile(sessionId: string, path: string, content?: string): Promise<UserVfsTurnExecuteResult>;

    /** 新建目录：参数同原 buildMkdir + executeSessionOp 两步。 */
    mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult>;

    /** 重命名/移动（同目录 rename、跨目录 move、VFS mv）：参数同原 buildRename 两步。 */
    rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult>;

    /** 批量移动：一次会话操作、一个 fs 工具调用、一个事务；目标已有同名条目或源不存在的跳过。 */
    moveBatch(sessionId: string, paths: readonly string[], targetDir: string): Promise<UserVfsTurnExecuteResult>;

    /**
   * 保存用户编辑的文件：保存前的磁盘内容由保存通道自己读，按差异决定整体重写还是局部替换。
   * 内容无变化（no-op）返回 `null`，调用方跳过执行与后续刷新（与原 buildSave
   * 返回 null 的语义逐位一致）。
   */
    save(sessionId: string, p: UserVfsSaveParams): Promise<UserVfsTurnExecuteResult | null>;

    /** 删除（递归缺省 true）：参数同原 buildDelete + executeSessionOp 两步。 */
    delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult>;

    /**
   * 会话缓存清场：清会话 file_cache 域；composer 状态条刷新等端上投影由调用方自理。
   */
    resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>>;

    /**
     * 会话提示词缓存清场：清会话 file_cache 域、接口提示词占用记录、工具调用次数缓存（整体尽力而为，失败只记日志）。
     * 与 resetSessionCache 不同（后者只清文件缓存）。目标路径在不在会话工作区子树下由调用方先判断。
     */
    clearPromptCaches(sessionId: string): Promise<Result<void, AppError>>;

    /**
   * §一表 31：装配期读偏好写旗标快照（旗标单例只经本服务触达；两端 runtime
   * 装配改调本成员）。已知失败沿 `Result.err` 回传，装配段照原样短路。
   */
    refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>>;

    /** §一表 31：统一 tool turn 旗标读口（快照 / 环境变量 / 默认值优先级在旗标单例内）。 */
    isUnifiedToolTurnEnabled(): boolean;
}
