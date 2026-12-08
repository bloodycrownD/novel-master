/**
 * Model retry policy 数据类型（接口在 service/provider/port，数据类型归 model）。
 *
 * @module domain/model/provider/model-retry-policy
 */

export interface ModelRetryPolicy {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly jitterRatio: number;
}
