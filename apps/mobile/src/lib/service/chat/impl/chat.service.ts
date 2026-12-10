/**
 * chat 服务行实现：界面/hooks 经 `Services.get('chat')` 调用的 composer 发送链
 * 与 chat 零件出口。成员是 chatRepo 仓储行方法的逐行同参委托（方法面 = 现有
 * 消费点的实际调用并集：useChatComposerController 的 scanAttachments/
 * evaluateSendIntent/scanForSend/detectQuery、composer-send-state 的
 * isPlainUserText、transcript 线的 isUndoSendEligible/resolveSessionAgentMeta/
 * editableText/applyTextEdit/descriptor/resolveOk/fromInput/toolCardPath、
 * 子会话屏的 notFoundMessage）。
 * 行为、返回值与错误通道逐字不变。
 */
import type {ChatMessageData, ComposerDraftTokenRange, MessageAttachment, RollbackMode, SkillToolRef, ToolResultBlock} from '@novel-master/core/model/chat';
import type {SessionAgentMeta} from '@novel-master/core/model/agent';
import type {ChatMessageLike, ChatPartsService} from '@novel-master/core/service/chat';
import type {AppError, Result} from '@novel-master/core/common';
import type {ChatRepo, ComposerSendIntent, ComposerSendIntentInput, ComposerSendScanOutcome} from '@/lib/repository/chat/port/chat.port';
import type {ChatService} from '../port/chat.port';

/** descriptor/notFoundMessage 的返回类型包外无独立导出（core model/common 桶未转出），经核心端口成员索引取型防漂移。 */
type RollbackConfirmDescriptor = ReturnType<ChatPartsService['descriptor']>;
type CoreMessageDescriptor = ReturnType<ChatPartsService['notFoundMessage']>;

export interface ChatServiceDeps {
    readonly chatRepo: ChatRepo;
}

// nm-style: keep-public — 服务行是界面/hooks 的唯一出口，registry 是唯一调用方
/** chat 域服务：chatRepo 的逐方法薄门面（裁决①「服务逐方法转调」形态本身）。 */
export class DefaultChatService implements ChatService {
    private readonly chatRepo: ChatRepo;

    constructor(deps: ChatServiceDeps) {
        this.chatRepo = deps.chatRepo;
    }

    scanAttachments(text: string): MessageAttachment[] {
        return this.chatRepo.scanAttachments(text);
    }

    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent {
        return this.chatRepo.evaluateSendIntent(input);
    }

    scanForSend(params: {sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[]}): Promise<Result<ComposerSendScanOutcome, AppError>> {
        return this.chatRepo.scanForSend(params);
    }

    detectQuery(text: string, cursor: number, trigger?: '@' | '$'): {readonly start: number; readonly query: string} | null {
        return this.chatRepo.detectQuery(text, cursor, trigger);
    }

    isPlainUserText(message: ChatMessageLike): boolean {
        return this.chatRepo.isPlainUserText(message);
    }

    isUndoSendEligible(message: ChatMessageLike): boolean {
        return this.chatRepo.isUndoSendEligible(message);
    }

    resolveSessionAgentMeta(params: {projectId: string; sessionId: string}): Promise<Result<SessionAgentMeta, AppError>> {
        return this.chatRepo.resolveSessionAgentMeta(params);
    }

    editableText(message: ChatMessageLike): string | null {
        return this.chatRepo.editableText(message);
    }

    applyTextEdit(message: ChatMessageLike, editedText: string): Result<ChatMessageData, AppError> {
        return this.chatRepo.applyTextEdit(message, editedText);
    }

    descriptor(mode: RollbackMode, kind: 'primary' | 'degraded' | 'backfill', ctx?: {readonly missingPaths?: readonly string[]}): RollbackConfirmDescriptor {
        return this.chatRepo.descriptor(mode, kind, ctx);
    }

    notFoundMessage(path: string): CoreMessageDescriptor {
        return this.chatRepo.notFoundMessage(path);
    }

    resolveOk(block: ToolResultBlock): boolean {
        return this.chatRepo.resolveOk(block);
    }

    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined {
        return this.chatRepo.fromInput(toolName, input, projectId);
    }

    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined {
        return this.chatRepo.toolCardPath(toolName, input);
    }
}
