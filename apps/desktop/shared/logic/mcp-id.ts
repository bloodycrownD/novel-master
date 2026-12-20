/**
 * MCP 服务器 ID 规则（与 core `mcp-server-constants` 的 `MCP_ID_PATTERN` 同源正则）：renderer
 * 与 main 是两个 bundle，core 的运行时值进不了 renderer（vite 无 core alias），
 * 这里是表单校验侧的副本；core 侧（main handler / validator）以那边为值源，
 * 改正则须两处同步。
 *
 * @module logic/mcp-id
 */

/** ID 规则正则：英文字母、数字、单个下划线分隔（不含连续或首尾下划线——`__` 是 `mcp__<ID>__<tool>` 的分隔符，ID 里出现会让换 ID 的引用改写误伤别的 server）。 */
export const MCP_ID_PATTERN = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)*$/;
