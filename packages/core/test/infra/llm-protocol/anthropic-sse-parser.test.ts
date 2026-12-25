import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { AnthropicProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import { AnthropicReplyAccumulator } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-reply-accumulator.js";
import { AnthropicReplyState } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-reply-state.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流落定，取回最终 outcome。
 * `cancel=true` 让流以「用户停止」落定（走仓储 cancelled 分支：先收掉活动块，再 toResult(partial=true)）；
 * 否则正常结束（走仓储正常收尾回调：补半行、收活动块、toResult(partial=false)）。
 * `onStream` 原样作为 req.onStream 传给仓储，途中所有事件（含收尾的 EndStreamEvent）都从这里收——
 * 取消时 Cancelled 分支不带值，半截结果只能从 EndStreamEvent 上取。
 */
async function driveAnthropicStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean; readonly onStream?: (event: LlmStreamEvent) => void },
): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (p: { onChunk: (chunk: string) => void }) => {
            emitChunk = p.onChunk;
            return { result: new Promise<Outcome<Result<void, Error>>>((r) => { resolve = r; }), abort: () => {} };
        },
    };
    const repository = new AnthropicProtocolRepository(http as unknown as ConstructorParameters<typeof AnthropicProtocolRepository>[0]);
    const request = repository.chat({ baseUrl: "https://x.anthropic.com", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

describe("anthropic-sse-parser", () => {
    it("SSE-DATA-NS-01: `data:` 无空格形态不再被整流静默丢弃", async () => {
        // 牙齿：把 SseDataLine.parse 改回 `startsWith("data: ")` 形态，这条必红——
        // 无空格行拿不到 text 片段，真仓储收尾组不出正文块（blocks 为空 ⇒ 秒回空消息或坏流报错）。
        const deltas: string[] = [];
        const outcome = await driveAnthropicStream(['data:{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n'], {
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        });
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.deepEqual(deltas, ["Hi"]);
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]!.type, "text");
        }
    });

    it("SSE-DATA-NS-02: 有空格形态不回归", async () => {
        const outcome = await driveAnthropicStream(['data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n']);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]!.type, "text");
        }
    });

    it("T3: incremental text, thinking, and tool_use", async () => {
        const deltas: string[] = [];
        const toolUses: unknown[] = [];
        const outcome = await driveAnthropicStream(
            [
                [
                    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"think"}}',
                    "",
                    'data: {"type":"content_block_start","content_block":{"type":"tool_use","id":"t1","name":"read"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"\\"/a\\"}"}}',
                    "",
                    'data: {"type":"content_block_stop"}',
                    "",
                ].join("\n"),
            ],
            {
                onStream: (ev) => {
                    if (ev.type === "CHAT:TEXT_DELTA") {
                        deltas.push(ev.text);
                    }
                    if (ev.type === "CHAT:TOOL_USE") {
                        toolUses.push(ev);
                    }
                },
            },
        );
        assert.equal(outcome.kind, "completed");
        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(toolUses.length, 1);
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.filter((b) => b.type === "text").length, 1);
            assert.equal(blocks.filter((b) => b.type === "thinking").length, 1);
            assert.equal(blocks.filter((b) => b.type === "tool_use").length, 1);
        }
    });

    it("accumulates signature_delta fragments into signature", async () => {
        const outcome = await driveAnthropicStream(
            [
                [
                    'data: {"type":"content_block_start","content_block":{"type":"thinking","thinking":""}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"signature_delta","signature":"sig"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"signature_delta","signature":"-part2"}}',
                    "",
                    'data: {"type":"content_block_stop"}',
                    "",
                ].join("\n"),
            ],
        );
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]?.type, "thinking");
            if (blocks[0]?.type === "thinking") {
                assert.equal(blocks[0].text, "plan");
                assert.equal(blocks[0].signature, "sig-part2");
            }
        }
    });

    it("preserves block order: thinking before tool_use", async () => {
        const outcome = await driveAnthropicStream(
            [
                [
                    'data: {"type":"content_block_start","content_block":{"type":"thinking","thinking":""}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"t"}}',
                    "",
                    'data: {"type":"content_block_stop"}',
                    "",
                    'data: {"type":"content_block_start","content_block":{"type":"tool_use","id":"t1","name":"read"}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{}"}}',
                    "",
                    'data: {"type":"content_block_stop"}',
                    "",
                ].join("\n"),
            ],
        );
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 2);
            assert.equal(blocks[0]?.type, "thinking");
            assert.equal(blocks[1]?.type, "tool_use");
        }
    });

    it("parses redacted_thinking content block", async () => {
        const outcome = await driveAnthropicStream(['data: {"type":"content_block_start","content_block":{"type":"redacted_thinking","data":"blob"}}\n\n', "data: {\"type\":\"content_block_stop\"}\n\n"]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]?.type, "redacted_thinking");
            if (blocks[0]?.type === "redacted_thinking") {
                assert.equal(blocks[0].data, "blob");
            }
        }
    });

    it("SSE-MAL-01: only malformed lines throw on finish", async () => {
        // 坏流判定在仓储收尾回调：一个内容块都没有、却遇到过坏行 ⇒ PROVIDER_MALFORMED_SSE。
        const outcome = await driveAnthropicStream(["data: {bad\n\n"]);
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_MALFORMED_SSE"));
        }
    });

    it("SSE-MAL-02: malformed line with valid text", async () => {
        // 坏行与正文行混在一条流里：有正文块 ⇒ 正常收尾（坏行只计数不致错）。
        const outcome = await driveAnthropicStream(["data: oops\n\n", 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ok"}}\n\n']);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
        }
    });

    it("T-ITA-02 / TU-04: invalid partial_json on block stop degrades, no throw", async () => {
        const outcome = await driveAnthropicStream(
            [
                [
                    "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"id\":\"t1\",\"name\":\"read\"}}",
                    "",
                    "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{bad\"}}",
                    "",
                    "data: {\"type\":\"content_block_stop\"}",
                    "",
                ].join("\n"),
            ],
        );
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            const toolUse = blocks.find((b) => b.type === "tool_use");
            assert.ok(toolUse && toolUse.type === "tool_use");
            assert.equal(toolUse.id, "t1");
            assert.equal(toolUse.invalidArguments, "{bad");
            assert.deepEqual(toolUse.input, {});
        }
    });

    it("T-S2: message_start 输入侧 + message_delta 累计 output 合并后都在", async () => {
        const outcome = await driveAnthropicStream(
            [
                [
                    'data: {"type":"message_start","message":{"model":"claude-sonnet-4","usage":{"input_tokens":100,"cache_read_input_tokens":60,"cache_creation_input_tokens":30,"output_tokens":1}}}',
                    "",
                    'data: {"type":"content_block_start","content_block":{"type":"text","text":""}}',
                    "",
                    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
                    "",
                    'data: {"type":"content_block_stop"}',
                    "",
                    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":42}}',
                    "",
                ].join("\n"),
            ],
        );
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { usage } = outcome.value;
            assert.equal(usage?.promptTokens, 100);
            assert.equal(usage?.completionTokens, 42);
            assert.equal(usage?.totalTokens, 142);
            assert.equal(usage?.cacheReadTokens, 60);
            assert.equal(usage?.cacheCreationTokens, 30);
        }
    });

    it("T-S2: 只有 message_start 没有 message_delta（中途断流）时输入侧仍在", async () => {
        // 用户停止：只有 message_start 的输入侧用量也要保留在收尾结果里。
        let endResult: LlmChatResult | undefined;
        const outcome = await driveAnthropicStream(['data: {"type":"message_start","message":{"model":"claude-sonnet-4","usage":{"input_tokens":100,"cache_read_input_tokens":60}}}\n\n'], {
            cancel: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:END") {
                    endResult = ev.result;
                }
            },
        });
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        const { usage } = endResult!;
        assert.equal(usage?.promptTokens, 100);
        assert.equal(usage?.cacheReadTokens, 60);
    });

    it("T-S2: 双槽皆空时降级 {streamed:true,aborted:true} 且不抛错", async () => {
        // 用户停止且一片未喂：用量两个槽都空 ⇒ 收尾结果不带 usage，且不抛错。
        let endResult: LlmChatResult | undefined;
        const outcome = await driveAnthropicStream([], {
            cancel: true,
            onStream: (ev) => {
                if (ev.type === "CHAT:END") {
                    endResult = ev.result;
                }
            },
        });
        assert.equal(outcome.kind, "cancelled");
        assert.ok(endResult);
        assert.equal(endResult!.usage, undefined);
    });

    it("T-M1: message_delta 携带累计 output_tokens 时逐条 emit usage 事件（completionTokens 随 delta 增长）", () => {
        // usage 事件是累积器在 absorb 途中逐条 emit 的行为，不涉及收尾 ⇒ 留在累积器级。
        const state = new AnthropicReplyState();
        const usageEvents: Array<{ completionTokens?: number }> = [];
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:USAGE") {
                usageEvents.push(ev.usage ?? {});
            }
        };
        AnthropicReplyAccumulator.absorb(state,
            [
                // message_start 的输出侧（1）不 emit——emit 只挂 message_delta 分支
                'data: {"type":"message_start","message":{"model":"claude-sonnet-4","usage":{"input_tokens":100,"output_tokens":1}}}',
                "",
                'data: {"type":"content_block_start","content_block":{"type":"text","text":""}}',
                "",
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}',
                "",
                'data: {"type":"message_delta","delta":{"stop_reason":null},"usage":{"output_tokens":17}}',
                "",
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":" there"}}',
                "",
                'data: {"type":"message_delta","delta":{"stop_reason":null},"usage":{"output_tokens":42}}',
                "",
                // 累计值未变：不重发
                'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":42}}',
                "",
            ].join("\n"),
            onStream,
        );
        assert.deepEqual(
            usageEvents.map((u) => u.completionTokens),
            [17, 42],
        );
    });

    it("T-M1: message_delta 缺 usage 或缺 output_tokens 时不 emit", () => {
        const state = new AnthropicReplyState();
        let usageCount = 0;
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:USAGE") {
                usageCount += 1;
            }
        };
        AnthropicReplyAccumulator.absorb(state,
            [
                'data: {"type":"message_delta","delta":{"stop_reason":null}}',
                "",
                'data: {"type":"message_delta","delta":{"stop_reason":null},"usage":{"output_tokens":5}}',
                "",
            ].join("\n"),
            onStream,
        );
        assert.equal(usageCount, 1);
    });
});