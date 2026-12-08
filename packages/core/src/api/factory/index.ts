/**
 * 对外装配工厂归置点（`@novel-master/core/factory`）：工厂类符号统一从这里
 * 转出（api 是声明面，只转出实现，不写逻辑）。功能桶不再转出工厂符号，
 * 消费方一律经本子路径取。启动入口 NovelMasterBootstrap 不在此处
 * （它不是工厂）——根出口直接转出。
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
// AbortScopeFactory 已归位 `@novel-master/core/common`（apps 业务 service / ipc 消费）。
// tool 段撤出：ToolRegistryFactory 归位 agent 域服务（agentRulesService.builtinToolNames /
// resolveToolRegistry 内部装配内置表），tool.ts 出口文件已空删除。
// format 段撤出：速率滑窗采样器工厂 createSlidingTokenRate 归位 tokenizer 域服务
// （PromptUsageService.createRateSampler，apps 改调服务方法），format.ts 出口文件已空删除。
// vfs 段撤出：VfsFileHistoryBound 假公开（apps/core 零消费，仅 createFileHistory
// 返回值模块内自用），不再从桶转出。
export { AbortRegistryFactory } from "./abort/abort-registry-factory.js";
export { SearchConfigFactory } from "./search/search-config-factory.js";
export { McpConfigStoreFactory } from "./mcp-config-store/mcp-config-store-factory.js";
export { McpConnectionManagerFactory } from "./mcp-connection-manager/mcp-connection-manager-factory.js";
export { McpOAuthFactory } from "./mcp-oauth/mcp-oauth-factory.js";
export { VfsRuntimeFactory } from "./vfs/vfs-runtime-factory.js";
export { createPromptUsage } from "./tokenizer/create-prompt-usage-service.js";
export { SkspFactory } from "./sksp/sksp-factory.js";
