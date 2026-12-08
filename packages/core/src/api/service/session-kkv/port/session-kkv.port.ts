/**
 * Session KKV 工厂与端口（会话级规则快照 / 文件缓存）。
 *
 * @module api/service/session-kkv/port/session-kkv.port
 */

export type { SessionKkvService } from "../../../../internal/domain/repo/session-kkv/port/session-kkv.port.js";
export {
    SESSION_KKV_DOMAIN_FILE_CACHE,
    SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
    SESSION_KKV_DOMAIN_USER_VFS_PENDING,
    SESSION_KKV_COMPOSER_STATUS_DOMAINS,
    RULE_SNAPSHOT_CANON_KEY,
    USER_VFS_PENDING_QUEUE_KEY,
} from "@/api/model/session-kkv/session-kkv-domains.js";
