/**
 * Composer 三分支发送状态（基于 core ChatMessageClassifier）。
 */
import { type StoredNovelMasterChatMessage } from '@novel-master/core/model/message';

type ComposerSendState = {
    /** 末条为 user 时可空发续跑。 */
    readonly canResumeWithoutInput: boolean;
    /** 末条为 plain user 文本（禁止带文字发送）。 */
    readonly lastMessageIsPlainUserText: boolean;
};

export const ComposerSendState = {
    /** 取会话列表中末条未隐藏消息（对应 spec `lastVisible`）。 */
    findLastVisibleMessage: (messages: readonly StoredNovelMasterChatMessage[]): StoredNovelMasterChatMessage | undefined => {
        for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            if (msg != null && !msg.hidden) {
                return msg;
            }
        }
        return undefined;
    },

    /**
   * 由末条可见消息推导 Composer 发送规则。`isPlainUserText` 经形参注入
   * （chat 服务行同名成员，调用方经 `Container.get('chat')` 直传）——
   * message-blocks 同款纪律：lib/logic 不 import service（T-U1）。
   */
    // nm-style: keep-public — 三分支发送态语义的推导单元（composer-send-state.test.ts 专测面锁定：末条 role / 纯文本判定 / 空列表三分支），内联进 ChatTabProvider 的 useMemo 会把域推导散进组件层、专测面失主。
    derive: (lastMessage: StoredNovelMasterChatMessage | undefined, isPlainUserText: (message: StoredNovelMasterChatMessage) => boolean, lastRunFailed = false): ComposerSendState => {
        if (lastMessage == null) {
            return {
                canResumeWithoutInput: false,
                lastMessageIsPlainUserText: false,
            };
        }
        return {
            canResumeWithoutInput: lastMessage.role === 'user',
            lastMessageIsPlainUserText: !lastRunFailed && isPlainUserText(lastMessage),
        };
    },
} as const;
