/**
 * 会话级 API promptTokens 进程内缓存（按 sessionId 分桶）。
 *
 * @module domain/manager/tokenizer/session-api-prompt-token-cache
 */

/** 单会话缓存条目。 */
interface SessionApiPromptTokenCacheEntry {
    readonly promptTokens: number;
    readonly updatedAt: number;
    /**
   * 计数时的 savedModelId（可选指纹）。读口发现与当前请求的 savedModelId
   * 不一致即当 miss——换模型后旧口径的 prompt 占用不再适用。
   */
    readonly savedModelId?: string;
    /**
   * 采样时刻提示词已含的末条消息 seq（可选增量锚点）：
   * 读口用它把「采样之后追加的消息」折成增量估算加回（metric 基线+增量
   * 同款）。与已移除的「末尾消息 seq」死字段不同——这个有真实读取方。
   */
    readonly anchorSeq?: number;
}

/**
 * 进程内 Map：仅 completed∧pick 写入；非 completed / FAILED / 失效 call-site 清除。
 *
 * 原模块级单例对象补成类（分词器缓存对象化拍板）：store 状态收进私有字段，
 * 登记常驻内部行 `sessionApiPromptTokenCache`（core-rows 行体 + CORE_STICKY_KEYS），
 * 行为与原进程级单例一致。方法体逐字保留，方法签名不变。
 *
 * 归位定性（归位复核整改）：自 repo/tokenizer/impl 归位 manager/tokenizer——
 * 带状态的缓存不是仓储，升管理器（prompt-whole-cache / token-chunk-cache 同批先例）；
 * 消费方 session-api-prompt-token-store 仓储经常驻行取实例，不直引本类。
 */
export class SessionApiPromptTokenCache {
    private readonly store = new Map<string, SessionApiPromptTokenCacheEntry>();

    get(sessionId: string): SessionApiPromptTokenCacheEntry | undefined {
        return this.store.get(sessionId);
    }

    set(sessionId: string, entry: SessionApiPromptTokenCacheEntry): void {
        this.store.set(sessionId, entry);
    }

    clear(sessionId: string): void {
        this.store.delete(sessionId);
    }

    /** 与 {@link clear} 等价；失效 call-site 语义别名。 */
    invalidate(sessionId: string): void {
        this.store.delete(sessionId);
    }

    /** 测试用：清空全部会话桶。 */
    clearAll(): void {
        this.store.clear();
    }
}
