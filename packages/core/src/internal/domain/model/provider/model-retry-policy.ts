/**
 * Model retry policy 数据类型（变更点 4 契约搬家：接口在 service/provider/port/provider-model.port，数据类型归 model）。
 *
 * @module domain/model/provider/model-retry-policy
 */

export interface ModelRetryPolicy {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly jitterRatio: number;
}
