/**
 * Session KKV 服务端口的类型别名：端口契约本体住
 * `api/service/session-kkv/port/session-kkv.port.ts`（接口名 SessionKkvPort）；
 * api/common 不能引 api/service、服务声明面又禁用 SessionKkvService 名，
 * 公共入口与内部消费方经本文件的类型别名转出。
 *
 * @module api/model/session-kkv/session-kkv
 */

import type { SessionKkvPort } from "@/api/service/session-kkv/port/session-kkv.port.js";

export type { SessionKkvPort };

/** 会话生命周期内的键值存储（公开类型名，等同 {@link SessionKkvPort}）。 */
export type SessionKkvService = SessionKkvPort;
