/**
 * chat 服务行实现：界面/hooks 经 `Container.get('chat')` 调用的 composer 发送链
 * 与 chat 零件出口。成员是 chatRepository 仓储行方法的逐行同参委托（方法面 = 现有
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
import {Container} from '@/lib/container';
import type {ComposerSendIntent, ComposerSendIntentInput, ComposerSendScanOutcome} from '@/lib/repository/chat/port/chat.port';
import type {ChatService} from '../port/chat.port';

/** descriptor/notFoundMessage 的返回类型包外无独立导出（core model/common 桶未转出），经核心端口成员索引取型防漂移。 */
type RollbackConfirmDescriptor = ReturnType<ChatPartsService['descriptor']>;
type CoreMessageDescriptor = ReturnType<ChatPartsService['notFoundMessage']>;

// nm-style: keep-public — 服务行是界面/hooks 的唯一出口，registry 是唯一调用方
/** chat 域服务：chatRepository 的逐方法薄门面（裁决①「服务逐方法转调」形态本身）。 */
export class DefaultChatService implements ChatService {
    // chat 仓储（登记行 chatRepository，发送链扫描/门闩与零件的核心触点通道）：取值属性，成员调用时才查登记表。
    private get chatRepository() {
        return Container.get('chatRepository');
    }

    // 成员一律箭头属性（对齐 SessionsApi 同族薄门面的防 this 丢失口径）：消费点存在
    // 方法引用传递（composer-send-state 的 isPlainUserText 实参），方法简写解引用即掉 this。
    readonly scanAttachments: ChatService['scanAttachments'] = text => this.chatRepository.scanAttachments(text);

    readonly evaluateSendIntent: ChatService['evaluateSendIntent'] = input => this.chatRepository.evaluateSendIntent(input);

    readonly scanForSend: ChatService['scanForSend'] = params => this.chatRepository.scanForSend(params);

    readonly detectQuery: ChatService['detectQuery'] = (text, cursor, trigger) => this.chatRepository.detectQuery(text, cursor, trigger);

    readonly isPlainUserText: ChatService['isPlainUserText'] = message => this.chatRepository.isPlainUserText(message);

    readonly isUndoSendEligible: ChatService['isUndoSendEligible'] = message => this.chatRepository.isUndoSendEligible(message);

    readonly resolveSessionAgentMeta: ChatService['resolveSessionAgentMeta'] = params => this.chatRepository.resolveSessionAgentMeta(params);

    readonly editableText: ChatService['editableText'] = message => this.chatRepository.editableText(message);

    readonly applyTextEdit: ChatService['applyTextEdit'] = (message, editedText) => this.chatRepository.applyTextEdit(message, editedText);

    readonly descriptor: ChatService['descriptor'] = (mode, kind, ctx) => this.chatRepository.descriptor(mode, kind, ctx);

    readonly notFoundMessage: ChatService['notFoundMessage'] = path => this.chatRepository.notFoundMessage(path);

    readonly resolve: ChatService['resolve'] = href => this.chatRepository.resolve(href);

    readonly isHttpLink: ChatService['isHttpLink'] = url => this.chatRepository.isHttpLink(url);

    readonly resolveOk: ChatService['resolveOk'] = block => this.chatRepository.resolveOk(block);

    readonly fromInput: ChatService['fromInput'] = (toolName, input, projectId) => this.chatRepository.fromInput(toolName, input, projectId);

    readonly toolCardPath: ChatService['toolCardPath'] = (toolName, input) => this.chatRepository.toolCardPath(toolName, input);

    readonly partition: ChatService['partition'] = attachments => this.chatRepository.partition(attachments);

    readonly tokensFromPickerSelection: ChatService['tokensFromPickerSelection'] = (selectedDirs, selectedFiles) => this.chatRepository.tokensFromPickerSelection(selectedDirs, selectedFiles);
}
