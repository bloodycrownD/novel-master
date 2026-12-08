/**
 * `<file>` block rendering for workplace display output.
 *
 * @module domain/component/workplace/workplace-display
 */

import { Xml } from "@/api/common/xml.js";
import { DateTime } from "@/api/common/datetime.js";
import { FrontMatter as MarkdownFrontMatter } from "@/api/common/front-matter.js";
import type { DisplayState } from "@/api/model/workplace/workplace-types.js";

export const WorkplaceDisplay = {
    /**
   * 与 {@link WorkplaceDisplay.renderFileBlock} 标签内正文同形的行号正文（无外层 `<file>` / 无 mtime 属性）。
   * 供消息增量 `userAttach` / `workplaceChange` JSON `content` 使用。
   */
    renderFileBlockBody(params: { readonly logicalPath: string; readonly display: DisplayState; readonly content: string }): string {
        switch (params.display) {
            case "full": {
                const lines = params.content.split(/\r?\n/);
                if (lines.length === 1 && lines[0] === "") {
                    return "";
                }
                return lines.map((line, idx) => `${idx + 1}|${line}`).join("\n");
            }
            case "filename": {
                const idx = params.logicalPath.lastIndexOf("/");
                return `1|${idx >= 0 ? params.logicalPath.slice(idx + 1) : params.logicalPath}`;
            }
            case "header": {
                // header 档 = YAML front matter 行号正文；无 front matter / 空 front matter 回落提示行。
                const split = MarkdownFrontMatter.splitMarkdown(params.content);
                let lines: string[];
                if (split.frontMatterLines === null) {
                    lines = ["1|（无 Front Matter）"];
                } else if (split.frontMatterLines.length === 0) {
                    lines = ["1|（空 Front Matter）"];
                } else {
                    lines = split.frontMatterLines.map((line, idx) => `${idx + 1}|${line}`);
                }
                return lines.join("\n");
            }
            default:
                return "";
        }
    },

    /** Renders a single visible file block. */
    renderFileBlock(params: { readonly logicalPath: string; readonly mtimeMs: number; readonly display: DisplayState; readonly content: string }): string {
        const body = WorkplaceDisplay.renderFileBlockBody({
            logicalPath: params.logicalPath,
            display: params.display,
            content: params.content,
        });
        const mtimeLocal = DateTime.localDateTime(params.mtimeMs);
        const attrs = [`path="${Xml.escapeAttr(params.logicalPath)}"`, `createdAt="${Xml.escapeAttr(mtimeLocal)}"`, `updatedAt="${Xml.escapeAttr(mtimeLocal)}"`, `updatedBy="user"`].join(" ");
        return `<file ${attrs}>\n${body}\n</file>`;
    },

    /** Joins file blocks with a single blank line between blocks. */
    joinFileBlocks(blocks: readonly string[]): string {
        return blocks.filter((b) => b.length > 0).join("\n\n");
    },
} as const;
