/**
 * 文件缓存仓储端口（session kkv `file_cache` 域的读写清）。
 *
 * @module domain/repo/session-kkv/file-cache.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/**
 * `file_cache` 域的读写契约：按展示档位缓存的会话工作区正文（键 =
 * `FileCacheCodec.fileCacheKey(status, path)`，值 = FileCachePayload JSON，
 * 存储侧经 session kkv 的 blob 分流表去重压缩）。
 */
export interface FileCacheRepositoryPort {
    /** 读单个缓存键；缺失返回 `Result.ok(null)`（上层按 miss 自愈重读）。 */
    get(sessionId: string, key: string): Promise<Result<string | null, AppError>>;

    /** 批量按键读值（miss 键不进结果）：N 键消费方读链收敛到常数条 IN 查询。 */
    getByKeys(sessionId: string, keys: readonly string[]): Promise<Result<Map<string, string>, AppError>>;

    /** 写单个缓存键（覆盖）。 */
    set(sessionId: string, key: string, value: string): Promise<Result<void, AppError>>;

    /** 清空该会话的 `file_cache` 域（置位 / 手动压缩 / 回滚 / 导入对齐都走这里）。 */
    clear(sessionId: string): Promise<Result<void, AppError>>;
}
