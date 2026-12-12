/**
 * Filters a tool registry according to agent definition tool policy.
 *
 * @module domain/manager/agent/resolve-agent-tools
 */

import { FileToolNames } from "@/internal/domain/model/tool/file-tool-names.js";
import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";

/**
 * Agent 工具策略过滤（原 AgentTools 对象字面量补成类，登记内部行 agentTools）：
 * 无依赖、无内存状态，方法体逐字保留，与原单例语义一致。
 */
export class AgentTools {
    /**
   * Returns a new registry containing only tools permitted for the agent.
   *
   * 三层过滤：
   * 1. 用户 policy：无 tools → 全量；allow → 只留名单；deny → 去掉名单。
   * 2. 硬规则（覆盖 policy）：subagent 或 depth >= 2 → 摘 task
   *    （子智能体不能再生子智能体；孙 agent 双保险），摘除硬规则只余 task。
   * 3. prompts.skillsEnabled === false → 摘 skill（技能索引注入随 D4 联动同关）。
   *
   * 用户在 tools.allow/deny 里配 task 是合法的，但对子智能体无效。
   * policy allow 只含 skill 时开关关闭会得到空 registry，属预期（用户全关）。
   */
    resolveRegistry<Ctx>(baseRegistry: ToolRegistry<Ctx>, definition: AgentDefinition, options?: {readonly depth?: number}): ToolRegistry<Ctx> {
        const allNames = baseRegistry.list();
        const allowed = new Set(allNames);
        if (definition.tools?.allow != null) {
            allowed.clear();
            for (const name of definition.tools.allow) {
                allowed.add(FileToolNames.normalizeAgentToolPolicyName(name));
            }
        } else if (definition.tools?.deny != null && definition.tools.deny.length > 0) {
            for (const name of definition.tools.deny) {
                allowed.delete(FileToolNames.normalizeAgentToolPolicyName(name));
            }
        }
        if (definition.mode === "subagent" || (options?.depth ?? 0) >= 2) {
            allowed.delete("task");
        }
        if (definition.prompts.skillsEnabled === false) {
            allowed.delete("skill");
        }
        const filtered = new ToolRegistry<Ctx>();
        for (const name of allNames) {
            if (allowed.has(name)) {
                const tool = baseRegistry.get(name);
                if (tool != null) {
                    filtered.register(tool);
                }
            }
        }
        return filtered;
    }
}
