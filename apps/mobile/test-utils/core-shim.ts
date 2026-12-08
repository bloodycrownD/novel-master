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
export {isVfsError} from '../../../packages/core/dist/internal/errors/guards.js';
export {VfsZipBuild} from '../../../packages/core/dist/internal/domain/component/zip/vfs-zip-build.js';
export {VfsZipParse} from '../../../packages/core/dist/internal/domain/component/zip/vfs-zip-parse.js';
export {TdbcError} from '../../../packages/core/dist/internal/infra/tdbc/errors.js';
// db-backup 导入前的 SQLite 头校验（十七期下沉 core，desktop/mobile 同源）。
export {SqliteBackupHeader} from '../../../packages/core/dist/internal/infra/db-backup/sqlite-backup-header.js';
// 跨端控制流哨兵（十九期上收 core）：desktop / mobile / core 导入同一份类，
// `instanceof` 才跨包成立。直连窄文件，不拉主 barrel（避开 yaml ESM 入口）。
export {AppError} from '../../../packages/core/dist/internal/errors/app-error.js';
// Result 同时是值（ok/err 静态入口）与类型（Ok|Err 联合）：云同步测试按
// coordinator 的 Result 通道造 mock 返回值（错误通道迁移四期适配）。
export {Result} from '../../../packages/core/dist/internal/errors/either.js';
// 路径前缀归一已收敛到 common/Path（ensureTrailingSlash 成员）；statusKey 随
// CloudSyncPaths（infra/cloud-sync/logic/paths.js）导出，shim 消费者直连即可。
export {CloudSyncCoordinator, CloudSyncStatusParser} from '../../../packages/core/dist/internal/infra/cloud-sync/index.js';
export type {KkvService} from '../../../packages/core/dist/internal/domain/model/kkv/kkv.js';
export {DepthSlice} from '../../../packages/core/dist/internal/domain/component/depth/depth-slice.js';
export {WorkplaceEval} from '../../../packages/core/dist/internal/domain/component/workplace/workplace-eval.js';
export {DEFAULT_WORKPLACE_DIR_RULE} from '../../../packages/core/dist/internal/domain/model/workplace/default-dir-rule.js';
export type {WorkplaceDirRule, WorkplaceListRow} from '../../../packages/core/dist/internal/domain/model/workplace/workplace-types.js';
export {TextBlocks} from '../../../packages/core/dist/internal/domain/component/chat/content/text-blocks.js';
// 维护任务调度口（后台维护收敛 Step 7）：useChatTabScope 的删除流经它安排
// purge-deleted 任务。shim 给 no-op stub——dist 窗口（workplace/agent 域暂红挡
// build）收口后可切真实 re-export（maintenance-registry.js 窄文件），测试只关心
// 「删除动作会触发调度」这一接线，不关心调度体。
export const Maintenance = {schedule: (_conn: unknown, ..._ids: readonly string[]) => undefined} as const;
export {ToolRegistry} from '../../../packages/core/dist/internal/domain/component/tool/tool-registry.js';
export {ToolResultBlock} from '../../../packages/core/dist/internal/domain/manager/tool/build-tool-result-block.manager.js';
export {BuiltinTools} from '../../../packages/core/dist/internal/domain/manager/tool/register-builtin-tools.manager.js';
export {AgentTools} from '../../../packages/core/dist/internal/domain/manager/agent/resolve-agent-tools.manager.js';
export {AgentDefinitionValidator} from '../../../packages/core/dist/internal/domain/component/agent/validate-agent-definition.js';
export {AgentServiceFactory} from '../../../packages/core/dist/api/factory/agent/agent-service-factory.js';
export {ChatAgentSession} from '../../../packages/core/dist/internal/domain/manager/agent/chat-agent-session.manager.js';
export {AGENT_RUN_RESOLVE_KEYS, AgentRunShared} from '../../../packages/core/dist/internal/domain/manager/agent/agent-run-shared.manager.js';
export {AgentTurnRunner} from '../../../packages/core/dist/api/service/agent/impl/run-agent-turn.service.js';
export type {AgentDefinition} from '../../../packages/core/dist/internal/domain/model/agent/agent-definition.js';
export type {AgentRunResult} from '../../../packages/core/dist/internal/domain/model/agent/agent-run-result.js';
// 搜索 curl 化（web-search-curl Step 7）：mobile 生产/测试实际引用的新导出
// （生产走 metro 直连 dist barrel，本 shim 是 Jest 白名单——只补有引用的符号）。
export {PRESET_ENGINE_TEMPLATES} from '../../../packages/core/dist/internal/domain/component/tool/search/preset-templates.js';
export {SearchEngine} from '../../../packages/core/dist/internal/domain/component/tool/search/types.js';
export {DEFAULT_USER_VFS_UNIFIED_TOOL_TURN, userVfsUnifiedToolTurnFlag} from '../../../packages/core/dist/internal/infra/config/user-vfs-unified-tool-turn.js';
export {USER_VFS_TURN_SPAN} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.js';
export {USER_VFS_TURN_ACK_TEXT, userVfsTurnStorage} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-constants.js';
export type {ParsedUserVfsAction, ParsedUserVfsEditHunk, UserVfsTurnView} from '../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.js';
// 撤桶导出（layout 方案四 4.2）：仅测试使用的符号不再从 core 桶流出，测试经
// 本 shim 直连 dist 深文件（exports 无 dist 通配键，深 subpath import 会被拒）。
export {Release} from '../../../packages/core/dist/internal/common/release.js';
export {promptWholeCache} from '../../../packages/core/dist/internal/domain/repo/tokenizer/prompt-whole-cache.js';
export {sessionApiPromptTokenCache} from '../../../packages/core/dist/internal/domain/repo/tokenizer/session-api-prompt-token-cache.js';
export {tokenChunkCache, TokenChunkCache} from '../../../packages/core/dist/internal/domain/repo/tokenizer/token-chunk-cache.js';
export {ChunkSplitter} from '../../../packages/core/dist/internal/infra/tokenizer/logic/chunk-splitter.js';
export {HeuristicTokenCounter} from '../../../packages/core/dist/internal/domain/component/tokenizer/heuristic-token-counter.js';
export {ATTACH_PROMPT_CHAR_BUDGET} from '../../../packages/core/dist/internal/domain/component/chat/attachment/attach-budget.js';
export {MessageAttachmentSchema} from '../../../packages/core/dist/internal/domain/model/chat/message-attachment.schema.js';
export {CORE_MESSAGE_KEYS, LABEL_KEY_DOMAINS} from '../../../packages/core/dist/internal/i18n/keys.js';
export type {McpConnectionManagerDeps} from '../../../packages/core/dist/internal/domain/manager/mcp/create-mcp-connection-manager.manager.js';
