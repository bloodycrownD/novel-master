import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  OpenaiContentMapper  } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-content-mapper.js";
import {  OpenaiSseParser  } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-sse-parser.js";

describe("openAiStreamAccumulatorsToPartialBlocks", () => {
    it("keeps partial thinking without empty text block", () => {
        const parser = new OpenaiSseParser();
        parser.state.thinkingParts.push("half thought");
        const blocks = OpenaiContentMapper.streamAccumulatorsToPartialBlocks(parser.state);
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0]?.type, "thinking");
        if (blocks[0]?.type === "thinking") {
            assert.equal(blocks[0].text, "half thought");
        }
    });

    it("returns empty when nothing streamed", () => {
        const parser = new OpenaiSseParser();
        assert.deepEqual(OpenaiContentMapper.streamAccumulatorsToPartialBlocks(parser.state), []);
    });

    it("T-partial-abort: 流中带标签 mid-stream 不丢字、不 panic，标签留在 text", () => {
        const parser = new OpenaiSseParser();
        OpenaiContentMapper.streamDeltaToEvents({ content: "<thought>half" }, parser.state);
        OpenaiContentMapper.streamDeltaToEvents({ content: " thought</thought>可见" }, parser.state);
        parser.state.thinkingParts.push("structured");

        const blocks = OpenaiContentMapper.streamAccumulatorsToPartialBlocks(parser.state);
        const thinking = blocks.find((b) => b.type === "thinking");
        const text = blocks.find((b) => b.type === "text");
        assert.ok(thinking && thinking.type === "thinking");
        assert.ok(text && text.type === "text");
        assert.equal(thinking.text, "structured");
        assert.equal(text.text, "<thought>half thought</thought>可见");
    });
});
