/**
 * Minimal `@novel-master/core` shim for mobile Jest tests.
 *
 * @remarks
 * The real core barrel (`packages/core/dist/api/index.js`) exports the prompt YAML
 * helpers which depend on the `yaml` package browser ESM entry. React Native
 * Jest preset does not transform that dependency by default, causing
 * `SyntaxError: Cannot use import statement outside a module`.
 *
 * Mobile unit tests only need error classes, so we re-export just those.
 */

// per-domain 错误类已退役（统一 new AppError(key, params)），shim 只留双形态守卫。
// isVfsError 已按 service-rules §三 收回 internal（component/common/error-domain-guards）。
export {isVfsError} from '../../../packages/core/dist/internal/domain/component/common/error-domain-guards.js';
export {VfsZipBuild} from '../../../packages/core/dist/api/common/zip/zip-build.js';
export {VfsZipParse} from '../../../packages/core/dist/api/common/zip/zip-parse.js';
// TdbcError 已随驱动整改住驱动出口（api/driver/tdbc.ts，出口归属整改按 A.1 搬入定义体），dist 深路径直连。
export {TdbcError} from '../../../packages/core/dist/api/driver/tdbc.js';
// db-backup 导入前的 SQLite 头校验（十七期下沉 core，desktop/mobile 同源）。
export {SqliteBackupHeader} from '../../../packages/core/dist/internal/infra/db-backup/sqlite-backup-header.js';
// 跨端控制流哨兵（十九期上收 core）：desktop / mobile / core 导入同一份类，
// `instanceof` 才跨包成立。直连窄文件，不拉主 barrel（避开 yaml ESM 入口）。
export {AppError} from '../../../packages/core/dist/api/common/errors/app-error.js';
// AbortRegistryFactory 与 AbortRegistry 类型已随 service-rules §5.4（裁决②）收进核心
// 内部（registry 不再出厂）：压缩取消链等替身测试经本 shim 直连 dist 深文件。
export {AbortRegistry, AbortRegistryFactory} from '../../../packages/core/dist/internal/domain/component/abort/abort-registry.js';
// 手动压缩编排（R21 下沉核心）：mobile manual-compaction.service 缩成 Outcome 映射壳后，
// 取消链替身测试直测本管理器（registry 由替身注入，取消派发落在真实实例上）。
export {ManualCompactionManager} from '../../../packages/core/dist/internal/domain/manager/compaction-conditions/manual-compaction.manager.js';
export type {ManualCompactionManagerDeps} from '../../../packages/core/dist/internal/domain/manager/compaction-conditions/manual-compaction.manager.js';
// Result 同时是值（ok/err 静态入口）与类型（Ok|Err 联合）：云同步测试按
// coordinator 的 Result 通道造 mock 返回值（错误通道迁移四期适配）。
export {Result} from '../../../packages/core/dist/api/common/errors/either.js';
export type {KkvService} from '../../../packages/core/dist/api/service/kkv/port/kkv.port.js';
export {DepthSliceParser, type DepthSlice} from '../../../packages/core/dist/internal/domain/component/depth/depth-slice.parser.js';
export {WorkplaceEval} from '../../../packages/core/dist/internal/domain/component/workplace/workplace-eval.js';
export {DEFAULT_WORKPLACE_DIR_RULE} from '../../../packages/core/dist/api/model/workplace/default-dir-rule.js';
export type {WorkplaceDirRule, WorkplaceRuleRow} from '../../../packages/core/dist/api/model/workplace/workplace-types.js';
export {TextBlocks} from '../../../packages/core/dist/api/model/message/text-blocks.js';
// 维护任务调度口（后台维护收敛 Step 7）：useChatTabScope 的删除流经它安排
// purge-deleted 任务。shim 给 no-op stub——dist 窗口（workplace/agent 域暂红挡
// build）收口后可切真实 re-export（maintenance-registry.js 窄文件），测试只关心
// 「删除动作会触发调度」这一接线，不关心调度体。
export const Maintenance = {schedule: (_conn: unknown, ..._ids: readonly string[]) => undefined} as const;
export {AgentTools} from '../../../packages/core/dist/internal/domain/manager/agent/resolve-agent-tools.manager.js';
export {AgentDefinitionValidator} from '../../../packages/core/dist/internal/domain/component/agent/agent-definition-validator.js';
// AgentServiceFactory 已随 di 登记表轮退役（api/factory 整目录删除）：mobile 侧无
// 消费者（改道走 CoreServices 行），本 shim 不再转出。
export {ChatAgentSession} from '../../../packages/core/dist/internal/domain/manager/agent/chat-agent-session.manager.js';
// AGENT_RUN_RESOLVE_KEYS 已随 core 出口迁移住 api/service/agent/port/agent-parts.port
// （消费方 chat-agent-meta 走 @novel-master/core/service/agent 直取），本 shim 不再转出。
export {AgentRunShared} from '../../../packages/core/dist/internal/domain/manager/agent/agent-run-shared.manager.js';
export type {AgentDefinition} from '../../../packages/core/dist/api/model/agent/agent-definition.js';
export type {AgentRunResult} from '../../../packages/core/dist/api/model/agent/agent-run-result.js';
// 搜索归位（layer-exports §4-08）：预置模板走 model/search、校验/解析走
// service/search 的 SearchParts，本 shim 不再补搜索符号（shim 只补有引用的符号）。
export {DEFAULT_USER_VFS_UNIFIED_TOOL_TURN, userVfsUnifiedToolTurnFlag} from '../../../packages/core/dist/internal/infra/config/user-vfs-unified-tool-turn.js';
export {USER_VFS_TURN_SPAN} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js';
export {USER_VFS_TURN_ACK_TEXT} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js';
export type {ParsedUserVfsAction, ParsedUserVfsEditHunk, UserVfsTurnView} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js';
// 撤桶导出（layout 方案四 4.2）：仅测试使用的符号不再从 core 桶流出，测试经
// 本 shim 直连 dist 深文件（exports 无 dist 通配键，深 subpath import 会被拒）。
export {Release} from '../../../packages/core/dist/api/common/release.js';
// promptWholeCache / tokenChunkCache 已随分词器缓存对象化补成类并登记常驻内部行
// （core-rows.ts），经内部取件口取行实例（行缓存同代同一实例；对齐
// apps/desktop/test/core-shim.ts 同名条目）。返回类型显式注解：推断类型需引
// dist 深文件里的类名，从深文件 import 类名标注（与本文件其它行的直连形态一致）。
import {CoreContainer} from '../../../packages/core/dist/api/registry/core-container.js';
import type {PromptWholeCache} from '../../../packages/core/dist/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js';
import type {TokenChunkCache} from '../../../packages/core/dist/internal/domain/manager/tokenizer/token-chunk-cache.manager.js';
export const promptWholeCache = (): PromptWholeCache => CoreContainer.get('promptWholeCache');
export const tokenChunkCache = (): TokenChunkCache => CoreContainer.get('tokenChunkCache');
export {TokenChunkCache} from '../../../packages/core/dist/internal/domain/manager/tokenizer/token-chunk-cache.manager.js';
// ChunkSplitter 已按 service-rules §1.4 平移 api/common/tokenizer（留任 tokenizer 四件的同批）。
export {ChunkSplitter} from '../../../packages/core/dist/api/common/tokenizer/chunk-splitter.js';
// DefaultAgentDefinition 已随 service-rules R1 收进 internal（默认模板统一核心一份，G-B 撤桶）：
// 仅测试构造仍需，经本 shim 直连 dist 深文件（对齐 apps/desktop/test/core-shim.ts 同名条目）。
// AgentDefinitionWire（存储 wire 有效性判定）同 barrel：表单替身的 assessStoredConfig
// 委托真源（核心侧语义由 packages/core/test/agent/stored-config-validity.test.ts 锁定）。
export {AgentDefinitionWire, DefaultAgentDefinition} from '../../../packages/core/dist/internal/domain/component/agent/stored-config-validity/index.js';
// 布局校验（§一表 18，校验单源在核心）：表单替身的 validatePromptLayout 委托真源。
export {AgentPromptLayoutValidator} from '../../../packages/core/dist/internal/domain/component/agent/agent-prompt-layout.validator.js';
// HeuristicTokenCounter 已随 nmtp 驱动整改平移 api/common/tokenizer（原 internal 组件路径已删）。
export {HeuristicTokenCounter} from '../../../packages/core/dist/api/common/tokenizer/heuristic-token-counter.js';
export {ATTACH_PROMPT_CHAR_BUDGET} from '../../../packages/core/dist/internal/domain/component/chat/attachment/attachment-budget.tracker.js';
export {MessageAttachmentSchema} from '../../../packages/core/dist/api/model/message/message-attachment.schema.js';
export {CORE_MESSAGE_KEYS, LABEL_KEY_DOMAINS} from '../../../packages/core/dist/api/common/i18n/keys.js';
export type {McpConnectionManagerDeps} from '../../../packages/core/dist/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js';
// LLM fetch 调试抓包件（setup-llm-fetch 自根面导入 DebugFetch，漏网归位后
// 根面才转出）：直连 dist 深文件，同上不拉主 barrel。原 internal/infra/llm-protocol
// 路径已随驱动整改平移 api/common/net。
export {DebugFetch} from '../../../packages/core/dist/api/common/net/debug-fetch.js';
// 会话提示词输入组装管理器（R7 编排单源）：mobile session-prompt-input.service
// 缩成一行转调壳后，编排/分段弃权的替身测试改直测本管理器（形态对齐
// apps/desktop/test/session-prompt-input.service.test.ts 的直测口径）。
export {SessionPromptInputManager} from '../../../packages/core/dist/internal/domain/manager/chat/session-prompt-input.manager.js';
export type {SessionPromptInputManagerDeps, SessionPromptBuildOptions} from '../../../packages/core/dist/internal/domain/manager/chat/session-prompt-input.manager.js';
