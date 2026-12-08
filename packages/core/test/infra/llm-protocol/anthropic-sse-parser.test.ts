import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  AnthropicSseParser  } from "../../../src/internal/domain/repo/llm/anthropic-sse-parser.js";
import {  UsageParser  } from "../../../src/internal/domain/repo/llm/usage-parser.js";

describe("anthropic-sse-parser", () => {
    it("SSE-DATA-NS-01: `data:` 无空格形态不再被整流静默丢弃", () => {
        // 牙齿：把 parseSseDataLine 改回 `startsWith("data: ")` 形态，这条必红
        // （blocks 长度为 0，且 malformedLineCount 仍为 0 ⇒ 不抛错）。
        const deltas: string[] = [];
        const onStream = (ev: { type: string; text?: string }) => {
            if (ev.type === "text-delta" && ev.text != null) {
                deltas.push(ev.text);
            }
        };
        const parser = AnthropicSseParser.create({ onStream });

        parser.feed('data:{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n');
        const { blocks } = parser.finish();
        assert.equal(blocks.length, 1);
        assert.equal((blocks[0] as { text: string }).text, "Hi");
        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(parser.state.malformedLineCount, 0);
    });

    it("SSE-DATA-NS-02: 有空格形态不回归", () => {
        const parser = AnthropicSseParser.create();
        parser.feed('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n');
        const { blocks } = parser.finish();
        assert.equal(blocks.length, 1);
        assert.equal((blocks[0] as { text: string }).text, "Hi");
    });

    it("T3: incremental text, thinking, and tool_use", () => {
        const deltas: string[] = [];
        const toolUses: unknown[] = [];
        const onStream = (ev: {
            type: string;
            text?: string;
            name?: string;
            input?: Record<string, unknown>;
        }) => {
            if (ev.type === "text-delta" && ev.text != null) {
                deltas.push(ev.text);
            }
            if (ev.type === "tool-use") {
                toolUses.push(ev);
            }
        };
        const parser = AnthropicSseParser.create({ onStream });

        parser.feed(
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
        );

        const { blocks } = parser.finish();
        assert.deepEqual(deltas, ["Hi"]);
        assert.equal(toolUses.length, 1);
        assert.equal(blocks.filter((b) => b.type === "text").length, 1);
        assert.equal(blocks.filter((b) => b.type === "thinking").length, 1);
        assert.equal(blocks.filter((b) => b.type === "tool_use").length, 1);
    });

    it("accumulates signature_delta fragments into thinkingSignature", () => {
        const parser = AnthropicSseParser.create();
        parser.feed(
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
        );
        const { blocks } = parser.finish();
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "plan");
            assert.equal(blocks[0].thinkingSignature, "sig-part2");
        }
    });

    it("preserves block order: thinking before tool_use", () => {
        const parser = AnthropicSseParser.create();
        parser.feed(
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
        );
        const { blocks } = parser.finish();
        assert.equal(blocks.length, 2);
        assert.equal(blocks[0]?.type, "thinking");
        assert.equal(blocks[1]?.type, "tool_use");
    });

    it("parses redacted_thinking content block", () => {
        const parser = AnthropicSseParser.create();
        parser.feed(
            [
                'data: {"type":"content_block_start","content_block":{"type":"redacted_thinking","data":"blob"}}',
                "",
                'data: {"type":"content_block_stop"}',
                "",
            ].join("\n"),
        );
        const { blocks } = parser.finish();
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "redacted_thinking");
        if (blocks[0]?.type === "redacted_thinking") {
            assert.equal(blocks[0].data, "blob");
        }
    });
    it("SSE-MAL-01: only malformed lines throw on finish", () => {
        const parser = AnthropicSseParser.create();
        parser.feed("data: {bad\n\n");
        assert.throws(
            () => parser.finish(),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "PROVIDER_MALFORMED_SSE"));
                return true;
            },
        );
    });

    it("SSE-MAL-02: malformed line with valid text", () => {
        const parser = AnthropicSseParser.create();
        parser.feed("data: oops\n\n");
        parser.feed("data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\n");
        const { blocks } = parser.finish();
        assert.equal(parser.state.malformedLineCount, 1);
        assert.equal(blocks.length, 1);
    });

    it("T-ITA-02 / TU-04: invalid partial_json on block stop degrades, no throw", () => {
        const parser = AnthropicSseParser.create();
        parser.feed(
            [
                "data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"id\":\"t1\",\"name\":\"read\"}}",
                "",
                "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{bad\"}}",
                "",
                "data: {\"type\":\"content_block_stop\"}",
                "",
            ].join("\n"),
        );
        const { blocks, degradedToolCalls } = parser.finish();
        assert.equal(degradedToolCalls.length, 1);
        assert.equal(degradedToolCalls[0]!.id, "t1");
        assert.equal(degradedToolCalls[0]!.reason, "INVALID_TOOL_ARGUMENTS");
        const toolUse = blocks.find((b) => b.type === "tool_use");
        assert.ok(toolUse && toolUse.type === "tool_use");
        assert.deepEqual(toolUse.input, {});
    });

    it("T-S2: message_start 输入侧 + message_delta 累计 output 合并后都在", () => {
        const parser = AnthropicSseParser.create();
        parser.feed(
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
        );
        const { streamRaw } = parser.finish();
        const usage = UsageParser.parse("anthropic", streamRaw);
        assert.equal(usage?.promptTokens, 100);
        assert.equal(usage?.completionTokens, 42);
        assert.equal(usage?.totalTokens, 142);
        assert.equal(usage?.cacheReadTokens, 60);
        assert.equal(usage?.cacheCreationTokens, 30);
        const raw = streamRaw as Record<string, unknown>;
        assert.equal(raw.model, "claude-sonnet-4");
        assert.deepEqual(raw.delta, { stop_reason: "end_turn", stop_sequence: null });
    });

    it("T-S2: 只有 message_start 没有 message_delta（中途断流）时输入侧仍在", () => {
        const parser = AnthropicSseParser.create();
        parser.feed('data: {"type":"message_start","message":{"model":"claude-sonnet-4","usage":{"input_tokens":100,"cache_read_input_tokens":60}}}\n\n');
        const { streamRaw } = parser.finishPartial();
        const usage = UsageParser.parse("anthropic", streamRaw);
        assert.equal(usage?.promptTokens, 100);
        assert.equal(usage?.cacheReadTokens, 60);
    });

    it("T-S2: 双槽皆空时降级 {streamed:true,aborted:true} 且不抛错", () => {
        const parser = AnthropicSseParser.create();
        const { streamRaw } = parser.finishPartial();
        assert.deepEqual(streamRaw, { streamed: true, aborted: true });
        assert.equal(UsageParser.parse("anthropic", streamRaw), undefined);
    });

    it("T-M1: message_delta 携带累计 output_tokens 时逐条 emit usage 事件（completionTokens 随 delta 增长）", () => {
        const usageEvents: Array<{ completionTokens?: number }> = [];
        const onStream = (ev: { type: string; usage?: { completionTokens?: number } }) => {
            if (ev.type === "usage") {
                usageEvents.push(ev.usage ?? {});
            }
        };
        const parser = AnthropicSseParser.create({ onStream });

        parser.feed(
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
        );

        assert.deepEqual(
            usageEvents.map((u) => u.completionTokens),
            [17, 42],
        );
    });

    it("T-M1: message_delta 缺 usage 或缺 output_tokens 时不 emit", () => {
        let usageCount = 0;
        const onStream = (ev: { type: string }) => {
            if (ev.type === "usage") {
                usageCount += 1;
            }
        };
        const parser = AnthropicSseParser.create({ onStream });
        parser.feed(
            [
                'data: {"type":"message_delta","delta":{"stop_reason":null}}',
                "",
                'data: {"type":"message_delta","delta":{"stop_reason":null},"usage":{"output_tokens":5}}',
                "",
            ].join("\n"),
        );
        assert.equal(usageCount, 1);
    });

});
