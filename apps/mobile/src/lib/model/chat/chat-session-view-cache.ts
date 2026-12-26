import { type StoredNovelMasterChatMessage } from '@novel-master/core/model/message';

export type SessionViewCache = {
    readonly messages: readonly StoredNovelMasterChatMessage[];
    readonly hasMoreMessages: boolean;
};
