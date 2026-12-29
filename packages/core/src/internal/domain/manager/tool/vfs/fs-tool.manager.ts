/**
 * `fs` 文件工具：先经 VfsPathScopePolicy 校验路径范围（`ctx.allowedPaths` 未给时不限制），再转给 VFS 读写文件树。
 *
 * @module domain/manager/tool/vfs/fs-tool.manager
 */

import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import { Result } from "@/api/common/errors/result.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { FsCommandParser, type FsCommandResult } from "../../../component/command/fs-command.parser.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { Tool, ToolDefinition } from "@/internal/domain/model/tool/tool.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";

interface FsToolInput {
    readonly action: "ls" | "rm" | "rmdir" | "mv" | "cp" | "mkdir";
    readonly path?: string;
    readonly from?: string;
    readonly paths?: string[];
    readonly to?: string;
    readonly recursive?: boolean;
}

export class FsTool extends BaseManager implements Tool<FsToolInput, FsCommandResult, VfsToolContext> {
    protected readonly row = "fsTool";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get fsCommandManager(): CoreSet["fsCommandManager"] { return this.container.get("fsCommandManager"); }

    readonly definition: ToolDefinition<VfsToolContext> = {
        name: "fs",
        description: () => `执行单条文件系统命令（非 shell）。每次调用仅一条命令，通过结构化参数指定动作与路径。路径使用树内完整绝对路径。

action：
：列目录；path 省略时列树根；recursive=true 递归列出
：删文件或目录；recursive=true 强制递归删目录（不传时若目标是目录也会自动递归删）
dir：删空目录
：移动或重命名；单条用 from + to，批量移动用 paths（源路径列表）+ to（目标目录），目标已有同名条目或源不存在的跳过
：复制文件或目录；需 from + to；recursive=true 递归复制目录
dir：创建目录

：
tion：必填，上述子命令之一
th：ls / rm / rmdir / mkdir 的目标绝对路径
om / to：单条 mv / cp 的源与目标绝对路径；批量 mv 时 to 是目标目录
ths：mv 批量移动的源路径列表
cursive：ls / rm / cp 的递归标记

是任意字符串（含空格、中文等），不需要担心 shell 转义。与 read/write/edit 区别：fs 管路径级操作（增删移复制、列目录）；改文件内容用 write/edit。`,
        inputSchema: {
            type: "object",
            properties: {
                action: { type: "string", enum: ["ls", "rm", "rmdir", "mv", "cp", "mkdir"], description: "子命令，决定本次操作类型" },
                path: { type: "string", description: "ls / rm / rmdir / mkdir 的目标完整绝对路径；ls 省略时列树根" },
                from: { type: "string", description: "单条 mv / cp 的源完整绝对路径" },
                paths: { type: "array", items: { type: "string", minLength: 1 }, description: "mv 批量移动的源完整绝对路径列表；与 to（目标目录）搭配" },
                to: { type: "string", description: "mv / cp 的目标完整绝对路径；mv 批量时为目标目录" },
                recursive: { type: "boolean", description: "ls / rm / cp 的递归标记" },
            },
            required: ["action"],
        },
        outputSchema: {
            anyOf: [
                { type: "object", properties: { ok: { const: true } }, required: ["ok"] },
                {
                    type: "object",
                    properties: { entries: { type: "array", items: { type: "object", properties: { path: { type: "string" }, kind: { type: "string", enum: ["file", "directory"] } }, required: ["path", "kind"] } }, total: { type: "integer" }, truncated: { type: "boolean" }, omitted: { type: "integer" } },
                    required: ["entries", "total", "truncated"],
                },
            ],
        },
    };

    run(input: FsToolInput, ctx: VfsToolContext) {
        return InFlightRequest.completed(this.execute(input, ctx));
    }

    // nm-style: keep-public — 工具的执行体：run 只负责把它包成在途请求，两者是同一个工具的两半，不是可内联的转手。
    private async execute(input: FsToolInput, ctx: VfsToolContext): Promise<Result<FsCommandResult, AppError>> {
        const parsed = FsCommandParser.parse(input);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        return this.fsCommandManager.execute(parsed.value, ctx.allowedPaths);
    }
}
