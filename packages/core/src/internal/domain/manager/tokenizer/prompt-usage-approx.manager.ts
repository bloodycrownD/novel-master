/**
 * token 读口的近似链管理器（R15）：mobile chat-prompt-tokens `loadFallback`
 * 的兜底计数口径单源（消息级近似序列化已随单点消费内联进
 * PromptUsageManager.estimateSessionFallback）。兜底计数 `forFamily("heuristic")`
 * （驱动注册的 approximation counter：rn/node 注册后 cl100k 优先）优先，
 * 无驱动注册（测试/未装配）回落 `registry.approximation`（core 字符折算地板）。
 *
 * 为什么不直读 `registry.approximation`：单例的 approximation 恒是 core 字符
 * 折算版，直读会让 `ceil(chars / 3.35)` 的英文口径回来——它对中文正文系统性
 * 低估 82%~84%，而兜底（build 失败 / 无模型早退）恰是最需要保守估计的场景。
 *
 * @module domain/manager/tokenizer/prompt-usage-approx
 */

import { TokenizerFamilyRegistry } from "@/internal/domain/manager/tokenizer/family-registry.manager.js";

/** token 读口近似链（兜底计数口径单源）。 */
export const PromptUsageApprox = {
    /**
   * 兜底计数口径单源（mobile countFallback / desktop computeStats 无模型分支同款）：
   * `forFamily("heuristic", { vendorModelId: savedModelId ?? "", tokenizerOverride: "auto" })`
   * 优先（驱动注册的 approximation counter，cl100k 优先），无驱动注册回落
   * `registry.approximation` 字符折算地板。
   */
    async countFallback(text: string, savedModelId?: string): Promise<number> {
        const fallback = TokenizerFamilyRegistry.forFamily("heuristic", { model: { vendorModelId: savedModelId ?? "", tokenizerOverride: "auto" } }) ?? TokenizerFamilyRegistry.approximation;
        return (await fallback.countText(text)).tokenCount;
    },
} as const;
