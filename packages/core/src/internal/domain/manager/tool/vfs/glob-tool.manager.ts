/**
 * `glob` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/glob-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_MATCHES } from "../../../model/tool/tool-output-limits.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";

type GlobToolOutput = {
    readonly paths: readonly string[];
    readonly total: number;
    readonly truncated: boolean;
};

export class GlobTool extends BaseManager implements Tool<{ pattern: string; options?: { cwd?: string } }, GlobToolOutput, VfsToolContext> {
    protected readonly row = "globTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "glob",
        description: () => `按 glob 模式查找路径列表。只返回路径，不读文件内容，返回的路径均为树内完整绝对路径。


ttern：glob 模式，如 \`**/*.ts\`、\`src/**\`
tions.cwd：可选，限定搜索根目录的完整绝对路径；省略则在整棵树范围搜索

时会截断（见返回 truncated/total）。找到路径后通常再用 read 读取内容。`,
        inputSchema: {
            type: "object",
            properties: {
                pattern: { type: "string", minLength: 1, description: "glob 模式，例如 `**/*.md` 或 `src/**/*.ts`" },
                options: { type: "object", properties: { cwd: { type: "string", description: "可选：搜索根目录的完整绝对路径" } }, description: "搜索范围选项" },
            },
            required: ["pattern"],
        },
        outputSchema: {
            type: "object",
            properties: { paths: { type: "array", items: { type: "string" } }, total: { type: "integer" }, truncated: { type: "boolean" } },
            required: ["paths", "total", "truncated"],
        },
    };

    run(input: { pattern: string; options?: { cwd?: string } }, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: { pattern: string; options?: { cwd?: string } }, ctx: VfsToolContext): Promise<Result<GlobToolOutput, AppError>> {
        let options = input.options;
        if (options?.cwd != null) {
            const scopedCwd = VfsPathScopePolicy.check(options.cwd, "read", ctx.allowedPaths);
            if (!scopedCwd.ok) {
                return Result.err(scopedCwd.error);
            }
            options = { ...options, cwd: scopedCwd.value };
        }
        const allPaths = await this.vfsManager.glob(input.pattern, options);
        if (!allPaths.ok) {
            return Result.err(allPaths.error);
        }
        const visiblePaths = allPaths.value.filter((path) => VfsPathScopePolicy.allows(path, "read", ctx.allowedPaths));
        const capped = ToolOutputLimits.capMatchList(visiblePaths, TOOL_OUTPUT_MAX_MATCHES, (p) => p);
        return Result.ok({ paths: capped.items, total: capped.total, truncated: capped.truncated });
    }
}
