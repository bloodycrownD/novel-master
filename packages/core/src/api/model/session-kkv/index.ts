/**
 * 会话级 KKV 出口（`@novel-master/core/model/session-kkv`）。
 * 域名与键名常量已随「每个 session kkv 域建一个仓储」下沉为各仓储文件的私有
 * 常量（composer → ComposerDraftRepository、file_cache → FileCacheRepository、
 * stream_metrics → StreamMetricsRepository），不再公开导出；服务端口不设公开
 * 子路径（存储出厂收回核心内部，装配直调 internal 落点——service-rules §六 G-E）。
 *
 * @module api/model/session-kkv
 */

export type { SessionKkvPort } from "./session-kkv.js";
