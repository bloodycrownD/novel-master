/**
 * 扁平键的 LRU Map 类型（`ScopeKeyCache.createLruMap` 的返回形状）。
 */
export type LruMap<T> = {
    /** 当前条目数（测试/诊断用）。 */
    readonly size: number;
    get(k: string): T | undefined;
    set(k: string, value: T): void;
    delete(k: string): void;
    clear(): void;
};
