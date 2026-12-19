/**
 * 工具契约与共享类型：自带工具（zod schema 校验）与外部工具（现成 JSON Schema）
 * 的统一形状，以及内置 skill 工具名常量。
 */

import type { z } from "zod";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";

/** `skill` 工具注册名（catalog / policy / 卡片解析四处同名字符串）。 */
export const SKILL_TOOL_NAME = "skill";

/**
 * 自带工具：入参出参都由 zod schema 校验，与具体 LLM 工具调用格式无关。
 */
export interface Tool<Input, Output, Ctx = unknown> {
    /** Globally unique tool name (e.g. `read`). */
    readonly name: string;

    /** 人类可读描述；按运行时上下文动态生成（如 task 工具拼候选 subagent 名单），装配期求值成 string。 */
    readonly description: (ctx: Ctx) => string;

    /** Input validation schema. */
    readonly inputSchema: z.ZodType<Input>;

    /** Optional output validation schema；提供时 runner 会校验输出，尽早发现契约违约。 */
    readonly outputSchema?: z.ZodType<Output>;

    /** 执行工具；已知失败走 `Result` 返回值通道，未知异常由 runner 统一收口。 */
    run(input: Input, ctx: Ctx): Promise<Result<Output, AppError>>;
}

/**
 * 外部工具（如 MCP server 提供的工具）：参数定义是提供方现成的 JSON Schema，
 * 原样透给模型、不本地校验（校验权威是提供方，错因随调用往返带回）。
 * 与 {@link Tool} 的判别方式是 `"inputSchema" in tool`。
 */
export interface ExternalTool<Ctx = unknown> {
    /** Globally unique tool name（如 `mcp__db__query`）。 */
    readonly name: string;

    /** 人类可读描述；与 {@link Tool.description} 同一装配期求值约定。 */
    readonly description: (ctx: Ctx) => string;

    /** 提供方声明的入参 JSON Schema，模型侧参数定义原样取自它。 */
    readonly inputJsonSchema: Readonly<Record<string, unknown>>;

    /** 原始入参不经校验直达；成功值也不经 schema 校验原样返回。 */
    run(input: unknown, ctx: Ctx): Promise<Result<unknown, AppError>>;
}

/** 注册表统一存储形态：自带工具（zod 校验）或外部工具（现成 JSON Schema）。 */
export type RegisteredTool<Ctx = unknown> = Tool<any, any, Ctx> | ExternalTool<Ctx>;
