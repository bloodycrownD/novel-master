/**
 * `<trim>` tag: override tokens and optional prefix/suffix.
 */

/**
 * `<trim>` 标签的前后缀覆写策略。
 */
export const SqlTemplateTrim = {
    parseOverrides(overrides: string | undefined): string[] {
        if (!overrides?.trim()) return [];
        const parts = overrides.split("|");
        return parts.map((t) => t.trim()).filter(Boolean);
    },

    escapeRegExp(s: string): string {
        return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    },
} as const;
