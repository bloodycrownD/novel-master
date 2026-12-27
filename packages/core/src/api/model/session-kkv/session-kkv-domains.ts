/**
 * Session KKV 域与键约定。
 *
 * @module domain/model/session-kkv/session-kkv-domains
 */

/** 文件缓存域：按展示档位缓存的正文。 */
export const SESSION_KKV_DOMAIN_FILE_CACHE = "file_cache" as const;

/** 用户 VFS pending 队列域（随 clearSession 清空）。 */
export const SESSION_KKV_DOMAIN_USER_VFS_PENDING = "user_vfs_pending" as const;

/**
 * 流式指标域：「上次生成」冻结的末值速率快照（JSON，见
 * `domain/format/stream-final-rate`）。
 *
 * 纯展示派生值：run 收尾时写一次，冻结态（含跨重启水合）读它拼速率段；
 * 行缺失/损坏即省略速率段，不影响任何账本语义，也不做兜底造数。
 * 置位与手动压缩清 `file_cache`（手动压缩按 `trigger:"manual"` 清该域、自动压缩
 * 不清，见 run-compaction 头注释），本域不受其影响（上次生成的速率与工作区
 * 缓存无关）；会话删除走 `clearSession` 整表清。
 */
export const SESSION_KKV_DOMAIN_STREAM_METRICS = "stream_metrics" as const;

/** stream_metrics 域单键：run 收尾冻结的末值速率快照（JSON）。 */
export const STREAM_METRICS_FINAL_RATE_KEY = "finalRate" as const;

/**
 * Composer 无叉状态条相关、回滚可按域清空的 kkv 域。
 * - `file_cache` → workplace chip（相对已加载差集）
 * - `user_vfs_pending` → user_ops chip
 */
export const SESSION_KKV_COMPOSER_STATUS_DOMAINS = [SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING] as const;

/** user_vfs_pending 域单键：FIFO 队列 JSON。 */
export const USER_VFS_PENDING_QUEUE_KEY = "queue" as const;

/**
 * 兼容转发：`WorkplaceDisplayStatus` 的知识属于 workplace，类型本体已下沉
 * {@link domain/model/workplace/workplace}。保留本行只为既有消费方
 * （chat attachment-hydrator 等）不破导入路径。
 */
export type { WorkplaceDisplayStatus } from "@/api/model/workplace/workplace.js";
