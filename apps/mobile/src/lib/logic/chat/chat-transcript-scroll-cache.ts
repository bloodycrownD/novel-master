/**
 * WebView transcript scroll snapshots (schema v2, forward DOM semantics).
 * v1 inverted FlatList snapshots are rejected on write.
 */
import {ScopeKeyCache} from './scope-key-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/lib/model/chat/chat-transcript-scroll-cache';
import type {ChatTranscriptScrollSnapshot} from '@/lib/model/chat/chat-transcript-scroll-cache';

export {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/lib/model/chat/chat-transcript-scroll-cache';
export type {ChatTranscriptScrollSnapshot} from '@/lib/model/chat/chat-transcript-scroll-cache';

const cache = ScopeKeyCache.create<ChatTranscriptScrollSnapshot>({
    maxEntries: 500,
});

export const ChatTranscriptScrollCache = {
    // nm-style: keep-public — scoped cache 的 key 收口（隐藏 cache 对象）
    key: (projectId: string, sessionId: string): string => cache.key(projectId, sessionId),

    // nm-style: keep-public — scoped cache 的读取收口（隐藏 cache 对象）
    get: (key: string): ChatTranscriptScrollSnapshot | undefined => cache.get(key),

    set: (key: string, snap: ChatTranscriptScrollSnapshot): void => {
        if (snap.schemaVersion !== CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION) {
            return;
        }
        cache.set(key, snap);
    },

    /** 项目删除后按前缀清理其全部会话快照。 */
    clearByProject: (projectId: string): void => {
        cache.clearByProjectPrefix(projectId);
    },

    /** Test-only: reset process-wide cache between cases. */
    clearAll: (): void => {
        cache.clearAll();
    },

    /** Test-only: entry count for LRU-bound assertions. */
    size: (): number => cache.size,
} as const;
