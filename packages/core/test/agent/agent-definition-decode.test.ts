import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import { AgentDefinitionWire } from "../../src/api/model/agent/agent-definition-wire.js";
import { AgentYamlCodec } from "../../src/api/model/agent/agent-yaml-codec.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";

const BASE = { schemaVersion: 1, name: "demo", prompts: {} } as const;

/** 解码失败的错误信息；成功时让测试直接红掉。 */
function failureOf(raw: unknown): { code: string; detail: unknown } {
    const decoded = agentDefinitionSchema.decode(raw);
    assert.equal(decoded.ok, false, `expected decode failure, got ${JSON.stringify(decoded.ok ? decoded.value : null)}`);
    assert.ok(!decoded.ok);
    return { key: decoded.error.key, message: decoded.error.message };
}

/** 解码成功的产物；失败时把错误信息带进断言。 */
function decodedOf(raw: unknown): AgentDefinition {
    const decoded = agentDefinitionSchema.decode(raw);
    assert.equal(decoded.ok, true, `expected decode success, got ${JSON.stringify(decoded.ok ? null : { code: decoded.error.code, detail: decoded.error.detail })}`);
    assert.ok(decoded.ok);
    return decoded.value;
}

describe("agent definition wire format (hand-written decoder)", () => {
    it("ignores retired and unknown keys instead of rejecting them", () => {
        const def = decodedOf({
            ...BASE,
            prompts: { persistEnabled: true, dynamicEnabled: false, skillsEnabled: true, skillsPrefix: "可用技能：" },
            runtime: { maxSteps: 20, doomLoopThreshold: 3, doomLoopCrossRoundWindow: 4 },
            foo: 1,
        });
        assert.deepEqual(def, { name: "demo", prompts: { persist: [], dynamic: [] }, runtime: { maxSteps: 20 } });
    });

    it("reads the legacy stored general agent (string workplace, old switches) as workplace on", () => {
        const def = decodedOf({ ...BASE, prompts: { workplace: "i have seen workplace", skillsEnabled: true } });
        assert.deepEqual(def.prompts, { workplace: true, persist: [], dynamic: [] });
        assert.equal(decodedOf({ ...BASE, prompts: { workplace: "" } }).prompts.workplace, undefined);
        assert.equal(decodedOf({ ...BASE, prompts: { workplace: false } }).prompts.workplace, undefined);
    });

    it("drops retired keys inside text blocks and keeps the block", () => {
        const def = decodedOf({ ...BASE, prompts: { persist: { greet: { type: "text", role: "user", content: "hi", lifecycle: "always" } } } });
        assert.deepEqual(def.prompts.persist, [{ name: "greet", type: "text", role: "user", content: "hi" }]);
    });

    it("rejects broken structures with the offending path in the detail", () => {
        const cases: ReadonlyArray<readonly [unknown, string]> = [
            ["nope", "expected object"],
            [{ ...BASE, schemaVersion: 2 }, "schemaVersion: expected 1"],
            [{ ...BASE, name: "" }, "name: expected non-empty string"],
            [{ ...BASE, mode: "sidekick" }, 'mode: expected "primary" | "subagent" | "all"'],
            [{ ...BASE, model: "not-a-uuid" }, "model: expected UUID"],
            [{ ...BASE, prompts: [] }, "prompts: expected object"],
            [{ ...BASE, prompts: { persist: "x" } }, "prompts.persist: expected object"],
            [{ ...BASE, prompts: { persist: { greet: { type: "text", role: "narrator", content: "hi" } } } }, "prompts.persist.greet.role: expected \"user\" | \"assistant\""],
            [{ ...BASE, prompts: { dynamic: { d: { type: "text", role: "user", content: 3 } } } }, "prompts.dynamic.d.content: expected string"],
            [{ ...BASE, prompts: { customAttach: "   " } }, "prompts.customAttach: expected non-blank string"],
            [{ ...BASE, prompts: { workplace: 1 } }, "prompts.workplace: expected boolean"],
            [{ ...BASE, runtime: { maxSteps: 0 } }, "runtime.maxSteps: expected positive integer"],
            [{ ...BASE, runtime: "fast" }, "runtime: expected object"],
            [{ ...BASE, tools: { allow: ["skill", ""] } }, "tools.allow: expected array of non-empty strings"],
        ];
        for (const [raw, expectedDetail] of cases) {
            const failure = failureOf(raw);
            assert.equal(failure.key, "CONFIG_DECODE_INVALID_SCHEMA", JSON.stringify(raw));
            assert.equal(failure.message, expectedDetail, JSON.stringify(raw));
        }
    });

    it("keeps the migration hints for retired formats", () => {
        assert.equal(failureOf({ ...BASE, preferredModelId: "m" }).message, "preferredModelId is removed; use optional model: <savedModelId UUID>");
        assert.equal(failureOf({ ...BASE, model: { id: "m" } }).message, "legacy nested model block is not supported");
        assert.equal(failureOf({ ...BASE, prompts: { blocks: {} } }).message, "prompts.blocks is removed; use prompts.system / persist / dynamic");
        assert.equal(AgentDefinitionWire.assess({ ...BASE, preferredModelId: "m" }).code, "removed_feature");
        assert.equal(AgentDefinitionWire.assess({ ...BASE, name: "" }).code, "broken_wire");
        assert.equal(AgentDefinitionWire.assess({ ...BASE, prompts: { workplace: "i have seen workplace" } }).status, "valid");
    });

    it("round-trips a full definition through wire and YAML", () => {
        const full: AgentDefinition = {
            name: "writer",
            description: "writes",
            mode: "subagent",
            prompts: {
                system: "You write.",
                workplace: true,
                customAttach: "附言",
                persist: [{ name: "greet", type: "text", role: "user", content: "请准备开始。" }, { name: "ready", type: "text", role: "assistant", content: "准备完毕。" }],
                dynamic: [{ name: "ack", type: "text", role: "assistant", content: "好。" }, { name: "step", type: "text", role: "user", content: "继续。" }],
            },
            model: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
            runtime: { maxSteps: 40 },
            tools: { allow: ["skill"], deny: ["vfs"] },
        };
        const wire = agentDefinitionSchema.toWire(full);
        assert.ok(wire.ok);
        const again = agentDefinitionSchema.decode(wire.value);
        assert.ok(again.ok);
        assert.deepEqual(again.value, full);
        const yaml = AgentYamlCodec.encode(full);
        assert.ok(yaml.ok);
        const fromYaml = AgentYamlCodec.decode(yaml.value);
        assert.ok(fromYaml.ok);
        assert.deepEqual(fromYaml.value, full);
        // 编码只写认识的键：旧字段不会再被写回文件。
        assert.equal(/persistEnabled|skillsEnabled|skillsPrefix|doomLoop/.test(yaml.ok ? yaml.value : ""), false);
    });

    it("reads a YAML document carrying retired keys", () => {
        const decoded = AgentYamlCodec.decode(["schemaVersion: 1", "name: demo", "prompts:", "  persistEnabled: true", "  workplace: true", "runtime:", "  maxSteps: 5", "  doomLoopThreshold: 3"].join("\n"));
        assert.ok(decoded.ok);
        assert.deepEqual(decoded.value, { name: "demo", prompts: { workplace: true, persist: [], dynamic: [] }, runtime: { maxSteps: 5 } });
    });
});
