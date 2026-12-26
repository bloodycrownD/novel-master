import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AgentDefinitionWire  } from "../../src/api/model/agent/agent-definition-wire.js";

/**
 * 存储配置健康判定的现行面：AgentDefinitionWire 的 assess / resolveFromStorage
 * （组件已从 component/agent/stored-config-validity 迁到 api/model/agent）。
 * 旧 DefaultAgentDefinition.build、STORED_CONFIG_LABELS / AGENT_LIST_LABELS
 * 文案常量与 FileAgentDefinitionRepository.getRawWireAt 集成已随各自子系统
 * 整体退役（src 无对应物），对应用例删除。
 */

describe("AgentDefinitionWire.assess", () => {
    it("T-A1: prompts.blocks agent wire → invalid(removed_feature)", () => {
        const wire = {
            schemaVersion: 1,
            name: "legacy",
            prompts: { blocks: {} },
        };
        const health = AgentDefinitionWire.assess(wire);
        assert.equal(health.status, "invalid");
        if (health.status === "invalid") {
            assert.equal(health.code, "removed_feature");
            assert.match(health.message, /prompts\.blocks/);
        }
    });

    it("T-A2: 合法 agent v1 → valid", () => {
        const wire = {
            schemaVersion: 1,
            name: "writer",
            prompts: {
                system: "hi",
                persist: {},
                dynamic: {},
            },
            runtime: { maxSteps: 5 },
        };
        const health = AgentDefinitionWire.assess(wire);
        assert.equal(health.status, "valid");
        if (health.status === "valid") {
            assert.equal(health.value.name, "writer");
            assert.equal(health.value.runtime?.maxSteps, 5);
        }
    });
});

describe("AgentDefinitionWire.resolveFromStorage", () => {
    it("已解析领域对象（persist 为数组）→ valid", () => {
        const wire = {
            schemaVersion: 1,
            name: "writer",
            prompts: { persist: {}, dynamic: {} },
        };
        const parsed = AgentDefinitionWire.assess(wire);
        assert.equal(parsed.status, "valid");
        if (parsed.status !== "valid") {
            return;
        }
        const health = AgentDefinitionWire.resolveFromStorage(parsed.value);
        assert.equal(health.status, "valid");
        if (health.status === "valid") {
            assert.equal(health.value.name, "writer");
        }
    });

    it("wire 文档仍走 assess", () => {
        const wire = {
            schemaVersion: 1,
            name: "writer",
            prompts: { persist: {}, dynamic: {} },
        };
        const health = AgentDefinitionWire.resolveFromStorage(wire);
        assert.equal(health.status, "valid");
    });
});