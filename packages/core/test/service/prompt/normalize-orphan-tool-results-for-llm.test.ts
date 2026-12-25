import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import {  OrphanToolResults  } from "../../../src/internal/domain/manager/prompt/normalize-orphan-tool-results-for-llm.manager.js"
import {  Result  } from "../../../src/api/common/errors/result.js";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：OrphanToolResults 补成类登记内部行 orphanToolResults，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const orphanToolResults: OrphanToolResults = getInternalRow("orphanToolResults");

/** 构造一条完整 NovelMasterChatMessage 夹具（只关心 role 与 blocks）。 */
function message(role: string, blocks: NovelMasterChatMessage["content"]["blocks"]): NovelMasterChatMessage {
    return { id: "m-1", sessionId: "s-1", seq: 0, role, content: { blocks }, provider: null, createdAtMs: 0, hidden: false };
}

describe("normalizeOrphanToolResultsForLlm", () => {
    it("converts tool_result to text when assistant tool_use is not visible", () => {
        const messages: NovelMasterChatMessage[] = [
            message("user", [
                {
                    type: "tool_result",
                    toolUseId: "call_1",
                    tool: "read",
                    result: Result.ok("file body"),
                },
            ]),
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
        const messages: NovelMasterChatMessage[] = [
            message("assistant", [
                {
                    type: "tool_use",
                    id: "call_1",
                    name: "read",
                    input: { path: "/a" },
                },
            ]),
            message("user", [
                {
                    type: "tool_result",
                    toolUseId: "call_1",
                    tool: "read",
                    result: Result.ok("file body"),
                },
            ]),
        ];

        const out = orphanToolResults.normalizeForLlm(messages);
        assert.equal(out[1]?.content.blocks[0]?.type, "tool_result");
    });
});
