/**
 * LLM 协议层出口：协议数据契约（model/llm）、adapter 与 SSE 解析件
 * （repo/llm）、传输 / 调试抓包 / 取消判定（infra/llm-protocol 留任件）。
 * 导出符号面与重构前逐一一致。
 *
 * @module public/llm-protocol
 */

export type {
    LlmProtocolKind,
    LlmToolDefinition,
    LlmStreamEvent,
    LlmTokenUsage,
    LlmChatResult,
} from "../domain/model/llm/llm-protocol-types.js";
export { ToolDefinitions } from "../domain/repo/llm/tool-definitions.js";
export { Registry } from "../domain/repo/llm/registry.js";
export { DebugFetch } from "../infra/llm-protocol/logic/debug-fetch.js";
export { LlmSseTransport, type SseTransport } from "../infra/llm-protocol/logic/llm-sse-transport.js";
export { RequestAbort } from "../infra/llm-protocol/logic/request-abort.js";
