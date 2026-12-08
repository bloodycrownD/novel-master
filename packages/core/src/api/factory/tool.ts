/**
 * Tool 运行时装配出口（`@novel-master/core/factory` 经 tool 段）：注册表类型、
 * 装配工厂与执行结果构造（layer-exports-plan §3.1 根出口表 fct + H3 §4-07 段）。
 * ToolRegistry 带 Map 私有状态，类型随本装配产物转出、不进 model；BuiltinTools
 * 已收回核心不再转出——内置工具装配一律走 ToolRegistryFactory.createWithBuiltins
 * （同序 new + register，返回同一形态实例，探针读数不变）。
 *
 * @module api/factory/tool
 */

import {ToolRegistry} from "@/internal/domain/component/tool/tool-registry.js";
import {BuiltinTools} from "@/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type {BuiltinToolContext} from "@/internal/domain/manager/tool/builtin-tool-context.manager.js";

export {ToolRegistry};
export {ToolResultBlock} from "@/internal/domain/manager/tool/build-tool-result-block.manager.js";

export const ToolRegistryFactory = {
    /** 内置工具探针/装配：同序 new + BuiltinTools.register，与两端原「new ToolRegistry(); BuiltinTools.register(probe)」逐字一致。 */
    createWithBuiltins(): ToolRegistry<BuiltinToolContext> {
        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        return registry;
    },
} as const;
