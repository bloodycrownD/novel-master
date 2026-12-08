import {type ChatMessageData} from '@novel-master/core/model/chat';

export type SessionViewCache = {
    readonly messages: readonly ChatMessageData[];
    readonly hasMoreMessages: boolean;
};
