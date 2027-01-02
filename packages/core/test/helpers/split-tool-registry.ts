import { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { ensureCoreContainerBound, registerInternalRow } from "./fresh-core.js";

/**
 * split-tool 线夹具：工具登记表是全局唯一那张表（内部行 toolRegistry，状态在
 * 管理器实例上）。测试挂自己的一代并拿实例驱动（构造守卫只扫生产树）——
 * freshCore install 清行缓存后需重挂。
 *
 * DI 取件口自足：工具管理器经 src 侧 CoreContainer 取行，生产侧的装载期绑定落在
 * dist 血缘上绑不到它——挂表时顺带把登记表实例补绑到 src 槽（幂等），只挂表不装代
 * 的测试（tool 组）也能取件；要取其它行（mcpManager 等）的测试仍须 freshCore 或自登记假件。
 */
export function mountToolRegistry(): ToolRegistry {
    ensureCoreContainerBound();
    const registry = new ToolRegistry(ToolRegistry.builtins());
    registerInternalRow("toolRegistry", registry);
    return registry;
}
