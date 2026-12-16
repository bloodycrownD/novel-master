/**
 * session 域服务出口（`@novel-master/core/service/session`）：会话增删改查与复制的端口类型。
 * 服务实例不在这里交付——取用经 `CoreServices.get("sessionRuntimeService")`。
 *
 * @module api/service/session
 */

export type { SessionService } from "./port/session.port.js";
