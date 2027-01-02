/**
 * 消息额外字段 `extra` 的产出（T-EX1 / T-EX2 / T-AD2）与落库读回（T-EX3）。
 *
 * @module test/infra/llm-protocol/llm-result-extra
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import { BUILTIN_PROVIDER_UUID_OPENAI } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import { NovelMasterBootstrap, SCHEMA_BOOT_VERSION } from "../../../src/internal/bootstrap/novel-master-bootstrap.js";
import { MessageRepository } from "../../../src/internal/domain/repository/message/impl/message.repository.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import { GeminiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/gemini/gemini-protocol.repository.js";
import { SessionRepository } from "../../../src/internal/domain/repository/session/impl/session.repository.js";
import { DefaultLlmHttpClient } from "../../../src/internal/infra/http/llm-http-client.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import type { TdbcConnection } from "../../../src/api/driver/tdbc.js";
import type { LlmChatResult, LlmStreamRequest } from "../../../src/api/model/llm/index.js";
import type { Outcome } from "../../../src/api/common/errors/outcome.js";
import { collectStreamEvents } from "../../helpers/stream-request.js";
import type { MessageExtra } from "../../../src/api/model/message/message-extra.js";
import { Session } from "../../../src/api/model/session/session.js";
import {TextBlock} from "../../../src/api/model/message/content-block.js";
import { TdbcOpen } from "../../../src/api/common/index.js";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import { unwrap } from "../../helpers/result-unwrap.js";
import { freshCore, getInternalRow } from "../../helpers/fresh-core.js";
import { userMessage } from "../../helpers/user-message.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

afterEach(() => TransportRegistry.clear());

function registerJsonTransport(response: unknown): void {
    const fetchFn = async (): Promise<Response> => new Response(JSON.stringify(response), { status: 200, headers: { "Content-Type": "application/json" } });
    TransportRegistry.register({ name: "extra-json", fetch: fetchFn as typeof fetch, postSse: async () => { throw new Error("postSse not used"); } });
}

function registerSseTransport(chunks: readonly string[]): void {
    const fetchFn = async (): Promise<Response> => { throw new Error("fetch not used"); };
    const postSse = async (p: { onChunk: (chunk: string) => void }): Promise<void> => { for (const chunk of chunks) { p.onChunk(chunk); } };
    TransportRegistry.register({ name: "extra-sse", fetch: fetchFn as typeof fetch, postSse });
}

/** 流式走 streamChat 并把增量取干净，结果只从 result 等；非流式走 chat。 */
async function settledChat(repository: { chat(req: { baseUrl: string; apiKey: string; vendorModelId: string; history: readonly unknown[] }): { result: Promise<Outcome<LlmChatResult>> }; streamChat(req: { baseUrl: string; apiKey: string; vendorModelId: string; history: readonly unknown[] }): LlmStreamRequest }, stream: boolean, request: { baseUrl: string; apiKey: string; vendorModelId: string }): Promise<LlmChatResult> {
    const attempt = stream ? repository.streamChat({ ...request, history: [userMessage("hi")] }) : null;
    if (attempt != null) {
        await collectStreamEvents(attempt);
    }
    return unwrap(await (attempt ?? repository.chat({ ...request, history: [userMessage("hi")] })).result);
}

async function openaiChat(stream: boolean, params: { response?: unknown; chunks?: readonly string[] }): Promise<LlmChatResult> {
    if (stream) {
        registerSseTransport(params.chunks ?? []);
    } else {
        registerJsonTransport(params.response);
    }
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
    return settledChat(new OpenaiProtocolRepository(), stream, { baseUrl: "https://api.example.com/v1", apiKey: "sk-test", vendorModelId: "gpt-4o" });
}

async function anthropicChat(stream: boolean, params: { response?: unknown; chunks?: readonly string[] }): Promise<LlmChatResult> {
    if (stream) {
        registerSseTransport(params.chunks ?? []);
    } else {
        registerJsonTransport(params.response);
    }
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
    return settledChat(new AnthropicProtocolRepository(), stream, { baseUrl: "https://api.anthropic.com", apiKey: "sk-test", vendorModelId: "claude-sonnet-4-5" });
}

async function geminiChat(stream: boolean, params: { response?: unknown; chunks?: readonly string[] }): Promise<LlmChatResult> {
    if (stream) {
        registerSseTransport(params.chunks ?? []);
    } else {
        registerJsonTransport(params.response);
    }
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
    return settledChat(new GeminiProtocolRepository(), stream, { baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "gem-key", vendorModelId: "gemini-2.0-flash" });
}

async function openMemoryConnection(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

async function chatMessageColumns(conn: TdbcConnection): Promise<Set<string>> {
    const rows = await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('chat_message')");
    return new Set(rows.map((row) => row.name));
}

function messageWithExtra(sessionId: string, seq: number, extra?: MessageExtra): NovelMasterChatMessage {
    return {
        id: randomUUID(),
        sessionId,
        seq,
        role: "assistant",
        content: TextBlock.fromText(`seq-${seq}`),
        provider: "openai",
        modelName: "gpt-4o",
        createdAtMs: 1_700_000_000_000 + seq,
        hidden: false,
        ...(extra != null ? { extra } : {}),
    };
}

describe("LLM 响应 extra 产出（T-EX1 / T-EX2 / T-AD2）", () => {
    it("T-EX1 OpenAI 非流式：message.refusal 落进 extra.refusal", async () => {
        const result = await openaiChat(false, {
            response: { choices: [{ finish_reason: "stop", message: { content: "", refusal: "不能回答" } }] },
        });
        assert.equal(result.extra?.refusal, "不能回答");
    });

    it("T-EX1 工具调用停止原因归一：OpenAI tool_calls 与 Anthropic tool_use → stopReason=tool_use", async () => {
        const openai = await openaiChat(false, {
            response: { choices: [{ finish_reason: "tool_calls", message: { content: null } }] },
        });
        assert.equal(openai.extra?.stopReason, "tool_use");
        const anthropic = await anthropicChat(false, {
            response: { content: [], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } },
        });
        assert.equal(anthropic.extra?.stopReason, "tool_use");
    });

    it("T-EX1 响应里什么都取不到时结果上不带 extra 键", async () => {
        const openai = await openaiChat(false, { response: { choices: [{ message: { content: "hi" } }] } });
        assert.equal("extra" in openai, false);
        const anthropic = await anthropicChat(false, { response: { content: [{ type: "text", text: "hi" }] } });
        assert.equal("extra" in anthropic, false);
        const gemini = await geminiChat(false, { response: { candidates: [{ content: { parts: [{ text: "hi" }] } }] } });
        assert.equal("extra" in gemini, false);
    });

    it("T-AD2：Gemini 流式先带用量块、后跟不带用量块，最终 usage 仍有值", async () => {
        const chunks = [
            'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":4,"totalTokenCount":12}}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"text":"!"}]}}]}\n\n',
        ];
        const result = await geminiChat(true, { chunks });
        assert.deepEqual({ ...result.usage }, { promptTokens: 8, completionTokens: 4, totalTokens: 12 });
        assert.equal("extra" in result, false);
    });

    it("T-EX1 OpenAI 非流式：停止原因、推理 token、缓存命中/未命中", async () => {
        const result = await openaiChat(false, {
            response: {
                choices: [{ finish_reason: "stop", message: { content: "hi" } }],
                usage: {
                    prompt_tokens: 10,
                    completion_tokens: 5,
                    total_tokens: 15,
                    completion_tokens_details: { reasoning_tokens: 3 },
                    prompt_cache_hit_tokens: 4,
                    prompt_cache_miss_tokens: 6,
                },
            },
        });
        assert.deepEqual({ ...result.extra }, {
            stopReason: "stop",
            stopRaw: "stop",
            reasoningTokens: 3,
            cacheHitTokens: 4,
            cacheMissTokens: 6,
        });
        assert.equal("refusal" in result.extra!, false);
        assert.equal("safety" in result.extra!, false);
    });

    it("T-EX1 OpenAI 流式：finish_reason 块、累加 refusal、usage 细分", async () => {
        const chunks = [
            'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
            'data: {"choices":[{"delta":{"refusal":"不能"}}]}\n\n',
            'data: {"choices":[{"delta":{"refusal":"回答"}}]}\n\n',
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
            'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"completion_tokens_details":{"reasoning_tokens":3},"prompt_cache_hit_tokens":4,"prompt_cache_miss_tokens":6}}\n\n',
            "data: [DONE]\n\n",
        ];
        const result = await openaiChat(true, { chunks });
        assert.deepEqual({ ...result.extra }, {
            stopReason: "stop",
            stopRaw: "stop",
            refusal: "不能回答",
            reasoningTokens: 3,
            cacheHitTokens: 4,
            cacheMissTokens: 6,
        });
        assert.equal("safety" in result.extra!, false);
    });

    it("T-EX1 Anthropic 非流式：停止原因归一，取不到的字段不出现", async () => {
        const result = await anthropicChat(false, {
            response: {
                content: [{ type: "text", text: "hi" }],
                stop_reason: "end_turn",
                stop_sequence: null,
                usage: { input_tokens: 10, output_tokens: 5 },
            },
        });
        assert.deepEqual({ ...result.extra }, { stopReason: "stop", stopRaw: "end_turn" });
        for (const key of ["refusal", "safety", "reasoningTokens", "cacheHitTokens", "cacheMissTokens"]) {
            assert.equal(key in result.extra!, false, `不应出现 ${key}`);
        }
    });

    it("T-EX1 Anthropic 流式：message_delta.delta.stop_reason 落进 extra", async () => {
        const chunks = [
            'data: {"type":"message_start","message":{"usage":{"input_tokens":10}}}\n\n',
            'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
            'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5}}\n\n',
        ];
        const result = await anthropicChat(true, { chunks });
        assert.deepEqual({ ...result.extra }, { stopReason: "stop", stopRaw: "end_turn" });
    });

    it("T-EX1 Gemini 非流式：停止原因、候选与 promptFeedback 安全评分、推理 token", async () => {
        const result = await geminiChat(false, {
            response: {
                candidates: [
                    {
                        content: { parts: [{ text: "hi" }] },
                        finishReason: "STOP",
                        safetyRatings: [{ category: "HARM_CATEGORY_HARASSMENT", probability: "NEGLIGIBLE" }],
                    },
                ],
                promptFeedback: { safetyRatings: [{ category: "HARM_CATEGORY_HATE_SPEECH", probability: "LOW" }] },
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15, thoughtsTokenCount: 2 },
            },
        });
        assert.deepEqual({ ...result.extra }, {
            stopReason: "stop",
            stopRaw: "STOP",
            safety: [
                { category: "HARM_CATEGORY_HARASSMENT", probability: "NEGLIGIBLE" },
                { category: "HARM_CATEGORY_HATE_SPEECH", probability: "LOW" },
            ],
            reasoningTokens: 2,
        });
        for (const key of ["refusal", "cacheHitTokens", "cacheMissTokens"]) {
            assert.equal(key in result.extra!, false, `不应出现 ${key}`);
        }
    });

    it("T-EX1 Gemini 流式：finishReason / safetyRatings / thoughtsTokenCount 都落进 extra", async () => {
        const chunks = [
            'data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]},"safetyRatings":[{"category":"HARM_CATEGORY_HARASSMENT","probability":"NEGLIGIBLE"}]}],"promptFeedback":{"safetyRatings":[{"category":"HARM_CATEGORY_HATE_SPEECH","probability":"LOW"}]}}\n\n',
            'data: {"candidates":[{"content":{"parts":[{"text":"!"}]},"finishReason":"STOP","finishMessage":"done","safetyRatings":[{"category":"HARM_CATEGORY_HARASSMENT","probability":"NEGLIGIBLE"}]}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5,"totalTokenCount":15,"thoughtsTokenCount":2}}\n\n',
        ];
        const result = await geminiChat(true, { chunks });
        assert.deepEqual({ ...result.extra }, {
            stopReason: "stop",
            stopRaw: "STOP (done)",
            safety: [
                { category: "HARM_CATEGORY_HARASSMENT", probability: "NEGLIGIBLE" },
                { category: "HARM_CATEGORY_HATE_SPEECH", probability: "LOW" },
            ],
            reasoningTokens: 2,
        });
    });

    it("T-EX2 撞长度上限：三家都归一到 max_tokens", async () => {
        const openai = await openaiChat(true, {
            chunks: [
                'data: {"choices":[{"delta":{"content":"cut"}}]}\n\n',
                'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
            ],
        });
        assert.equal(openai.extra?.stopReason, "max_tokens");
        assert.equal(openai.extra?.stopRaw, "length");

        const anthropic = await anthropicChat(true, {
            chunks: ['data: {"type":"message_delta","delta":{"stop_reason":"max_tokens","stop_sequence":null},"usage":{"output_tokens":5}}\n\n'],
        });
        assert.equal(anthropic.extra?.stopReason, "max_tokens");
        assert.equal(anthropic.extra?.stopRaw, "max_tokens");

        const gemini = await geminiChat(false, {
            response: { candidates: [{ content: { parts: [{ text: "cut" }] }, finishReason: "MAX_TOKENS" }] },
        });
        assert.equal(gemini.extra?.stopReason, "max_tokens");
        assert.equal(gemini.extra?.stopRaw, "MAX_TOKENS");
    });

    it("T-EX2 被拦截：OpenAI content_filter 与 Gemini promptFeedback.blockReason 归一到 blocked", async () => {
        const openai = await openaiChat(false, {
            response: { choices: [{ finish_reason: "content_filter", message: { content: "" } }] },
        });
        assert.equal(openai.extra?.stopReason, "blocked");
        assert.equal(openai.extra?.stopRaw, "content_filter");

        const gemini = await geminiChat(false, {
            response: {
                candidates: [{ finishReason: "SAFETY" }],
                promptFeedback: { blockReason: "SAFETY" },
            },
        });
        assert.equal(gemini.extra?.stopReason, "blocked");
        assert.equal(gemini.extra?.stopRaw, "SAFETY");
    });

    it("T-EX2 映射表外的值：没有 stopReason，只有 stopRaw", async () => {
        const gemini = await geminiChat(false, {
            response: { candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "OTHER" }] },
        });
        assert.equal("stopReason" in gemini.extra!, false);
        assert.equal(gemini.extra?.stopRaw, "OTHER");
    });

    it("stopRaw 拼法：Anthropic stop_sequence 与 Gemini finishMessage 拼在后面", async () => {
        const anthropic = await anthropicChat(false, {
            response: {
                content: [{ type: "text", text: "hi" }],
                stop_reason: "stop_sequence",
                stop_sequence: "\nEND",
            },
        });
        assert.equal("stopReason" in anthropic.extra!, false);
        assert.equal(anthropic.extra?.stopRaw, 'stop_sequence (stop_sequence: "\\nEND")');

        const gemini = await geminiChat(false, {
            response: { candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "MAX_TOKENS", finishMessage: "too long" }] },
        });
        assert.equal(gemini.extra?.stopReason, "max_tokens");
        assert.equal(gemini.extra?.stopRaw, "MAX_TOKENS (too long)");
    });

    it("T-AD2：Gemini 流式收尾组出的 usage 有值", async () => {
        // 驱动真 gemini 仓储的流式收尾：usageMetadata 落进 result.usage。
        const result = await geminiChat(true, {
            chunks: ['data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":4,"totalTokenCount":12}}\n\n'],
        });
        assert.deepEqual({ ...result.usage }, { promptTokens: 8, completionTokens: 4, totalTokens: 12 });
    });
});

/**
 * 建一个能解析出模型的会话（MessageManager.append 的 assistant 分支经
 * queryBySession 解析模型，agentId 与模型行缺一即 101014/101015）：内置 openai
 * provider 下种一个模型行，会话绑定任意 agentId（无定义 → 走会话 modelId 兜底）
 * + 该模型行 id。
 */
async function seedSessionWithModel(conn: TdbcConnection): Promise<{ sessionId: string }> {
    const model = unwrap(await freshCore(conn).get("modelService").insert({ providerId: BUILTIN_PROVIDER_UUID_OPENAI, vendorModelId: "gpt-extra-test" }));
    const session = new Session(randomUUID(), "extra-session", null, "extra-agent", model.id);
    unwrap(await new SessionRepository(new TdbcTemplate(conn)).insert(session));
    return { sessionId: session.id };
}

describe("extra_json 持久化（T-EX3）", () => {
    it("T-EX3 落库再读回逐字段相等；没有 extra 的行读回不带该字段；坏 JSON 按没有处理", async () => {
        const conn = await openMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            const repo = new MessageRepository(new TdbcTemplate(conn));
            const sessionId = randomUUID();
            const extra: MessageExtra = {
                stopReason: "max_tokens",
                stopRaw: "length",
                refusal: "拒绝说明",
                safety: [{ category: "HARM_CATEGORY_HARASSMENT", probability: "LOW" }],
                reasoningTokens: 7,
                cacheHitTokens: 3,
                cacheMissTokens: 9,
            };
            const withExtra = messageWithExtra(sessionId, 1, extra);
            unwrap(await repo.insert(withExtra));
            const read = unwrap(await repo.queryById(withExtra.id));
            assert.ok(read);
            assert.deepEqual({ ...read.extra }, extra);
            assert.deepEqual(Object.keys(read.extra!).sort(), Object.keys(extra).sort());

            const plain = messageWithExtra(sessionId, 2);
            unwrap(await repo.insert(plain));
            const plainRead = unwrap(await repo.queryById(plain.id));
            assert.ok(plainRead);
            assert.equal("extra" in plainRead, false);

            const batched = messageWithExtra(sessionId, 3, { stopReason: "tool_use" });
            assert.ok((await repo.insertBatch([batched])).ok);
            const batchRead = unwrap(await repo.queryById(batched.id));
            assert.deepEqual({ ...batchRead?.extra }, { stopReason: "tool_use" });

            const updatedExtra: MessageExtra = { stopReason: "blocked", stopRaw: "content_filter" };
            unwrap(await repo.updateByParams(plain.id, { extra: updatedExtra }));
            const updatedRead = unwrap(await repo.queryById(plain.id));
            assert.deepEqual({ ...updatedRead?.extra }, { ...updatedExtra });

            await conn.execute("UPDATE chat_message SET extra_json = ? WHERE id = ?", ["{broken", plain.id]);
            const brokenRead = unwrap(await repo.queryById(plain.id));
            assert.ok(brokenRead);
            assert.equal("extra" in brokenRead, false);
        } finally {
            await conn.close();
        }
    });

    it("T-EX3 老库（没有 extra_json 列）启动后自动补列，旧行不带 extra", async () => {
        const conn = await openMemoryConnection();
        try {
            await NovelMasterBootstrap.init(conn);
            const repo = new MessageRepository(new TdbcTemplate(conn));
            const sessionId = randomUUID();
            const legacy = messageWithExtra(sessionId, 1);
            unwrap(await repo.insert(legacy));

            await conn.execute("ALTER TABLE chat_message DROP COLUMN extra_json");
            await conn.execute(`PRAGMA user_version = ${SCHEMA_BOOT_VERSION - 1}`);
            assert.equal((await chatMessageColumns(conn)).has("extra_json"), false, "前置：老库没有 extra_json 列");

            await NovelMasterBootstrap.init(conn);

            assert.ok((await chatMessageColumns(conn)).has("extra_json"), "extra_json 应被 ALIGN 补列");
            const versionRows = await conn.query<{ user_version: number }>("PRAGMA user_version");
            assert.equal(versionRows[0]?.user_version, SCHEMA_BOOT_VERSION);
            const legacyRead = unwrap(await repo.queryById(legacy.id));
            assert.ok(legacyRead);
            assert.equal("extra" in legacyRead, false);
        } finally {
            await conn.close();
        }
    });

    it("T-EX3 messageManager.append 带 extra 落库并读回相等", async () => {
        const conn = await openMemoryConnection();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            const messages = getInternalRow("messageManager");
            const sessionId = (await seedSessionWithModel(conn)).sessionId;
            const extra: MessageExtra = { stopReason: "tool_use", stopRaw: "tool_calls", refusal: "拒绝", reasoningTokens: 4, cacheHitTokens: 2, cacheMissTokens: 1 };
            // provider 字段随 chat_message.provider 列退役（协议快照移到 usage 账本），merge 只带 extra。
            const appended = unwrap(await messages.append(sessionId, NovelMasterChatMessage.builder().role("assistant").content(TextBlock.fromText("hi")).merge({ extra }).build()));
            assert.deepEqual({ ...appended.extra }, { ...extra });
            const read = unwrap(await getInternalRow("messageManager").queryById(appended.id));
            assert.deepEqual({ ...read?.extra }, { ...extra });
            assert.deepEqual(Object.keys(read?.extra ?? {}).sort(), Object.keys(extra).sort());
        } finally {
            await conn.close();
        }
    });

    it("T-EX3 MessageManager append / updateByParams 带 extra 落库并读回", async () => {
        const conn = await openMemoryConnection();
        try {
            freshCore(conn);
            await NovelMasterBootstrap.init(conn);
            const { sessionId } = await seedSessionWithModel(conn);
            const messageManager = getInternalRow("messageManager");
            const extra: MessageExtra = { stopReason: "stop", stopRaw: "end_turn" };
            const appended = unwrap(await messageManager.append(sessionId, NovelMasterChatMessage.builder().role("assistant").content(TextBlock.fromText("hi")).merge({ extra }).build()));
            assert.deepEqual({ ...appended.extra }, { ...extra });
            assert.deepEqual({ ...unwrap(await messageManager.queryById(appended.id))?.extra }, { ...extra });

            // 旧 begin + complete 落库口已并入 append（插行）与 updateByParams（收尾改正文/extra）。
            const streamed = unwrap(await messageManager.append(sessionId, NovelMasterChatMessage.builder().role("assistant").content(TextBlock.fromText("stream")).build()));
            const streamedRead = unwrap(await messageManager.queryById(streamed.id));
            assert.ok(streamedRead);
            assert.equal("extra" in streamedRead, false);
            const completedExtra: MessageExtra = { stopReason: "max_tokens", stopRaw: "length" };
            unwrap(await messageManager.updateByParams(sessionId, streamed.id, { content: TextBlock.fromText("done"), extra: completedExtra }));
            assert.deepEqual({ ...unwrap(await messageManager.queryById(streamed.id))?.extra }, { ...completedExtra });
        } finally {
            await conn.close();
        }
    });
});
