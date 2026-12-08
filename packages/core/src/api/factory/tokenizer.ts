/**
 * tokenizer 装配出口（`@novel-master/core/factory` 经 tokenizer 段）：
 * 增量计数器的构造面与 token 用量读口的装配入口（layer-exports-plan §3.2
 * tokenizer 行 H3 §4-91 + H1 §4-90）。IncrementalTokenCounter 的 namespace
 * 本体（内部纯函数 + create）不再转出，只转出工厂函数与读口类型；用量读口
 * 经 createPromptUsage 取服务单例，契约走 `@novel-master/core/service/tokenizer`。
 *
 * @module api/factory/tokenizer
 */

import { IncrementalTokenCounter } from "@/internal/infra/tokenizer/logic/incremental-token-counter.js";
import type { IncrementalTokenCounter as IncrementalTokenCounterShape } from "@/internal/infra/tokenizer/logic/incremental-token-counter.js";
import type { IncrementalTokenCounterDeps } from "@/internal/infra/tokenizer/logic/incremental-token-counter.js";
import { DefaultPromptUsageService } from "@/api/service/tokenizer/impl/default-prompt-usage.service.js";
import type { PromptUsageService } from "@/api/service/tokenizer/port/prompt-usage.port.js";

/** 尾窗增量计数器读口形状（类型；值构造一律走 {@link createIncrementalTokenCounter}）。 */
export type { IncrementalTokenCounterShape as IncrementalTokenCounter };
export type { IncrementalTokenCounterDeps };

/**
 * 建一个尾窗增量计数器（§4-91 H3 工厂）：体 = `IncrementalTokenCounter.create(deps)`
 * 逐字转调，同一构造语义、同一依赖形态。
 */
// nm-style: keep-bare: 方案 §4-91 指定的工厂函数形态（apps/驱动调用点按 createIncrementalTokenCounter(...) 机械替换）。
export function createIncrementalTokenCounter(deps: IncrementalTokenCounterDeps): IncrementalTokenCounterShape {
    return IncrementalTokenCounter.create(deps);
}

/** token 用量读口装配入口（§4-90 H1）：无状态服务单例，apps 与两个驱动共用。 */
// nm-style: keep-bare: 同上——§4-90 指定的 createPromptUsage() 装配入口，与相邻工厂函数同族。
export function createPromptUsage(): PromptUsageService {
    return DefaultPromptUsageService;
}
