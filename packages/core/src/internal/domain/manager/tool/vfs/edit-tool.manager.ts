/**
 * `edit` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/edit-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";

interface EditToolInput {
    readonly path: string;
    readonly oldString: string;
    readonly newString?: string;
    readonly options?: { replaceAll?: boolean };
}

export class EditTool extends BaseManager implements Tool<EditToolInput, { replacements: number }, VfsToolContext> {
    protected readonly row = "editTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get vfsManager(): CoreSet["vfsManager"] { return this.container.get("vfsManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "edit",
        description: () => `在单个文件内做精确文本替换（单次或 replaceAll）。适合小范围修改，避免整文件 write。path 使用树内完整绝对路径。


替换：oldString 为文件中待替换片段，newString 为替换结果；oldString 须在文件中唯一匹配
（追加）：以文件末尾一小段唯一文本为锚点，oldString=锚点，newString=锚点+要追加的新内容
替换：options.replaceAll=true 时替换所有匹配项
片段：newString 传空串 ""（或省略该字段）即把 oldString 从文件中删掉

认要求 oldString 唯一；匹配 0 次或多于 1 次（且非 replaceAll）会报错。大段重写请用 write。`,
        inputSchema: {
            type: "object",
            properties: {
                path: { type: "string", minLength: 1, description: "要修改的文件的完整绝对路径" },
                oldString: { type: "string", minLength: 1, description: "要被替换的原文；须在文件中唯一定位（replaceAll 时除外）。不得为空串——空串会在文件开头「假命中」，或让 replaceAll 死循环。尾追时取文件末尾唯一锚点" },
                newString: { type: "string", description: "替换后的文本；尾追时设为 oldString 与追加内容拼接；删除片段时传空串或省略此字段" },
                options: { type: "object", properties: { replaceAll: { type: "boolean", description: "true 时替换所有匹配项；默认 false 且要求唯一匹配" } }, description: "高级选项" },
            },
            required: ["path", "oldString"],
        },
        outputSchema: { type: "object", properties: { replacements: { type: "integer" } }, required: ["replacements"] },
    };

    run(input: EditToolInput, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: EditToolInput, ctx: VfsToolContext): Promise<Result<{ replacements: number }, AppError>> {
        const scoped = VfsPathScopePolicy.check(input.path, "write", ctx.allowedPaths);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const edited = await this.vfsManager.edit(scoped.value, input.oldString, input.newString ?? "", input.options);
        if (!edited.ok) {
            return Result.err(edited.error);
        }
        return Result.ok(edited.value);
    }
}
