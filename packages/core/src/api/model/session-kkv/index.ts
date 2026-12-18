/**
 * 会话级 KKV 域常量出口（`@novel-master/core/model/session-kkv`）：
 * stream metrics 域的域名与 final rate key。服务端口不设公开子路径
 * （存储出厂收回核心内部，装配直调 internal 落点——service-rules §六 G-E）。
 *
 * @module api/model/session-kkv
 */

export { SESSION_KKV_DOMAIN_STREAM_METRICS, STREAM_METRICS_FINAL_RATE_KEY } from "./session-kkv-domains.js";
export type { SessionKkvService } from "./session-kkv.js";
