/**
 * 内置工具装配入口（BuiltinTools）：静态内置工具清单（vfs 文件工具 + task /
 * skill / curl / search + `mcp` 占位）的注册与幂等补注册，以及把已启用的 MCP
 * 工具条目转成 `mcp__*` 工具注册进全局表（适配逻辑在 `registerMcpTools` 里，
 * `mcp` 占位对象直接列在内置清单）。
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Text } from "@/api/common/util/text.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { McpEnabledTool } from "@/api/model/mcp/mcp-tool-definition.js";
import { McpToolResultRenderer } from "@/internal/domain/component/mcp/mcp-tool-result-formatter.js";
import type { McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { OverflowSink } from "@/internal/domain/manager/tool/core/overflow-sink.manager.js";
import type { ExternalTool, RegisteredTool } from "@/internal/domain/manager/tool/core/tool.manager.js";
import type { BuiltinToolContext } from "./builtin-tool-context.manager.js";
import { FileTools } from "../vfs/vfs-tools.manager.js";
import { subagentTool } from "../subagent/subagent-tool.manager.js";
import { skillTool } from "../skill/skill-tool.manager.js";
import { curlTool } from "../curl/curl-tool.manager.js";
import { searchTool } from "../search/search-tool.manager.js";

const log = LogFactory.create("tool.mcp");

/** 工具结果整理成多行时的行宽（字符）。 */
const TOOL_RESULT_LINE_WIDTH = 300;

/** ctx 未注入 signal 时给调用通道的永不中止信号。 */
const NEVER_ABORTED_SIGNAL: AbortSignal = new AbortController().signal;

/** server 未声明参数定义时给模型的兜底（部分厂商拒绝没有 properties 的对象定义）。 */
const NO_INPUT_JSON_SCHEMA: Readonly<Record<string, unknown>> = { type: "object", properties: {} };

/** 内置工具实体清单（注册序；register / ensure / names 共用同一来源，名单与顺序同注册表）。 */
const builtinTools = (): RegisteredTool<BuiltinToolContext>[] => [
    ...FileTools.create(),
    subagentTool,
    skillTool,
    curlTool,
    searchTool,
    {
        name: "mcp",
        description: () => "MCP 服务器提供的工具",
        inputJsonSchema: NO_INPUT_JSON_SCHEMA,
        // run 不可达：占位的唯一出口是装配期的注销与替换，到不了模型；兜底走 TOOL_FAILED，不走异常。
        async run(): Promise<Result<unknown, AppError>> {
            return Result.err(new AppError("TOOL_FAILED", { toolName: "mcp", detail: "占位工具不可调用：装配期应已被替换或注销" }));
        },
    },
];

export const BuiltinTools = {
    /** 工具登记表管理器（内部行 toolRegistry）：全局唯一那张表住它的取值属性。 */
    get toolRegistry() { return CoreContainer.get("toolRegistry"); },
    /** MCP 协议仓储（内部行 mcpProtocolRepository）：工具调用通道经它走。 */
    get mcpProtocolRepository() { return CoreContainer.get("mcpProtocolRepository"); },
    /** MCP 管理器（内部行 mcpManager）：会话编号读写与工具状态行经它走。 */
    get mcpManager() { return CoreContainer.get("mcpManager"); },

    /** 内置名单（注册序）：名单筛选与 agent 定义保存校验同源；无 IO、无注入依赖。 */
    names(): string[] {
        return builtinTools().map((tool) => tool.name);
    },

    /** 确保内置工具在册（幂等：缺位补注册，已知名跳过）；各装配入口按需调用补注册。 */
    // nm-style: keep-public — 内置工具注册入口（run-agent-turn 按需补注册，名单筛选与定义校验同源 BuiltinTools.names）；内联会把注册编排上移进 service 层。
    ensure(): void {
        for (const tool of builtinTools()) {
            if (this.toolRegistry.get(tool.name) == null) {
                this.toolRegistry.register(tool);
            }
        }
    },

    /**
     * 把已启用的 MCP 工具条目转成 nm `ExternalTool`（name / description /
     * inputJsonSchema 同步可得；run 委托调用通道。取消返回 TOOL_CANCELLED，
     * 连接 / 协议失败与 `isError: true` 都返回 TOOL_FAILED，超过 50KB 经
     * OverflowSink 落盘），注册进全局表并返回本批注册名（注册序，调用方把它们
     * 并进本回合名字集合）。同名只注册第一个（重复名打 warn）；已在册的同名条目
     * 先注销再注册，以当代条目换新实体；不在本批条目里的旧 `mcp__` 条目不动。
     * 占位 `mcp` 不注销。
     */
    // nm-style: keep-public — 挂载 registerMcpTools 的注册编排（与 ensure 同族）；占位替换与去重认识工具表与启用工具条目，内联会把 tool 域逻辑上移进 service 层。
    registerMcpTools(enabledTools: readonly McpEnabledTool[]): readonly string[] {
        const registered: string[] = [];
        const seen = new Set<string>();
        const duplicates: string[] = [];
        for (const entry of enabledTools) {
            const name = entry.toolName;
            if (seen.has(name)) {
                duplicates.push(name);
                continue;
            }
            seen.add(name);
            this.toolRegistry.unregister(name);
            const prefix = `[MCP:${entry.server.id}]`;
            const deps = {
                call: async (toolName: string, args: unknown, signal: AbortSignal) => {
                    const found = await this.mcpManager.queryById(entry.server.id);
                    if (!found.ok) {
                        return Result.err({ kind: "unknown", action: "report", detail: found.error.message });
                    }
                    if (found.value == null) {
                        return Result.err({ kind: "unknown", action: "report", detail: `MCP 服务器不存在: ${entry.server.id}` });
                    }
                    const server = found.value;
                    const authToken = server.authToken;
                    const initialSession = server.sessionId;
                    // nm-style: keep-local — 每次尝试都要把运行器信号桥到当次请求的 abort 并清理监听；命名局部闭包复用两次重发。
                    const invoke = async (sessionId: string | null) => {
                        const request = this.mcpProtocolRepository.callTool(server, authToken, sessionId, toolName, args);
                        // nm-style: keep-closure — add/removeEventListener 同引用不变量，需要持引用闭包。
                        const onAbort = (): void => {
                            request.abort();
                        };
                        if (signal.aborted) {
                            request.abort();
                        } else {
                            signal.addEventListener("abort", onAbort, { once: true });
                        }
                        try {
                            return await request.result;
                        } finally {
                            signal.removeEventListener("abort", onAbort);
                        }
                    };
                    let outcome: Awaited<ReturnType<typeof invoke>> = await invoke(initialSession);
                    if (outcome.kind === "failed" && initialSession != null && (outcome.error.cause as McpFailure | undefined)?.status === 404) {
                        await this.mcpManager.clearSession(entry.server.id);
                        outcome = await invoke(null);
                    }
                    if (outcome.kind === "completed") {
                        if (outcome.value.sessionId != null) {
                            await this.mcpManager.saveSession(entry.server.id, outcome.value.sessionId);
                        }
                        return Result.ok(outcome.value.value);
                    }
                    if (outcome.kind === "failed") {
                        const failure = (outcome.error.cause as McpFailure | undefined) ?? { kind: "unknown", action: "report", detail: outcome.error.message };
                        return Result.err(failure);
                    }
                    return outcome;
                },
            };
            const tool: ExternalTool<BuiltinToolContext> = {
                name,
                description: () => `${prefix} ${entry.description ?? entry.name}`,
                inputJsonSchema: entry.inputSchema ?? NO_INPUT_JSON_SCHEMA,
                async run(input: unknown, ctx: BuiltinToolContext): Promise<Result<string, AppError>> {
                    const called = await deps.call(entry.name, input, ctx.signal ?? NEVER_ABORTED_SIGNAL);
                    // 取消是控制流不是失败；MCP 没有 replaced 生产者，两种中断同收 TOOL_CANCELLED。
                    if ("kind" in called) {
                        return Result.err(new AppError("TOOL_CANCELLED", { toolName: name }));
                    }
                    if (!called.ok) {
                        return Result.err(new AppError("TOOL_FAILED", { toolName: name, cause: called.error, detail: `${prefix} ${called.error.detail}` }));
                    }
                    const payload = Guards.isRecord(called.value) ? called.value : {};
                    const rendered = McpToolResultRenderer.render(Array.isArray(payload.content) ? payload.content : []);
                    // 结果是 JSON 就整理成多行再交给模型，其余文本原样。
                    const text = Json.prettyJson(rendered, TOOL_RESULT_LINE_WIDTH) ?? rendered;
                    // nm-style: keep-branch — isError 失败在后续大输出落盘分支前提前返回，保持 run 主体平铺。
                    if (payload.isError === true) {
                        return Result.err(new AppError("TOOL_FAILED", { toolName: name, detail: `${prefix} ${text}` }));
                    }
                    const bytes = Encoding.utf8ByteLength(text);
                    if (bytes > TOOL_OUTPUT_MAX_BYTES) {
                        try {
                            // 全文落盘，落盘失败降级字节截断，不冒异常。
                            const sink = await OverflowSink.sink(ctx, { tool: name, content: text, contentType: "text/plain" });
                            return Result.ok(`${sink.message}\n保存路径：${sink.savedPath}`);
                        } catch {
                            return Result.ok(`${Text.sliceUtf8Bytes(text, TOOL_OUTPUT_MAX_BYTES)}\n\nOutput truncated (original ${bytes} bytes).`);
                        }
                    }
                    return Result.ok(text);
                },
            };
            this.toolRegistry.register(tool);
            registered.push(name);
        }
        if (duplicates.length > 0) {
            log.warn("重复的工具名只注册了第一个", { duplicates: duplicates.sort() });
        }
        return registered;
    },
} as const;
