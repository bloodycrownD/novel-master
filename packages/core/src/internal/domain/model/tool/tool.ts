/**
 * 工具契约与共享类型：自带工具与外部工具（MCP）同一形状，入参 / 出参声明都是
 * JSON Schema；以及内置 skill 工具名常量。
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Result } from "@/api/common/errors/result.js";

/** 工具的入参 / 出参声明：JSON Schema 对象（模型看到的参数定义与运行器校验用的是同一份）。 */
export type ToolSchema = Readonly<Record<string, unknown>>;

/** `skill` 工具注册名（catalog / policy / 卡片解析四处同名字符串）。 */
export const SKILL_TOOL_NAME = "skill";

/**
 * 工具：入参出参都按 JSON Schema 声明，与具体 LLM 工具调用格式无关。
 * 自带工具的声明由工具自己写；外部工具（如 MCP server 提供的工具）的声明是提供方现成的，
 * 原样透给模型，运行器也按它先校验一遍。
 */
export interface Tool<Input = unknown, Output = unknown, Ctx = unknown> {
    /** Globally unique tool name (e.g. `read`). */
    readonly name: string;

    /** 人类可读描述；按运行时上下文动态生成（如 task 工具拼候选 subagent 名单），装配期求值成 string。 */
    readonly description: (ctx: Ctx) => string;

    /** 入参声明；运行器调用前按它校验，不通过报 TOOL_INVALID_ARGUMENT。 */
    readonly inputSchema: ToolSchema;

    /** 可选出参声明；提供时运行器会校验输出，尽早发现契约违约。 */
    readonly outputSchema?: ToolSchema;

    /**
     * 执行工具并交出在途请求：结果从这里等，终止从这里发。已知失败走 `Result` 返回值通道；
     * 有在途工作的工具自己建控制器、`abort()` 按下它；没有的用 `InFlightRequest.completed`。未知异常由 runner 统一收口。
     */
    run(input: Input, ctx: Ctx): InFlightRequest<Result<Output, AppError>>;
}

/** 注册表统一存储形态：自带工具与外部工具都是 `Tool`。 */
export type RegisteredTool<Ctx = unknown> = Tool<any, any, Ctx>;
