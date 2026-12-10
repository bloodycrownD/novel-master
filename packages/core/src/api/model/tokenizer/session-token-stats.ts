/**
 * 会话 token 读口统计（R15 null 通道类型，`@novel-master/core/model/tokenizer`
 * 出口）：`PromptTokenUsage.estimateSession` 的读数形状——desktop
 * chat-prompt-tokens `CountResult` 与 mobile `TokenLabelResult` 的合并单源。
 * 估算/精确、来源、计数器档位与上下文窗口如实标注，两端消费侧自行加工标签。
 *
 * @module api/model/tokenizer/session-token-stats
 */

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
}
