/**
 * 文案公开入口（`@novel-master/core/i18n`）：翻译器工厂、核心文案键与目录、
 * 错误文案。chat / settings 两份生成目录走各自子路径，见同目录的
 * i18n-catalog-chat.ts（`/i18n/catalog/chat`）与
 * i18n-catalog-settings.ts（`/i18n/catalog/settings`）。
 *
 * 只放行 apps / 兄弟包实际具名引用的符号；`CORE_MESSAGE_KEY_PATTERN` /
 * `ERROR_KEY_DOMAINS` / `UI_KEY_DOMAINS` / `LocalizedMessage` 与其余
 * `Message*` 类型零外部引用，收敛回 internal/i18n（文案键校验是 core
 * 内部生成链路的事）。
 *
 * @module api/common/i18n
 */

export { createTranslator, type MessageLike } from "../../internal/i18n/index.js";
export { CORE_MESSAGE_KEYS, LABEL_KEY_DOMAINS } from "../../internal/i18n/index.js";
export { CORE_CATALOGS } from "../../internal/i18n/index.js";
export { ErrorMessage } from "../../internal/i18n/index.js";
