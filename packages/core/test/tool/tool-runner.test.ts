import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";

describe("ToolRunner", () => {
    it("throws NOT_FOUND for missing tool", async () => {
        mountToolRegistry();
        const runner = new ToolRunner();
        await rejectsErr(
            () => runner.call("no.such.tool", {}, {}),
            (e) => AppErrorOps.is(e, "TOOL_NOT_FOUND"),
        );
    });

    it("T-T1: 工具入参不符合声明的 JSON Schema → TOOL_INVALID_ARGUMENT，带 issues", async () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "test.sum",
            description: () => "sum",
            inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
            outputSchema: { type: "object", properties: { sum: { type: "number" } }, required: ["sum"] },
            async run(input: { a: number; b: number }) {
                return Result.ok({ sum: input.a + input.b });
            },
        });
        const runner = new ToolRunner();
        await rejectsErr(
            () => runner.call("test.sum", { a: 1 }, {}),
            (e) =>
                AppErrorOps.is(e) && e.key.startsWith("TOOL_") &&
                e.key === "TOOL_INVALID_ARGUMENT" &&
                e.details?.toolName === "test.sum" &&
                Array.isArray(e.details?.issues) && (e.details.issues as unknown[]).length > 0,
        );
    });

    it("T-T3: 工具没有 outputSchema → run 的成功值原样返回（不做出参校验）", async () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "ext.weird",
            description: () => "external tool",
            inputSchema: { type: "object", properties: {} },
            async run() {
                return Result.ok({ anything: [1, "two", { three: null }] });
            },
        });
        const runner = new ToolRunner();
        const out = unwrap(await runner.call("ext.weird", { q: 1 }, {}));
        assert.deepEqual(out, { anything: [1, "two", { three: null }] });
    });

    it("wraps thrown errors as FAILED and preserves cause", async () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "test.fail",
            description: () => "fail",
            inputSchema: { type: "object", properties: {} },
            async run() {
                throw new Error("boom");
            },
        });
        const runner = new ToolRunner();
        // 工具闭包 throw（未知异常）经 normalizeToolFailure 收进 Err（与工具闭包 Err 同一出口）。
        const result = await runner.call("test.fail", {}, {});
        assert.ok(!result.ok, "工具闭包 throw 应收进 Err");
        const e = result.error;
        assert.ok(
            AppErrorOps.is(e) && e.key.startsWith("TOOL_") &&
            e.key === "TOOL_FAILED" &&
            e.details?.toolName === "test.fail" &&
            (e.cause as Error | undefined)?.message === "boom",
        );
    });

    it("出参不符合 outputSchema → TOOL_FAILED", async () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "test.badOutput",
            description: () => "bad output",
            inputSchema: { type: "object", properties: {} },
            outputSchema: { type: "object", properties: { ok: { const: true } }, required: ["ok"] },
            async run() {
                return Result.ok({ ok: false });
            },
        });
        const runner = new ToolRunner();
        await rejectsErr(
            () => runner.call("test.badOutput", {}, {}),
            (e) => AppErrorOps.is(e, "TOOL_FAILED"),
        );
    });
});

