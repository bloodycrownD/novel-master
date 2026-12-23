/**
 * 回滚确认 descriptor 公共类型（公开类型层）。
 *
 * `RollbackConfirmView.descriptor` 构造本体在
 * `internal/domain/component/message/rollback-confirm`（零件层，经 ChatPartsService
 * 成员暴露）；本文件只承载 descriptor 形状类型。
 *
 * @module api/model/message/rollback-confirm
 */

import type { ChatMessageDescriptor } from "@/api/model/chat/keys.js";

/** 确认文案种类。 */
export type RollbackConfirmKind = "primary" | "degraded" | "backfill";

type RollbackConfirmKey =
    | "chat.rollback.confirm.primary.undo_send"
    | "chat.rollback.confirm.primary.rewind"
    | "chat.rollback.confirm.degraded.undo_send"
    | "chat.rollback.confirm.degraded.rewind"
    | "chat.rollback.confirm.backfill";

/** 回滚确认文案 descriptor（key + params，宿主 translator 渲染）。 */
export type RollbackConfirmDescriptor = ChatMessageDescriptor & { readonly key: RollbackConfirmKey };
