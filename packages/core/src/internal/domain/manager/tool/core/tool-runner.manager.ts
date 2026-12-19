/**
 * 工具执行器（ToolRunner）：按名字从全局工具登记表取工具，做 zod 入参校验、
 * 路径白名单二次校验、取消竞速与并发批调度，并把失败统一归一化成 TOOL_* 错误。
 */

import { AbortError } from "@/internal/infra/abort/create-abort-error.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/abort-scope-factory.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { AbortReason } from "@/api/common/errors/outcome.js";
import { FsCommandManager } from "../fs-command/fs-command.manager.js";
import { ToolPathPolicy } from "../../../component/tool/tool-path-policy.js";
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
 * `ctx.toolNames` 做准入闸。
 */
export class ToolRunner<Ctx = unknown> {
    /** 工具登记表管理器（内部行 toolRegistry；按名字从那张唯一的表查实体）。 */
    private get toolRegistry() { return CoreContainer.get("toolRegistry"); }

    /**
     * Calls a tool by name with input and context.
     *
     * 已知失败与取消都沿 `Result.err` 返回；入参/出参 schema 校验（自带工具）与
     * 路径白名单在调用工具前后的固定次序执行。
     */
    async call<Output = unknown>(name: string, input: unknown, ctx: Ctx): Promise<Result<Output, AppError>> {
        const turnNames = (ctx as { readonly toolNames?: ReadonlySet<string> } | null | undefined)?.toolNames;
        const tool = this.toolRegistry.get(name);
        if (!tool || (turnNames != null && !turnNames.has(name))) {
            return Result.err(new AppError("TOOL_NOT_FOUND", { toolName: name, detail: `Tool not registered: ${name}` }));
        }

        // 自带工具带 zod inputSchema，入参校验通过后把解析值交给路径检查与 run；
        // 外部工具（判别式 `"inputSchema" in tool`）原始 input 直达，不本地校验。
        let runInput: unknown = input;
        if ("inputSchema" in tool) {
            const parsedIn = tool.inputSchema.safeParse(input);
            if (!parsedIn.success) {
                return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: name, issues: parsedIn.error.issues, detail: `Invalid input for tool: ${name}` }));
            }
            runInput = parsedIn.data;
        }

        // path 白名单二次校验（schema 之后的第二道闸；外部工具没有 schema 闸，这里是唯一一道）。
        const disallowedPath = ToolPathPolicy.check(runInput, ctx);
        if (disallowedPath !== null) {
            return Result.err(new AppError("TOOL_FORBIDDEN", { toolName: name, path: disallowedPath, detail: `Tool path outside allowed scope: ${name} -> ${disallowedPath}` }));
        }

        try {
            const signal = (ctx as { readonly signal?: AbortSignal } | null | undefined)?.signal;
            // 进入时 signal 已 abort：在启动工具副作用之前返回取消。
            if (signal?.aborted) {
                return Result.err(new AppError("TOOL_CANCELLED", { toolName: name }));
            }
            const work = tool.run(runInput, ctx);
            // 回合取消竞速：abort 后立即返回取消，不依赖工具自身监听 signal。
            const out: Result<unknown, AppError> = signal == null ? await work : await AbortScopeFactory.signalView(signal).race(work, () => AbortError.create());

            if (!out.ok) {
                return Result.err(normalizeToolFailure(name, out.error));
            }
            if ("inputSchema" in tool && tool.outputSchema) {
                const parsedOut = tool.outputSchema.safeParse(out.value);
                if (!parsedOut.success) {
                    return Result.err(new AppError("TOOL_FAILED", { toolName: name, cause: parsedOut.error, detail: `Tool failed: ${name}` }));
                }
                return Result.ok(parsedOut.data as Output);
            }
            return Result.ok(out.value as Output);
        } catch (e: unknown) {
            // 竞速的 reject 载荷是 AbortError，在这里收成与进入时已 abort 同一条取消通道。
            if (typeof e === "object" && e !== null && "name" in e && (e as { name: unknown }).name === "AbortError") {
                return Result.err(new AppError("TOOL_CANCELLED", { toolName: name }));
            }
            return Result.err(normalizeToolFailure(name, e));
        }
    }

    /**
     * Runs multiple tool calls in parallel with bounded concurrency.
     * 同 path 的突变调用按路径串行化；结果顺序与 calls 一致，单个失败收进 outcome 不抛出。
     */
    // nm-style: keep-public — 工具执行器的并发批入口（agent-runner 经登记行 toolRunner 调用）；并发 worker 主循环与同路径串行化是编排逻辑本体。
    async runParallel(calls: readonly ToolCall[], ctx: Ctx, options?: { concurrency?: number }): Promise<ParallelToolOutcome[]> {
        if (calls.length === 0) {
            return [];
        }
        const concurrency = Math.min(options?.concurrency ?? DEFAULT_PARALLEL_CONCURRENCY, calls.length);
        const outcomes: ParallelToolOutcome[] = new Array(calls.length);
        // 同 path 的突变调用串行化：每个 path 维护一条 tail promise 链。
        const pathTail = new Map<string, Promise<void>>();
        let nextIndex = 0;
        await Promise.all(Array.from({ length: concurrency }, async (): Promise<void> => {
            while (nextIndex < calls.length) {
                const index = nextIndex++;
                const call = calls[index]!;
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
                try {
                    const result = await this.call(call.name, call.input, ctx);
                    outcomes[index] = result.ok ? { ok: true, output: result.value } : failedOutcome(result.error);
                } catch (error: unknown) {
                    outcomes[index] = failedOutcome(error);
                } finally {
                    release?.();
                }
            }
        }));
        return outcomes;
    }
}
