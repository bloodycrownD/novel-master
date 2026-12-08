/**
 * LLM 协议层驱动契约（`@novel-master/core/driver/llm-protocol`）：协议数据
 * 契约（model/llm）、传输件（infra/llm-protocol 留任件）（layer-exports-plan
 * §3.2 llm-protocol 行 drv 段；取消判定件 RequestAbort 不带业务含义，已归位
 * `@novel-master/core/common` 取消段；调试抓包件 DebugFetch 系宿主侧
 * 装配件、驱动包零消费，已收回 `@novel-master/core` 启动面；协议适配器
 * 登记处 Registry 系宿主注册钩子（驱动包零引用），收回 `@novel-master/core`
 * 启动面 `LlmProtocolBootstrap.configureLlmFetch`）。
 *
 * @module api/driver/llm-protocol
 */

export type {
    LlmProtocolKind,
} from "../../internal/domain/model/llm/llm-protocol-types.js";
export { LlmSseTransport } from "../../internal/infra/llm-protocol/logic/llm-sse-transport.js";
