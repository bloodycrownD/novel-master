/**
 * 工具执行器（ToolRunner）：按名字从全局工具登记表取工具，做入参 schema 校验、
 * 路径白名单二次校验与并发批调度，并把失败统一归一化成 TOOL_* 错误。工具只交回在途请求，
 * 取消由持有句柄的一方发起，执行器不接触 AbortSignal。
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Cancelled, Completed } from "@/api/common/errors/outcome.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { JsonSchemaValidator } from "@/internal/domain/component/tool/json-schema-validator.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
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

/** 整批工具调用的同时起工上限：手机端单条 SQLite 连接、内存与网络都紧，模型一回合吐出再多调用也只放这么多同时跑，其余排队。 */
const PARALLEL_CONCURRENCY = 16;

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
            return InFlightRequest.completed(Result.err(new AppError("TOOL_NOT_FOUND", { toolName: name, detail: `Tool not registered: ${name}` })));
        }

        // 入参按工具自己的 JSON Schema 声明校验（自带与外部工具同一口径）；不填默认值、不做类型转换，原值交给 run。
        const parsedIn = JsonSchemaValidator.validate(tool.definition.inputSchema, input);
        if (!parsedIn.ok) {
            return InFlightRequest.completed(Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: name, issues: parsedIn.error, detail: `Invalid input for tool: ${name}` })));
        }
        const runInput: unknown = parsedIn.value;

        let request: InFlightRequest<Result<unknown, AppError>>;
        try {
            request = tool.run(runInput, ctx);
        } catch (e: unknown) {
            return InFlightRequest.completed(Result.err(AppErrorOps.is(e) ? e : new AppError("TOOL_FAILED", { toolName: name, cause: e, detail: `Tool failed: ${name}` })));
        }
        return {
            result: request.result.then(
                (outcome): Outcome<Result<Output, AppError>> => {
                    if (outcome.kind !== "completed") {
                        return new Cancelled("user-stop");
                    }
                    if (!outcome.value.ok) {
                        return new Completed(Result.err(AppErrorOps.is(outcome.value.error) ? outcome.value.error : new AppError("TOOL_FAILED", { toolName: name, cause: outcome.value.error, detail: `Tool failed: ${name}` })));
                    }
                    if (tool.definition.outputSchema != null) {
                        const parsedOut = JsonSchemaValidator.validate(tool.definition.outputSchema, outcome.value.value);
                        if (!parsedOut.ok) {
                            return new Completed(Result.err(new AppError("TOOL_FAILED", { toolName: name, cause: parsedOut.error, detail: `Tool failed: ${name}` })));
                        }
                    }
                    return new Completed(Result.ok(outcome.value.value as Output));
                },
                // 工具执行体抛出的错误在这里收口；AbortError 与调用方 abort 同一条取消通道（原生 DOMException 和 Node 的 Error 子类没有可靠共同基类，按形状判）。
                (e: unknown): Outcome<Result<Output, AppError>> => {
                    if (typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError") {
                        return new Completed(Result.err(new AppError("TOOL_CANCELLED", { toolName: name })));
                    }
                    return new Completed(Result.err(AppErrorOps.is(e) ? e : new AppError("TOOL_FAILED", { toolName: name, cause: e, detail: `Tool failed: ${name}` })));
                },
            ),
            abort: () => request.abort(),
        };
    }

    /**
     * Runs multiple tool calls in parallel with bounded concurrency.
     * 结果顺序与 calls 一致，单个失败收进 outcome 不抛出。
     * 返回整批的在途请求：abort() 会按下所有已起的调用，还没起的不起，都收成取消。
     */
    // nm-style: keep-public — 工具执行器的并发批入口（agent-runner 经登记 toolRunner 调用）；并发 worker 循环是编排逻辑本体，内联进消费方会把「先交句柄再起工」和取消收口的次序搬出运行器。
    runParallel(calls: readonly ToolCall[], ctx: Ctx): InFlightRequest<ParallelToolOutcome[]> {
        if (calls.length === 0) {
            return InFlightRequest.completed([]);
        }
        const concurrency = Math.min(PARALLEL_CONCURRENCY, calls.length);
        const outcomes: ParallelToolOutcome[] = new Array(calls.length);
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
                        outcomes[index] = { ok: false, error: new AppError("TOOL_CANCELLED", { toolName: call.name }), kind: "cancelled", reason: "user-stop" };
                        continue;
                    }
                    const request = this.call(call.name, call.input, ctx);
                    requests.push(request);
                    try {
                        const settled = await request.result;
                        if (settled.kind !== "completed") {
                            outcomes[index] = { ok: false, error: new AppError("TOOL_CANCELLED", { toolName: call.name }), kind: "cancelled", reason: "user-stop" };
                        } else if (settled.value.ok) {
                            outcomes[index] = { ok: true, output: settled.value.value };
                        } else {
                            outcomes[index] = AppErrorOps.is(settled.value.error, "TOOL_CANCELLED") ? { ok: false, error: settled.value.error, kind: "cancelled", reason: "user-stop" } : { ok: false, error: settled.value.error };
                        }
                    } catch (error: unknown) {
                        outcomes[index] = { ok: false, error };
                    }
                }
            })))
            .then(() => new Completed(outcomes));
        return { result, abort: () => { aborted = true; for (const request of requests) request.abort(); } };
    }
}