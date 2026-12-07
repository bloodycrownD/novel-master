/**
 * L2 块缓存端口（repo/port）——manager 拥有缓存与 scope 拼装，计数器实现经
 * 注入的端口按块读写；实现不拼键、不管容量与淘汰（生命周期归 manager/装配）。
 *
 * @module domain/repo/tokenizer/port/token-chunk-cache.port
 */

/**
 * L2 块缓存端口（manager 在构造计数器时注入，scope 已由 manager 拼装绑定）：
 * 实现内部切块后逐块查/写；原生整串一次算完的家族可整体不消费本端口。
 */
export interface TokenChunkCachePort {
    /** 查一块的 token 数；miss 返回 undefined（实现现算后经 record 写回）。 */
    lookup(chunk: string): number | undefined;
    /** 写一块的 token 数（覆盖同键旧值）。 */
    record(chunk: string, count: number): void;
}
