/**
 * 定义体已平移进 api/common（service-rules spec §1.1，负责人裁决③）：
 * 本壳仅供 internal 既有消费路径续用，各域线改引新路径后删除本壳。
 *
 * @module create-abort-scope
 */

export { AbortScopeFactory } from "@/api/common/cancel/abort-scope-factory.js";
export type { CreateAbortScopeOptions } from "@/api/common/cancel/abort-scope-factory.js";
