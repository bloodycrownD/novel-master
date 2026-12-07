/**
 * 附件 chip 展示件（`./domain/chat/presentation/attachment-chip` 出口的转出薄桶）。
 *
 * api 是声明面：实现住 internal/domain/component/chat/presentation/attachment-chip.ts。
 * 本文件整面转出（export *）：重组前该子路径直接指向实现文件本体，对外符号集合
 * 必须与重组前逐符号一致（AttachmentChip / AttachmentChipDescriptor /
 * StatusChipLabelOptions），不收窄。
 *
 * @module api/model/chat/presentation/attachment-chip
 */

export * from "../../../../internal/domain/component/chat/presentation/attachment-chip.js";
