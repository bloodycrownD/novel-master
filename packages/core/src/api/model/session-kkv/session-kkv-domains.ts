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
 * token_chunks 域：token 计数缓存族的持久化产物（JSON）——L2 块平面缓存
 * 整表（`domain/repo/tokenizer/token-chunk-cache`）与 L1 整串缓存近期条目
 * （`domain/repo/tokenizer/prompt-whole-cache`）。
 *
 * 治理说明：两者都是纯派生加速数据——条目丢失 / 损坏只退化性能（下一轮
 * 计数现算回填），不影响任何账本语义，坏行一律静默按 miss 处理。写入口
 * 径：代际推进且源于**真实刷新**（非预热）时，把当前代整表覆盖写本域；
 * 读取口径：本地计数开始时若热层对该会话无种子，读本域载入为最旧可用代
 * 种子（不顶当前代）。会话删除随 session KKV `clearSession` 整表级联清理，
 * 无独立 GC。
 */
export const SESSION_KKV_DOMAIN_TOKEN_CHUNKS = "token_chunks" as const;

/** token_chunks 域单键：当前代块计数整表（紧凑 JSON）。 */
export const TOKEN_CHUNKS_CACHE_KEY = "chunkCache" as const;

/**
 * token_chunks 域单键：L1 整串计数近期条目（紧凑 JSON，最多 16 条）。
 *
 * 治的是「native 档（原生过桥）重启后 L1 清零、重进会话必再付整串原生
 * 重算」——glm 家族 139KB 提示词实测原生计数 5.8s，而 L2 块缓存对 native
 * 档不适用（整串过桥、不切块）。条目按内容指纹寻址，重启后 seed 回 L1，
 * 无变更重进直接命中。只持久化 `estimated:false` 的精确档条目。
 */
export const PROMPT_WHOLE_CACHE_KEY = "promptWholeCache" as const;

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
