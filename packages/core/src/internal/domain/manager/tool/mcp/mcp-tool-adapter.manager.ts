/**
 * MCP 工具适配器（登记行 `mcpToolAdapter`）：把一条已启用的 MCP 工具条目变成 nm 工具实体并登记进全局表。
 * 条目给出工具的名字 / 描述 / 入参定义，调用委托 `McpManager.callTool`；取消、协议失败、`isError` 与超长落盘都在这里收口。
 *
 * @module domain/manager/tool/mcp/mcp-tool-adapter
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { Outcome } from "@/api/common/errors/outcome.js";
import { Completed } from "@/api/common/errors/outcome.js";
import { Encoding } from "@/api/common/util/encoding.js";
import { Guards } from "@/api/common/util/guards.js";
import { Text } from "@/api/common/util/text.js";
import type { McpEnabledTool } from "@/api/model/mcp/mcp-tool-definition.js";
import { McpToolResultRenderer } from "@/internal/domain/component/mcp/mcp-tool-result-formatter.js";
import { TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolSchema } from "@/internal/domain/model/tool/tool.js";
import type { ToolRunScope } from "@/internal/domain/model/tool/tool-context.js";


/** server 未声明参数定义时给模型的兜底（部分厂商拒绝没有 properties 的对象定义）。 */
const NO_INPUT_JSON_SCHEMA: ToolSchema = { type: "object", properties: {} };

export class McpToolAdapter extends BaseManager {
    protected readonly row = "mcpToolAdapter";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get overflowSink() { return this.container.get("overflowSink"); }

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get toolRepository() { return this.container.get("toolRepository"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get mcpManager() { return this.container.get("mcpManager"); }

    /**
     * 把已启用的 MCP 工具条目逐个登记进全局表，返回本批注册名（首次出现的顺序，调用方把它们并进本回合名字集合）。
     * 同名条目后者覆盖前者（落在前者清单位置），和表里其它同名覆盖一个规矩。不在本批里的旧 `mcp__` 条目不动。
     */
    register(enabledTools: readonly McpEnabledTool[]): readonly string[] {
        const registered = new Set<string>();
        for (const entry of enabledTools) {
            const prefix = `[MCP:${entry.server.id}]`;
            const tool: Tool<unknown, string, ToolRunScope> = {
                definition: { name: entry.toolName, description: async () => `${prefix} ${entry.description ?? entry.name}`, inputSchema: entry.inputSchema ?? NO_INPUT_JSON_SCHEMA },
                // 工具对象是带类型标注的字面量、放不下第二个方法：这里接住 MCP 管理器交回的在途请求，停止原样转给它；
                // 取消分支原样向上交还（取消是控制流不是失败），协议失败、`isError` 与超长落盘在下面收口。
                run: (input, ctx) => {
                    const request = this.mcpManager.callTool(entry.server.id, entry.name, input);
                    return {
                        result: request.result.then(async (outcome): Promise<Outcome<Result<string, AppError>>> => {
                            if (outcome.kind === "completed") {
                                const called = outcome.value;
                                if (!called.ok) {
                                    return new Completed(Result.err(new AppError("TOOL_FAILED", { toolName: entry.toolName, cause: called.error, detail: `${prefix} ${called.error.detail}` })));
                                }
                                const payload = Guards.isRecord(called.value) ? called.value : {};
                                const text = McpToolResultRenderer.render(Array.isArray(payload.content) ? payload.content : []);
                                if (payload.isError === true) {
                                    return new Completed(Result.err(new AppError("TOOL_FAILED", { toolName: entry.toolName, detail: `${prefix} ${text}` })));
                                }
                                const bytes = Encoding.utf8ByteLength(text);
                                if (bytes <= TOOL_OUTPUT_MAX_BYTES) {
                                    return new Completed(Result.ok(text));
                                }
                                // 全文落盘，落盘失败降级字节截断。
                                const sunk = await this.overflowSink.sink(ctx, { tool: entry.toolName, content: text, contentType: "text/plain" });
                                if (sunk.ok) {
                                    return new Completed(Result.ok(`${sunk.value.message}\n保存路径：${sunk.value.savedPath}`));
                                }
                                return new Completed(Result.ok(`${Text.sliceUtf8Bytes(text, TOOL_OUTPUT_MAX_BYTES)}\n\nOutput truncated (original ${bytes} bytes).`));
                        }
                        return outcome;
                        }),
                        abort: () => request.abort(),
                    };
                },
            };
            this.toolRepository.insertTool(tool);
            registered.add(entry.toolName);
        }
        return [...registered];
    }
}
