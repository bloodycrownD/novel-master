/**
 * 自动起名零件：「前缀 + 序号」「前缀_序号」「前缀_标记_序号」，序号取同前缀下首个未占用号。
 * 新建会话（新会话1）、复制项目 / 会话（原名_1）、fork（原名_分叉_1）共用。
 *
 * @module domain/component/chat/numbered-title-calculator
 */

const DIGITS_ONLY = /^\d+$/;

export const NumberedTitle = {
    /**
     * `existingNames` 里同前缀（且同标记）的已占用序号全部跳过，从 1 起取首个未占用号。
     * `joiner` 是前缀、标记、序号之间的连接符（新建会话为空串，其余为下划线）。
     */
    next: (existingNames: ReadonlyArray<string | null | undefined>, base: string, tag = "", joiner = "_"): string => {
        const head = `${base}${joiner}${tag === "" ? "" : `${tag}${joiner}`}`;
        const used = new Set<number>();
        for (const name of existingNames) {
            if (name == null || !name.startsWith(head)) {
                continue;
            }
            const digits = name.slice(head.length);
            if (DIGITS_ONLY.test(digits)) {
                used.add(Number.parseInt(digits, 10));
            }
        }
        let n = 1;
        while (used.has(n)) {
            n += 1;
        }
        return `${head}${n}`;
    },
} as const;
