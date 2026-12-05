package com.novelmaster.tokenizer

/**
 * Asset paths under `assets/tokenizers/`。
 *
 * 与 node 驱动 `src/logic/tokenizer-asset-paths.ts` 的**已知分叉**：node 驱动有
 * `@agnai/sentencepiece-js`（WASM），gemma 在那端指 `.model`；本端没有
 * SentencePiece native，gemma 走转换后的 `tokenizer.json`（脚本见
 * packages/tokenizer-driver-rn/scripts/convert-sp-to-hf.py），复用已有的
 * libdjl_tokenizer.so。tiktoken 两表（cl100k/o200k）为本目录独有。
 */
internal data class AssetPathSpec(
  val primary: String,
  val fallback: String? = null,
  val kind: String,
)

internal object TokenizerAssetPaths {
  fun forFamily(family: String): AssetPathSpec? {
    return when (family) {
      "claude" -> AssetPathSpec("claude.json", kind = "json")
      // gemma 是裸编码家族（口径见 TokenizerEngine.isBareCaliber），资产为
      // SP 转 HF 的 tokenizer.json。
      "gemma" -> AssetPathSpec("gemma.json", kind = "json")
      "qwen2" -> AssetPathSpec("web/qwen2.json", kind = "json")
      "deepseek" -> AssetPathSpec("web/deepseek.json", kind = "json")
      "glm" -> AssetPathSpec("web/glm.json", kind = "json")
      else -> null
    }
  }

  /**
   * gpt 家族（family == "tiktoken"）按**编码名**选词表（token-count-perf-r2）。
   * 编码名由 JS 侧 `resolveRnEncodingName` 解析后经 `vendorModelId` 槽下发；
   * 两表均为 HF tokenizer.json 转换版（来源 manifest 见 assets/tokenizers/README.md），
   * 无 post_processor / normalizer——直编码不注入特殊 token，与 tiktoken 裸
   * encode 行为对齐。未知编码名返回 null（Engine 抛异常 → JS 回退 js-tiktoken）。
   */
  fun forTiktokenEncoding(encodingName: String): AssetPathSpec? {
    return when (encodingName) {
      "cl100k_base" -> AssetPathSpec("cl100k.json", kind = "json")
      "o200k_base" -> AssetPathSpec("o200k.json", kind = "json")
      else -> null
    }
  }
}
