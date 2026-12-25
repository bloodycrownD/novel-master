import { type ChatMessage } from '@novel-master/core/model/message';

export type SessionViewCache = {
    readonly messages: readonly ChatMessage[];
    readonly hasMoreMessages: boolean;
};
