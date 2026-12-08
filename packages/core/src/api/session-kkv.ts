/**
 * 会话级 KKV（规则快照 / 文件缓存 / 待落盘 VFS 队列等域）的公开入口。
 *
 * 下游通过 `@novel-master/core/session-kkv` 子路径消费本 barrel，
 * 这里收拢工厂、端口以及 stream metrics 域的 key/常量导出。
 *
 * @module public/session-kkv
 */

export { SessionKkvServiceFactory } from "../internal/bootstrap/session-kkv/create-session-kkv-service.js";
export type { SessionKkvService } from "../internal/domain/repo/session-kkv/port/session-kkv.port.js";
export {
    SESSION_KKV_DOMAIN_STREAM_METRICS,
    STREAM_METRICS_FINAL_RATE_KEY,
} from "../internal/domain/model/session-kkv/session-kkv-domains.js";
