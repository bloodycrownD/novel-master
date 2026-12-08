/**
 * Scope-keyed in-memory cache factory (`projectId:sessionId` keys).
 * 可选 `maxEntries` 启用 LRU：读取刷新新鲜度，插入超限时淘汰最旧条目。
 */
import type {LruMap} from '@/lib/model/chat/scope-key-cache';

export type {LruMap} from '@/lib/model/chat/scope-key-cache';

type ScopeKeyCache<T> = {
    /** 当前条目数（测试/诊断用）。 */
    readonly size: number;
    key(projectId: string, sessionId: string): string;
    get(k: string): T | undefined;
    set(k: string, value: T): void;
    clear(k: string): void;
    clearAll(): void;
    /** 按项目前缀清理（项目删除后调用，避免会话级缓存残留）。 */
    clearByProjectPrefix(projectId: string): void;
};

const KEY_SEPARATOR = ':';

/** LRU 命中刷新：delete+set 重插把条目挪到最新位（Map 插入序即新鲜度），原样返回命中值。 */
function lruTouch<T>(entries: Map<string, T>, k: string, hit: T | undefined): T | undefined {
    entries.delete(k);
    entries.set(k, hit as T);
    return hit;
}

/** LRU 写入：重插置最新，超过 maxEntries（可选上限）时按插入序淘汰最旧条目。 */
function lruInsert<T>(entries: Map<string, T>, k: string, value: T, maxEntries: number | undefined): void {
    entries.delete(k);
    entries.set(k, value);
    if (maxEntries != null && entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) {
            entries.delete(oldest);
        }
    }
}

export const ScopeKeyCache = {
    create: <T>(options: {readonly maxEntries?: number} = {}): ScopeKeyCache<T> => {
        const {maxEntries} = options;
        const entries = new Map<string, T>();
        return {
            get size() {
                return entries.size;
            },
            key(projectId, sessionId) {
                return `${projectId}${KEY_SEPARATOR}${sessionId}`;
            },
            get(k) {
                const hit = entries.get(k);
                // LRU：命中即刷新新鲜度。
                return hit !== undefined ? lruTouch(entries, k, hit) : hit;
            },
            set(k, value) {
                lruInsert(entries, k, value, maxEntries);
            },
            clear(k) {
                entries.delete(k);
            },
            clearAll() {
                entries.clear();
            },
            clearByProjectPrefix(projectId) {
                const prefix = `${projectId}${KEY_SEPARATOR}`;
                for (const k of [...entries.keys()]) {
                    if (k.startsWith(prefix)) {
                        entries.delete(k);
                    }
                }
            },
        };
    },

    /**
   * 扁平键的 LRU Map（`create` 的同款淘汰语义，去掉 key/clearByProjectPrefix）。
   *
   * 成员名与原生 `Map` 对齐（`get` / `set` / `delete` / `clear` / `size`），
   * 便于把既有 `new Map()` 平直替换成本工厂、调用点零改动。
   *
   * 为什么不复用 create：它的返回类型把 `key(projectId, sessionId)`
   * 与 `clearByProjectPrefix` 列为必需成员，而以裸 sessionId 为键的表用不上这两条
   * —— 复用会产生两个从未被调用的死成员。
   */
    createLruMap: <T>(maxEntries: number): LruMap<T> => {
        const entries = new Map<string, T>();
        return {
            get size() {
                return entries.size;
            },
            get(k) {
                const hit = entries.get(k);
                // 命中判据用 has 而非 `hit !== undefined`：T 允许 undefined 值时，
                // 后者会让那条永不刷新新鲜度 ⇒ 被优先淘汰（症状与病因相距甚远）。
                // LRU：命中即刷新新鲜度。
                return entries.has(k) ? lruTouch(entries, k, hit) : hit;
            },
            set(k, value) {
                lruInsert(entries, k, value, maxEntries);
            },
            delete(k) {
                entries.delete(k);
            },
            clear() {
                entries.clear();
            },
        };
    },
} as const;

