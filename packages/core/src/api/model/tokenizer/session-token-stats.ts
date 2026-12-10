/**
 * 会话 token 读口统计（R15 null 通道类型，`@novel-master/core/model/tokenizer`
 * 出口）：`PromptTokenUsage.estimateSession` 的读数形状——desktop
 * chat-prompt-tokens `CountResult` 与 mobile `TokenLabelResult` 的合并单源。
 * 估算/精确、来源、计数器档位与上下文窗口如实标注，两端消费侧自行加工标签。
 *
 * @module api/model/tokenizer/session-token-stats
 */

import type { SessionPromptInputBundle } from "@/api/model/chat/session-prompt-input-bundle.js";

/** 会话 token 读口统计（null = 弃权是数据不是错误——裁决 A，沿 `Result.ok(null)` 到达）。 */
export interface SessionTokenStats {
    /** token 读数。 */
    readonly tokenCount: number;
    /** 是否估算档（true = 非真分词器读数）。 */
    readonly estimated: boolean;
    /** 计数器档位（`"api"` / `"heuristic"` / 家族计数器名）。 */
    readonly counterKind: string;
    /** 来源（api 命中 = 上次请求精确值 + 增量；local = 本地计数）。 */
    readonly source: "api" | "local";
    /** 模型上下文窗口（无模型兜底路径恒 undefined）。 */
    readonly contextWindow: number | undefined;
    /**
   * 本轮读数针对的模型身份（estimateSession 解析链 ③ 的产物；无模型兜底路径
   * 恒 undefined）。mobile 升级轮以它区分「切模型」（旧轮读数必被丢弃）与
   * 「同模型的内容变化」（补跑槽收敛），desktop 暖机调度消费本字段作
   * EstimateSessionReplay.savedModelId（首帧解析值原样复用，不重解析）。
   */
    readonly savedModelId: string | undefined;
    /**
   * 首帧组装产物回带（estimateSession 自 build 时带出；replay 复用入参时原样
   * 回带传入值）：desktop 暖机轮的复用通道——schedulePreciseWarm 把它随 stats
   * 暂存，暖机轮经 `EstimateSessionReplay` 原样传入，跳过 build 与解析段
   * （基线 countWithWarm 的「暖机复用同一份 params」契约，r3-cache-3）。
   * 纯数据不出厂可调用通道。
   */
    readonly bundle?: SessionPromptInputBundle;
}
