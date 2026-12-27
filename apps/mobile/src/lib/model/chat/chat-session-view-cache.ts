import { type NovelMasterChatMessage } from '@novel-master/core/model/message';

export type SessionViewCache = {
    readonly messages: readonly NovelMasterChatMessage[];
    readonly hasMoreMessages: boolean;
};
