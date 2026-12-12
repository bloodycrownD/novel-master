/**
 * chat 仓储实现：核心 ChatAttachmentScanService / ChatParts / ChatPresentationService
 * / AgentRegistryService 的手机端包装（服务规则整改「chat 服务行」改道通道）。核心
 * 扫描与零件经取值属性现取（核心常驻行 chatAttachmentScan / chatParts /
 * chatPresentation，原出口单例已退役），agentRegistry 取核心行 agentRegistry；
 * 方法体逐字转调，不夹带业务判断。
 */
import {CoreServices} from '@novel-master/core/registry';
import type {CoreRows} from '@novel-master/core/registry';
import type {ChatMessageLike, ChatPartsService} from '@novel-master/core/service/chat';
import type {ChatMessageData, ComposerDraftTokenRange, MessageAttachment, RollbackMode, SkillToolRef, ToolResultBlock} from '@novel-master/core/model/chat';
import type {SessionAgentMeta} from '@novel-master/core/model/agent';
import type {AppError, Result} from '@novel-master/core/common';
import type {ChatRepo, ComposerSendIntent, ComposerSendIntentInput, ComposerSendScanOutcome} from '../port/chat.port';

/** descriptor/notFoundMessage 的返回类型包外无独立导出（core model/common 桶未转出），经核心端口成员索引取型防漂移。 */
type RollbackConfirmDescriptor = ReturnType<ChatPartsService['descriptor']>;
type CoreMessageDescriptor = ReturnType<ChatPartsService['notFoundMessage']>;

// nm-style: keep-public — 仓储是服务层调核心的唯一通道，registry 是唯一调用方
/** 核心 chat 发送链/零件服务的手机端端口适配器：依赖经取值属性现取，方法只收业务参数。 */
export class ChatRepository implements ChatRepo {
    /** 发送链扫描与门闩（核心常驻行 chatAttachmentScan）。 */
    private get chatAttachmentScan(): CoreRows['chatAttachmentScan'] {
        return CoreServices.get('chatAttachmentScan');
    }

    /** chat 零件（核心常驻行 chatParts）：composer 检测 / 消息值判定 / 回滚 descriptor / 链接与技能卡。 */
    private get chatParts(): CoreRows['chatParts'] {
        return CoreServices.get('chatParts');
    }

    /** chat 展示零件（核心常驻行 chatPresentation）：tool_result 成败判定。 */
    private get chatPresentation(): CoreRows['chatPresentation'] {
        return CoreServices.get('chatPresentation');
    }

    /** agent 注册编排（核心行 agentRegistry）：R16 会话 agent meta 解析。 */
    private get agentRegistry(): CoreRows['agentRegistry'] {
        return CoreServices.get('agentRegistry');
    }

    scanAttachments(text: string): MessageAttachment[] {
        return this.chatAttachmentScan.scanAttachments(text);
    }

    evaluateSendIntent(input: ComposerSendIntentInput): ComposerSendIntent {
        return this.chatAttachmentScan.evaluateSendIntent(input);
    }

    async scanForSend(params: {sessionId: string; text: string; confirmedRanges: readonly ComposerDraftTokenRange[]}): Promise<Result<ComposerSendScanOutcome, AppError>> {
        return this.chatAttachmentScan.scanForSend(params);
    }

    detectQuery(text: string, cursor: number, trigger?: '@' | '$'): {readonly start: number; readonly query: string} | null {
        return this.chatParts.detectQuery(text, cursor, trigger);
    }

    isPlainUserText(message: ChatMessageLike): boolean {
        return this.chatParts.isPlainUserText(message);
    }

    isUndoSendEligible(message: ChatMessageLike): boolean {
        return this.chatParts.isUndoSendEligible(message);
    }

    async resolveSessionAgentMeta(params: {projectId: string; sessionId: string}): Promise<Result<SessionAgentMeta, AppError>> {
        return this.agentRegistry.resolveSessionAgentMeta(params);
    }

    editableText(message: ChatMessageLike): string | null {
        return this.chatParts.editableText(message);
    }

    applyTextEdit(message: ChatMessageLike, editedText: string): Result<ChatMessageData, AppError> {
        return this.chatParts.applyTextEdit(message, editedText);
    }

    descriptor(mode: RollbackMode, kind: 'primary' | 'degraded' | 'backfill', ctx?: {readonly missingPaths?: readonly string[]}): RollbackConfirmDescriptor {
        return this.chatParts.descriptor(mode, kind, ctx);
    }

    notFoundMessage(path: string): CoreMessageDescriptor {
        return this.chatParts.notFoundMessage(path);
    }

    resolve(href: string): string | null {
        return this.chatParts.resolve(href);
    }

    isHttpLink(url: string): boolean {
        return this.chatParts.isHttpLink(url);
    }

    resolveOk(block: ToolResultBlock): boolean {
        return this.chatPresentation.resolveOk(block);
    }

    fromInput(toolName: string, input: Record<string, unknown> | null | undefined, projectId?: string): SkillToolRef | undefined {
        return this.chatParts.fromInput(toolName, input, projectId);
    }

    toolCardPath(toolName: string, input: Record<string, unknown> | null | undefined): string | undefined {
        return this.chatParts.toolCardPath(toolName, input);
    }

    partition<T extends {readonly source: string; readonly action?: string}>(attachments: readonly T[]): {readonly status: T[]; readonly attach: T[]} {
        return this.chatParts.partition(attachments);
    }

    tokensFromPickerSelection(selectedDirs: Iterable<string>, selectedFiles: Iterable<string>): Result<string[], AppError> {
        return this.chatParts.tokensFromPickerSelection(selectedDirs, selectedFiles);
    }
}
