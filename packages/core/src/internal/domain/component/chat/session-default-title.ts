/**
 * 会话默认标题起名零件（spec §二 R17：规则本体自 mobile lib/logic/chat/session-default-title.ts
 * 收进核心零件层——「新会话N」取项目内首个未占用号）。
 *
 * @module domain/component/chat/session-default-title
 */

/** Default session title prefix for auto-numbered names (`新会话1`, `新会话2`, …). */
const DEFAULT_SESSION_TITLE_PREFIX = '新会话';

const NUMBERED_TITLE_RE = /^新会话(\d+)$/;

export const SessionDefaultTitle = {
    /**
   * Next unused default session title within a project.
   */
    next: (existingTitles: ReadonlyArray<string | null | undefined>): string => {
        const used = new Set<number>();
        for (const raw of existingTitles) {
            if (raw == null || raw === '') {
                continue;
            }
            const match = raw.match(NUMBERED_TITLE_RE);
            if (match) {
                used.add(Number.parseInt(match[1]!, 10));
            }
        }
        let n = 1;
        while (used.has(n)) {
            n += 1;
        }
        return `${DEFAULT_SESSION_TITLE_PREFIX}${n}`;
    },
} as const;
