/**
 * LLM 协议层出口：协议数据契约（model/llm）、adapter 与 SSE 解析件
 * （repo/llm）、传输 / 调试抓包 / 取消判定（infra/llm-protocol 留任件）。
 *
 * @module api/llm-protocol
 */

export type {
    LlmProtocolKind,
} from "../internal/domain/model/llm/llm-protocol-types.js";
export { Registry } from "../internal/domain/repo/llm/registry.js";
export { DebugFetch } from "../internal/infra/llm-protocol/logic/debug-fetch.js";
export { LlmSseTransport } from "../internal/infra/llm-protocol/logic/llm-sse-transport.js";
export { RequestAbort } from "../internal/infra/llm-protocol/logic/request-abort.js";
