import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DoomLoopDetector } from "../../src/internal/domain/component/agent/doom-loop-detector.js";
import { ToolUseBlock } from "../../src/api/model/message/content-block.js";

const call = (name: string, input: Record<string, unknown> = {}) => new ToolUseBlock(`${name}-${Math.random()}`, name, input);
const step = (...blocks: ToolUseBlock[]) => blocks;

describe("死循环检测：相同调用连续三次", () => {
    it("每步发一个相同的调用，第三步判定", () => {
        const detector = new DoomLoopDetector();
        assert.ok(detector.checkStep(step(call("read", { path: "a.md" }))).ok);
        assert.ok(detector.checkStep(step(call("read", { path: "a.md" }))).ok);
        const third = detector.checkStep(step(call("read", { path: "a.md" })));
        assert.ok(!third.ok);
        assert.equal(third.error.name, "AGENT_DOOM_LOOP");
    });

    it("单步并行发出三个相同的调用，同样判定", () => {
        const result = new DoomLoopDetector().checkStep(step(call("grep", { q: "x" }), call("grep", { q: "x" }), call("grep", { q: "x" })));
        assert.ok(!result.ok);
    });

    it("中间穿插一个不同的调用，连击从头数", () => {
        const detector = new DoomLoopDetector();
        detector.checkStep(step(call("read", { path: "a.md" }), call("read", { path: "a.md" })));
        assert.ok(detector.checkStep(step(call("grep", { q: "x" }))).ok);
        assert.ok(detector.checkStep(step(call("read", { path: "a.md" }), call("read", { path: "a.md" }))).ok);
    });

    it("同一个工具但入参不同，不算连击", () => {
        const result = new DoomLoopDetector().checkStep(step(call("read", { path: "a.md" }), call("read", { path: "b.md" }), call("read", { path: "c.md" })));
        assert.ok(result.ok);
    });

    it("两个调用来回交替不在检测范围内（由 maxSteps 兜底）", () => {
        const detector = new DoomLoopDetector();
        for (let i = 0; i < 4; i += 1) {
            assert.ok(detector.checkStep(step(call("read", { path: "a.md" }))).ok);
            assert.ok(detector.checkStep(step(call("grep", { q: "x" }))).ok);
        }
    });
});
