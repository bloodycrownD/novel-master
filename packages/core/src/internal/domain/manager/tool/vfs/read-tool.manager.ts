/**
 * `read` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/read-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_LINES } from "../../../model/tool/tool-output-limits.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";

type ReadToolOutput = {
    readonly path: string;
    readonly content: string;
    readonly version: string | null;
    readonly mtimeMs: number;
    readonly offset: number;
    readonly limit: number;
    readonly totalLines: number;
    readonly returnedLines: number;
    readonly truncated: boolean;
    /** 末行被截到 50KB 字节预算点（该行不完整，尾部不可续读）。 */
    readonly lastLineTruncated?: boolean;
    readonly nextOffset?: number;
};

export class ReadTool extends BaseManager implements Tool<{ path: string; offset?: number; limit?: number }, ReadToolOutput, VfsToolContext> {
    protected readonly row = "readTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "read",
        description: () => `读取单个文件的文本内容。只读，不修改文件。path 使用树内完整绝对路径。


读取：提供 path；默认从第 1 行起返回一段内容
件续读：若返回 truncated=true，用 nextOffset 作为下次 offset 继续读；末行被截到字节预算点时（lastLineTruncated=true），被截行的尾部不可续读，续读从下一行开始
范围：offset 为起始行号（从 1 起），limit 为最多返回行数
预算：单次最多约 50KB（UTF-8 字节），预算内尽量填满；单行超长时末行截到预算点

ite 区别：write 整文件覆盖；与 edit 区别：edit 做局部替换。需要先看清文件再改时，优先 read。`,
        inputSchema: {
            type: "object",
            properties: {
                path: { type: "string", minLength: 1, description: "文件的完整绝对路径，如 `/projects/{pid}/sessions/{sid}/workplace/大纲.md`" },
                offset: { type: "integer", minimum: 1, description: "起始行号（从 1 起）；省略则从第 1 行开始" },
                limit: { type: "integer", minimum: 1, description: "最多返回的行数；省略则使用默认上限" },
            },
            required: ["path"],
        },
        outputSchema: {
            type: "object",
            properties: {
                path: { type: "string" },
                content: { type: "string" },
                version: { type: ["string", "null"] },
                mtimeMs: { type: "number" },
                offset: { type: "integer" },
                limit: { type: "integer" },
                totalLines: { type: "integer" },
                returnedLines: { type: "integer" },
                truncated: { type: "boolean" },
                lastLineTruncated: { type: "boolean" },
                nextOffset: { type: "integer" },
            },
            required: ["path", "content", "version", "mtimeMs", "offset", "limit", "totalLines", "returnedLines", "truncated"],
        },
    };

    run(input: { path: string; offset?: number; limit?: number }, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: { path: string; offset?: number; limit?: number }, ctx: VfsToolContext): Promise<Result<ReadToolOutput, AppError>> {
        const offset = input.offset ?? 1;
        const limit = input.limit ?? TOOL_OUTPUT_MAX_LINES;
        const scoped = VfsPathScopePolicy.check(input.path, "read", ctx.allowedPaths);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const raw = await this.vfsManager.read(scoped.value);
        if (!raw.ok) {
            return Result.err(raw.error);
        }
        const lines = raw.value.content.split("\n");
        const totalLines = lines.length;
        if (offset <= totalLines) {
            const { slice, nextOffset: lineNextOffset } = ToolOutputLimits.sliceLinesFromOffset(lines, offset, limit);
            const byteCapped = ToolOutputLimits.capUtf8BytesFill(slice);
            const content = byteCapped.lines.join("\n");
            const returnedLines = byteCapped.lines.length;
            const truncated = byteCapped.truncated || lineNextOffset != null;
            let nextOffset: number | undefined;
            if (truncated) {
                if (byteCapped.truncated) {
                    // 末行被截到预算点时跳过该行，避免续读同一行再次截断死循环；
                    // 该行是文件末行时没有可续内容，不给 nextOffset。
                    const candidate = offset + returnedLines;
                    if (candidate <= totalLines) {
                        nextOffset = candidate;
                    }
                } else {
                    nextOffset = lineNextOffset;
                }
            }

            return Result.ok({
                path: raw.value.path,
                content,
                version: raw.value.version,
                mtimeMs: raw.value.mtimeMs,
                offset,
                limit,
                totalLines,
                returnedLines,
                truncated,
                ...(byteCapped.lastLinePartial ? { lastLineTruncated: true } : {}),
                ...(nextOffset != null ? { nextOffset } : {}),
            });
        }
        return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "read", detail: `offset ${offset} exceeds file length (${totalLines} lines)` }));
    }
}
