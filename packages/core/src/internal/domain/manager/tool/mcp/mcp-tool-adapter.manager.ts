/**
 * MCP 工具适配器（登记行 `mcpToolAdapter`）：把一条已启用的 MCP 工具条目变成 nm 工具实体并登记进全局表。
 * 条目给出工具的名字 / 描述 / 入参定义，调用委托 `McpManager.callTool`；取消、协议失败、`isError` 与超长落盘都在这里收口。
 *
 * @module domain/manager/tool/mcp/mcp-tool-adapter
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Text } from "@/api/common/util/text.js";
import { Completed } from "@/api/common/errors/outcome.js";
import type { McpEnabledTool } from "@/api/model/mcp/mcp-tool-definition.js";
import { McpToolResultRenderer } from "@/internal/domain/component/mcp/mcp-tool-result-formatter.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolSchema } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";

const log = LogFactory.create("tool.mcp");

/** 工具结果整理成多行时的行宽（字符）。 */
const TOOL_RESULT_LINE_WIDTH = 300;

/** server 未声明参数定义时给模型的兜底（部分厂商拒绝没有 properties 的对象定义）。 */
const NO_INPUT_JSON_SCHEMA: ToolSchema = { type: "object", properties: {} };

export class McpToolAdapter extends BaseManager {
    protected readonly row = "mcpToolAdapter";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get overflowSink(): CoreSet["overflowSink"] { return this.container.get("overflowSink"); }

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get toolRegistry(): CoreSet["toolRegistry"] { return this.container.get("toolRegistry"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpManager(): CoreSet["mcpManager"] { return this.container.get("mcpManager"); }

    /**
     * 把已启用的 MCP 工具条目逐个登记进全局表，返回本批注册名（条目序，调用方把它们并进本回合名字集合）。
     * 同名只登记第一个（重复名打 warn）；已在册的同名条目直接覆盖换新实体，清单位置不变。不在本批里的旧 `mcp__` 条目不动。
     */
    register(enabledTools: readonly McpEnabledTool[]): readonly string[] {
        const registered: string[] = [];
        const seen = new Set<string>();
        const duplicates: string[] = [];
        for (const entry of enabledTools) {
            if (seen.has(entry.toolName)) {
                duplicates.push(entry.toolName);
                continue;
            }
            seen.add(entry.toolName);
            const prefix = `[MCP:${entry.server.id}]`;
            const tool: Tool<unknown, string, ToolRunScope> = {
                definition: { name: entry.toolName, description: () => `${prefix} ${entry.description ?? entry.name}`, inputSchema: entry.inputSchema ?? NO_INPUT_JSON_SCHEMA },
                // 工具对象是带类型标注的字面量、放不下第二个方法：这里只负责包成在途请求，abort() 按下控制器让 MCP 调用停掉在途请求。
                run: (input, ctx) => {
                    const controller = new AbortController();
                    // nm-style: keep-public — 在途请求句柄的 abort 就是按下上面这个控制器，是句柄契约的成员而不是转手包装。
                    return { result: this.call(entry, prefix, input, ctx, controller.signal).then((value) => new Completed(value)), abort: () => controller.abort() };
                },
            };
            this.toolRegistry.register(tool);
            registered.push(entry.toolName);
        }
        if (duplicates.length > 0) {
            log.warn("重复的工具名只注册了第一个", { duplicates: duplicates.sort() });
        }
        return registered;
    }

    /** 一次 MCP 工具调用的执行体：取消、协议失败、`isError` 与超长落盘在这里收口。 */
    // nm-style: keep-local — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能挂在本类上（2026-12-29 负责人拍板：所有工具返回 inFlight）。
    private async call(entry: McpEnabledTool, prefix: string, input: unknown, ctx: ToolRunScope, signal: AbortSignal): Promise<Result<string, AppError>> {
        const called = await this.mcpManager.callTool(entry.server.id, entry.name, input, signal);
        // 取消是控制流不是失败；MCP 没有 replaced 生产者，两种中断同收 TOOL_CANCELLED。
        if ("kind" in called) {
            return Result.err(new AppError("TOOL_CANCELLED", { toolName: entry.toolName }));
        }
        if (!called.ok) {
            return Result.err(new AppError("TOOL_FAILED", { toolName: entry.toolName, cause: called.error, detail: `${prefix} ${called.error.detail}` }));
        }
        const payload = Guards.isRecord(called.value) ? called.value : {};
        const rendered = McpToolResultRenderer.render(Array.isArray(payload.content) ? payload.content : []);
        // 结果是 JSON 就整理成多行再交给模型，其余文本原样。
        const text = Json.prettyJson(rendered, TOOL_RESULT_LINE_WIDTH) ?? rendered;
        if (payload.isError === true) {
            return Result.err(new AppError("TOOL_FAILED", { toolName: entry.toolName, detail: `${prefix} ${text}` }));
        }
        const bytes = Encoding.utf8ByteLength(text);
        if (bytes <= TOOL_OUTPUT_MAX_BYTES) {
            return Result.ok(text);
        }
        // 全文落盘，落盘失败降级字节截断。
        const sunk = await this.overflowSink.sink(ctx, { tool: entry.toolName, content: text, contentType: "text/plain" });
        if (sunk.ok) {
            return Result.ok(`${sunk.value.message}\n保存路径：${sunk.value.savedPath}`);
        }
        return Result.ok(`${Text.sliceUtf8Bytes(text, TOOL_OUTPUT_MAX_BYTES)}\n\nOutput truncated (original ${bytes} bytes).`);
    }
}
