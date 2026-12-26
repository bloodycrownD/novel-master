import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../src/api/common/serialization/serialization-decode.js";
import type { ZodType } from "zod";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error（assert.throws 的抛错契约保持不变）。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    const r = SerializationDecode.decode(raw, schema);
    if (!r.ok) throw r.error;
    return r.value;
}
import {  projectAgentConfigSchema, projectAgentModeSchema  } from "../../src/internal/domain/model/chat/project-agent-config.schema.js";
import {  agentDefinitionSchema  } from "../../src/api/model/agent/agent-definition.schema.js";
// decode 走 src 直导入，抛出的 AppError 是 src 血缘；AppErrorOps.is 按 instanceof 判定，
// 这里必须同源导入（包侧导入是 dist 血缘的另一份类，is 恒 false）。
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";

function minimalDefinitionWire() {
    return {
        schemaVersion: 1 as const,
        name: "项目专属",
        prompts: { persist: {}, dynamic: {} },
    };
}

describe("projectAgentConfigSchema", () => {
    it("follow 无 definition 合法", () => {
        const config = decode({ mode: "follow" }, projectAgentConfigSchema);
        assert.equal(config.mode, "follow");
        assert.equal(config.definition, undefined);
    });

    it("follow 可保留 definition 草稿", () => {
        const config = decode({ mode: "follow", definition: minimalDefinitionWire() }, projectAgentConfigSchema);
        assert.equal(config.mode, "follow");
        assert.equal(config.definition?.name, "项目专属");
    });

    it("custom 含 definition 合法", () => {
        const config = decode({ mode: "custom", definition: minimalDefinitionWire() }, projectAgentConfigSchema);
        assert.equal(config.mode, "custom");
        assert.equal(config.definition?.name, "项目专属");
    });

    it("custom 缺 definition 拒绝", () => {
        assert.throws(() => decode({ mode: "custom" }, projectAgentConfigSchema), (e: unknown) => AppErrorOps.is(e, "CONFIG_DECODE_INVALID_SCHEMA"));
    });

    it("非法 mode 拒绝", () => {
        assert.throws(() => decode({ mode: "registry" }, projectAgentModeSchema), (e: unknown) => AppErrorOps.is(e, "CONFIG_DECODE_INVALID_SCHEMA"));
    });

    it("configToWire 不再做块名唯一性门禁（裁决 I：门禁上移消费侧，本面已下线生产零消费）", () => {
        // 裁决 I 把 RT-04 块名唯一性门禁从 schema 的 toWire 上移到消费侧：本 schema
        // 是已下线面（生产零消费），不再向上引零件层校验（agent-definition.schema.ts
        // 「不留门禁」同款）。门禁的唯一活消费点在 AgentYamlCodec.encode（component
        // 内路径），由 agent-definition.test.ts「encode 对重名 persist 块返
        // PROMPT_INVALID_LAYOUT」锁定；本点改锁 retirement 后的真实行为——重名块
        // 在本面原样透传（wire 收敛点 definitionToDocument 仍跑，但不再拒绝）。
        const base = decode(minimalDefinitionWire(), agentDefinitionSchema);
        const dup = {
            ...base,
            prompts: {
                ...base.prompts,
                persist: [
                    {
                        name: "persona",
                        type: "text" as const,
                        role: "user" as const,
                        content: "人设甲",
                    },
                    {
                        name: "persona",
                        type: "text" as const,
                        role: "user" as const,
                        content: "人设乙",
                    },
                ],
            },
        };
        const wire = projectAgentConfigSchema.toWire({
            mode: "custom",
            definition: dup,
        });
        assert.ok(wire.ok, "重名块在已下线面不再门禁（RT-04 门禁已上移 AgentYamlCodec.encode 消费点）");
    });
});
