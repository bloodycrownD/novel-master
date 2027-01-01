/**
 * Composer / 气泡 chip 文案（domain/chat 展示层）。
 *
 * 只产出 descriptor（key + params），不包含文案、不依赖 locale；由 UI 用
 * core catalog + translator（desktop/mobile `coreT`、webview `uiText`）渲染。
 *
 * @module domain/component/chat/presentation/attachment-chip
 */

import {Text} from "@/api/common/util/text.js";
import type {MessageAttachment} from "@/api/model/message/message-attachment.schema.js";
import type {MessageDescriptor} from "@/api/common/i18n/index.js";
import {CHIP_ANNOTATE_ACTION_KEY, CHIP_TEMPLATE_KEY, CHIP_BARE_KEY} from "./chip-keys.js";

/** chip descriptor（批注递归取「批注」二字，模板 `{action}:{path}` 插值；其余 `{path}` 直出）。 */
export type AttachmentChipDescriptor = MessageDescriptor<typeof CHIP_TEMPLATE_KEY> | MessageDescriptor<typeof CHIP_BARE_KEY>;

/** 批注 chip 摘要最大字符数（防 mobile chip 超长）。 */
const ANNOTATE_CHIP_MAX_CHARS = 20;

/** chip 文案口径。 */
export interface AttachmentChipLabelOptions {
    /** 附件行口径（WebView）：文件 / 目录输出 `@路径`、技能输出 `$技能名`。不传则只有批注进状态 chip。 */
    readonly attachPrefixed?: boolean;
}

/** chip 文案口径（三端单源）。 */
export const AttachmentChip = {
    /**
     * 从附件生成 chip descriptor。
     * 批注恒进状态 chip（「批注:说明」，说明为空时回落划词原文，超长截断）；
     * 文件 / 目录 / 技能只在 `attachPrefixed` 下输出引用，否则返回 null（不进状态 chip）。
     */
    fromAttachment(a: MessageAttachment, options?: AttachmentChipLabelOptions): AttachmentChipDescriptor | null {
        if (a.kind === "annotate") {
            const text = a.userAnnotation.trim() !== "" ? a.userAnnotation : a.originalText;
            return {key: CHIP_TEMPLATE_KEY, params: {action: {key: CHIP_ANNOTATE_ACTION_KEY}, path: Text.truncate(text.replace(/[\r\n]+/g, " ").trim(), ANNOTATE_CHIP_MAX_CHARS)}};
        }
        if (options?.attachPrefixed !== true) {
            return null;
        }
        if (a.kind === "skill") {
            return {key: CHIP_BARE_KEY, params: {path: `$${a.name}`}};
        }
        return {key: CHIP_BARE_KEY, params: {path: `@${a.path}`}};
    },
} as const;
