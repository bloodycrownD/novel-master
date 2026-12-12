import assert from "node:assert/strict";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import { TextBlocks, type ChatMessageData } from "@novel-master/core/model/chat";

import { type AgentPromptLayout } from "@novel-master/core/model/prompt"
import { PromptBuilder } from "../../src/internal/domain/manager/prompt/render-prompt.manager.js";
import { MessageBodyText } from "../../src/internal/domain/component/chat/message-body-text.js";

import type { WorkplaceService } from "@novel-master/core/service/workplace";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：PromptBuilder 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptBuilder: PromptBuilder = getInternalRow("promptBuilder");

const fixedNow = new Date(2026, 4, 24, 9, 0, 0);

function message(role: string, content: string, seq: number): ChatMessageData {
    return {
        id: `m${seq}`,
        sessionId: "s1",
        seq,
        role,
        content: TextBlocks.of(content),
        provider: null,
        raw: null,
        createdAtMs: seq,
        hidden: false,
    };
}

function mockWorktree(fileTree: string): WorkplaceService {
    return {
        // port 已改返回 Result<string, AppError>，mock 同形
        renderFileTree: async () => Result.ok(fileTree),
    } as unknown as WorkplaceService;
}

describe("buildPromptLlmInputFromLayout assembly order", () => {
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
                content: "树: {{$filetree}}",
            },
        ],
    };

    it("顺序：system 字段 + worktree 对 + persist 文本 + chat + dynamic", async () => {
        const workplace = mockWorktree("/\n└── readme.md 全部加载");
        const input = unwrap(await promptBuilder.llmInput(
            layout,
            {
                workplaceDisplay: "WT-BODY",
                messages: [message("user", "hi", 1)],
                now: fixedNow,
                workplace,
            },
            { agentStepIndex: 0 }
        ));
        assert.equal(input.system, "sys");
        assert.equal(input.messages.length, 6);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
        assert.equal(input.messages[2]!.id, "prompt:persona");
        assert.equal(input.messages[3]!.id, "prompt:tail");
        assert.equal(input.messages[4]!.id, "m1");
        assert.equal(input.messages[5]!.id, "prompt:state");
    });

    it("dynamic 块在 step≥1 跳过（once 语义）", async () => {
        const input = unwrap(await promptBuilder.llmInput(
            layout,
            { workplaceDisplay: "WT", messages: [], workplace: mockWorktree("/") },
            { agentStepIndex: 1 }
        ));
        assert.equal(input.messages.length, 4);
        assert.equal(input.messages[0]!.id, "prompt:workplace");
        assert.equal(input.messages[1]!.id, "prompt:workplace:done");
        assert.equal(input.messages[2]!.id, "prompt:persona");
        assert.equal(input.messages[3]!.id, "prompt:tail");
    });

    it("$filetree 走内部行 workplaceManager.renderFileTree（ctx 只传根路径），不调用 vfs.list", async () => {
        // di 测试改道（对象装配方案：服务不再绑定根）：ctx 不再携带 workplace 服务，
        // 实时渲染改走内部行 workplaceManager，假件经 registerInternalRow 登记。
        const renderFileTree = mock.fn(async (_rootPath: string) => Result.ok("/\n└── x.md 全部加载"));
        registerInternalRow("workplaceManager", { renderFileTree } as never);
        const list = mock.fn(async () => []);
        const vfs = {
            list,
        } as unknown as import("@novel-master/core/model/vfs").VfsService;
        const input = unwrap(await promptBuilder.llmInput(
            {
                dynamicEnabled: true,
                persist: [],
                dynamic: [
                    { name: "d", type: "text", role: "user", content: "{{$filetree}}" },
                ],
            },
            { workplaceDisplay: "", messages: [], workplaceRootPath: "/session/workspace", vfs }
        ));
        assert.equal(renderFileTree.mock.callCount(), 1);
        assert.equal(renderFileTree.mock.calls[0]!.arguments[0], "/session/workspace");
        assert.equal(list.mock.callCount(), 0);
        assert.match(MessageBodyText.fromBlocks(input.messages[0]!.content.blocks), /x\.md 全部加载/);
    });
});

describe("formatPromptLlmInputForCliFromLayout", () => {
    it("system 段在首行", async () => {
        const out = unwrap(await promptBuilder.cliText(
            { system: "ctx", persist: [], dynamic: [] },
            { workplaceDisplay: "", messages: [] }
        ));
        assert.equal(out, "system: ctx");
    });
});
