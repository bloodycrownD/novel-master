/**
 * 工具契约与共享类型：声明（模型看到的那一面）和执行分开；自带工具与外部工具（MCP）同一形状，
 * 入参 / 出参声明都是 JSON Schema。描述统一是函数：给一个会话，工具自己查自己要列的东西（可用技能、站点、
 * 可派生的 agent），不依赖会话的工具直接返回固定文本；执行的上下文另有类型。另有内置工具名单与两个名字常量。
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Session } from "@/api/model/session/session.js";
import { FILE_TOOL_NAMES } from "@/internal/domain/model/tool/file-tool-names.js";

/** 工具的入参 / 出参声明：JSON Schema 对象（模型看到的参数定义与运行器校验用的是同一份）。 */
export type ToolSchema = Readonly<Record<string, unknown>>;

/** `skill` 工具注册名（catalog / policy / 卡片解析四处同名字符串）。 */
export const SKILL_TOOL_NAME = "skill";

/**
 * agent 定义里表示「全部 MCP 工具」的名字。它不是真能调用的工具：策略的 allow / deny 里写它，
 * 名单校验时它算内置成员；回合装配时它被摘掉，换成当时已启用的 `mcp__*` 真实工具。
 */
export const MCP_GROUP_TOOL_NAME = "mcp";

/**
 * 内置工具名单（注册序）：六个文件工具、task、skill、curl、website，最后是 `mcp` 这个记号。
 * 名单筛选与 agent 定义保存校验都读它；模型可见清单的顺序也跟它走。
 */
export const BUILTIN_TOOL_NAMES: readonly string[] = [...FILE_TOOL_NAMES, "task", SKILL_TOOL_NAME, "curl", "website", MCP_GROUP_TOOL_NAME];

/**
 * 工具的声明：模型看到的那一面。入参声明同时是运行器的校验依据；
 * 外部工具（如 MCP server 提供的工具）的声明是提供方现成的，原样透给模型。
 */
export interface ToolDefinition {
    /** Globally unique tool name (e.g. `read`). */
    readonly name: string;

    /** 人类可读描述：按会话求值。要列「现在有哪些可用」的工具在这里自己查，其余工具返回固定文本。 */
    readonly description: (session: Session) => Promise<string>;

    /** 入参声明；运行器调用前按它校验，不通过报 TOOL_INVALID_ARGUMENT。 */
    readonly inputSchema: ToolSchema;

    /** 可选出参声明；提供时运行器会校验输出，尽早发现契约违约。 */
    readonly outputSchema?: ToolSchema;
}

/**
 * 本轮工具：模型看到的工具声明加一个 run。运行要的会话信息在造它时就绑进了 run，
 * agent loop 按名字在数组里找到它直接执行；只读方（占用、压缩评估、预览）只读声明那几个字段。
 */
export class TurnTool {
    constructor(readonly name: string, readonly description: (session: Session) => Promise<string>, readonly inputSchema: ToolSchema, readonly outputSchema: ToolSchema | undefined, readonly run: (input: unknown) => InFlightRequest<Result<unknown, AppError>>) {}
}

/**
 * 工具：声明 + 执行，与具体 LLM 工具调用格式无关。
 */
export interface Tool<Input, Output, Ctx> {
    readonly definition: ToolDefinition;

    /**
     * 执行工具并交出在途请求：结果从这里等，终止从这里发。已知失败走 `Result` 返回值通道；
     * 有在途工作的工具自己建控制器、`abort()` 按下它；没有的用 `InFlightRequest.wrap`。未知异常由 runner 统一收口。
     */
    run(input: Input, ctx: Ctx): InFlightRequest<Result<Output, AppError>>;
}

/**
 * 注册表统一存储形态：自带工具与外部工具都是 `Tool`。表是异构的（各工具的上下文类型不同），
 * 所以上下文按 `any` 存，具体类型由各工具自己的 `run` 签名约束。
 */
export type RegisteredTool<Ctx = any> = Tool<any, any, Ctx>;
