/**
 * Session KKV 服务端口：会话生命周期内的键值存储（sessionId × domain × key 隔离）。
 *
 * 实现由 `manager/session-kkv` 的 SqliteSessionKkv 提供（登记表内部行 `sessionKkv`，
 * 应用取不到——服务端口不设公开子路径）。接口名用 Port 后缀（存储暴露守卫 denylist
 * 禁止服务声明面出现 `SessionKkvService` 名）；公开类型名 `SessionKkvService` 在
 * `api/model/session-kkv/session-kkv.ts` 以类型别名转出。
 *
 * @module api/service/session-kkv/port/session-kkv.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * 会话生命周期内的键值存储（文件缓存 / user_vfs_pending 等域）。
 *
 * @remarks
 * - {@link get} 缺失时返回 `Result.ok(null)`（不抛错），便于调用方按 miss 处理。
 * - {@link clearSession} 在 session 删除 / 手动重置常驻缓存时调用（整表清，含 pending）。
 * - 置位成功改为 {@link clearDomain}(`file_cache`)，保留 pending（压缩仅手动 trigger 清、自动不清——见 run-compaction 头注释）。
 * - fork / copy 会话**不**复制本表行。
 */
export interface SessionKkvPort {
    get(sessionId: string, domain: string, key: string): Promise<Result<string | null, AppError>>;

    /**
   * 批量按键读值（miss 键不进结果）：N 键消费方（workplace 组装）的读链
   * 从逐键 2N 条串行 SQL 收敛到常数条 IN 查询。
   */
    getMany(sessionId: string, domain: string, keys: readonly string[]): Promise<Result<Map<string, string>, AppError>>;

    set(sessionId: string, domain: string, key: string, value: string): Promise<Result<void, AppError>>;

    delete(sessionId: string, domain: string, key: string): Promise<Result<void, AppError>>;

    /** 清空指定 domain（如 file_cache / user_vfs_pending）。 */
    clearDomain(sessionId: string, domain: string): Promise<Result<void, AppError>>;

    clearSession(sessionId: string): Promise<Result<void, AppError>>;

    listKeys(sessionId: string, domain: string): Promise<Result<string[], AppError>>;
}
