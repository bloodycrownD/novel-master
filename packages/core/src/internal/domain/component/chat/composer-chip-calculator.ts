/**
 * Composer 状态 chip 拆分。
 *
 * @module domain/component/chat/composer-chip-calculator
 */

/** Composer chip 投影命名空间（无实例状态）。 */
export const composerChips = {
    /**
     * nm-style: keep-public — 状态/引用拆分判据由本方法承载；唯一生产调用方 api/service/chat 的 chat-parts.service 跨层透传结果。
     * 拆成状态 / 引用：批注记状态，文件 / 目录 / 技能是引用（UI 不把它们渲染成状态条）。
     */
    partition<T extends { readonly kind: string }>(attachments: readonly T[]): { readonly status: T[]; readonly attach: T[] } {
        const status: T[] = [];
        const attach: T[] = [];
        for (const a of attachments) {
            (a.kind === "annotate" ? status : attach).push(a);
        }
        return {status, attach};
    }
};
