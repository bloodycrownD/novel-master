import assert from "node:assert/strict";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import {  describe, it  } from "node:test";
import { type NovelMasterChatMessage } from "@novel-master/core/model/message";
import { Result } from "../../../src/api/common/errors/result.js";

import { PromptBuilder } from "../../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行 promptBuilder，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");
import {  OrphanToolResults  } from "../../../src/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js";
const orphanToolResults: OrphanToolResults = getInternalRow("orphanToolResults");

describe("buildPromptLlmInputFromLayout tool pairing", () => {
    it("T6: synthetic template messages do not break tool_result pairing", async () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "m1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: {
                    blocks: [
                        {
                            type: "tool_use",
                            id: "call_1",
                            name: "read",
                            input: { path: "/a" },
                        },
                    ],
                },
                provider: null,
                raw: null,
                createdAtMs: 1,
                hidden: false,
            },
            {
                id: "m2",
                sessionId: "s1",
                seq: 2,
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_1",
                            tool: "read",
                            result: Result.ok("file body"),
                        },
                    ],
                },
                provider: null,
                raw: null,
                createdAtMs: 2,
                hidden: false,
            },
        ];

        const input = unwrap(await promptBuilder.llmInput(
            {
                persistEnabled: true,
                persist: [{ name: "ctx", type: "text", role: "user", content: "context" }],
                dynamic: [],
            },
            {
                workplaceDisplay: "",
                messages,
            },
        ));
        const normalized = orphanToolResults.normalizeForLlm(input.messages);
        assert.equal(normalized.length, 3);
        assert.equal(normalized[0]!.id, "prompt:ctx");
        assert.equal(normalized[2]!.content.blocks[0]?.type, "tool_result");
    });
});
