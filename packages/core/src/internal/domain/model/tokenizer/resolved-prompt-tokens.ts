/**
 * prompt 占用读数纯类型——读口实现住 `api/service/tokenizer/impl/prompt-usage.service`，
 * 数据类型按「接口归位」拍板落 model：压缩触发器（manager 层）经注入消费该
 * 契约，类型必须住低层才不造 manager → service 反向引用。
 *
 * @module domain/model/tokenizer/resolved-prompt-tokens
 */

/** 占用结果来源。 */
export type PromptTokenSource = "api" | "local";

/** 用量读口（PromptTokenUsage.resolve）的返回值；字段与 service 契约一致。 */
export interface ResolvedPromptTokens {
    readonly tokenCount: number;
    readonly source: PromptTokenSource;
    /**
   * `source==="api"` → 必须 `estimated:false`、`counterKind:"api"`。
   * `source==="local"` → 透传本地 count 的 estimated / counterKind。
   */
    readonly estimated: boolean;
    readonly counterKind: string;
    /**
   * `source==="api"` 时的采样时刻（epoch 毫秒；旧格式值无该字段时为 0）。
   * `source==="local"` 时省略。
   */
    readonly atMs?: number;
}
