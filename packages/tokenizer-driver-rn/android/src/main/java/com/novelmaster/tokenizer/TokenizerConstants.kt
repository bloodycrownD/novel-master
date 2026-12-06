package com.novelmaster.tokenizer

/**
 * Kotlin tokenizer constants kept in sync with core TypeScript.
 *
 * Source of truth: `packages/core/src/domain/component/tokenizer/heuristic-token-counter.ts`
 * (`CHARACTERS_PER_TOKEN_RATIO`). Kotlin cannot import JS; update both when the ratio changes.
 */
object TokenizerConstants {
  /**
   * SillyTavern heuristic fallback — must match core `CHARACTERS_PER_TOKEN_RATIO`.
   *
   * 仅对拍用：Kotlin 引擎缺资产即 reject（不折算 heuristic），本常量不参与任何
   * 生产路径；保留是为了与 core 侧 3.35 口径互指对照（两处同步改）。
   */
  const val CHARACTERS_PER_TOKEN_RATIO = 3.35
}
