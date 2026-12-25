import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { PromptBuilder } from "../../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：serializePromptLlmInput 原= PromptBuilder.cliText 引用别名，
// 静态对象补成类登记内部行 promptBuilder——取行后绑方法（模块无状态，freshCore 只为绑定 CoreContainer）。
freshCore({} as TdbcConnection);
const serializePromptLlmInput: PromptBuilder["cliText"] = (...args) => getInternalRow("promptBuilder").cliText(...args);
import type { NovelMasterChatMessage } from "@/api/model/message/message.js";

describe("serializePromptLlmInput", () => {
    it("S1: system + two messages via assembly format", async () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "1",
                sessionId: "s",
                seq: 1,
                role: "user",
                content: { blocks: [{ type: "text", text: "hi" }] },
                provider: null,
                raw: null,
                hidden: false,
                createdAtMs: 0,
            },
            {
                id: "2",
                sessionId: "s",
                seq: 2,
                role: "assistant",
                content: { blocks: [{ type: "text", text: "hello" }] },
                provider: null,
                raw: null,
                hidden: false,
                createdAtMs: 0,
            },
        ];
        const out = await serializePromptLlmInput(
            {
                system: "You are helpful.",
                persist: [],
                dynamic: [],
            },
            {
                workplaceDisplay: "",
                messages,
            },
        );
        assert.ok(out.ok, JSON.stringify(out));
        assert.match(out.value, /system: You are helpful\./);
        assert.match(out.value, /user: hi/);
        assert.match(out.value, /assistant: hello/);
    });
});
