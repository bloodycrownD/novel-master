/**
 * 对外装配工厂归置点（`@novel-master/core/factory`）：工厂类符号统一从这里
 * 转出（api 是声明面，只转出实现，不写逻辑）。功能桶不再转出工厂符号，
 * 消费方一律经本子路径取；TemplatePullServiceFactory 维持现状不进公开面。
 * 启动入口 NovelMasterBootstrap 不在此处（它不是工厂）——根出口直接转出。
 */

/**
 * 偏好与持久状态：对 KKV 的稳定封装（非 UI 模块直连 KKV）。
 */
export { PersistentStateFactory } from "./persistent-state/create-persistent-state.js";
export { createPersistentPreferences } from "./persistent-preferences/create-persistent-preferences.js";

export { AgentServiceFactory } from "./agent/agent-service-factory.js";
export { ChatServiceFactory } from "./chat/chat-service-factory.js";
export type { ChatServicesSessionDeps } from "./chat/chat-service-factory.js";
export { CompactionFactory } from "./compaction-conditions/compaction-factory.js";
export { createKkvService } from "./kkv/create-kkv-service.js";
export { MessageCheckpointFactory } from "./message-checkpoint/message-checkpoint-factory.js";
export { ProviderServiceFactory } from "./provider/provider-service-factory.js";
export type { ProviderServiceBundle } from "./provider/provider-service-factory.js";
export { SessionFsServiceFactory } from "./session-fs/create-session-fs-service.js";
export { SessionKkvServiceFactory } from "./session-kkv/create-session-kkv-service.js";
export { createSessionRunStateService } from "./session-run-state/create-session-run-state-service.js";
export { SkillsServiceFactory } from "./skills/create-skills-service.js";
export { SmartSortRuleServiceFactory } from "./smart-sort-rule/create-smart-sort-rule.service.js";
export { WorkplaceServiceFactory } from "./workplace/create-workplace-service.js";

// —— 域段转出件（layer-exports-plan §3：abort/tool/search/mcp/vfs/tokenizer/format/sksp）——
export {
    AbortRegistryFactory,
    AbortScopeFactory,
} from "./abort.js";
export {
    ToolRegistry,
    ToolRegistryFactory,
    ToolResultBlock,
} from "./tool.js";
export { SearchConfigFactory } from "./search.js";
export {
    McpConfigStoreFactory,
    McpConnectionManagerFactory,
    McpOAuthFactory,
} from "./mcp.js";
export { VfsRuntimeFactory, type VfsFileHistoryBound } from "./vfs.js";
export {
    createIncrementalTokenCounter,
    createPromptUsage,
    type IncrementalTokenCounter,
    type IncrementalTokenCounterDeps,
} from "./tokenizer.js";
export { createSlidingTokenRate } from "./format.js";
export { SkspFactory } from "./sksp.js";
