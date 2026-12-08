/**
 * Agent definition wire 预处理：旧字段剥离。
 *
 * @module domain/model/agent/agent-definition-preprocess
 */

export const AgentDefinitionPreprocess = {
    /** 文本块 wire 值：剥 lifecycle 键（常驻开关下线后一律 once 语义）。 */
    stripLifecycleFromTextBlock(raw: unknown): unknown {
        if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
            return raw;
        }
        const record = raw as Record<string, unknown>;
        if (!("lifecycle" in record)) {
            return raw;
        }
        const rest = { ...record };
        delete rest.lifecycle;
        return rest;
    },
} as const;
