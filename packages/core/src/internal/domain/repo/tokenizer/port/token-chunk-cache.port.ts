/**
 * L2 块缓存端口（repo/port）——manager 拥有缓存与 scope 拼装，计数器实现经
 * 注入的端口按块读写；实现不拼键、不管容量与淘汰（生命周期归 manager/装配）。
 *
 * 定义体已上移公开类型层 api/model/tokenizer/token-chunk-cache.ts；本文件
 * re-export 保持既有引用面（driver 出口 nmtp / count-prompt-llm-input manager /
 * 同域 family-registry port）零改动。
 *
 * @module domain/repo/tokenizer/port/token-chunk-cache.port
 */

export type { TokenChunkCachePort } from "@/api/model/tokenizer/token-chunk-cache.js";
