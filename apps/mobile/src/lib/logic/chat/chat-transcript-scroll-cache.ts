/**
 * WebView transcript scroll snapshots (schema v2, forward DOM semantics).
 * v1 inverted FlatList snapshots are discarded on read.
 */
import {ScopeKeyCache} from './scope-key-cache';
import {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/lib/model/chat/chat-transcript-scroll-cache';
import type {ChatTranscriptScrollSnapshot} from '@/lib/model/chat/chat-transcript-scroll-cache';

export {CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION} from '@/lib/model/chat/chat-transcript-scroll-cache';
export type {ChatTranscriptScrollSnapshot} from '@/lib/model/chat/chat-transcript-scroll-cache';

/** @deprecated v1 inverted list snapshot — rejected by transcript cache. */
type LegacyChatListScrollSnapshot = {
    readonly offsetY: number;
    readonly nearBottom: boolean;
};

const cache = ScopeKeyCache.create<ChatTranscriptScrollSnapshot>({
    maxEntries: 500,
});

export namespace ChatTranscriptScrollCache {
    // nm-style: keep-public — scoped cache 的 key 收口（隐藏 cache 对象）
    export function key(projectId: string, sessionId: string): string {
        return cache.key(projectId, sessionId);
    }

    // nm-style: keep-public — scoped cache 的读取收口（隐藏 cache 对象）
    export function get(key: string): ChatTranscriptScrollSnapshot | undefined {
        return cache.get(key);
    }

    export function set(key: string, snap: ChatTranscriptScrollSnapshot): void {
        if (snap.schemaVersion !== CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION) {
            return;
        }
        cache.set(key, snap);
    }

    /** 项目删除后按前缀清理其全部会话快照。 */
    export function clearByProject(projectId: string): void {
        cache.clearByProjectPrefix(projectId);
    }

    /**
   * v2-only 读闸门：v1（无 `schemaVersion`）一律返回 undefined。
   *
   * 写入侧（`set`）已按 schemaVersion 拦过一次，这里挡的是
   * 「缓存被别处污染」的兜底。Step 8 退役 legacy 转录引擎后，读侧不再有 v1 回落
   * （v1 的唯一写入者 `MessageList` 已删），故返回值就是快照本身——原先配套的
   * `discardedLegacy` 标志与 `legacy_cache_discarded` 遥测一并退场。
   */
    export function normalize(snap: LegacyChatListScrollSnapshot | ChatTranscriptScrollSnapshot | undefined): ChatTranscriptScrollSnapshot | undefined {
        if (snap == null) {
            return undefined;
        }
        if ('schemaVersion' in snap && snap.schemaVersion === CHAT_TRANSCRIPT_SCROLL_SCHEMA_VERSION) {
            return snap;
        }
        return undefined;
    }

    /** Test-only: reset process-wide cache between cases. */
    export function clearAll(): void {
        cache.clearAll();
    }

    /** Test-only: entry count for LRU-bound assertions. */
    export function size(): number {
        return cache.size;
    }
}
