/**
 * Agent 工具目录的数据契约（目录条目与分组形状）。
 * 纯类型：无函数。目录取数与策略换算见 `@/lib/logic/agents/agent-tool-catalog`。
 */

/** catalog 单条目（mcp 是与其他工具平等的一条，spec §D）。 */
export interface AgentToolCatalogEntry {
    readonly name: string;
    readonly label: string;
    readonly description: string;
}

/** catalog 分组：builtin 单组静态硬编码（智能体名单只存 `mcp` 占位词，不动态分组）。 */
export interface AgentToolCatalogGroup {
    readonly id: 'builtin';
    readonly entries: readonly AgentToolCatalogEntry[];
}
