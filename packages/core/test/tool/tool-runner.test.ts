import { completedValue } from "../helpers/in-flight-value.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  Cancelled, Failed  } from "../../src/api/common/errors/outcome.js";
import {  InFlightRequest  } from "../../src/api/common/cancel/in-flight-request.js";
import type { ToolSchema, TurnTool } from "../../src/internal/domain/model/tool/tool.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";

function turnTool(spec: {
    readonly name: string;
    readonly description?: string;
    readonly inputSchema: ToolSchema;
    readonly outputSchema?: ToolSchema;
    readonly run: (input: unknown) => Promise<Result<unknown, AppError>>;
}): TurnTool {
    return {
        name: spec.name,
        description: spec.description ?? spec.name,
        inputSchema: spec.inputSchema,
        ...(spec.outputSchema != null ? { outputSchema: spec.outputSchema } : {}),
        run: (input: unknown) => InFlightRequest.wrap(spec.run(input)),
    };
}

async function callResult(runner: ToolRunner, tool: TurnTool, input: unknown): Promise<Result<unknown, AppError>> {
    return completedValue(runner.call(tool, input));
}

describe("ToolRunner", () => {
    it("不在本轮工具数组里的名字 → TOOL_NOT_FOUND", async () => {
        const runner = new ToolRunner();
        const outcomes = await completedValue(runner.runParallel([{ name: "no.such.tool", input: {} }], []));
        const outcome = outcomes[0]!;
        assert.ok(!outcome.ok && AppErrorOps.is(outcome.error, "TOOL_NOT_FOUND"));
    });

    it("工具交回 Failed / Cancelled 原样透传，原因不抹平", async () => {
        const runner = new ToolRunner();
        const failure = new AppError("TOOL_FAILED", { toolName: "f" });
        const failedTool: TurnTool = {
            name: "f",
            description: "f",
            inputSchema: { type: "object", properties: {} },
            run: () => ({ result: Promise.resolve(new Failed(failure)), abort: () => {} }),
        };
        const cancelledTool: TurnTool = {
            name: "c",
            description: "c",
            inputSchema: { type: "object", properties: {} },
            run: () => ({ result: Promise.resolve(new Cancelled("timeout")), abort: () => {} }),
        };
        const failed = await runner.call(failedTool, {}).result;
        assert.ok(failed.kind === "failed" && failed.error === failure);
        const cancelled = await runner.call(cancelledTool, {}).result;
        assert.ok(cancelled.kind === "cancelled" && cancelled.reason === "timeout");
        const outcomes = await completedValue(runner.runParallel(
            [{ name: "f", input: {} }, { name: "c", input: {} }],
            [failedTool, cancelledTool],
        ));
        assert.deepEqual(outcomes[0], { ok: false, error: failure });
        assert.ok(!outcomes[1]!.ok && "kind" in outcomes[1]! && outcomes[1]!.kind === "cancelled" && outcomes[1]!.reason === "timeout");
    });

    it("T-T1: 工具入参不符合声明的 JSON Schema → TOOL_INVALID_ARGUMENT，带 issues", async () => {
        const tool = turnTool({
            name: "test.sum",
            description: "sum",
            inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
            outputSchema: { type: "object", properties: { sum: { type: "number" } }, required: ["sum"] },
            async run(input) {
                const { a, b } = input as { a: number; b: number };
                return Result.ok({ sum: a + b });
            },
        });
        const runner = new ToolRunner();
        const result = await callResult(runner, tool, { a: 1 });
        assert.ok(!result.ok);
        assert.ok(
            AppErrorOps.is(result.error) && result.error.key.startsWith("TOOL_") &&
            result.error.key === "TOOL_INVALID_ARGUMENT" &&
            result.error.details?.toolName === "test.sum" &&
            Array.isArray(result.error.details?.issues) && (result.error.details.issues as unknown[]).length > 0,
        );
    });

    it("T-T3: 工具没有 outputSchema → run 的成功值原样返回（不做出参校验）", async () => {
        const tool = turnTool({
            name: "ext.weird",
            description: "external tool",
            inputSchema: { type: "object", properties: {} },
            async run() {
                return Result.ok({ anything: [1, "two", { three: null }] });
            },
        });
        const runner = new ToolRunner();
        const out = unwrap(await callResult(runner, tool, { q: 1 }));
        assert.deepEqual(out, { anything: [1, "two", { three: null }] });
    });

    it("wraps thrown errors as FAILED and preserves cause", async () => {
        const tool = turnTool({
            name: "test.fail",
            description: "fail",
            inputSchema: { type: "object", properties: {} },
            async run() {
                throw new Error("boom");
            },
        });
        const runner = new ToolRunner();
        // 工具闭包 throw（未知异常）经 normalizeToolFailure 收进 Err（与工具闭包 Err 同一出口）。
        const result = await callResult(runner, tool, {});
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
        const tool = turnTool({
            name: "test.badOutput",
            description: "bad output",
            inputSchema: { type: "object", properties: {} },
            outputSchema: { type: "object", properties: { ok: { const: true } }, required: ["ok"] },
            async run() {
                return Result.ok({ ok: false });
            },
        });
        const runner = new ToolRunner();
        const result = await callResult(runner, tool, {});
        assert.ok(!result.ok && AppErrorOps.is(result.error, "TOOL_FAILED"));
    });
});
