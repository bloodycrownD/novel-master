/**
 * MCP 服务器类型与常量：传输 / 鉴权取值、ID 正则与超时常量。
 *
 * @module api/model/mcp/mcp-server-constants
 */

/** 传输类型（只有 http）。 */
// nm-style: keep-tmp-rule — MCP 服务器常量与类型聚合文件（传输 / 鉴权取值、ID 正则、超时），按域命名不按导出名拆分。
export type McpTransportType = "http";

/** 鉴权类型。 */
export type McpAuthType = "none" | "bearer" | "oauth";

/** `timeoutMs` 缺省值（部分 MCP 工具本身要跑几十秒，太短会误杀）。 */
export const MCP_DEFAULT_TIMEOUT_MS = 120_000;

/** `timeoutMs` 归一下限：0 / 负数钳到此值（原生层对 <= 0 会落回 600 秒默认预算）。 */
export const MCP_MIN_TIMEOUT_MS = 1_000;

/** ID 规则（`mcp__<ID>__<tool>` 注册名的服务器段）：英文字母、数字、单个下划线分隔；不含连续或首尾下划线——`__` 是工具名里 ID 与工具名的分隔符，ID 里出现会让引用改写误伤别的 server。 */
export const MCP_ID_PATTERN = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/;
