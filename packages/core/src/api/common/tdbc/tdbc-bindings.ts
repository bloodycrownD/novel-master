/**
 * TDBC 的 SQL 绑定参数归一化，给各数据库驱动包和两端用的连接接线。
 *
 * @module api/common/tdbc/tdbc-bindings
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
