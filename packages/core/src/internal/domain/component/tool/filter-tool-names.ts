/**
 * Agent 工具名单筛选（组件层纯计算）：输入当前可用的工具名与智能体定义里的
 * 允许 / 禁用名单（以及 depth 之类参数），输出本回合能用的工具名集合。
 * 不碰工具表、不带异步——表的存在与否、实体从哪取，都不在本零件的认知里。
 *
 * @module domain/component/tool/filter-tool-names
 */

import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { FileToolNames } from "../../model/tool/file-tool-names.js";

export const FilterToolNames = {
    /**
   * 三层筛选（规则与顺序跟改前 resolve-agent-tools 逐字一致）：
   * 1. 用户 policy：无 tools → 全量；allow → 只留名单；deny → 去掉名单。
   * 2. 硬规则（覆盖 policy）：subagent 或 depth >= 2 → 摘 task
   *    （子智能体不能再生子智能体；孙 agent 双保险），摘除硬规则只余 task。
   * 3. prompts.skillsEnabled === false → 摘 skill（技能索引注入随 D4 联动同关）。
   *
   * 用户在 tools.allow/deny 里配 task 是合法的，但对子智能体无效。
   * policy allow 只含 skill 时开关关闭会得到空集合，属预期（用户全关）。
   *
   * 输出保持输入序：命中判定只看 allowed 集合，名字按 allNames 的注册序
   * 逐个发出——allow 写法不改变模型可见清单的顺序（顺序影响提示词）。
   */
    filter(allNames: readonly string[], definition: AgentDefinition, options?: { readonly depth?: number }): Set<string> {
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
        const names = new Set<string>();
        for (const name of allNames) {
            if (allowed.has(name)) {
                names.add(name);
            }
        }
        return names;
    },
} as const;
