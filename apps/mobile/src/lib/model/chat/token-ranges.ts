import type {ComposerDraftTokenRange} from '@novel-master/core/model/chat';

/**
 * token 完整区间（含触发符；end 为开区间下标）。
 *
 * 复用 core 草稿 schema 导出的 `ComposerDraftTokenRange`（D1）：持久化层与 UI
 * 层共用同一结构类型，避免 storage → UI 组件目录的反向依赖。形状同构
 * `{ start, end }`，`end` 为开区间。
 */
export type TokenRange = ComposerDraftTokenRange;
