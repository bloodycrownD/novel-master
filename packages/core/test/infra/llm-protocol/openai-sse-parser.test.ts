import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import { describe, it } from "node:test";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import { OpenaiReplyCoalescer } from "../../../src/internal/domain/component/llm/openai/openai-reply.coalescer.js";
import { OpenaiReplyStateTracker } from "../../../src/internal/domain/component/llm/openai/openai-reply-state.tracker.js";
import type { LlmChatResult, LlmStreamEvent } from "../../../src/api/model/llm/index.js";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";

/**
 * 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流落定，取回最终 outcome。
 * `cancel=true` 让流以「用户停止」落定（走仓储 cancelled 分支）；否则正常结束（走仓储正常收尾回调）。
 * `onStream` 原样作为 req.onStream 传给仓储，途中所有事件（含收尾的 EndStreamEvent）都从这里收——
 * 取消时 Cancelled 分支不带值，半截结果只能从 EndStreamEvent 上取。
 */
async function driveOpenaiStream(
    chunks: readonly string[],
    opts?: { readonly cancel?: boolean; readonly onStream?: (event: LlmStreamEvent) => void },
): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (_request: HttpRequest, onChunk: (chunk: string) => void) => {
            emitChunk = onChunk;
            return { result: new Promise<Outcome<Result<void, Error>>>((r) => { resolve = r; }), abort: () => {} };
        },
    };
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", http as never);
    const repository = new OpenaiProtocolRepository();
    const request = repository.chat({ baseUrl: "https://x/v1", apiKey: "k", vendorModelId: "m", history: [], stream: true, onStream: opts?.onStream });
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(opts?.cancel === true ? new Cancelled("user-stop") : new Completed(Result.ok(undefined)));
    return request.result;
}

describe("openai-sse-parser", () => {
    it("SSE-DATA-NS-01: `data:` 无空格形态不再被整流静默丢弃", async () => {
        // 牙齿：把 SseDataLine.parse 改回 `startsWith("data: ")` 形态，这条必红——
        // 无空格行拿不到 text 片段，真仓储收尾组不出正文块（blocks 为空 ⇒ 秒回空消息或坏流报错）。
        const deltas: string[] = [];
        const outcome = await driveOpenaiStream(['data:{"choices":[{"delta":{"content":"Hi"}}]}\n\n'], {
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
        // 防「改成只认无空格」这种反向错修。
        const outcome = await driveOpenaiStream(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n']);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0]!.type, "text");
        }
    });

    it("SSE-01: incremental text deltas", async () => {
        const deltas: string[] = [];
        const outcome = await driveOpenaiStream(
            ['data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n'],
            {
                onStream: (ev) => {
                    if (ev.type === "CHAT:TEXT_DELTA") {
                        deltas.push(ev.text);
                    }
                },
            },
        );
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.deepEqual(deltas, ["Hel", "lo"]);
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            if (blocks[0]!.type === "text") {
                assert.equal(blocks[0].text, "Hello");
            }
        }
    });

    it("SSE-02: chunk split mid-line across feeds", async () => {
        const deltas: string[] = [];
        const outcome = await driveOpenaiStream(['data: {"choices":[{"delta":{"content":"A', 'B"}}]}\n\n'], {
            onStream: (ev) => {
                if (ev.type === "CHAT:TEXT_DELTA") {
                    deltas.push(ev.text);
                }
            },
        });
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.deepEqual(deltas, ["AB"]);
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            if (blocks[0]!.type === "text") {
                assert.equal(blocks[0].text, "AB");
            }
        }
    });

    it("SSE-03: [DONE] and usage from final chunk", async () => {
        const outcome = await driveOpenaiStream([
            [
                'data: {"choices":[{"delta":{"content":"Hi"}}]}',
                "",
                'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}',
                "",
                "data: [DONE]",
                "",
            ].join("\n"),
        ]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { usage } = outcome.value;
            assert.equal(usage?.promptTokens, 5);
            assert.equal(usage?.completionTokens, 1);
            assert.equal(usage?.totalTokens, 6);
        }
    });

    it("SSE-04: tool delta accumulated by index", async () => {
        const toolUses: Array<{ name: string; input: Record<string, unknown> }> = [];
        const chunk1 = { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read", arguments: '{"path":' } }] } }] };
        const chunk2 = { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"/tmp/x"}' } }] } }] };
        const outcome = await driveOpenaiStream([`data: ${JSON.stringify(chunk1)}\n\n`, `data: ${JSON.stringify(chunk2)}\n\n`], {
            onStream: (ev) => {
                if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") {
                    toolUses.push({ name: ev.block.name, input: ev.block.input });
                }
            },
        });
        assert.equal(outcome.kind, "completed");
        assert.equal(toolUses.length, 1);
        assert.equal(toolUses[0]!.name, "read");
        assert.equal(toolUses[0]!.input.path, "/tmp/x");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            const toolBlock = blocks.find((b) => b.type === "tool_use");
            assert.ok(toolBlock && toolBlock.type === "tool_use");
            assert.equal(toolBlock.input.path, "/tmp/x");
        }
    });

    it("SSE-MAL-01: only malformed lines throw on finish", async () => {
        // 坏流判定在仓储收尾回调：一个内容块都没有、却遇到过坏行 ⇒ PROVIDER_MALFORMED_SSE。
        const outcome = await driveOpenaiStream(["data: {not-json\n\n"]);
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_MALFORMED_SSE"));
        }
    });

    it("SSE-MAL-02: malformed plus valid text still yields blocks", async () => {
        // 坏行与正文行混在一条流里：有正文块 ⇒ 正常收尾（坏行只计数不致错）。
        const outcome = await driveOpenaiStream(['data: bad\n\n', 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n']);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            assert.equal(blocks.length, 1);
            if (blocks[0]!.type === "text") {
                assert.equal(blocks[0].text, "ok");
            }
        }
    });

    it("TU-01: tool-use after second arguments chunk before finish", () => {
        // 增量 tool-use 时序是累积器在 absorb 途中的行为：参数未拼完整不 emit、拼完整才 emit。
        // 这条逐片喂、看事件数 0→1 的跳变，故留在累积器级（真仓储驱动是一次性喂完，看不到中间态）；不做收尾。
        const state = new OpenaiReplyStateTracker();
        const toolUses: unknown[] = [];
        const onStream = (ev: LlmStreamEvent) => {
            if (ev.type === "CHAT:BLOCK_END" && ev.block.type === "tool_use") {
                toolUses.push(ev.block);
            }
        };
        const chunk1 = JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read", arguments: "{\"path\":" } }] } }] });
        const chunk2 = JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "\"/z\"}" } }] } }] });
        OpenaiReplyCoalescer.absorb(state, "data: " + chunk1 + "\n\n", onStream);
        assert.equal(toolUses.length, 0);
        OpenaiReplyCoalescer.absorb(state, "data: " + chunk2 + "\n\n", onStream);
        assert.equal(toolUses.length, 1);
    });

    it("T-ITA-01 / TU-04: invalid tool JSON at finish degrades, no throw", async () => {
        const bad = JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read", arguments: "{bad" } }] } }] });
        const outcome = await driveOpenaiStream(["data: " + bad + "\n\n"]);
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            const { blocks } = outcome.value;
            const toolUse = blocks.find((b) => b.type === "tool_use");
            assert.ok(toolUse && toolUse.type === "tool_use");
            assert.equal(toolUse.id, "c1");
            assert.equal(toolUse.name, "read");
            assert.equal(toolUse.invalidArguments, "{bad");
            assert.deepEqual(toolUse.input, {});
        }
    });

    it("T-M3: 协议层流中零 usage 事件；usage 终值只在收尾结果（done 结果由 runner 补发）", async () => {
        const eventTypes: string[] = [];
        const outcome = await driveOpenaiStream(
            [
                [
                    'data: {"choices":[{"delta":{"content":"Hel"}}]}',
                    "",
                    'data: {"choices":[{"delta":{"content":"lo"}}]}',
                    "",
                    // 协议限制：usage 只随最后一块到达（常为空 choices）——流中不 emit
                    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}',
                    "",
                    "data: [DONE]",
                    "",
                ].join("\n"),
            ],
            {
                onStream: (ev) => {
                    eventTypes.push(ev.type);
                },
            },
        );
        assert.ok(
            !eventTypes.includes("CHAT:USAGE"),
            "openai 协议层流中不应 emit usage 事件（含最后一块携带 usage 时）",
        );
        // 终值出口锁定：done 的 LlmChatResult.usage 来自收尾结果
        assert.equal(outcome.kind, "completed");
        if (outcome.kind === "completed") {
            assert.equal(outcome.value.usage?.completionTokens, 2);
        }
    });
});