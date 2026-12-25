import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import { TextBlocks, type NovelMasterChatMessage } from "@novel-master/core/model/message";

import { type AgentPromptLayout, type PromptSkillIndexEntry } from "@novel-master/core/model/prompt"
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

const skillsIndex: readonly PromptSkillIndexEntry[] = [
    { name: "writer", displayName: "写作助手", description: "擅长润色文稿", domain: "project" },
    { name: "outliner", displayName: "outliner", description: "", domain: "global" },
];

const fullLayout: AgentPromptLayout = {
    system: "sys",
    workplace: "【done】",
    persistEnabled: true,
    persist: [{ name: "persona", type: "text", role: "user", content: "人设" }],
    dynamicEnabled: true,
    dynamic: [
        { name: "state", type: "text", role: "user", content: "dyn" },
    ],
};

describe("T-SK9: 技能索引段（两套遍历）", () => {
    it("位置：system 后 workplace 前（assembly segments）", async () => {
        const segments = unwrap(await promptBuilder.assemble(fullLayout, {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
            skillsIndex,
        }));
        const ids = segments.map((s) => s.id);
        const systemAt = ids.indexOf("system");
        const skillsAt = ids.indexOf("prompt-skills");
        const workplaceAt = ids.indexOf("prompt-workplace");
        assert.ok(systemAt >= 0 && skillsAt > systemAt);
        assert.ok(workplaceAt < 0 || skillsAt < workplaceAt);
        const skillsSegment = segments[skillsAt]!;
        assert.equal(skillsSegment.title, "skills");
        assert.equal(skillsSegment.role, "user");
        assert.equal(skillsSegment.source, "template");
        // 展示名（身份 name）形态：displayName ≠ name 时并置，回落时省略括注（M1-38）
        assert.match(skillsSegment.body, /- 写作助手（writer）：擅长润色文稿（project）/);
        assert.match(skillsSegment.body, /- outliner（global）/);
    });

    it("位置：workplace 合成消息之前（llm input messages）", async () => {
        const input = unwrap(await promptBuilder.llmInput(fullLayout, {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
            skillsIndex,
        }));
        assert.deepEqual(input.messages.slice(0, 4).map((m) => m.id), [
            "prompt:skills",
            "prompt:workplace",
            "prompt:workplace:done",
            "prompt:persona",
        ]);
        assert.equal(input.messages[0]!.role, "user");
    });

    it("两套遍历同源：segment body 与合成消息正文一致", async () => {
        const ctx = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
            skillsIndex,
        };
        const [segments, input] = await Promise.all([
            unwrap(await promptBuilder.assemble(fullLayout, ctx)),
            unwrap(await promptBuilder.llmInput(fullLayout, ctx)),
        ]);
        const segment = segments.find((s) => s.id === "prompt-skills")!;
        const synthetic = input.messages.find((m) => m.id === "prompt:skills")!;
        assert.equal(MessageBodyText.fromBlocks(synthetic.content.blocks), segment.body);
    });

    it("空清单 / 缺省不产生技能索引段", async () => {
        const base = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
        };
        for (const ctx of [base, { ...base, skillsIndex: [] }]) {
            const segments = unwrap(await promptBuilder.assemble(fullLayout, ctx));
            assert.ok(segments.every((s) => s.id !== "prompt-skills"));
            const input = unwrap(await promptBuilder.llmInput(fullLayout, ctx));
            assert.ok(input.messages.every((m) => m.id !== "prompt:skills"));
        }
    });

    it("zones：persistCount 计入技能索引段（1 条合成消息）", () => {
        const withoutSkills = promptBuilder.zones(fullLayout, {
            workplaceDisplay: "WT",
        });
        const withSkills = promptBuilder.zones(fullLayout, {
            workplaceDisplay: "WT",
            skillsIndex,
        });
        // fullLayout：workplace 双段(2) + persist 文本(1) = 3；技能索引 +1。
        assert.equal(withoutSkills.persistCount, 3);
        assert.equal(withSkills.persistCount, 4);
        // 空清单不计入。
        const emptySkills = promptBuilder.zones(fullLayout, {
            workplaceDisplay: "WT",
            skillsIndex: [],
        });
        assert.equal(emptySkills.persistCount, 3);
    });

    it("zones 边界与 llm input 实际 messages 对齐（persist 前缀切片）", async () => {
        const ctx = {
            workplaceDisplay: "WT",
            messages: [message("user", "hi", 1)],
            now: fixedNow,
            skillsIndex,
        };
        const input = unwrap(await promptBuilder.llmInput(fullLayout, ctx));
        const zones = promptBuilder.zones(fullLayout, {
            workplaceDisplay: "WT",
            skillsIndex,
        });
        const persistIds = input.messages
            .slice(0, zones.persistCount)
            .map((m) => m.id);
        assert.deepEqual(persistIds, [
            "prompt:skills",
            "prompt:workplace",
            "prompt:workplace:done",
            "prompt:persona",
        ]);
        assert.equal(
            input.messages[input.messages.length - 1]!.id,
            "prompt:state",
        );
    });
});
