/**
 * MCP 工具适配：把工具快照转成 nm 的 `ExternalTool`。description 同步取快照，
 * inputJsonSchema 原样取 server 声明的 JSON Schema（未声明时给 `{type:"object",
 * properties:{}}`），run 委托调用通道：
 * - 成功 → 渲染结果文本，返回 `Result.ok`；
 * - 连接 / 协议失败 → `Result.err(TOOL_FAILED)`，detail 带原文前缀、cause 带 McpFailure；
 * - CallToolResult `isError: true` → 不抛异常，返回 `Result.err(TOOL_FAILED)` + 原文；
 * - 取消（callTool 返回 Interrupt）→ `Result.err(TOOL_CANCELLED)`，不包成 TOOL_FAILED；
 * - 结果超 50KB 经 `OverflowSink.sink` 落盘，落盘失败回落字节截断，不让异常冒出 run。
 *
 * 另有 `groupTool()`：智能体策略层的占位工具。MCP 是工具集合，在策略层面当作
 * 一个普通工具处理——名单里只存 `mcp` 一个词；占位由 `BuiltinTools.register`
 * 注册，装配期被 `registerMcpTools` 注销并换成实际注册的 `mcp__` 工具，因此 run
 * 不可达，返回 `TOOL_FAILED` 兜底。
 *
 * @module domain/manager/mcp/to-nm-tool
 */

import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { Text } from "@/api/common/util/text.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import type { BuiltinToolContext } from "@/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import { OverflowSink } from "@/internal/domain/manager/tool/core/overflow-sink.manager.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import type { ExternalTool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { McpFailure } from "../../model/mcp/mcp-failure.js";
import type { McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import { McpToolResultRenderer } from "../../component/mcp/mcp-tool-result-formatter.js";
import { McpToolSlug } from "../../component/mcp/mcp-tool-name-formatter.js";

/** 工具结果整理成多行时的行宽（字符）。 */
const TOOL_RESULT_LINE_WIDTH = 300;

/** `toNmTool` 依赖：serverId 已绑定的调用通道。 */
export interface McpToolCallDeps {
    /** MCP 侧原始工具名 + 入参 + 取消信号；取消以 Interrupt 返回，已知失败沿 Result.err。 */
    readonly call: (toolName: string, args: unknown, signal: AbortSignal) => Promise<Result<unknown, McpFailure> | Interrupt>;
}

/** ctx 未注入 signal 时给调用通道的永不中止信号。 */
const NEVER_ABORTED_SIGNAL: AbortSignal = new AbortController().signal;

/** server 未声明参数定义时给模型的兜底（部分厂商拒绝没有 properties 的对象定义）。 */
const NO_INPUT_JSON_SCHEMA: Readonly<Record<string, unknown>> = {type: "object", properties: {}};

/** 失败 detail 的原文前缀。 */
const detailPrefix = (serverId: string): string => `[MCP:${serverId}]`;

export const McpToolAdapter = {
    // nm-style: keep-public — 装配期注册与测试按名调用的工具适配契约。
    /** 快照条目 → nm 工具（name / description / inputJsonSchema 同步可得；run 委托调用通道）。 */
    toNmTool(snapshot: McpToolSnapshot, deps: McpToolCallDeps): ExternalTool<BuiltinToolContext> {
        const name = McpToolSlug.toolName(snapshot.serverId, snapshot.toolName);
        const description = `${detailPrefix(snapshot.serverId)} ${snapshot.toolDescription ?? snapshot.toolName}`;
        const prefix = detailPrefix(snapshot.serverId);
        return {
            name,
            description: () => description,
            inputJsonSchema: snapshot.inputSchema ?? NO_INPUT_JSON_SCHEMA,
            async run(input: unknown, ctx: BuiltinToolContext): Promise<Result<string, AppError>> {
                const called = await deps.call(snapshot.toolName, input, ctx.signal ?? NEVER_ABORTED_SIGNAL);
                // 取消是控制流不是失败；MCP 没有 replaced 生产者，两种中断同收 TOOL_CANCELLED。
                if ("kind" in called) {
                    return Result.err(new AppError("TOOL_CANCELLED", {toolName: name}));
                }
                if (!called.ok) {
                    return Result.err(new AppError("TOOL_FAILED", {toolName: name, cause: called.error, detail: `${prefix} ${called.error.detail}`}));
                }
                const payload = Guards.isRecord(called.value) ? called.value : {};
                const rendered = McpToolResultRenderer.render(Array.isArray(payload.content) ? payload.content : []);
                // 结果是 JSON 就整理成多行再交给模型，其余文本原样。
                const text = Json.prettyJson(rendered, TOOL_RESULT_LINE_WIDTH) ?? rendered;
                // isError: true 不抛异常：模型收到「失败 + 原文」，原文全量保留在 detail。
                if (payload.isError === true) {
                    return Result.err(new AppError("TOOL_FAILED", {toolName: name, detail: `${prefix} ${text}`}));
                }
                const bytes = Encoding.utf8ByteLength(text);
                if (bytes > TOOL_OUTPUT_MAX_BYTES) {
                    try {
                        // 全文落盘，落盘失败降级字节截断，不冒异常。
                        const sink = await OverflowSink.sink(ctx, {tool: name, content: text, contentType: "text/plain"});
                        return Result.ok(`${sink.message}\n保存路径：${sink.savedPath}`);
                    } catch {
                        return Result.ok(`${Text.sliceUtf8Bytes(text, TOOL_OUTPUT_MAX_BYTES)}\n\nOutput truncated (original ${bytes} bytes).`);
                    }
                }
                return Result.ok(text);
            },
        };
    },
    // nm-style: keep-public — 装配期按名消费的占位工具构造器。
    /**
     * 智能体策略层的占位工具：名为 `mcp` 的 `ExternalTool`，与其他无参数工具
     * 同一参数定义形状。`BuiltinTools.register` 注册它，让名单筛选与保存校验把
     * `mcp` 当已知名；装配期由 `registerMcpTools` 无条件注销。
     */
    groupTool(): ExternalTool<BuiltinToolContext> {
        return {
            name: "mcp",
            description: () => "MCP 服务器提供的工具",
            inputJsonSchema: NO_INPUT_JSON_SCHEMA,
            // run 不可达：占位的唯一出口是装配期的注销与替换，到不了模型；兜底走 TOOL_FAILED，不走异常。
            async run(): Promise<Result<unknown, AppError>> {
                return Result.err(new AppError("TOOL_FAILED", {toolName: "mcp", detail: "占位工具不可调用：装配期应已被替换或注销"}));
            },
        };
    },
} as const;
