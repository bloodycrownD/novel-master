/**
 * MCP 服务器规则常量与纯判定：传输 / 鉴权取值、ID 规则、传输可用性与超时常量。
 *
 * @module api/model/mcp/mcp-server-rules
 */

import type { McpServer } from "./mcp-server.js";

/** 传输类型（只有 http / sse；首版只有 http 可连）。 */
export type McpTransportType = "http" | "sse";

/** 鉴权类型。 */
export type McpAuthType = "none" | "bearer" | "oauth";

/** `timeoutMs` 缺省值（部分 MCP 工具本身要跑几十秒，太短会误杀）。 */
export const MCP_DEFAULT_TIMEOUT_MS = 120_000;

/** `timeoutMs` 归一下限：0 / 负数钳到此值（原生层对 <= 0 会落回 600 秒默认预算）。 */
export const MCP_MIN_TIMEOUT_MS = 1_000;

/** ID 规则（`mcp__<ID>__<tool>` 注册名的服务器段）：英文字母、数字、单个下划线分隔；不含连续或首尾下划线——`__` 是工具名里 ID 与工具名的分隔符，ID 里出现会让引用改写误伤别的 server。 */
const MCP_ID_PATTERN = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/;

/** MCP 服务器的纯规则判定。 */
export const McpServerRules = {
    /** 传输可用性判定：首版只有 http 可连，sse 由连接管理器报 `unsupported`。 */
    isTransportSupported: (server: McpServer): boolean => server.transportType === "http",
    // nm-style: keep-public — 双端表单共用的 ID 规则契约（桌面另有跨 bundle 同值副本）。表单判定先剥边缘空白（容忍首尾空格）；
    // 强制校验在 app 表单层，读路径宽容不在此拦。
    isValidId: (id: string): boolean => {
        const trimmed = id.trim();
        return trimmed !== "" && MCP_ID_PATTERN.test(trimmed);
    },
} as const;
