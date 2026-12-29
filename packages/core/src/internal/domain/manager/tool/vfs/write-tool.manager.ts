/**
 * `write` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/write-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Path } from "@/api/common/util/path.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";

export class WriteTool extends BaseManager implements Tool<{ path: string; content: string }, Record<string, never>, VfsToolContext> {
    protected readonly row = "writeTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "write",
        description: () => `写入或整文件覆盖指定路径的内容。会创建不存在的文件。path 使用树内完整绝对路径。


或全文重写：path + content

能与智能体定义直接用文件工具管理）：
技能：用合规 name（小写字母、数字、连字符，1-64 字符）在 /meta/skills/ 或 /projects/{pid}/meta/skills/ 下建目录，SKILL.md 的 frontmatter 写 name（须与目录名一致）与 displayName（展示名，可中文）
智能体定义：在 /meta/agents/ 或 /projects/{pid}/meta/agents/ 下建 agent-{编号}.yaml，文件名即身份需唯一，文件内 name 为展示名需唯一

it 区别：write 替换整个文件；小改动、局部替换请用 edit。与 read 配合：先 read 确认现状再 write。`,
        inputSchema: {
            type: "object",
            properties: {
                path: { type: "string", minLength: 1, description: "目标文件的完整绝对路径；不存在则创建" },
                content: { type: "string", description: "写入后的完整文件内容（UTF-8 文本）" },
            },
            required: ["path", "content"],
        },
        outputSchema: { type: "object", properties: {} },
    };

    run(input: { path: string; content: string }, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: { path: string; content: string }, ctx: VfsToolContext): Promise<Result<Record<string, never>, AppError>> {
        // write 固定 last-write-wins：不带版本校验，写入内容直接成为最新版本。
        const resolved = Path.normalize(input.path.trim());
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const logicalPath = resolved.value;
        const scoped = VfsPathScopePolicy.check(logicalPath, "write", ctx.allowedPaths);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const result = await this.vfsManager.write(scoped.value, input.content);
        if (!result.ok) {
            return Result.err(result.error);
        }
        return Result.ok({});
    }
}
