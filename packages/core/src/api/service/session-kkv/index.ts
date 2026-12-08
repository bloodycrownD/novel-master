/**
 * 会话级 KKV 服务出口（`@novel-master/core/service/session-kkv`）：规则快照 /
 * 文件缓存 / 待落盘 VFS 队列等域的 kkv 端口。域常量走
 * `@novel-master/core/model/session-kkv`；装配走 `@novel-master/core/factory`。
 *
 * @module api/service/session-kkv
 */

export type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
