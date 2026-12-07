/**
 * chip 键常量（`./domain/chat/presentation/chip-keys` 出口的转出薄桶）。
 *
 * api 是声明面：实现住 internal/domain/component/chat/presentation/chip-keys.ts。
 * 本文件整面转出（export *）：重组前该子路径直接指向实现文件本体，对外符号集合
 * 必须与重组前逐符号一致（CHIP_TEMPLATE_KEY / CHIP_BARE_KEY / CHIP_ACTION_KEYS），
 * 不收窄。
 *
 * @module api/model/chat/presentation/chip-keys
 */

export * from "../../../../internal/domain/component/chat/presentation/chip-keys.js";
