/**
 * Agent tool policy filter: names the tools an agent may use this turn.
 *
 * @module domain/manager/agent/resolve-agent-tools
 */

import { BuiltinTools } from "@/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import { FilterToolNames } from "@/internal/domain/component/tool/tool-name-filter.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";

/**
 * Agent 工具策略过滤（原 AgentTools 对象字面量补成类，登记内部行 agentTools）：
 * 名单筛选本体在组件层 {@link FilterToolNames}（纯计算），本管理器只负责取
 * 内置名单（BuiltinTools.names()，注册序）并调用它——一张全局表后不再有
 * 「列出全部名字、按名单筛、再建一张小表」，筛选产物是名字集合。
 */
export class AgentTools {
    // nm-style: keep-public — 「取内置名单 → 调组件筛选」的调度归属就在本管理器（任务书定稿：筛选部分是组件，管理器只负责调它）；agentTools 行（core-rows + CoreSet 类型）是登记表托管面，内联进服务层会把组件调度上移、行被清空；测试 28 处直调锁规则。
    /**
   * Returns the set of tool names permitted for the agent (in builtin
   * registration order——模型可见清单的顺序跟它走).
   */
    resolveNames(definition: AgentDefinition, options?: { readonly depth?: number }): Set<string> {
        return FilterToolNames.filter(BuiltinTools.names(), definition, options);
    }
}
