/**
 * 聊天域出口（spec service-composition §2.1）：只 re-export 域端口类型，
 * 不转出任何实现值（裁决 7）。界面 / hooks 引域内类型从这里取；服务实例
 * 一律经登记表取用：`Services.get('chatMessages')` / `Services.get('chatSessionsApi')`
 * （@/lib/service/registry）。
 */
export type {MessagesService} from './port/messages.port';
export type {SessionsApi} from './port/sessions-api.port';
export type {SessionsService} from './port/sessions.port';
export type {ManualCompactionHooks, ManualCompactionService} from './port/manual-compaction.port';
export type {SessionStreamUnitManager, SessionStreamUnitView, SessionStreamUnitStatus, SessionStreamUnitSettledStatus, SessionStreamMessageProjection, SessionStreamUnitStreamPayload, SessionStreamWebviewHandle} from './port/session-stream-unit-manager.port';
export type {ChatPromptTokenLabel, PreciseUpgrade, TokenLabelOptions} from './port/chat-prompt-tokens.port';
export type {ChatTranscriptEngine} from './port/chat-transcript-engine.port';
export type {MessageRollbackService} from './port/message-rollback.port';
export type {PromptPreviewService} from './port/prompt-preview.port';
export type {SessionLifecycleManager} from './port/session-lifecycle.port';
export type {SessionPromptInputService} from './port/session-prompt-input.port';
