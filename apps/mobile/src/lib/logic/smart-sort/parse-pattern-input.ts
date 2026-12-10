/**
 * `/pattern/flags` literal-style input parsing for the smart sort rule editor
 * (mobile local display copy — service-rules §一表 25 / 边界①：纯展示件撤出
 * 核心包、两端各持一份本地拷贝，金样测试锁语义防漂移；CLI keeps explicit
 * --pattern/--flags and does not use it).
 *
 * Semantics (JS-literal aligned):
 * - Input not starting with `/` is a bare pattern: `{ pattern: input, flags: '' }`.
 * - Input starting with `/` is treated as a literal only when it closes
 *   cleanly: the delimiter is the rightmost UNESCAPED `/` (a `\/` pair stays
 *   inside the body), the tail after it must be valid flags (gimsuy subset,
 *   no repeats — local mirror of the core schema-level flags predicate), and
 *   the body must be non-empty and contain no unescaped `/`. Otherwise the
 *   whole input degrades to a bare pattern with empty flags (e.g. `/x/q`,
 *   `//`, `/a/b/i`).
 *
 * @module lib/logic/smart-sort/parse-pattern-input
 */

/** Parse result of {@link PatternInput.parse}: pattern + flags ('' when bare). */
export interface ParsedPatternInput {
    readonly pattern: string;
    readonly flags: string;
}

/**
 * flags 合法性谓词：核心 `flagsSchema` 口径的本地镜像（仅 g/i/m/s/u/y 字符、
 * 不重复；与表 CHECK `flags NOT GLOB '*[^gimsuy]*'` 口径一致）。核心 schema
 * 不再占公开面（§一表 25 随撤），拷贝自持谓词，语义由金样测试钉住。
 */
function isFlagsValid(flags: string): boolean {
    return /^[gimsuy]*$/.test(flags) && new Set(flags).size === flags.length;
}

export const PatternInput = {
    /**
   * Parses a GUI regex input that may use `/pattern/flags` literal style.
   *
   * - `第(\d+)章` → `{ pattern: "第(\\d+)章", flags: "" }`
   * - `/第(\d+)章/i` → `{ pattern: "第(\\d+)章", flags: "i" }`
   * - Malformed literals (`/x/q`, `//`, unclosed `/x`, unescaped `/` in body)
   *   fall back to the whole input as a bare pattern with empty flags.
   */
    parse(input: string): ParsedPatternInput {
        if (!input.startsWith("/")) {
            return { pattern: input, flags: "" };
        }
        // Rightmost unescaped `/` closes the literal; `\/` pairs stay in the body.
        for (let i = input.length - 1; i >= 1; i--) {
            if (input[i] !== "/") {
                continue;
            }
            let backslashes = 0;
            for (let j = i - 1; j >= 1 && input[j] === "\\"; j--) {
                backslashes++;
            }
            if (backslashes % 2 === 1) {
                continue; // `\/` — escaped, still part of the body.
            }
            const body = input.slice(1, i);
            const flags = input.slice(i + 1);
            // body 内出现未转义 `/`（奇数个反斜杠不算转义）即不是合法字面量；
            // 逐字符扫描与「最右未转义 `/`」同一套反斜杠口径。
            let bodyHasUnescapedSlash = false;
            let escaped = false;
            for (const ch of body) {
                if (escaped) {
                    escaped = false;
                } else if (ch === "\\") {
                    escaped = true;
                } else if (ch === "/") {
                    bodyHasUnescapedSlash = true;
                    break;
                }
            }
            // Empty body (JS has no empty-regex literal), invalid flags, or an
            // unescaped `/` inside the body all mean "not a literal" — degrade to
            // treating the whole input as a bare pattern.
            if (body === "" || !isFlagsValid(flags) || bodyHasUnescapedSlash) {
                break;
            }
            return { pattern: body, flags };
        }
        return { pattern: input, flags: "" };
    },

    /**
   * Formats a stored pattern + flags back into editor input text: always the
   * `/pattern/flags` literal form (empty flags render as `/pattern/`, so the
   * echo-back style stays uniform regardless of flags). Unescaped `/` inside
   * the pattern is escaped as `\/` so the formatted text always parses back
   * to the same pattern + flags (round-trip).
   */
    format(pattern: string, flags: string): string {
        // 只转义「未被反斜杠转义」的 `/`，保证 format → parse 往返无损。
        let escapedBody = "";
        let escaped = false;
        for (const ch of pattern) {
            if (escaped) {
                escapedBody += ch;
                escaped = false;
            } else if (ch === "\\") {
                escapedBody += ch;
                escaped = true;
            } else if (ch === "/") {
                escapedBody += "\\/";
            } else {
                escapedBody += ch;
            }
        }
        return `/${escapedBody}/${flags}`;
    },
} as const;
