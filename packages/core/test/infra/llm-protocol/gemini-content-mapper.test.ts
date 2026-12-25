import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  GeminiMapper  } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-content-mapper.js";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import { Result } from "../../../src/api/common/errors/result.js";

/**
 * 补齐 NovelMasterChatMessage 的持久化字段：mapper 只读 role 与 content，其余字段给固定占位值。
 */
function msg(role: string, content: NovelMasterChatMessage["content"]): NovelMasterChatMessage {
    return { id: "m", sessionId: "s", seq: 0, role, content, provider: null, createdAtMs: 0, hidden: false };
}

// di 测试改道（对象装配拍板②）：OrphanToolResults 对象字面量补成类，登记内部行
// orphanToolResults——测试经行取件口消费。
import {  getInternalRow  } from "../../helpers/fresh-core.js";

/** 孤儿 tool_result / tool_use 归一化（登记表内部行）。 */
const orphanToolResults = () => getInternalRow("orphanToolResults");

// 六期签名适配：chatMessagesToGeminiContents 返回 Result，本文件的既有断言
// 全部跑在成功值上——本地同名 wrapper 拆包（失败原样抛出 AppError），调用点
// 与断言语义零改动。
const chatMessagesToGeminiContents = (messages: Parameters<typeof GeminiMapper.chatMessagesToContents>[0]) => {
    const result = GeminiMapper.chatMessagesToContents(messages);
    if (!result.ok) throw result.error;
    return result.value;
};

describe("gemini-content-mapper", () => {
    it("T5: multi-turn history with tool_result", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("user", { blocks: [{ type: "text", text: "read file" }] }),
            msg("assistant", {
                blocks: [
                    {
                        type: "tool_use",
                        id: "call_1",
                        name: "read",
                        input: { path: "/a" },
                    },
                ],
            }),
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "read",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        assert.ok(contents.length >= 3);
        const toolResultTurn = contents.find((c) =>
            c.parts.some((p) => p.functionResponse != null),
        );
        assert.ok(toolResultTurn);
        const fr = toolResultTurn!.parts.find((p) => p.functionResponse != null)
            ?.functionResponse as { name: string };
        assert.equal(fr.name, "read");
    });

    it("outbound tool_result 的函数名直接取 block.tool，不回查 tool_use", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("assistant", {
                blocks: [
                    {
                        type: "tool_use",
                        id: "call_1",
                        name: "read",
                        input: { path: "/a" },
                    },
                ],
            }),
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "grep",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        const toolResultTurn = contents.find((c) =>
            c.parts.some((p) => p.functionResponse != null),
        );
        assert.ok(toolResultTurn);
        const fr = toolResultTurn!.parts.find((p) => p.functionResponse != null)
            ?.functionResponse as { name: string; id: string };
        assert.equal(fr.name, "grep");
        assert.equal(fr.id, "call_1");
    });

    it("T-AD3: 进站 functionResponse 按忽略处理（tool_result 分支已删除）", () => {
        const blocks = GeminiMapper.partsToBlocks([
            {
                functionResponse: {
                    name: "read",
                    response: { output: "file body" },
                },
            },
        ]);
        assert.deepEqual(blocks, []);
    });

    it("round-trips functionCall to tool_use", () => {
        const blocks = GeminiMapper.partsToBlocks([
            {
                functionCall: { name: "read", args: { path: "/b" } },
            },
        ]);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "tool_use");
        if (blocks[0]?.type === "tool_use") {
            assert.equal(blocks[0].name, "read");
        }
    });

    it("functionResponse 的 name / id 直接来自块上的 tool / toolUseId，不需要消息列表里有 tool_use", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "read",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        const toolResultTurn = contents.find((c) =>
            c.parts.some((p) => p.functionResponse != null),
        );
        assert.ok(toolResultTurn);
        const fr = toolResultTurn!.parts.find((p) => p.functionResponse != null)
            ?.functionResponse as { name: string; id: string };
        assert.equal(fr.name, "read");
        assert.equal(fr.id, "call_1");
    });

    it("tool 为空时 tool_result 退化为纯用户文本", () => {
        const visible: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(visible);
        assert.equal(contents.length, 1);
        assert.equal(contents[0]?.role, "user");
        assert.equal(contents[0]?.parts.some((p) => p.functionCall != null), false);
        assert.equal(contents[0]?.parts.some((p) => p.functionResponse != null), false);
        assert.match(contents[0]?.parts[0]?.text as string, /\[tool_result id=call_1\]/);
    });

    it("assembly normalize + gemini mapper never emits functionResponse for orphan tool_result", () => {
        const visible: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "read",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];
        const normalized = orphanToolResults().normalizeForLlm(visible);
        const contents = chatMessagesToGeminiContents(normalized);
        assert.equal(contents[0]?.role, "user");
        assert.equal(contents[0]?.parts[0]?.functionResponse, undefined);
        assert.match(contents[0]?.parts[0]?.text as string, /file body/);
    });

    it("orphaned tool_result falls back to plain user text (compaction-safe)", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "",
                        result: Result.ok("file body"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        assert.equal(contents.length, 1);
        assert.equal(contents[0]?.role, "user");
        const text = contents[0]?.parts[0]?.text as string;
        assert.match(text, /\[tool_result id=call_1\]/);
        assert.match(text, /file body/);
        assert.equal(contents[0]?.parts[0]?.functionResponse, undefined);
    });

    it("orphaned tool_result without toolUseId still serializes as user text", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "",
                        tool: "read",
                        result: Result.ok("ok"),
                    },
                ],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        const text = contents[0]?.parts[0]?.text as string;
        assert.match(text, /\[tool_result/);
        assert.equal(contents[0]?.parts[0]?.functionResponse, undefined);
    });

    it("非 thought 正文含内嵌标签时原样进 text，不挖入 thinking", () => {
        const blocks = GeminiMapper.partsToBlocks([
            { text: "plan", thought: true },
            { text: "<thought>leak</thought>你好。" },
        ]);
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]?.type, "thinking");
        assert.equal(blocks[1]?.type, "text");
        if (blocks[0]?.type === "thinking" && blocks[1]?.type === "text") {
            assert.equal(blocks[0].text, "plan");
            assert.equal(blocks[1].text, "<thought>leak</thought>你好。");
        }
    });

    it("T-PM2: 相邻 user 合并后 functionResponse part 与 text part 同 content，且前置", () => {
        const messages: NovelMasterChatMessage[] = [
            msg("assistant", {
                blocks: [
                    {
                        type: "tool_use",
                        id: "call_1",
                        name: "read",
                        input: { path: "/a" },
                    },
                ],
            }),
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "read",
                        result: Result.ok("file body"),
                    },
                ],
            }),
            msg("user", {
                blocks: [{ type: "text", text: "继续读下一个文件" }],
            }),
        ];

        const contents = chatMessagesToGeminiContents(messages);
        const userTurns = contents.filter((c) => c.role === "user");
        assert.equal(userTurns.length, 1);
        const parts = userTurns[0]!.parts;
        assert.equal(parts.length, 2);
        assert.ok(parts[0]?.functionResponse != null);
        assert.equal(
            (parts[0]!.functionResponse as { name: string }).name,
            "read",
        );
        assert.equal(parts[1]?.text, "继续读下一个文件");
    });

    it("T-PM2: 合成 model turn 修补后再合并相邻 user，model turn 不被吞", () => {
        const visible: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [
                    {
                        type: "tool_result",
                        toolUseId: "call_1",
                        tool: "read",
                        result: Result.ok("file body"),
                    },
                ],
            }),
            msg("user", {
                blocks: [{ type: "text", text: "换个话题" }],
            }),
        ];

        const contents = chatMessagesToGeminiContents(visible);
        assert.equal(contents.length, 2);
        assert.equal(contents[0]?.role, "model");
        assert.ok(contents[0]?.parts.some((p) => p.functionCall != null));
        assert.equal(contents[1]?.role, "user");
        const parts = contents[1]!.parts;
        assert.ok(parts[0]?.functionResponse != null);
        assert.equal(parts[1]?.text, "换个话题");
    });

    it("tool 与 toolUseId 都在块上：有配对 tool_use 与无配对 tool_use 都产出 functionResponse", () => {
        const paired: NovelMasterChatMessage[] = [
            msg("assistant", {
                blocks: [
                    { type: "tool_use", id: "call_1", name: "read", input: { path: "/a" } },
                ],
            }),
            msg("user", {
                blocks: [{ type: "tool_result", toolUseId: "call_1", tool: "read", result: Result.ok("file body") }],
            }),
        ];
        const resolved = chatMessagesToGeminiContents(paired);
        const fr = resolved
            .flatMap((c) => c.parts)
            .find((p) => p.functionResponse != null)?.functionResponse as {
            name: string;
            id: string;
        };
        assert.equal(fr.name, "read");
        assert.equal(fr.id, "call_1");

        const unpaired: NovelMasterChatMessage[] = [
            msg("user", {
                blocks: [{ type: "tool_result", toolUseId: "call_9", tool: "grep", result: Result.ok("grep body") }],
            }),
        ];
        const synthetic = chatMessagesToGeminiContents(unpaired);
        const unpairedFr = synthetic.flatMap((c) => c.parts).find((p) => p.functionResponse != null)?.functionResponse as { name: string; id: string };
        assert.equal(unpairedFr.name, "grep");
        assert.equal(unpairedFr.id, "call_9");
    });

    it("toolsToGeminiFunctionDeclarations wraps schemas", () => {
        const tools = GeminiMapper.toolsToFunctionDeclarations([
            { name: "read", description: "read", inputSchema: { type: "object" } },
        ]);
        assert.equal(tools.length, 1);
        const decls = (tools[0] as { functionDeclarations: unknown[] }).functionDeclarations;
        assert.equal(decls.length, 1);
    });
});
