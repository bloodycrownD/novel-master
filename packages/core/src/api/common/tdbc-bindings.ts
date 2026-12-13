/**
 * Canonical parameter binding: null and undefined both map to SQL NULL.
 *
 * 自 internal/infra/tdbc/logic/normalize-bindings.ts 逐字搬入（driver-system spec A.3）。
 *
 * @module api/common/tdbc-bindings
 */

/**
 * SQL 绑定参数归一化。
 */
export const TdbcBindings = {
    /**
   * Returns a new array with each `undefined` or `null` replaced by `null`.
   */
    normalize(parameters?: readonly unknown[]): unknown[] | undefined {
        if (parameters === undefined) {
            return undefined;
        }
        return parameters.map((value) => (value === undefined ? null : value));
    },
} as const;
