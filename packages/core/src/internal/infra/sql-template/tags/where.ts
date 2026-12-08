/**
 * `<where>` tag: strip leading AND/OR and prefix WHERE when content is non-empty.
 */

const LEADING_AND_OR = /^\s*(?:AND|OR)\b\s*/i;

/**
 * `<where>` 标签的 SQL 包裹策略。
 */
export const SqlTemplateWhere = {
    /**
   * Wraps inner SQL with WHERE when trimmed content is non-empty.
   * Repeated leading AND/OR tokens are removed (case-insensitive).
   */
    wrap(innerSql: string): string {
        const trimmed = innerSql.trim();
        if (!trimmed) return "";
        let body = innerSql;
        while (LEADING_AND_OR.test(body)) {
            body = body.replace(LEADING_AND_OR, "");
        }
        const trimmedBody = body.trimStart();
        if (!trimmedBody) return "";
        return `WHERE ${trimmedBody}`;
    },
} as const;
