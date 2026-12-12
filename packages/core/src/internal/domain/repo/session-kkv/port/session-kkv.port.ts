/**
 * Session KKV 仓储端口。
 *
 * @module domain/repo/session-kkv/session-kkv.port
 */

import type { SessionKkvEntry } from "../../../model/session-kkv/session-kkv-entry.js";

/**
 * `session_kkv_entry` 持久化契约。
 */
export interface SessionKkvRepository {
    get(
        sessionId: string,
        domain: string,
        key: string
    ): Promise<SessionKkvEntry | null>;

    /**
   * 批量按键读值（miss 键不进结果）。file_cache 域两条 IN 查询完成全部
   * 键——workplace 组装等 N 键消费方的读链从 2N 条串行 SQL 收敛到常数条。
   */
    getMany(
        sessionId: string,
        domain: string,
        keys: readonly string[]
    ): Promise<Map<string, string>>;

    set(
        sessionId: string,
        domain: string,
        key: string,
        value: string
    ): Promise<void>;

    delete(sessionId: string, domain: string, key: string): Promise<boolean>;

    /** 删除该会话下指定 domain 的全部行。 */
    clearDomain(sessionId: string, domain: string): Promise<void>;

    /** 删除该会话下全部行（所有 domain）。 */
    clearSession(sessionId: string): Promise<void>;

    listKeys(sessionId: string, domain: string): Promise<string[]>;
}

/**
 * Session KKV 能力契约（会话生命周期内的键值存储）。
 *
 * 实现由 `service/session-kkv` 提供（SQLite `session_kkv_entry` 端口适配器）。
 */

/**
 * 会话生命周期内的键值存储（规则快照 / 文件缓存 / user_vfs_pending 等域）。
 *
 * @remarks
 * - {@link get} 缺失时返回 `null`（不抛错），便于 assemble 判断空快照。
 * - {@link clearSession} 在 session 删除 / 手动重置常驻缓存时调用（整表清，含 pending）。
 * - 置位成功改为 {@link clearDomain}(`rule_snapshot`)+{@link clearDomain}(`file_cache`)，保留 pending（压缩仅手动 trigger 清、自动不清——见 run-compaction 头注释）。
 * - fork / copy 会话**不**复制本表行。
 */
export interface SessionKkvService {
    get(sessionId: string, domain: string, key: string): Promise<string | null>;

    /**
   * 批量按键读值（miss 键不进结果）：N 键消费方（workplace 组装）的读链
   * 从逐键 2N 条串行 SQL 收敛到常数条 IN 查询。
   */
    getMany(
        sessionId: string,
        domain: string,
        keys: readonly string[]
    ): Promise<Map<string, string>>;

    set(
        sessionId: string,
        domain: string,
        key: string,
        value: string
    ): Promise<void>;

    delete(sessionId: string, domain: string, key: string): Promise<void>;

    /** 清空指定 domain（如 file_cache / user_vfs_pending）。 */
    clearDomain(sessionId: string, domain: string): Promise<void>;

    clearSession(sessionId: string): Promise<void>;

    listKeys(sessionId: string, domain: string): Promise<string[]>;
}

/**
 * 装配集合行类型面（CoreInternalRows `sessionKkv` 行，行表「内部会话键值服务」；应用取不到）：同一能力契约的
 * Port 后缀端口名。G-E 存储名单名 {@link SessionKkvService} 不上装配集合
 * （factory-returns-interface 守卫），装配面以本名引用同一契约。
 */
export type SessionKkvPort = SessionKkvService;
