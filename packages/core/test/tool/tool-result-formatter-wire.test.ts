/**
 * R2-A：普通 Error 作为失败原因（details.cause）经线上序列化往返后不丢失。
 *
 * @module test/tool/tool-result-formatter-wire
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { ToolResultBlock } from "../../src/api/model/message/content-block.js";
import { MessageContentCodec } from "../../src/internal/domain/component/message/message-content.codec.js";
import { ToolResultFormatter } from "../../src/internal/domain/component/tool/tool-result.formatter.js";

describe("错误线上序列化保留普通 Error 的 message（R2-A）", () => {
    it("details.cause 是普通 Error：经 MessageContentCodec 往返后 forLlm 与 summarize 都能取出 message", () => {
        const block: ToolResultBlock = {
            type: "tool_result",
            toolUseId: "tu-fail-wire-cause",
            tool: "read",
            result: Result.err(new AppError("TOOL_FAILED", { toolName: "read", cause: new Error("磁盘炸了"), detail: "Tool failed: read" })),
        };
        const parsed = MessageContentCodec.parse(MessageContentCodec.stringify({ blocks: [block] }));
        assert.ok(parsed.ok);
        const loaded = parsed.value.blocks[0] as ToolResultBlock;
        assert.equal(ToolResultFormatter.forLlm(loaded), "Error: 磁盘炸了");
        assert.equal(ToolResultFormatter.summarize(loaded), "磁盘炸了");
    });
});
