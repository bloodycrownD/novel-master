/**
 * Tool runner: validate input/output and normalize errors.
 *
 * 所属包 `tool/core`：工具机制本身——工具契约与类型、注册表、执行器、结果块拼装、输出格式化、溢出接收、内置工具共享上下文与内置工具装配总入口。
 *
 * @module domain/manager/tool/core/tool-runner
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
// 取消是控制流信号不是失败：`TOOL_CANCELLED` 命中时落 `{ ok: false, error, kind: "cancelled", reason }`。
// 保留 ok/error 让展示层（ToolResultBlock.build / ToolOutput.formatErrorForLlm）沿用既有 `AppErrorOps.is` 取消分类；
// `kind`/`reason` 供上层按 `Outcome.cancelled` 识别控制流（七期：取消改返回值传播）；
// 竞速取消自八期 AbortError 形态并入本形态。
export type ParallelToolOutcome =
    | { readonly ok: true; readonly output: unknown }
    | { readonly ok: false; readonly error: unknown }
    | { readonly ok: false; readonly error: AppError; readonly kind: "cancelled"; readonly reason: AbortReason };

const DEFAULT_PARALLEL_CONCURRENCY = 8;

/** runner 直通的业务错误 key（原 ToolError 5 码 + 取消控制流码）；TOOL_SEARCH_* 等域内细分码仍包装为 TOOL_FAILED。 */
const TOOL_PASSTHROUGH_KEYS = new Set(["TOOL_NOT_FOUND", "TOOL_INVALID_ARGUMENT", "TOOL_FAILED", "TOOL_FORBIDDEN", "TOOL_CANCELLED"]);

/**
 * 工具失败归一化：TOOL_* 族直通，其余包成 TOOL_FAILED（cause 带原错误）。
 * 工具闭包的 Err 返回值与未知异常共用这一条出口，模型可见错误不变。
 */
function normalizeToolFailure(name: string, e: unknown): AppError {
    // 工具内部抛的 ToolError 族 AppError（5 码，key 在 name 上、code 是数字）直通；
    // 用形状判定：跨 duplicate module 实例（src / dist）instanceof 会漏。
    if (typeof e === "object" && e !== null && typeof (e as { name?: unknown }).name === "string" && TOOL_PASSTHROUGH_KEYS.has((e as { name: string }).name) && typeof (e as { code?: unknown }).code === "number") { 
        return e as AppError;
    }
    return new AppError("TOOL_FAILED", {toolName: name, cause: e, detail: `Tool failed: ${name}`});
}

/**
 * 取消裁定（七期 §6.2）：`TOOL_CANCELLED` 命中即收成取消 outcome，沿返回值向上，
 * 不再往下抛。ctx 上仍是裸 signal（工具 API 不传染 scope），故 reason 按用户停止
 * 兜底；取消 outcome 只来自 `TOOL_CANCELLED` 码——进入时已中止、工具自返、在途
 * 竞速（call 的 catch 收编）三种来源统一落同一条返回值通道。
 */
function failedOutcome(error: unknown): ParallelToolOutcome {
    return AppErrorOps.is(error, "TOOL_CANCELLED") ? { ok: false, error, kind: "cancelled", reason: "user-stop" } : { ok: false, error };
}

/**
 * Executes tools from the single tool registry with schema validation and consistent errors.
 *
 * 登记内部行 `toolRunner`，构造函数不收参数：调用工具时拿名字去全局唯一那张表
 * （toolRegistry 行）查实体，上下文在调用时传进去——本回合可用的名字集合经
 * `ctx.toolNames` 做准入闸，不再有随参数穿的表。
 *
 * @remarks
 * - NOT_FOUND, INVALID_ARGUMENT, FAILED are always surfaced as {@link ToolError}.
 * - Underlying failures are preserved via `cause` (see {@link ToolError}).
 */
export class ToolRunner<Ctx = unknown> {
    /** 工具登记表管理器（内部行 toolRegistry；按名字从那张唯一的表查实体）。 */
    private get toolRegistry() { return CoreContainer.get("toolRegistry"); }

    /**
   * Calls a tool by name with input and context.
   *
   * @remarks
   * - 已知失败（NOT_FOUND / INVALID_ARGUMENT / FORBIDDEN / FAILED）走 `Result.err`，
   *   与工具闭包 Err 共用 {@link normalizeToolFailure} 归一化出口（TOOL_* 直通、
   *   其余包 TOOL_FAILED），模型可见错误不变（五期门⑦：返回值通道）。
   * - 准入闸：ctx 带本回合名单（toolNames）时，在册但不在名单的名字与未注册
   *   同款同一条 TOOL_NOT_FOUND——改前按回合表查询的口径（名单外工具不可调用）。
   * - 取消：进入时 signal 已 abort 直接 `Result.err(TOOL_CANCELLED)`（七期，返回值
   *   通道）；在途竞速的取消同样沿 `Result.err(TOOL_CANCELLED)` 返回（call 的 catch
   *   收编），Promise 不 reject。`TOOL_CANCELLED` 码保留作展示标签（UI 不弹错误文案）。
   */
    async call<Output = unknown>(name: string, input: unknown, ctx: Ctx): Promise<Result<Output, AppError>> {
        const turnNames = (ctx as { readonly toolNames?: ReadonlySet<string> } | null | undefined)?.toolNames;
        const tool = this.toolRegistry.get(name);
        if (!tool || (turnNames != null && !turnNames.has(name))) {
            return Result.err(new AppError("TOOL_NOT_FOUND", {toolName: name, detail: `Tool not registered: ${name}`}));
        }

        // 工具拆两种（spec mcp-connect-model §A）：自带工具带 zod inputSchema，入参校验
        // 通过后把解析值交给路径检查与 run；外部工具（判别式 `"inputSchema" in tool`）
        // 的参数定义是提供方现成 JSON Schema，本地不校验，原始 input 直达（校验权威是提供方）。
        let runInput: unknown = input;
        if ("inputSchema" in tool) {
            const parsedIn = tool.inputSchema.safeParse(input);
            if (!parsedIn.success) {
                return Result.err(new AppError("TOOL_INVALID_ARGUMENT", {toolName: name, issues: parsedIn.error.issues, detail: `Invalid input for tool: ${name}`}));
            }
            runInput = parsedIn.data;
        }

        // path 白名单二次校验（自带工具 schema 之后的第二道闸；外部工具没有 schema 闸，这里是唯一一道）。
        // ctx 上没有 allowedPaths 时 ToolPathPolicy.check 直接返回 null，向后兼容。路径是否越界只由 VfsPathScopePolicy 判。
        const disallowedPath = ToolPathPolicy.check(runInput, ctx);
        if (disallowedPath !== null) {
            return Result.err(new AppError("TOOL_FORBIDDEN", {toolName: name, path: disallowedPath, detail: `Tool path outside allowed scope: ${name} -> ${disallowedPath}`}));
        }

        try {
            const signal = (ctx as { readonly signal?: AbortSignal } | null | undefined)?.signal;
            // 取消语义第一道（B-1）：进入时 signal 已 abort 就在**启动工具副作用之前**
            // 沿 Result.err 返回 TOOL_CANCELLED（七期：不再 throw）。竞速（下方）只让
            // call 尽快返回取消 Err，不会阻止已启动的 work——写类工具副作用照常落盘；
            // runParallel 的 worker 在 abort 后仍会从队列取下一个 call，靠这一道保证
            // abort 后不再发起新的 tool.run。
            if (signal?.aborted) {
                return Result.err(new AppError("TOOL_CANCELLED", {toolName: name}));
            }
            // 回合取消竞速（所有工具共用的兜底）：用户点停止 / 回合中断时 signal
            // abort，这里立即返回取消，**不依赖工具自身监听**——否则 waiting 中的
            // 回合会被慢工具（curl / search 等长请求）占住线程、停止按钮点不动。
            // 工具内部仍应把 ctx.signal 传给 fetch / 子进程，让底层资源尽早释放。
            // 竞速交给 signalView（只读视图，不把 scope 传染进工具 API）；race 的
            // reject 载荷用 AbortError.create()（race 接口只认异常载荷），取消在
            // 下方 catch 收回 Result.err(TOOL_CANCELLED) 返回值通道。
            const work = tool.run(runInput, ctx);
            const out: Result<unknown, AppError> = signal == null ? await work : await AbortScopeFactory.signalView(signal).race(work, () => AbortError.create());

            // 工具闭包不再解包 throw（门⑦）：Err 交回 runner，与未知异常走同一条
            // 归一化出口（TOOL_* 直通、其余包 TOOL_FAILED），已知失败沿 Result.err
            // 接力（五期门⑦）；工具返回的 TOOL_CANCELLED 与在途竞速的取消同样沿
            // Result.err 回来（七期：取消统一走返回值通道）。
            if (!out.ok) {
                return Result.err(normalizeToolFailure(name, out.error));
            }

            if ("inputSchema" in tool && tool.outputSchema) {
                const parsedOut = tool.outputSchema.safeParse(out.value);
                if (!parsedOut.success) {
                    return Result.err(new AppError("TOOL_FAILED", {toolName: name, cause: parsedOut.error, detail: `Tool failed: ${name}`}));
                }
                return Result.ok(parsedOut.data as Output);
            }

            return Result.ok(out.value as Output);
        } catch (e: unknown) {
            // 在途竞速的取消：race 的 reject 载荷是 AbortError，在这里收成与「进入时
            // 已中止」（上方第一道）同一条 Result.err(TOOL_CANCELLED) 通道；形状判定
            // 只认 `name`（跨 duplicate module / Hermes 无 DOMException，instanceof
            // 会失灵）。工具自己抛的 AbortError 也归取消——取消语义本来就该落这条
            // 通道，与内置工具自返 TOOL_CANCELLED 的既有口径一致。
            if (typeof e === "object" && e !== null && "name" in e && (e as { name: unknown }).name === "AbortError") {
                return Result.err(new AppError("TOOL_CANCELLED", {toolName: name}));
            }
            // 其余未知异常沿 Err 回来（与工具闭包的 Err 同一条 normalizeToolFailure 出口）；
            // 执行段不再 reject——已知失败、取消、未知异常全部沿 Result.err 返回。
            return Result.err(normalizeToolFailure(name, e));
        }
    }

    /**
   * Runs multiple tool calls in parallel with bounded concurrency.
   *
   * @remarks Individual failures are captured in {@link ParallelToolOutcome}; order matches `calls`.
   *
   * nm-style: keep-public — 工具执行器的并发批入口（agent-runner 经登记行 toolRunner 调用）；并发 worker 主循环与同路径串行化是编排逻辑本体。
   */
    async runParallel(calls: readonly ToolCall[], ctx: Ctx, options?: { concurrency?: number }): Promise<ParallelToolOutcome[]> {
        if (calls.length === 0) {
            return [];
        }
        const concurrency = Math.min(options?.concurrency ?? DEFAULT_PARALLEL_CONCURRENCY, calls.length);
        const outcomes: ParallelToolOutcome[] = new Array(calls.length);
        // 同 path 的突变调用串行化：每个 path 维护一条 tail promise 链。
        const pathTail = new Map<string, Promise<void>>();
        // 取号游标：N 个并发 worker 共享的进行态，对象槽承载（逐个取号、不回退）。
        const cursor = { current: 0 };
        // 并发 worker 主循环（原 drainQueue 内联）：共享 cursor 取号，同 path 经
        // pathTail 串行化，结果落 outcomes。
        await Promise.all(Array.from({ length: concurrency }, async (): Promise<void> => {
            while (true) {
                const index = cursor.current;
                cursor.current += 1;
                if (index >= calls.length) {
                    return;
                }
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
                    try {
                        const result = await this.call(call.name, call.input, ctx);
                        // 已知失败与取消都沿 Result.err 接力：TOOL_CANCELLED 收成取消 outcome
                        // （保留 error 供展示层沿用 AppErrorOps.is 分类），其余原样落失败。
                        outcomes[index] = result.ok ? { ok: true, output: result.value } : failedOutcome(result.error);
                    } catch (error: unknown) {
                        // 防御性兜底：call 的执行段已全路径沿 Result.err 返回（取消也走返回值
                        // 通道），此 catch 只兜契约违约与 call 之外的循环体异常。取消 outcome
                        // 只来自 TOOL_CANCELLED 码（failedOutcome 判定），不再有 AbortError
                        // reject 形态。
                        outcomes[index] = failedOutcome(error);
                    }
                } finally {
                    release?.();
                }
            }
        }));
        return outcomes;
    }
}
