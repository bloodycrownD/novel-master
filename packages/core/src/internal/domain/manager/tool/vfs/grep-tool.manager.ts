/**
 * `grep` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/grep-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_MATCHES } from "../../../model/tool/tool-output-limits.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsGrepMatch } from "@/api/model/vfs/vfs-reading.js";

type GrepToolOutput = {
    readonly matches: readonly VfsGrepMatch[];
    readonly total: number;
    readonly truncated: boolean;
};

interface GrepToolInput {
    readonly pattern: string;
    readonly options?: { pathPrefix?: string; pathGlob?: string; matchMode?: "auto" | "literal" | "regex"; caseInsensitive?: boolean; invert?: boolean; contextLines?: number; oneMatchPerFile?: boolean; };
}

export class GrepTool extends BaseManager implements Tool<GrepToolInput, GrepToolOutput, VfsToolContext> {
    protected readonly row = "grepTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "grep",
        description: () => `在文件**内容**中搜索，返回 path、行号、列号与 excerpt。


ttern：搜索模式；默认 matchMode=auto（先尝试正则，失败则按字面量子串）
thPrefix / pathGlob：缩小搜索文件范围（完整绝对路径前缀或 glob，如 \`**/*.md\`）
seInsensitive：忽略大小写
vert：为 true 时返回**不包含** pattern 的行
ntextLines：在 excerpt 中附带命中行上下若干行上下文
eMatchPerFile：每个文件至多返回一条命中

ob 区别：glob 按路径名匹配；grep 读文件内容。结果过多时会截断（最多 100 条 / 50KB）。`,
        inputSchema: {
            type: "object",
            properties: {
                pattern: { type: "string", minLength: 1, description: "搜索模式；auto 模式下合法正则按正则匹配，否则字面量" },
                options: {
                    type: "object",
                    properties: {
                        pathPrefix: { type: "string", description: "仅搜索路径以该完整绝对路径前缀开头的文件" },
                        pathGlob: { type: "string", description: "仅搜索路径匹配该 glob 的文件，如 `**/*.ts`" },
                        matchMode: { type: "string", enum: ["auto", "literal", "regex"], description: "auto：先正则后字面量；literal：子串；regex：纯正则" },
                        caseInsensitive: { type: "boolean", description: "忽略大小写" },
                        invert: { type: "boolean", description: "为 true 时返回不匹配 pattern 的行" },
                        contextLines: { type: "integer", minimum: 0, description: "excerpt 中附带命中行前后各 N 行上下文" },
                        oneMatchPerFile: { type: "boolean", description: "为 true 时每个文件至多一条命中" },
                    },
                    description: "高级搜索选项",
                },
            },
            required: ["pattern"],
        },
        outputSchema: {
            type: "object",
            properties: {
                matches: { type: "array", items: { type: "object", properties: { path: { type: "string" }, line: { type: "integer" }, column: { type: "integer" }, excerpt: { type: "string" } }, required: ["path", "line", "column", "excerpt"] } },
                total: { type: "integer" },
                truncated: { type: "boolean" },
            },
            required: ["matches", "total", "truncated"],
        },
    };

    run(input: GrepToolInput, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: GrepToolInput, ctx: VfsToolContext): Promise<Result<GrepToolOutput, AppError>> {
        let options = input.options;
        if (options?.pathPrefix != null) {
            const scopedPrefix = VfsPathScopePolicy.check(options.pathPrefix, "read", ctx.allowedPaths);
            if (!scopedPrefix.ok) {
                return Result.err(scopedPrefix.error);
            }
            options = { ...options, pathPrefix: scopedPrefix.value };
        }
        const rawMatches = await this.vfsManager.grep(input.pattern, options);
        if (!rawMatches.ok) {
            return Result.err(rawMatches.error);
        }
        const visibleMatches = rawMatches.value.filter((m) => VfsPathScopePolicy.allows(m.path, "write", ctx.allowedPaths));
        const withTruncatedExcerpts = visibleMatches.map((m) => ({
            ...m,
            excerpt: ToolOutputLimits.truncateLine(m.excerpt).line,
        }));
        const capped = ToolOutputLimits.capMatchList(withTruncatedExcerpts, TOOL_OUTPUT_MAX_MATCHES, (m) => JSON.stringify(m));
        return Result.ok({ matches: capped.items, total: capped.total, truncated: capped.truncated });
    }
}
