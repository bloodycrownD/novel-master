/**
 * chat 服务行的契约：composer 发送链（R8 两成员 + 无区间全量扫描）、`@`/`$`
 * 查询检测、发送状态判定与 R16 会话 agent meta 的界面/hooks 唯一出口
 * （`Container.get('chat')`）。成员名与签名逐字照抄核心包对应成员
 * （ChatAttachmentScanService / ChatParts / AgentRegistryService），实现经
 * chatRepository 仓储行转调核心（服务 impl 不引核心包值）。实现见
 * ../impl/chat.service.ts。
 */
import type {ChatMessageData, ComposerDraftTokenRange, MessageAttachment, RollbackMode, SkillToolRef, ToolResultBlock} from '@novel-master/core/model/chat';
import type {SessionAgentMeta} from '@novel-master/core/model/agent';
import type {ChatMessageLike, ChatPartsService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {ComposerSendIntent, ComposerSendIntentInput, ComposerSendScanOutcome} from '@/lib/repository/chat/port/chat.port';

/** descriptor/notFoundMessage 的返回类型包外无独立导出（core model/common 桶未转出），经核心端口成员索引取型防漂移。 */
type RollbackConfirmDescriptor = ReturnType<ChatPartsService['descriptor']>;
type CoreMessageDescriptor = ReturnType<ChatPartsService['notFoundMessage']>;

export interface ChatService {
    /** 全量扫描正文里的 `@path` 与 `$技能` token（无区间草稿发送侧的直出口径）。 */
    scanAttachments(text: string): MessageAttachment[];
    /** 发送门闩判定（hasSendable 三通道 + resume 放行 + sendDisabled 组合）。 */
    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent;
    /** R8 发送链区间扫描编排（区间扫描 ∪ 掩码全量 → mergeByPath；区间换算到 trim 后坐标）。 */
    scanForSend(params: {sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[]}): Promise<Result<ComposerSendScanOutcome, AppError>>;
    /** `@`/`$` 半截查询检测（picker 确认时从查询起点替换到光标）。 */
    detectQuery(text: string, cursor: number, trigger?: '@' | '$'): {readonly start: number; readonly query: string} | null;
    /** 是否为 plain text user 消息（composer 发送状态判定）。 */
    isPlainUserText(message: ChatMessageLike): boolean;
    /** 是否为可撤销发送锚点（撤销发送入口判定，transcript 线消费）。 */
    isUndoSendEligible(message: ChatMessageLike): boolean;
    /** R16 会话 agent meta 解析（transcript 线消费）。 */
    resolveSessionAgentMeta(params: {projectId: string; sessionId: string}): Promise<Result<SessionAgentMeta, AppError>>;
    /** 可编辑正文提取（消息编辑入口/复制正文，transcript 线消费）。 */
    editableText(message: ChatMessageLike): string | null;
    /** R18 消息编辑合并：替换进首个 text 块、非文本块保序（transcript 线消费）。 */
    applyTextEdit(message: ChatMessageLike, editedText: string): Result<ChatMessageData, AppError>;
    /** 回滚确认 Alert descriptor（RollbackConfirmView 吸收成员，transcript 线消费）。 */
    descriptor(mode: RollbackMode, kind: 'primary' | 'degraded' | 'backfill', ctx?: {readonly missingPaths?: readonly string[]}): RollbackConfirmDescriptor;
    /** 聊天链接「路径不存在」文案 descriptor（子会话屏消费）。 */
    notFoundMessage(path: string): CoreMessageDescriptor;
    /** 识别聊天链接 href 是否指向工作区文件（核心 ChatParts.resolve 逐字，chat-link-nav 链路消费）。 */
    resolve(href: string): string | null;
    /** http(s) 外跳判定（核心 ChatParts.isHttpLink 逐字，R9 纯展示判定，chat-link-nav 链路消费）。 */
    isHttpLink(url: string): boolean;
    /** tool_result 块成败判定（工具卡状态映射，transcript 线 message-blocks 消费）。 */
    resolveOk(block: ToolResultBlock): boolean;
    /** skill 卡跳转三元组解析（tool_use 输入侧，transcript 线 message-blocks 消费）。 */
    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined;
    /** 工具卡可打开的逻辑文件路径（transcript 线 message-blocks 消费）。 */
    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined;
    /** 拆成状态 / attach（composer chips 状态条消费；attach 仅兼容旧数据过滤，UI 不再渲染）。 */
    partition<T extends {readonly source: string; readonly action?: string}>(attachments: readonly T[]): {readonly status: T[]; readonly attach: T[]};
    /** 选择器多选 → 正文 token 列表（先 dir 后 file；文件引用选择器消费）。 */
    tokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>): Result<string[], AppError>;
}
