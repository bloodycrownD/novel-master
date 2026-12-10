/**
 * 内置工具探针零件（名单探针与策略过滤共用装配）：同序 new ToolRegistry +
 * BuiltinTools.register（原 ToolRegistryFactory.createWithBuiltins 逐字平移）。
 * 无 IO、无注入依赖，装配结果确定；agent 定义保存校验的 registeredToolNames
 * 与工具策略过滤共用同一装配。
 *
 * @module domain/component/agent/builtin-tool-probe
 */

import { ToolRegistry } from "@/internal/domain/component/tool/tool-registry.js";
import { BuiltinTools } from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";

/** 内置工具探针：装配内置表 + 名单读取（名单与顺序不变）。 */
export const BuiltinToolProbe = {
    /** 装配内置工具表（同序 new + BuiltinTools.register，共 11 个）。 */
    registry(): ToolRegistry<BuiltinToolContext> {
        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        return registry;
    },
} as const;
