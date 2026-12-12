/**
 * 技能索引前缀语（prompts.skillsPrefix）渲染：
 * 自定义前缀替换默认行；缺省用 DEFAULT_SKILLS_INDEX_PREFIX。
 */
import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";

import {  DEFAULT_SKILLS_INDEX_PREFIX, type AgentPromptLayout  } from "../../src/api/model/prompt/agent-prompt-layout.js";
import {  PromptBuilder  } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import type { PromptRenderContext } from "../../src/api/model/prompt/prompt-render-context.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const ENTRIES = [
    { name: "demo", displayName: "演示技能", description: "演示", domain: "project" as const },
];

const BASE_LAYOUT: AgentPromptLayout = { persist: [], dynamic: [] };

function ctxWithSkills(): PromptRenderContext {
    return { messages: [], skillsIndex: ENTRIES } as PromptRenderContext;
}

function firstUserBody(input: { readonly messages: readonly { content: { blocks: readonly { type: string; text?: string }[] } }[] }): string {
    const block = input.messages[0]!.content.blocks[0]!;
    return block.type === "text" ? (block.text ?? "") : "";
}

describe("skillsPrefix 索引前缀语", () => {
    it("缺省：索引段以默认前缀开头（含命名规范说明）", async () => {
        const input = unwrap(await promptBuilder.llmInput(BASE_LAYOUT, ctxWithSkills()));
        const body = firstUserBody(input);
        assert.ok(body.startsWith(DEFAULT_SKILLS_INDEX_PREFIX));
        // 命名规范说明随缺省前缀进索引段（§3.4，M1-41）
        assert.match(body, /小写字母、数字、连字符/);
        // 展示名（身份 name）形态：- 演示技能（demo）：演示（project）
        assert.match(body, /- 演示技能（demo）：演示（project）/);
    });

    it("自定义非空前缀替换默认行（trim 生效）", async () => {
        const layout: AgentPromptLayout = {
            ...BASE_LAYOUT,
            skillsPrefix: "  当前支持的 skill 如下：  ",
        };
        const input = unwrap(await promptBuilder.llmInput(layout, ctxWithSkills()));
        const body = firstUserBody(input);
        assert.ok(body.startsWith("当前支持的 skill 如下："));
        assert.equal(body.includes(DEFAULT_SKILLS_INDEX_PREFIX), false);
        assert.match(body, /- 演示技能（demo）：演示（project）/);
    });

    it("skillsEnabled=false 时即便有 skillsIndex 也不注入（resolve 侧已摘工具，此处验渲染兼容）", async () => {
        const layout: AgentPromptLayout = { ...BASE_LAYOUT, skillsEnabled: false };
        const input = unwrap(await promptBuilder.llmInput(layout, ctxWithSkills()));
        assert.equal(input.messages.length, 0);
    });
});
