import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AnthropicToolNames  } from "../../../src/internal/infra/llm-protocol/logic/anthropic-tool-names.js";
import {  AnthropicAdapter  } from "../../../src/internal/domain/repo/llm/anthropic.adapter.js";

describe("anthropic tool name wire encoding", () => {
    it("leaves wire-safe names unchanged", () => {
        assert.equal(AnthropicToolNames.toWireToolName("read"), "read");
        assert.equal(AnthropicToolNames.toWireToolName("vfs_read"), "vfs_read");
    });

    it("replaces dots with underscores", () => {
        assert.equal(AnthropicToolNames.toWireToolName("foo.bar"), "foo_bar");
    });

    it("detects when encoding is needed", () => {
        assert.equal(AnthropicToolNames.toolsNeedWireEncoding(["foo.bar"]), true);
        assert.equal(AnthropicToolNames.toolsNeedWireEncoding(["read"]), false);
    });

    it("round-trips canonical names via adapter wire mapping", () => {
        const req = {
            tools: [{ name: "foo.bar" }, { name: "read" }],
            scope: { signal: new AbortController().signal },
        } as unknown as Parameters<typeof AnthropicAdapter.resolveToolNameWire>[0];
        const wire = AnthropicAdapter.resolveToolNameWire(req);
        assert.ok(wire, "dotted tool names must activate wire encoding");
        assert.equal(wire.toWire("foo.bar"), "foo_bar");
        assert.equal(wire.fromWire("foo_bar"), "foo.bar");
        assert.equal(wire.fromWire("read"), "read");
    });
});
