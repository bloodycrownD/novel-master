import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "../../src/api/common/serialization/serialization-decode.js";
import {  SerializationEncode  } from "../../src/api/common/serialization/serialization-encode.js";
import type { ZodType } from "zod";

/** decode 已改返回 Result（四期签名）：测试内统一解包——Ok 取 value，Err 抛 error。 */
function decode<T>(raw: unknown, schema: ZodType<T>): T {
    return unwrap(SerializationDecode.decode(raw, schema));
}
import {  agentDefinitionSchema  } from "../../src/internal/domain/model/agent/agent-definition.schema.js";
import { AgentPromptLayout } from "@novel-master/core/model/prompt"
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import { WorkplaceDisplayAssembler } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import {  AgentDefinitionWire  } from "../../src/internal/domain/component/agent/stored-config-validity/agent-definition-wire-validator.js";
import {  createMemorySessionKkv, mockWorkplaceService  } from "../helpers/prompt-layout-test-helpers.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const fixedNow = new Date(2026, 4, 24, 9, 0, 0);


/** Outcome 收窄：本文件用例只关心 completed 分支（中止语义在 abort-fingerprint 套件）。 */
async function assembleDisplay(...args: Parameters<typeof WorkplaceDisplayAssembler.assemble>) {
    return outcomeValue(await WorkplaceDisplayAssembler.assemble(...args));
}

describe("Workplace C0 协议", () => {
    it("T-W1: 无 workplace → false；assemble 空串；不注入双消息", async () => {
        const layout: AgentPromptLayout = {
            persist: [],
            dynamic: [],
        };
        assert.equal(AgentPromptLayout.hasWorkplace(layout), false);

        const sk = createMemorySessionKkv();
        registerInternalRow("sessionKkv", sk);
        const wt = mockWorkplaceService("WT");
        const out = await assembleDisplay(
            "s",
            {
                workplace: wt,
                workplaceRootPath: "/projects/p/sessions/s/workplace",
                vfs: { read: async () => ({ content: "x", mtimeMs: 1 }) } as never,
                layout,
            },
        );
        assert.equal(out.workplaceDisplay, "");
        assert.deepEqual(out.prefixPaths, []);

        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        assert.equal(input.messages.length, 0);
    });

    it("T-W2: workplace:true + persistEnabled:false 仍注入 user+done", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [{ name: "u", type: "text", role: "user", content: "hidden" }],
            dynamic: [],
        };
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        assert.equal(input.messages.length, 2);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
    });

    it("T-W3: 旧 type:worktree 无 workplace → strip 后 false，不注入", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "legacy",
                prompts: {
                    persist: { canon: { type: "worktree" } },
                    dynamic: {},
                },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.prompts.workplace, undefined);
        assert.deepEqual(def.prompts.persist, []);
    });

    it("T-W4: 旧块 + workplace:true → 块丢弃、开关开（域文案【done】）", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "mixed",
                prompts: {
                    workplace: true,
                    persist: {
                        canon: { type: "worktree" },
                        intro: { type: "text", role: "user", content: "hi" },
                    },
                    dynamic: {},
                },
            },
            agentDefinitionSchema,
        );
        assert.equal(def.prompts.workplace, "【done】");
        assert.equal(def.prompts.persist.length, 1);
        assert.equal(def.prompts.persist[0]?.name, "intro");
    });

    it("T-W5: LLM 运行时合成消息 id 为 prompt:workplace / prompt:workplace:done", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persist: [],
            dynamic: [],
        };
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "WT-BODY",
            messages: [],
            now: fixedNow,
        }));
        assert.deepEqual(
            input.messages.map((m) => m.id),
            ["prompt:workplace", "prompt:workplace:done"],
        );
        assert.equal(input.messages[1]!.role, "assistant");
    });

    it("T-W5b: 预览 segment id 为 prompt-workplace / prompt-workplace-done", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [],
            dynamic: [],
        };
        const segments = unwrap(await promptBuilder.assemble(layout, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        const wt = segments.find((s) => s.id === "prompt-workplace");
        const done = segments.find((s) => s.id === "prompt-workplace-done");
        assert.equal(wt?.role, "user");
        assert.equal(wt?.body, "WT");
        assert.equal(done?.role, "assistant");
        assert.equal(done?.body, "【done】");
    });

    it("T-W6: 写出 wire 为 string 且无 type:worktree", () => {
        const def = decode(
            {
                schemaVersion: 1,
                name: "writer",
                prompts: {
                    workplace: true,
                    persist: {
                        intro: { type: "text", role: "user", content: "a" },
                        canon: { type: "worktree" },
                    },
                    dynamic: {},
                },
            },
            agentDefinitionSchema,
        );
        // encode 已改返回 Result（五期签名）：unwrap 解包后取 wire。
        const wire = unwrap(SerializationEncode.encode(def, agentDefinitionSchema)) as {
            prompts: {
                persist: Record<string, { type: string }>;
                workplace?: boolean | string;
            };
        };
        assert.equal(wire.prompts.workplace, "【done】");
        assert.equal(Object.keys(wire.prompts.persist).length, 1);
        assert.ok(
            Object.values(wire.prompts.persist).every((b) => b.type === "text"),
        );
    });

    it("T-W9: AgentDefinitionWire.resolveFromStorage 域形态 strip worktree", async () => {
        const stored = {
            name: "domain",
            prompts: {
                persist: [{ name: "canon", type: "worktree" as const, role: "user" as const }],
                dynamic: [],
            },
        };
        const health = AgentDefinitionWire.resolveFromStorage(stored);
        assert.equal(health.status, "valid");
        if (health.status !== "valid") {
            return;
        }
        assert.equal(health.value.prompts.workplace, undefined);
        assert.deepEqual(health.value.prompts.persist, []);

        const input = unwrap(await promptBuilder.llmInput(health.value.prompts, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        assert.equal(input.messages.length, 0);

        const segments = unwrap(await promptBuilder.assemble(health.value.prompts, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        assert.ok(segments.every((s) => !s.id.startsWith("prompt-workplace")));
    });
});
