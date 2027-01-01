/**
 * 附件 chip 的 key 常量（label.attachment 段；文案本体在 i18n catalog 双语 yaml）。
 *
 * chip 明文是嵌套 descriptor：`{ key: "label.attachment.chip", params: { action: { key }, path } }`，
 * translator 渲染时对 action 位递归取「二字/短词」，再经 `{action}:{path}` 模板插值。
 *
 * @module domain/component/chat/presentation/chip-keys
 */

import type {CoreMessageKey} from "@/api/common/i18n/keys.js";

/** chip 模板键（`{action}:{path}`）。 */
export const CHIP_TEMPLATE_KEY = "label.attachment.chip" as const;

/** 裸路径 / 引用键（`{path}` 直出）。 */
export const CHIP_BARE_KEY = "label.attachment.attach_ref" as const;

/** 批注 chip 的 action 词 key。 */
export const CHIP_ANNOTATE_ACTION_KEY = "label.attachment.action.annotate" as const satisfies CoreMessageKey;
