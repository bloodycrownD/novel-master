import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { ChatMessageData } from "../../../src/api/model/chat/message.js";
import {  OrphanToolResults  } from "../../../src/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js"
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：OrphanToolResults 补成类登记内部行 orphanToolResults，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const orphanToolResults: OrphanToolResults = getInternalRow("orphanToolResults");;

describe("normalizeOrphanToolResultsForLlm", () => {
    it("converts tool_result to text when assistant tool_use is not visible", () => {
        const messages: ChatMessageData[] = [
            {
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_1",
                            content: "file body",
                        },
                    ],
                },
            },
        ];

        const out = orphanToolResults.normalizeForLlm(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]?.content.blocks.length, 1);
        assert.equal(out[0]?.content.blocks[0]?.type, "text");
        if (out[0]?.content.blocks[0]?.type === "text") {
            assert.match(out[0].content.blocks[0].text, /\[tool_result id=call_1\]/);
            assert.match(out[0].content.blocks[0].text, /file body/);
        }
    });

    it("keeps tool_result when matching tool_use is visible in history", () => {
        const messages: ChatMessageData[] = [
            {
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
            },
            {
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_1",
                            content: "file body",
                        },
                    ],
                },
            },
        ];

        const out = orphanToolResults.normalizeForLlm(messages);
        assert.equal(out[1]?.content.blocks[0]?.type, "tool_result");
    });
});
