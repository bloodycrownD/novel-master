/**
 * In-memory per-session message tail + paging flag (survives list ↔ conversation).
 */
import {ScopeKeyCache} from './scope-key-cache';
import type {SessionViewCache as SessionViewCacheContract} from '@/lib/model/chat/chat-session-view-cache';

/** view-cache 契约真源在 @/lib/model/chat/chat-session-view-cache（类型归家）；同名类型别名与下方 const 值/类型空间分离共存。 */
export type SessionViewCache = SessionViewCacheContract;

/**
 * view-cache 命中采纳进消息面时的窗口大小（条数）：对齐消息管线的分页
 * 大小（SESSION_STREAM_MESSAGES_PAGE_SIZE）「一屏 + 缓冲」的口径。
 */
export const SESSION_VIEW_HYDRATE_WINDOW = 40;

const cache = ScopeKeyCache.create<SessionViewCache>({maxEntries: 500});

/**
 * 会话视图缓存：key 收口、读写清理与水合窗口裁剪（隐藏 cache 对象）。
 */
export const SessionViewCache = {
    /**
   * view-cache 命中采纳时的窗口裁剪：只取尾部 {@link SESSION_VIEW_HYDRATE_WINDOW} 条。
   *
   * 缓存里存的是「浏览史全量」——向上翻页每次 prepend 都会把整个消息面写回，
   * 单调增长；但 UI 开屏只需要一屏。热重进若整面采纳浏览史，水合、re-render
   * 传参、快照 prescan、分片流的载荷全部随浏览史膨胀（大会话「进得越深、
   * 重进越卡」的根因）。裁掉后 hasMore 相应置真（窗口外还有更早的，向上翻
   * 页按 DB 分页照常补齐——loadOlder 以消息面首行 seq 为锚，不依赖缓存）。
   */
    hydrateWindowFromCache: (entry: SessionViewCache): SessionViewCache => {
        if (entry.messages.length <= SESSION_VIEW_HYDRATE_WINDOW) {
            return entry;
        }
        return {
            messages: entry.messages.slice(-SESSION_VIEW_HYDRATE_WINDOW),
            hasMoreMessages: true,
        };
    },

    // nm-style: keep-public — scoped cache 的 key 收口（隐藏 cache 对象）
    key: (projectId: string, sessionId: string): string => cache.key(projectId, sessionId),

    // nm-style: keep-public — scoped cache 的读取收口（隐藏 cache 对象）
    get: (key: string): SessionViewCache | undefined => cache.get(key),

    set: (key: string, entry: SessionViewCache): void => {
        cache.set(key, entry);
    },

    clear: (key: string): void => {
        cache.clear(key);
    },

    /** 项目删除后按前缀清理其全部会话缓存（消息 tail 不残留）。 */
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
