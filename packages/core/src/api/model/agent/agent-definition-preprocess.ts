/**
 * Agent definition wire 预处理：旧字段剥离。
 *
 * @module api/model/agent/agent-definition-preprocess
 */

export const AgentDefinitionPreprocess = {
    /** 文本块 wire 值：剥 lifecycle 键（常驻开关下线后一律 once 语义）。 */
    stripLifecycleFromTextBlock(raw: unknown): unknown {
        // nm-style: keep-branch — 预处理防御：非对象入参原样返回，主体保持平铺。
        if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
            return raw;
        }
        const record = raw as Record<string, unknown>;
        // nm-style: keep-branch — 无 legacy lifecycle 键原样返回，主体保持平铺。
        if (!("lifecycle" in record)) {
            return raw;
        }
        const rest = { ...record };
        delete rest.lifecycle;
        return rest;
    },
} as const;
