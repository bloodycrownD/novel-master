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
// SessionKkvServiceFactory 已随 G-E 撤出公开桶（service-rules §六裁决⑨无豁免；
// 存储出厂收回核心内部，api/factory 既有消费方与测试直调
// internal/domain/repo/session-kkv/create-session-kkv-service 落点），目录已删除。
export { createSessionRunStateService } from "./session-run-state/create-session-run-state-service.js";
export { SkillsServiceFactory } from "./skills/create-skills-service.js";
export { SmartSortRuleServiceFactory } from "./smart-sort-rule/create-smart-sort-rule.service.js";
export { WorkplaceServiceFactory } from "./workplace/create-workplace-service.js";

// —— 域段转出件（layer-exports-plan §3：abort/tool/search/mcp/vfs/tokenizer/format/sksp）——
// AbortScopeFactory 已归位 `@novel-master/core/common`（apps 业务 service / ipc 消费）。
// tool 段撤出：ToolRegistryFactory 归位 core/common 直接导出件（BuiltinToolProbe，
// resolveToolRegistry 内部装配内置表），tool.ts 出口文件已空删除。
// format 段撤出：速率滑窗采样器工厂 createSlidingTokenRate 归位 tokenizer 域服务
// （PromptUsageService.createRateSampler，apps 改调服务方法），format.ts 出口文件已空删除。
// vfs 段撤出：VfsFileHistoryBound 假公开（apps/core 零消费，仅 createFileHistory
// 返回值模块内自用），不再从桶转出。
// abort 段撤出：AbortRegistryFactory 与 AbortRegistry/AgentAbortRegistry 类型收进
// 核心内部（internal/domain/component/abort/），registry 不再出厂、登记表两端不再
// 持有（service-rules §4.1 裁决② / §5.4，R14）；`ABORT_KEY.*` 键常量保留在
// `api/model/abort`（键空间不变，红线 R6）。
// mcp 段重塑（service-rules §4.2 / §5.4，R13）：McpConfigStoreFactory /
// McpConnectionManagerFactory / McpOAuthFactory 三工厂撤出公开桶、收进组合工厂
// 内部装配，两端 runtime 改调 createMcpRuntime（接口面 McpRuntimeSeams 含
// configService/connectionManager/oauth），装配后 await configService.prime()。
export { SearchConfigFactory } from "./search/search-config-factory.js";
export { createMcpRuntime } from "./mcp/create-mcp-runtime.js";
export type { McpRuntimeDeps, McpRuntimeSeams } from "./mcp/create-mcp-runtime.js";
export { VfsRuntimeFactory } from "./vfs/vfs-runtime-factory.js";
export { createPromptUsage } from "./tokenizer/create-prompt-usage-service.js";
export { mountPromptOrchestration } from "./tokenizer/mount-prompt-orchestration.js";
export { SkspFactory } from "./sksp/sksp-factory.js";
