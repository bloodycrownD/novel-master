/**
 * 定义体已平移进 api/common（service-rules spec §1.1，负责人裁决③）：
 * 本壳仅供 internal 既有消费路径续用，各域线改引新路径后删除本壳。
 *
 * @module errors
 */

export { TdbcError } from "@/api/common/errors/tdbc-error.js";
export type { TdbcErrorCode } from "@/api/common/errors/tdbc-error.js";
