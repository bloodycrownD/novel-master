import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { Completed } from "../../../src/api/common/errors/outcome.js";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import type { ContentBlock } from "../../../src/api/model/message/content-block.js";
import { TextBlock } from "../../../src/api/model/message/content-block.js";
import {  OpenaiContentMapper  } from "../../../src/internal/domain/component/llm/openai/openai-content-mapper.js";
import { OpenaiAssistantMessage, OpenaiTextPart } from "../../../src/internal/domain/model/llm/openai-chat-message.js";
import { userMessage } from "../../helpers/user-message.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import {  ThinkingContextFilter  } from "../../../src/internal/domain/component/prompt/thinking-context.filter.js";

// 六期签名适配：两个 mapper 返回 Result，本地同名 wrapper 拆包（失败原样抛出
// AppError，assert.throws 用例语义不变），调用点与断言语义零改动。
const blocksToOpenAiMessageContent = (blocks: Parameters<typeof OpenaiContentMapper.blocksToMessageContent>[0]) => {
    const result = OpenaiContentMapper.blocksToMessageContent(blocks);
    if (!result.ok) throw result.error;
    return result.value;
};
const chatMessagesToOpenAi = (messages: Parameters<typeof OpenaiContentMapper.chatMessagesTo>[0]) => {
    const result = OpenaiContentMapper.chatMessagesTo(messages);
    if (!result.ok) throw result.error;
    return result.value;
};

/** 走仓储的非流式入口：把 `choices[0].message` 包成响应体，取回转好的内容块。 */
const choiceToBlocksViaChat = async (message: unknown): Promise<ContentBlock[]> => {
    const http = { startPostJson: () => ({ result: Promise.resolve(new Completed(Result.ok({ choices: [{ message }] }))), abort: () => {} }) };
    const repository = new OpenaiProtocolRepository(http as unknown as ConstructorParameters<typeof OpenaiProtocolRepository>[0]);
    const request = repository.chat({ baseUrl: "http://localhost", apiKey: "k", vendorModelId: "m", history: [userMessage("hi")] });
    const outcome = await request.result;
    assert.ok(outcome.kind === "completed");
    return outcome.value.blocks;
};

/** 出站消息是按角色区分的联合，只有助手消息带 reasoning_content。 */
const reasoningOf = (message: ReturnType<typeof chatMessagesToOpenAi>[number]): string | undefined =>
    message instanceof OpenaiAssistantMessage ? message.reasoning_content : undefined;

describe("openai-content-mapper", () => {
    it("O1: text + tool_use → assistant message with tool_calls", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "a1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: {
                    blocks: [
                        { type: "text", text: "I'll read the file." },
                        {
                            type: "tool_use",
                            id: "call_abc",
                            name: "read",
                            input: { path: "/tmp/a.txt" },
                        },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.role, "assistant");
        assert.deepEqual(out[0]!.content, [new OpenaiTextPart("I'll read the file.")]);
        const toolCalls = out[0]!.tool_calls as Array<{
            id: string;
            type: string;
            function: { name: string; arguments: string };
        }>;
        assert.equal(toolCalls.length, 1);
        assert.equal(toolCalls[0]!.id, "call_abc");
        assert.equal(toolCalls[0]!.type, "function");
        assert.equal(toolCalls[0]!.function.name, "read");
        assert.deepEqual(JSON.parse(toolCalls[0]!.function.arguments), {
            path: "/tmp/a.txt",
        });
    });

    it("O2: OpenAI tool_calls response → tool_use blocks", async () => {
        const blocks = await choiceToBlocksViaChat({
            role: "assistant",
            content: null,
            tool_calls: [
                {
                    id: "call_xyz",
                    type: "function",
                    function: {
                        name: "write",
                        arguments: '{"path":"/out.txt","content":"hi"}',
                    },
                },
            ],
        });

        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]!.type, "tool_use");
        if (blocks[0]!.type !== "tool_use") {
            return;
        }
        assert.equal(blocks[0].id, "call_xyz");
        assert.equal(blocks[0].name, "write");
        assert.deepEqual(blocks[0].input, { path: "/out.txt", content: "hi" });
    });

    it("O3: tool_result → role tool messages with tool_call_id", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "u1",
                sessionId: "s1",
                seq: 1,
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_abc",
                            tool: "read",
                            result: Result.ok("file contents here"),
                        },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.role, "tool");
        assert.equal(out[0]!.tool_call_id, "call_abc");
        assert.equal(out[0]!.content, "file contents here");
    });

    it("R7: tool_result 出站只含 tool_call_id 与实时算出的 content 文本", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "u1",
                sessionId: "s1",
                seq: 1,
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_abc",
                            tool: "read",
                            result: Result.ok("file contents here"),
                        },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.deepEqual([{ ...out[0]! }], [{ role: "tool", tool_call_id: "call_abc", content: "file contents here" }]);
    });

    it("T-AD3: 进站 image_url 按忽略处理（图片分支已删除，只保留 text）", async () => {
        const blocks = await choiceToBlocksViaChat({
            content: [
                { type: "image_url", image_url: { url: "https://example.com/a.png" } },
                { type: "text", text: "describe this" },
            ],
        });
        assert.deepEqual(blocks, [new TextBlock("describe this")]);
    });

    it("rejects thinking blocks outbound", () => {
        assert.throws(
            () =>
                blocksToOpenAiMessageContent([{ type: "thinking", text: "hmm" }]),
            (e: unknown) => AppErrorOps.is(e, "PROVIDER_UNSUPPORTED_CONTENT"),
        );
    });

    it("maps reasoning_content inbound to thinking when content is present", async () => {
        const blocks = await choiceToBlocksViaChat({
            content: "answer",
            reasoning_content: "internal chain",
        });
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]!.type, "thinking");
        assert.equal(blocks[1]!.type, "text");
    });

    it("string content 含内嵌标签时原样进 text，不挖入 thinking", async () => {
        const blocks = await choiceToBlocksViaChat({
            content: "<thought>secret</thought>可见回复",
            reasoning_content: "structured",
        });
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]!.type, "thinking");
        assert.equal(blocks[1]!.type, "text");
        if (blocks[0]!.type === "thinking" && blocks[1]!.type === "text") {
            assert.equal(blocks[0].text, "structured");
            assert.equal(blocks[1].text, "<thought>secret</thought>可见回复");
        }
    });

    it("maps reasoning-only inbound to thinking only (no GLM promotion)", async () => {
        const blocks = await choiceToBlocksViaChat({
            content: "",
            reasoning_content: "visible reply",
        });
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]!.type, "thinking");
        if (blocks[0]!.type === "thinking") {
            assert.equal(blocks[0].text, "visible reply");
        }
    });

    // T-SR5：chatMessagesToOpenAi 丢弃无 content 且无 tool_calls 的空 user
    it("T-SR5: 跳过空正文且无 tool_calls 的 user（避免缺 content 触发 400）", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "u0",
                sessionId: "s1",
                seq: 0,
                role: "user",
                content: { blocks: [{ type: "text", text: "" }] },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
            {
                id: "u1",
                sessionId: "s1",
                seq: 1,
                role: "user",
                content: { blocks: [{ type: "text", text: "hi" }] },
                provider: null,
                createdAtMs: 1,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.role, "user");
        assert.deepEqual(out[0]!.content, [new OpenaiTextPart("hi")]);
    });

    // T-PM3：OpenAI 出站不做相邻 user 合并（零改动锁定）
    it("T-PM3: tool_result user + 纯文本 user 出站为 tool → user 两消息，不合并不报错", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "u1",
                sessionId: "s1",
                seq: 1,
                role: "user",
                content: {
                    blocks: [
                        {
                            type: "tool_result",
                            toolUseId: "call_abc",
                            tool: "read",
                            result: Result.ok("file contents here"),
                        },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
            {
                id: "u2",
                sessionId: "s1",
                seq: 2,
                role: "user",
                content: {
                    blocks: [{ type: "text", text: "换个话题" }],
                },
                provider: null,
                createdAtMs: 1,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 2);
        assert.equal(out[0]!.role, "tool");
        assert.equal(out[0]!.tool_call_id, "call_abc");
        assert.equal(out[1]!.role, "user");
        assert.deepEqual(out[1]!.content, [new OpenaiTextPart("换个话题")]);
    });

    it("RC1: assistant thinking 块以 reasoning_content 回传，正文进 content", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "a1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: {
                    blocks: [
                        { type: "thinking", text: "先分析一下…" },
                        { type: "text", text: "回答" },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.role, "assistant");
        assert.equal(reasoningOf(out[0]!), "先分析一下…");
        assert.deepEqual(out[0]!.content, [new OpenaiTextPart("回答")]);
    });

    it("RC2: 多个 thinking 块拼接为一条 reasoning_content；redacted_thinking 丢弃不进任何字段", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "a1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: {
                    blocks: [
                        { type: "thinking", text: "第一段。" },
                        { type: "redacted_thinking", data: "opaque" },
                        { type: "thinking", text: "第二段。" },
                        { type: "tool_use", id: "call_1", name: "read", input: {} },
                    ],
                },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(reasoningOf(out[0]!), "第一段。第二段。");
        assert.ok(!JSON.stringify(out[0]).includes("opaque"));
        assert.equal(out[0]!.content, null);
    });

    it("RC3: 纯 thinking 的 assistant 消息不丢：content 置 null + reasoning_content 回传", () => {
        const messages: NovelMasterChatMessage[] = [
            {
                id: "a1",
                sessionId: "s1",
                seq: 1,
                role: "assistant",
                content: { blocks: [{ type: "thinking", text: "只有思考" }] },
                provider: null,
                createdAtMs: 0,
                hidden: false,
            },
        ];

        const out = chatMessagesToOpenAi(messages);
        assert.equal(out.length, 1);
        assert.equal(out[0]!.role, "assistant");
        assert.equal(reasoningOf(out[0]!), "只有思考");
        assert.equal(out[0]!.content, null);
    });

    it("RC4: 与全量保留联动：开态所有历史 thinking 均以 reasoning_content 回传；关态全剥时无 reasoning_content 字段", () => {
        const mk = (id: string, thinking: string): NovelMasterChatMessage => ({
            id,
            sessionId: "s1",
            seq: 1,
            role: "assistant",
            content: {
                blocks: [
                    { type: "thinking", text: thinking },
                    { type: "text", text: "回答" },
                ],
            },
            provider: null,
            createdAtMs: 0,
            hidden: false,
        });
        const userMsg = (id: string): NovelMasterChatMessage => ({
            id,
            sessionId: "s1",
            seq: 1,
            role: "user",
            content: { blocks: [{ type: "text", text: "问" }] },
            provider: null,
            createdAtMs: 0,
            hidden: false,
        });
        const history = [userMsg("u1"), mk("a1", "第一轮思考"), userMsg("u2"), mk("a2", "第二轮思考")];

        const onOut = chatMessagesToOpenAi(
            ThinkingContextFilter.applyForLlm(history, {
                enabled: true,
                protocol: "openai",
                retainProtocolMinimum: true,
                requestThinkingEnabled: true,
            }),
        );
        assert.equal(reasoningOf(onOut[1]!), "第一轮思考");
        assert.equal(reasoningOf(onOut[3]!), "第二轮思考");

        const offOut = chatMessagesToOpenAi(
            ThinkingContextFilter.applyForLlm(history, {
                enabled: false,
                protocol: "openai",
                retainProtocolMinimum: true,
                requestThinkingEnabled: true,
            }),
        );
        for (const message of offOut) {
            assert.equal(reasoningOf(message), undefined);
        }
    });
});
