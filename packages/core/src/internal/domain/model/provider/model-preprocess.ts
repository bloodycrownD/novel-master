/**
 * Saved model settings wire 预处理：旧 thinking 形态迁移、已移除键剥离。
 *
 * @module domain/model/provider/model-preprocess
 */

import type { ThinkingLevel } from "@/api/model/provider/model-settings.js";

export const ModelPreprocess = {
    /** dev-only：将未发布的 `thinking.enabled` 形态映射为 `thinkingLevel`。 */
    migrateLegacyThinkingShape(raw: unknown): unknown {
        if (typeof raw !== "object" || raw == null) {
            return raw;
        }
        const generation = raw as Record<string, unknown>;
        if ("thinkingLevel" in generation) {
            return raw;
        }
        const thinking = generation.thinking;
        if (typeof thinking !== "object" || thinking == null || !("enabled" in thinking)) {
            return raw;
        }
        const { thinking: _removed, ...rest } = generation;
        const thinkingLevel: ThinkingLevel = (thinking as { enabled: boolean }).enabled ? "medium" : "off";
        return { ...rest, thinkingLevel };
    },

    /** 存量兼容：剥离已删除的 `tokenCounterMode` 键（v1 文档在顶层、v2 在 internal 内），带旧键的旧设置仍能读出来。 */
    stripLegacyTokenCounterMode(raw: unknown): unknown {
        if (typeof raw !== "object" || raw == null) {
            return raw;
        }
        const doc = { ...(raw as Record<string, unknown>) };
        delete doc.tokenCounterMode;
        if (typeof doc.internal === "object" && doc.internal != null) {
            const internal = { ...(doc.internal as Record<string, unknown>) };
            delete internal.tokenCounterMode;
            doc.internal = internal;
        }
        return doc;
    },
} as const;
