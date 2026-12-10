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
import type { UserVfsSaveOpParams } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/**
 * 用户 VFS 用例端口：execute 即时执行合成 tool（磁盘写链路）。
 *
 * 三 types（UserVfsTurnToolSpec / UserVfsTurnOp / UserVfsTurnExecuteResult）的
 * 定义本体已迁 `internal/domain/model/chat/user-vfs-turn-op`（chat 与 vfs 两域
 * 共用，落 model 消除跨域类型引用）；本文件保留既有导入路径（消费方不变）。
 */
export type { UserVfsTurnToolSpec, UserVfsTurnOp, UserVfsTurnExecuteResult } from "@/internal/domain/model/chat/user-vfs-turn-op.js";
export type { UserVfsSaveOpParams } from "@/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";

/**
 * 用户 VFS 操作编排：即时 ToolRunner 执行（写盘 + 失败回滚 restore）。
 *
 * 五个会话操作方法（createFile/mkdir/rename/save/delete）在实现内合一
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

    /**
   * 保存编辑（锚点 diff，edit/write 分派）：参数同原 buildSave 两步。
   * 内容无变化（no-op）返回 `null`，调用方跳过执行与后续刷新（与原 buildSave
   * 返回 null 的语义逐位一致）。
   */
    save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null>;

    /** 删除（递归缺省 true）：参数同原 buildDelete + executeSessionOp 两步。 */
    delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult>;

    /**
   * R4 会话通道删除补偿编排（desktop vfs remove 与 mobile vfs-entry.deleteEntry
   * 的合并单源）：合成 tool 删除后补 deleteRules；失败沿 `Result.err` 回传
   * （删除已生效，报错 / 仅提示的映射留在两端；错误通道如实透传 executeOp 的
   * unknown 形态）。
   */
    deleteEntryWithRulesCleanup(params: { sessionId: string; path: string; recursive?: boolean }): Promise<Result<void, unknown>>;

    /**
   * R4/§3.2 会话缓存清场：清会话规则快照 / 文件缓存域（sessionKkv 整会话清）；
   * composer 状态条刷新等端上投影由调用方自理。
   */
    resetSessionCache(params: { sessionId: string }): Promise<Result<void, AppError>>;

    /**
   * §一表 31：装配期读偏好写旗标快照（旗标单例只经本服务触达；两端 runtime
   * 装配改调本成员）。已知失败沿 `Result.err` 回传，装配段照原样短路。
   */
    refreshUnifiedToolTurnFlag(): Promise<Result<void, AppError>>;

    /** §一表 31：统一 tool turn 旗标读口（快照 / 环境变量 / 默认值优先级在旗标单例内）。 */
    isUnifiedToolTurnEnabled(): boolean;
}
