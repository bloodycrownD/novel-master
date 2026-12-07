/**
 * 回滚确认展示件（`./domain/chat/presentation/rollback-confirm` 出口的转出薄桶）。
 *
 * api 是声明面：实现住 internal/domain/component/chat/presentation/rollback-confirm.ts。
 * 本文件整面转出（export *）：重组前该子路径直接指向实现文件本体，对外符号集合
 * 必须与重组前逐符号一致（RollbackMode / RollbackConfirmKind /
 * RollbackConfirmDescriptor / RollbackConfirmView），不收窄——尽管现网消费
 * 全走 `@novel-master/core/chat` 门面，通配出口的面也保持原样。
 *
 * @module api/model/chat/presentation/rollback-confirm
 */

export * from "../../../../internal/domain/component/chat/presentation/rollback-confirm.js";
