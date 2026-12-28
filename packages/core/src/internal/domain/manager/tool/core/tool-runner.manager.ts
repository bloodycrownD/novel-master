/**
 * 工具执行器（ToolRunner）：按名字从全局工具登记表取工具，做入参 schema 校验、
 * 路径白名单二次校验与并发批调度，并把失败统一归一化成 TOOL_* 错误。工具只交回在途请求，
 * 取消由持有句柄的一方发起，执行器不接触 AbortSignal。
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { completedRequest } from "@/api/common/cancel/in-flight-request.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { validateJsonSchema } from "@/api/common/validation/json-schema.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
import { FsCommandManager } from "../fs-command/fs-command.manager.js";
import { CoreContainer } from "@/api/registry/core-container.js";

/** A single tool invocation for parallel dispatch. */
export interface ToolCall {
    readonly name: string;
    readonly input: unknown;
}

/** Outcome of one parallel tool invocation (errors are captured, not thrown). */
export type ParallelToolOutcome =
    | { readonly ok: true; readonly output: unknown }
    | { readonly ok: false; readonly error: unknown }
    | { readonly ok: false; readonly error: AppError; readonly kind: "cancelled"; readonly reason: AbortReason };

const DEFAULT_PARALLEL_CONCURRENCY = 8;

/** runner 直通的业务错误 key（TOOL_* 五码）；其余错误包成 TOOL_FAILED。 */
const TOOL_PASSTHROUGH_KEYS = new Set(["TOOL_NOT_FOUND", "TOOL_INVALID_ARGUMENT", "TOOL_FAILED", "TOOL_FORBIDDEN", "TOOL_CANCELLED"]);

// nm-style: keep-public — AbortError 形状判定（跨 duplicate module 实例 instanceof 会漏）是取消通道收口的契约本体，不内联进归一表达式。
function isAbortError(e: unknown): boolean {
    return typeof e === "object" && e !== null && "name" in e && (e as { name: unknown }).name === "AbortError";
}

/** 工具失败归一化：TOOL_* 族直通，其余包成 TOOL_FAILED（cause 带原错误）。 */
function normalizeToolFailure(name: string, e: unknown): AppError {
    // 按形状判定工具错误（跨 duplicate module 实例时 instanceof 会漏）。
    if (typeof e === "object" && e !== null) {
        const candidate = e as { name?: unknown; code?: unknown };
        if (typeof candidate.name === "string" && TOOL_PASSTHROUGH_KEYS.has(candidate.name) && typeof candidate.code === "number") {
            return e as AppError;
        }
    }
    return new AppError("TOOL_FAILED", { toolName: name, cause: e, detail: `Tool failed: ${name}` });
}

/** 取消裁定：`TOOL_CANCELLED` 收成取消 outcome，其余原样落失败。 */
function failedOutcome(error: unknown): ParallelToolOutcome {
    return AppErrorOps.is(error, "TOOL_CANCELLED") ? { ok: false, error, kind: "cancelled", reason: "user-stop" } : { ok: false, error };
}

/**
 * Executes tools from the single tool registry with schema validation and consistent errors.
 *
 * 登记内部行 `toolRunner`，构造函数不收参数：调用工具时拿名字去全局唯一那张表
 * （toolRegistry 行）查实体，上下文在调用时传进去；本回合可用的名字集合经
 * 调用工具前后只做 schema 校验；工具准入名单由持有它的 agent-runner 在派发前校验，路径范围由各工具入口自己校验。
 */
export class ToolRunner<Ctx extends ToolRunScope = ToolRunScope> {
    /** 工具登记表管理器（内部行 toolRegistry；按名字从那张唯一的表查实体）。 */
    private get toolRegistry() { return CoreContainer.get("toolRegistry"); }

    /**
     * Calls a tool by name with input and context.
     *
     * 已知失败与取消都沿 `Result.err` 返回；入参/出参 schema 校验（自带工具）与
     * 路径白名单在调用工具前后的固定次序执行。
     */
    call<Output = unknown>(name: string, input: unknown, ctx: Ctx): InFlightRequest<Result<Output, AppError>> {
        const tool = this.toolRegistry.get(name);
        if (!tool) {
            return completedRequest(Result.err(new AppError("TOOL_NOT_FOUND", { toolName: name, detail: `Tool not registered: ${name}` })));
        }

        // 入参按工具自己的 JSON Schema 声明校验（自带与外部工具同一口径）；不填默认值、不做类型转换，原值交给 run。
        const parsedIn = validateJsonSchema(tool.inputSchema, input);
        if (!parsedIn.ok) {
            return completedRequest(Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: name, issues: parsedIn.error, detail: `Invalid input for tool: ${name}` })));
        }
        const runInput: unknown = parsedIn.value;

        let request: InFlightRequest<Result<unknown, AppError>>;
        try {
            request = tool.run(runInput, ctx);
        } catch (e: unknown) {
            return completedRequest(Result.err(normalizeToolFailure(name, e)));
        }
        return {
            result: request.result.then(
                (outcome): Outcome<Result<Output, AppError>> => {
                    if (outcome.kind !== "completed") {
                        return new Cancelled("user-stop");
                    }
                    if (!outcome.value.ok) {
                        return new Completed(Result.err(normalizeToolFailure(name, outcome.value.error)));
                    }
                    if (tool.outputSchema != null) {
                        const parsedOut = validateJsonSchema(tool.outputSchema, outcome.value.value);
                        if (!parsedOut.ok) {
                            return new Completed(Result.err(new AppError("TOOL_FAILED", { toolName: name, cause: parsedOut.error, detail: `Tool failed: ${name}` })));
                        }
                    }
                    return new Completed(Result.ok(outcome.value.value as Output));
                },
                // 工具执行体抛出的错误在这里收口；AbortError 与调用方 abort 同一条取消通道。
                (e: unknown): Outcome<Result<Output, AppError>> => new Completed(Result.err(isAbortError(e) ? new AppError("TOOL_CANCELLED", { toolName: name }) : normalizeToolFailure(name, e))),
            ),
            abort: () => request.abort(),
        };
    }

    /**
     * Runs multiple tool calls in parallel with bounded concurrency.
     * 同 path 的突变调用按路径串行化；结果顺序与 calls 一致，单个失败收进 outcome 不抛出。
     * 返回整批的在途请求：abort() 会按下所有已起的调用，还没起的不起，都收成取消。
     */
    // nm-style: keep-public — 工具执行器的并发批入口（agent-runner 经登记 toolRunner 调用）；并发 worker 循环与同路径串行化是编排逻辑本
    runParallel(calls: readonly ToolCall[], ctx: Ctx, options?: { concurrency?: number }): InFlightRequest<ParallelToolOutcome[]> {
        if (calls.length === 0) {
            return completedRequest([]);
        }
        const concurrency = Math.min(options?.concurrency ?? DEFAULT_PARALLEL_CONCURRENCY, calls.length);
        const outcomes: ParallelToolOutcome[] = new Array(calls.length);
        // 同 path 的突变调用串行化：每个 path 维护一条 tail promise 链。
        const pathTail = new Map<string, Promise<void>>();
        const requests: InFlightRequest<Result<unknown, AppError>>[] = [];
        let nextIndex = 0;
        let aborted = false;
        // 先把句柄交出去再起工：调用方拿到句柄前按下的 abort 也能拦在副作用之前。
        const result = Promise.resolve()
            .then(() => Promise.all(Array.from({ length: concurrency }, async (): Promise<void> => {
                while (nextIndex < calls.length) {
                    const index = nextIndex++;
                    const call = calls[index]!;
                    if (aborted) {
                        outcomes[index] = failedOutcome(new AppError("TOOL_CANCELLED", { toolName: call.name }));
                        continue;
                    }
                    const paths = FsCommandManager.classifyMutatingToolCall(call.name, call.input).paths;
                    let release: (() => void) | undefined;
                    if (paths != null && paths.length > 0) {
                        const prevTails = paths.map((path) => pathTail.get(path) ?? Promise.resolve());
                        const gate = new Promise<void>((resolve) => {
                            release = resolve;
                        });
                        const myTail = Promise.all(prevTails).then(() => gate);
                        for (const path of paths) {
                            pathTail.set(path, myTail);
                        }
                        await Promise.all(prevTails);
                    }
                    const request = this.call(call.name, call.input, ctx);
                    requests.push(request);
                    try {
                        const settled = await request.result;
                        if (settled.kind !== "completed") {
                            outcomes[index] = failedOutcome(new AppError("TOOL_CANCELLED", { toolName: call.name }));
                        } else if (settled.value.ok) {
                            outcomes[index] = { ok: true, output: settled.value.value };
                        } else {
                            outcomes[index] = failedOutcome(settled.value.error);
                        }
                    } catch (error: unknown) {
                        outcomes[index] = failedOutcome(error);
                    } finally {
                        release?.();
                    }
                }
            })))
            .then(() => new Completed(outcomes));
        return { result, abort: () => { aborted = true; for (const request of requests) request.abort(); } };
    }
}