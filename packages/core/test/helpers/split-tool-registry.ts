import { ToolRegistry } from "../../src/internal/domain/manager/tool/core/tool-registry.manager.js";
import { registerInternalRow } from "./fresh-core.js";

/**
 * split-tool 线夹具：工具登记表是全局唯一那张表（内部行 toolRegistry，状态在
 * 管理器实例上）。测试挂自己的一代并拿实例驱动（构造守卫只扫生产树）——
 * freshCore install 清行缓存后需重挂。
 */
export function mountToolRegistry(): ToolRegistry {
    const registry = new ToolRegistry();
    registerInternalRow("toolRegistry", registry);
    return registry;
}
