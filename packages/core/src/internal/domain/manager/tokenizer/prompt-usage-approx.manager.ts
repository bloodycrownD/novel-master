/**
 * token 读口的近似链管理器（R15）：mobile chat-prompt-tokens `loadFallback`
 * 的兜底计数口径单源（消息级近似序列化已随单点消费内联进
 * PromptUsageManager.estimateSessionFallback）。兜底计数 `forFamily("heuristic")`
 * （驱动注册的 approximation counter：rn/node 注册后 cl100k 优先）优先，
 * 无驱动注册（测试/未装配）回落本管理器的 `approximationCounter`（core 字符折算地板）。
 *
 * 为什么不直接用 `approximationCounter`：它恒是 core 字符折算版，直取会让
 * `ceil(chars / 3.35)` 的英文口径回来——它对中文正文系统性低估 82%~84%，而
 * 兜底（build 失败 / 无模型早退）恰是最需要保守估计的场景。
 *
 * @module domain/manager/tokenizer/prompt-usage-approx
 */

import { HeuristicTokenCounter } from "@/api/common/tokenizer/heuristic-token-counter.js";
import { TokenizerRegistry, type TokenCounter } from "@/api/driver/nmtp.js";

/**
 * token 读口近似链（兜底计数口径单源；原 PromptUsageApprox 对象字面量补成类，
 * 登记内部行 promptUsageApprox）：依赖构造参数改取值属性（对象装配拍板②）——
 * 家族注册中心直用驱动出口的 TokenizerRegistry 登记表常量（行
 * tokenizerFamilyRegistry 退役），无内存状态，与原单例语义一致。
 */
export class PromptUsageApprox {
    /**
     * 字符折算兜底计数器（无状态通用件，现取现用）：估算不是驱动，驱动登记表
     * 不预注册默认工厂；三个计数管理器的兜底都从这里取。
     */
    approximationCounter(): TokenCounter { return new HeuristicTokenCounter(); }

    /**
     * 兜底计数口径单源（mobile countFallback / desktop computeStats 无模型分支同款）：
     * `forFamily("heuristic", { vendorModelId: savedModelId ?? "", tokenizerOverride: "auto" })`
     * 优先（驱动注册的 approximation counter，cl100k 优先），无驱动注册回落
     * `approximationCounter` 字符折算地板。
     */
    async countFallback(text: string, savedModelId?: string): Promise<number> {
        const fallback = TokenizerRegistry.forFamily("heuristic", { model: { vendorModelId: savedModelId ?? "", tokenizerOverride: "auto" } }) ?? this.approximationCounter();
        return (await fallback.countText(text)).tokenCount;
    }
}
