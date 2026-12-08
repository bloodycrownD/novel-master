/**
 * node 侧的 tokenizer 资产路径表（相对 `assets/tokenizers/`）。
 *
 * 本表只描述 node/desktop/CLI 平台的资产布局；Android 侧有自己的
 * `TokenizerAssetPaths.kt`，两者有意不同——Node 有 SentencePiece WASM 能跑
 * `.model`（现仅 gemma），Android 走 HF tokenizer.json。
 *
 * Tokenizer asset path table — node-platform relative paths per family.
 *
 * @module tokenizer-driver-node/logic/tokenizer-asset-paths
 */

import type { TokenizerFamily } from "@novel-master/core/driver/nmtp";

/** Relative asset paths per tokenizer family (ST parity). */
export namespace TokenizerAssetPaths {
    export function forFamily(family: TokenizerFamily): {
        readonly primary: string;
        readonly fallback?: string;
        readonly kind: "json" | "model";
    } | null {
        switch (family) {
            case "claude":
                return { primary: "claude.json", kind: "json" };
            case "gemma":
                return { primary: "gemma.model", kind: "model" };
            case "qwen2":
                return { primary: "web/qwen2.json", kind: "json" };
            case "deepseek":
                return { primary: "web/deepseek.json", kind: "json" };
            case "glm":
                return { primary: "web/glm.json", kind: "json" };
            default:
                return null;
        }
    }
}
