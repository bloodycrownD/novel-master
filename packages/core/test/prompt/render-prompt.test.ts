import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import { TextBlocks, type NovelMasterChatMessage } from "@novel-master/core/model/message";

import { type AgentPromptLayout } from "@novel-master/core/model/prompt"
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import { MessageBodyText } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const fixedNow = new Date(2026, 4, 24, 9, 0, 0);

function message(role: string, content: string, seq: number): NovelMasterChatMessage {
    return {
        id: `m${seq}`,
        sessionId: "s1",
        seq,
        role,
        content: new TextBlocks(content),
        provider: null,
        raw: null,
        createdAtMs: seq,
        hidden: false,
    };
}

const sampleLayout: AgentPromptLayout = {
    system: "ctx",
    persistEnabled: true,
    persist: [{ name: "u", type: "text", role: "user", content: "ask" }],
    dynamic: [],
};

describe("buildPromptLlmInputFromLayout", () => {
    it("extracts system field, persist synthetic messages, and chat", async () => {
        const messages = [message("user", "{{literal}}", 1)];
        const input = unwrap(await promptBuilder.llmInput(sampleLayout, {
            workplaceDisplay: "WT",
            messages,
            now: fixedNow,
        }));
        assert.equal(input.system, "ctx");
        assert.equal(input.messages.length, 2);
        assert.equal(input.messages[0]!.id, "prompt:u");
        assert.equal(input.messages[1]!.id, "m1");
        assert.equal(MessageBodyText.fromBlocks(input.messages[0]!.content.blocks), "ask");
    });

    it("T-WT4: worktree 块注入 user 树 + assistant done 双消息", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: true,
            persist: [
                { name: "tail", type: "text", role: "assistant", content: "ok" },
            ],
            dynamic: [],
        };
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
        }));
        assert.equal(input.messages.length, 4);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.equal(input.messages[0]!.role, "user");
        assert.equal(MessageBodyText.fromBlocks(input.messages[0]!.content.blocks), "WT");
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
        assert.equal(input.messages[1]!.role, "assistant");
        assert.equal(MessageBodyText.fromBlocks(input.messages[1]!.content.blocks), "【done】");
    });

    it("T-WT5: 无 worktree 块时不注入双消息", async () => {
        const layout: AgentPromptLayout = {
            persistEnabled: true,
            persist: [{ name: "u", type: "text", role: "assistant", content: "ask" }],
            dynamic: [],
        };
        const input = unwrap(await promptBuilder.llmInput(layout, {
            workplaceDisplay: "WT",
            messages: [],
            now: fixedNow,
        }));
        assert.equal(input.messages.length, 1);
        assert.equal(input.messages[0]!.id, "prompt:u");
        assert.ok(input.messages.every((m) => !m.id.includes("worktree")));
    });
});

describe("buildPromptAssemblyFromLayout worktree", () => {
    it("T-WT4b: 预览含 prompt-worktree 双段且 persistEnabled=false 仍注入", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [],
            dynamic: [],
        };
        const ctx = { workplaceDisplay: "WT", messages: [], now: fixedNow };
        const segments = unwrap(await promptBuilder.assemble(layout, ctx));
        const wt = segments.find((s) => s.id === "prompt-workplace");
        const done = segments.find((s) => s.id === "prompt-workplace-done");
        assert.equal(wt?.role, "user");
        assert.equal(wt?.body, "WT");
        assert.equal(done?.role, "assistant");
        assert.equal(done?.body, "【done】");
        assert.ok(segments.every((s) => !s.id.startsWith("persist-")));
    });

    it("T-WT8: 全 layout 顺序 worktree 对 → persist 文本 → chat → dynamic", async () => {
        const layout: AgentPromptLayout = {
            system: "sys",
            workplace: "【done】",
            persistEnabled: true,
            dynamicEnabled: true,
            persist: [
                { name: "persona", type: "text", role: "user", content: "人设" },
                { name: "tail", type: "text", role: "assistant", content: "ok" },
            ],
            dynamic: [
                {
                    name: "state",
                    type: "text",
                    role: "user",
                    content: "dyn",
                },
            ],
        };
        const messages = [message("user", "hi", 1)];
        const ctx = { workplaceDisplay: "WT", messages, now: fixedNow };
        const input = unwrap(await promptBuilder.llmInput(layout, ctx, {
            agentStepIndex: 0,
        }));
        assert.deepEqual(
            input.messages.map((m) => m.id),
            [
                "prompt:workplace",
                "prompt:workplace:done",
                "prompt:persona",
                "prompt:tail",
                "m1",
                "prompt:state",
            ]
        );
        const segments = unwrap(await promptBuilder.assemble(layout, ctx, {
            agentStepIndex: 0,
        }));
        const templateIds = segments
            .filter((s) => s.source === "template")
            .map((s) => s.id);
        assert.deepEqual(templateIds, [
            "prompt-workplace",
            "prompt-workplace-done",
            "persist-persona",
            "persist-tail",
            "dynamic-state",
        ]);
    });
});

describe("buildPromptPreviewSegmentsFromLayout", () => {
    it("segments join to the same text as formatPromptLlmInputForCliFromLayout", async () => {
        const messages = [message("user", "{{literal}}", 1)];
        const ctx = { workplaceDisplay: "WT", messages, now: fixedNow };
        const segments = unwrap(await promptBuilder.previewSegments(
            sampleLayout,
            ctx
        ));
        const joined = segments
            .map((s) => {
                const trimmed = s.body.replace(/\r\n/g, "\n");
                if (trimmed === "") {
                    return `${s.role}: `;
                }
                const lines = trimmed.split("\n");
                if (lines.length === 1) {
                    return `${s.role}: ${lines[0]}`;
                }
                return `${s.role}: ${lines[0]}\n${lines.slice(1).join("\n")}`;
            })
            .join("\n");
        assert.equal(
            joined,
            unwrap(await promptBuilder.cliText(sampleLayout, ctx))
        );
    });
});

describe("formatPromptLlmInputForCliFromLayout", () => {
    it("renders system + persist + chat in order", async () => {
        const messages = [message("user", "{{literal}}", 1)];
        const out = unwrap(await promptBuilder.cliText(sampleLayout, {
            workplaceDisplay: "WT",
            messages,
            now: fixedNow,
        }));
        assert.equal(out, "system: ctx\nuser: ask\nuser: {{literal}}");
    });
});

describe("includeThinkingBlocks 预览（T-PV1）", () => {
    const thinkingMessage: NovelMasterChatMessage = {
        ...message("assistant", "", 1),
        content: {
            blocks: [
                { type: "thinking", text: "让我想想" },
                { type: "redacted_thinking", data: "opaque" },
                { type: "text", text: "回答" },
            ],
        },
    };

    it("includeThinkingBlocks true 时产出 role:thinking 段，redacted 用占位，块序保持在消息内位置", async () => {
        const segments = unwrap(await promptBuilder.previewSegments(
            sampleLayout,
            { workplaceDisplay: "", messages: [thinkingMessage], now: fixedNow },
            { includeThinkingBlocks: true },
        ));
        const roles = segments.map((s) => s.role);
        assert.deepEqual(
            roles.filter((r) => r === "thinking"),
            ["thinking", "thinking"],
        );
        const thinkingBodies = segments
            .filter((s) => s.role === "thinking")
            .map((s) => s.body);
        assert.deepEqual(thinkingBodies, ["让我想想", "[redacted thinking]"]);
        // thinking 段位于 text 段之前（块序保持）
        assert.ok(roles.indexOf("thinking") < roles.indexOf("assistant"));
    });

    it("默认 false 时无 thinking 段（CLI 文本与 token 计数 parity 不变）", async () => {
        const segments = unwrap(await promptBuilder.previewSegments(
            sampleLayout,
            { workplaceDisplay: "", messages: [thinkingMessage], now: fixedNow },
        ));
        assert.equal(segments.filter((s) => s.role === "thinking").length, 0);
        assert.ok(segments.some((s) => s.body === "回答"));
    });
});

describe("buildPromptAssemblyFromLayout", () => {
    it("includes system segment first", async () => {
        const segments = unwrap(await promptBuilder.assemble(sampleLayout, {
            workplaceDisplay: "",
            messages: [],
        }));
        assert.equal(segments[0]!.source, "system");
    });

    it("UA 两段按两条普通 message 展示（不合并摘要）", async () => {
        const actionXml = '<action name="delete">\n{"path":"/test.md"}\n</action>';
        const wrapped = `<system-message>\n${actionXml}\n</system-message>`;
        const messages: NovelMasterChatMessage[] = [
            {
                id: "u1",
                sessionId: "s1",
                seq: 10,
                role: "user",
                content: new TextBlocks(wrapped),
                provider: null,
                raw: { metadata: { kind: "user_vfs_action" } },
                createdAtMs: 10,
                hidden: false,
            },
            {
                id: "a1",
                sessionId: "s1",
                seq: 11,
                role: "assistant",
                content: new TextBlocks("收到通知"),
                provider: null,
                raw: { metadata: { kind: "user_vfs_ack" } },
                createdAtMs: 11,
                hidden: false,
            },
        ];
        const layout: AgentPromptLayout = {
            persistEnabled: false,
            persist: [],
            dynamic: [],
        };
        const segments = unwrap(await promptBuilder.assemble(layout, {
            workplaceDisplay: "",
            messages,
        }));
        const chat = segments.filter((s) => s.source === "message");
        assert.equal(chat.length, 2);
        assert.match(chat[0]!.body, /<action\b/);

        assert.equal(chat[1]!.body, "收到通知");
        assert.ok(chat.every((s) => !s.body.includes("【用户 VFS 操作】")));
    });
});

describe("persistEnabled / dynamicEnabled 开关", () => {
    it("persistEnabled=false 跳过 persist 区", async () => {
        const layout: AgentPromptLayout = {
            persistEnabled: false,
            persist: [{ name: "u", type: "text", role: "user", content: "ask" }],
            dynamic: [],
        };
        const ctx = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
        };
        const input = unwrap(await promptBuilder.llmInput(layout, ctx));
        assert.equal(input.messages.length, 1);
        assert.equal(input.messages[0]!.id, "m1");

        const segments = unwrap(await promptBuilder.assemble(layout, ctx));
        assert.ok(segments.every((s) => !s.id.startsWith("persist-")));
    });

    it("dynamicEnabled=false 跳过 dynamic 区", async () => {
        const layout: AgentPromptLayout = {
            dynamicEnabled: false,
            persist: [],
            dynamic: [
                {
                    name: "kick",
                    type: "text",
                    role: "user",
                    content: "go",
                },
            ],
        };
        const input = unwrap(await promptBuilder.llmInput(
            layout,
            {
                workplaceDisplay: "",
                messages: [],
                now: fixedNow,
            },
            { agentStepIndex: 0 }
        ));
        assert.equal(input.messages.length, 0);

        const segments = unwrap(await promptBuilder.assemble(
            layout,
            {
                workplaceDisplay: "",
                messages: [],
            },
            { agentStepIndex: 0 }
        ));
        assert.ok(segments.every((s) => !s.id.startsWith("dynamic-")));
    });

    it("T-WT6: persistEnabled=false + worktree 仅双消息无 persist 文本", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [
                { name: "u", type: "text", role: "user", content: "ask" },
            ],
            dynamic: [],
        };
        const ctx = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
        };
        const input = unwrap(await promptBuilder.llmInput(layout, ctx));
        assert.equal(input.messages.length, 3);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
        assert.equal(input.messages[2]!.id, "m1");
        assert.ok(input.messages.every((m) => !m.id.startsWith("prompt:u")));

        const segments = unwrap(await promptBuilder.assemble(layout, ctx));
        assert.ok(segments.some((s) => s.id === "prompt-workplace"));
        assert.ok(segments.every((s) => !s.id.startsWith("persist-")));
    });

    it("workplaceDisplay 空时不注入 worktree 双段（避免 OpenAI 缺 content）", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [],
            dynamic: [],
        };
        const ctx = {
            workplaceDisplay: "",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
        };
        const input = unwrap(await promptBuilder.llmInput(layout, ctx));
        assert.equal(input.messages.length, 1);
        assert.equal(input.messages[0]!.id, "m1");
        const zones = promptBuilder.zones(layout, {
            workplaceDisplay: "",
        });
        assert.equal(zones.persistCount, 0);
    });

    it("T-WT7: wire role assistant on canon 仍注入 user+done", async () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: false,
            persist: [],
            dynamic: [],
        };
        const ctx = { workplaceDisplay: "WT", messages: [], now: fixedNow };
        const input = unwrap(await promptBuilder.llmInput(layout, ctx));
        assert.equal(input.messages[0]!.role, "user");
        assert.equal(input.messages[1]!.role, "assistant");
        assert.equal(MessageBodyText.fromBlocks(input.messages[1]!.content.blocks), "【done】");

        const segments = unwrap(await promptBuilder.assemble(layout, ctx));
        const wt = segments.find((s) => s.id === "prompt-workplace");
        const done = segments.find((s) => s.id === "prompt-workplace-done");
        assert.equal(wt?.role, "user");
        assert.equal(done?.role, "assistant");
    });
});

describe("computeLlmExportZonesFromLayout", () => {
    it("T-WT9: persistCount 含 worktree 双消息", () => {
        const layout: AgentPromptLayout = {
            workplace: "【done】",
            persistEnabled: true,
            persist: [
                { name: "p1", type: "text", role: "user", content: "a" },
                { name: "p2", type: "text", role: "assistant", content: "b" },
            ],
            dynamic: [],
        };
        const zones = promptBuilder.zones(layout);
        assert.equal(zones.persistCount, 4);
    });
});
