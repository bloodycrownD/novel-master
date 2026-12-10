/**
 * chat 仓储的契约：核心包发送链扫描服务（ChatAttachmentScanService）、chat 零件
 * 服务（ChatParts）与 agent 注册编排（resolveSessionAgentMeta，R16）的手机端
 * 触点（服务规则整改「chat 服务行」改道通道）。核心扫描/零件是模块级单例（impl
 * 直接引），agentRegistry 经 runtime 注入构造时固定，方法只收业务参数。实现见
 * ../impl/chat.repository.ts。
 */
import type {AgentRegistryService} from '@novel-master/core/service/agent';
import type {ChatMessageLike, ChatPartsService} from '@novel-master/core/service/chat';
import type {ChatMessageData, ComposerDraftTokenRange, MessageAttachment, RollbackMode, SkillToolRef, ToolResultBlock} from '@novel-master/core/model/chat';
import type {SessionAgentMeta} from '@novel-master/core/model/agent';
import type {AppError, Result} from '@novel-master/core/common';

/** descriptor/notFoundMessage 的返回类型包外无独立导出（core model/common 桶未转出），经核心端口成员索引取型防漂移。 */
type RollbackConfirmDescriptor = ReturnType<ChatPartsService['descriptor']>;
type CoreMessageDescriptor = ReturnType<ChatPartsService['notFoundMessage']>;

/** 发送门闩入参（core api/model/chat/composer-send-intent 同构本地声明：该深路径不在 core exports 放行面，spec §3.3 两端本地结构化类型口径）。 */
export type ComposerSendIntentInput = {
    text: string;
    canResumeWithoutInput: boolean;
    hasAnnotateDrafts?: boolean;
    hasModel?: boolean;
    running?: boolean;
};

/** 发送门闩判定结果（core ComposerSendIntent 同构本地声明）。 */
export type ComposerSendIntent = {
    hasSendable: boolean;
    allowResumeWithoutInput: boolean;
    attachOnly: readonly [];
    sendDisabled: boolean;
};

/** 发送链区间扫描产物（核心 ComposerSendScanOutcome 同构本地声明：核心未从公开桶转出）。 */
export type ComposerSendScanOutcome = {
    readonly attachments: readonly MessageAttachment[];
    readonly excludedScanRanges: readonly ComposerDraftTokenRange[];
};

export interface ChatRepoDeps {
    /** R16 会话 agent meta 解析的包装对象（runtime agentRegistry 字段）。 */
    readonly agentRegistry: AgentRegistryService;
}

export interface ChatRepo {
    /** 全量扫描正文里的 `@path` 与 `$技能` token（atPaths 在前、skills 在后，与核心拼接顺序逐位一致）。 */
    scanAttachments(text: string): MessageAttachment[];
    /** 发送门闩判定（核心 ComposerSendPolicy.evaluate 逐字转调；hasSendable 三通道 + resume 放行 + sendDisabled 组合）。 */
    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent;
    /** R8 发送链区间扫描编排（区间扫描 ∪ 掩码全量 → mergeByPath；区间换算到 trim 后坐标）。 */
    scanForSend(params: {sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[]}): Promise<Result<ComposerSendScanOutcome, AppError>>;
    /** `@`/`$` 半截查询检测（核心 composerAtPath.detectQuery 逐字）。 */
    detectQuery(text: string, cursor: number, trigger?: '@' | '$'): {readonly start: number; readonly query: string} | null;
    /** 是否为 plain text user 消息（composer 发送状态判定）。 */
    isPlainUserText(message: ChatMessageLike): boolean;
    /** 是否为可撤销发送锚点（撤销发送入口判定，transcript 线消费）。 */
    isUndoSendEligible(message: ChatMessageLike): boolean;
    /** R16 会话 agent meta 解析（核心 AgentRegistryManager 编排）。 */
    resolveSessionAgentMeta(params: {projectId: string; sessionId: string}): Promise<Result<SessionAgentMeta, AppError>>;
    /** 可编辑正文提取（核心 ChatParts.editableText 逐字转调，transcript 线消费）。 */
    editableText(message: ChatMessageLike): string | null;
    /** R18 消息编辑合并：替换进首个 text 块、非文本块保序（核心 ChatParts.applyTextEdit 逐字）。 */
    applyTextEdit(message: ChatMessageLike, editedText: string): Result<ChatMessageData, AppError>;
    /** 回滚确认 Alert descriptor（核心 ChatParts.descriptor 逐字，RollbackConfirmView 吸收成员）。 */
    descriptor(mode: RollbackMode, kind: 'primary' | 'degraded' | 'backfill', ctx?: {readonly missingPaths?: readonly string[]}): RollbackConfirmDescriptor;
    /** 聊天链接「路径不存在」文案 descriptor（核心 ChatParts.notFoundMessage 逐字）。 */
    notFoundMessage(path: string): CoreMessageDescriptor;
    /** 识别聊天链接 href 是否指向工作区文件（核心 ChatParts.resolve 逐字：归一化逻辑路径，非工作区目标 null）。 */
    resolve(href: string): string | null;
    /** http(s) 外跳判定（核心 ChatParts.isHttpLink 逐字，R9 纯展示判定）。 */
    isHttpLink(url: string): boolean;
    /** tool_result 块成败判定（核心 ChatPresentationService.resolveOk 逐字）。 */
    resolveOk(block: ToolResultBlock): boolean;
    /** skill 卡跳转三元组解析（tool_use 输入侧，核心 ChatParts.fromInput 逐字）。 */
    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined;
    /** 工具卡可打开的逻辑文件路径（核心 ChatParts.toolCardPath 逐字）。 */
    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined;
    /** 拆成状态 / attach（核心 ChatParts.partition 逐字；attach 仅兼容旧数据过滤，UI 不再渲染）。 */
    partition<T extends {readonly source: string; readonly action?: string}>(attachments: readonly T[]): {readonly status: T[]; readonly attach: T[]};
    /** 选择器多选 → 正文 token 列表（先 dir 后 file，核心 ChatParts.tokensFromPickerSelection 逐字）。 */
    tokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>): Result<string[], AppError>;
}
