import { type ChatMessageData } from '@novel-master/core/model/message';

export type SessionViewCache = {
    readonly messages: readonly ChatMessageData[];
    readonly hasMoreMessages: boolean;
};
