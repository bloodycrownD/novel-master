/**
 * Session KKV 能力契约：会话生命周期内的键值存储（sessionId × domain × key 隔离）。
 *
 * 契约真源住本文件（自 api/model/session-kkv/session-kkv.ts 归位：纯逻辑层
 * api/model 的类型上不许有返回 Promise 的函数成员——repo-as-parameter 规则二；
 * 消费方横跨 registry 装配面与 internal 的 manager/repo，唯一全层可达且不在
 * 扫描面的落点就是 api/common——api/common/kkv.ts 同款裁决。实现由
 * `manager/session-kkv` 的 SqliteSessionKkv 提供（登记表内部行 `sessionKkv`，
 * 应用取不到——service-rules §六 G-E，服务端口不设公开子路径）。
 *
 * @module common/session-kkv
 */

/**
 * 会话生命周期内的键值存储（规则快照 / 文件缓存 / user_vfs_pending 等域）。
 *
 * @remarks
 * - {@link get} 缺失时返回 `Result.ok(null)`（不抛错），便于 assemble 判断空快照。
 * - {@link clearSession} 在 session 删除 / 手动重置常驻缓存时调用（整表清，含 pending）。
 * - 置位成功改为 {@link clearDomain}(`rule_snapshot`)+{@link clearDomain}(`file_cache`)，保留 pending（压缩仅手动 trigger 清、自动不清——见 run-compaction 头注释）。
 * - fork / copy 会话**不**复制本表行。
 */

import type { AppError } from "./errors/app-error.js";
import type { Result } from "./errors/either.js";

export interface SessionKkvService {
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

/**
 * 装配集合行类型面（CoreContainerRows `sessionKkv` 行，行表「内部会话键值服务」；应用取不到）：同一能力契约的
 * Port 后缀端口名。G-E 存储名单名 {@link SessionKkvService} 不上装配集合
 * （factory-returns-interface 守卫），装配面以本名引用同一契约。
 */
export type SessionKkvPort = SessionKkvService;
