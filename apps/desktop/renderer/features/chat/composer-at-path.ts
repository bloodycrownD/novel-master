/**
 * `@路径` 零件的 renderer 类型入口：值成员（detectQuery/replaceToken/formatToken/
 * tokensFromPickerSelection）已收进核心 `ChatPartsService`，经 §2.3 composer 零件
 * 端点（nm:messages/composerQuery 等）触达；此处只保留 AtPathRef 类型转出。
 */
export type { AtPathRef } from "@shared/logic/chat";
