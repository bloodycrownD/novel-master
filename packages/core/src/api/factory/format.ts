/**
 * format 装配出口（`@novel-master/core/factory` 经 format 段）：有状态速率
 * 滑窗的构造面（layer-exports-plan §3.2 format 行 H3 §4-51 段）。公式派生
 * 与采样接口类型走 `@novel-master/core/model/chat`。
 *
 * @module api/factory/format
 */

import { SlidingTokenRate } from "@/internal/domain/component/common/sliding-token-rate.js";
import type { TokenRateSampler } from "@/internal/domain/component/common/sliding-token-rate.js";

/**
 * 速率滑窗采样器装配工厂：工厂体与两端现有构造表达式逐字一致
 * （`SlidingTokenRate.createSampler()`），返回同一闭包形态的采样器实例
 * （组件级单例使用；序列维护语义——同刻去重、时钟回拨丢弃、校正点重
 * seed——全在零件本体不动）。
 */
export function createSlidingTokenRate(): TokenRateSampler {
    return SlidingTokenRate.createSampler();
}
