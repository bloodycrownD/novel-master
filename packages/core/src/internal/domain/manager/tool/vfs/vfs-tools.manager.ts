import { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
/**
 * 内置工作区文件工具（read / write / edit / fs / glob / grep）：每个工具先经
 * VfsPathScopePolicy 校验路径范围，再转给 VfsManager 读写文件树；write 成功后把
 * 写入内容同步进 file_cache。
 */
import type { Tool } from "@/internal/domain/model/tool/tool.js";
import type { VfsGrepMatch } from "@/api/model/vfs/vfs-reading.js";
import type { VfsToolContext } from "@/internal/domain/model/tool/tool-context.js";
import { FsCommandParser, type FsCommandResult } from "../../../component/command/fs-command.parser.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_LINES, TOOL_OUTPUT_MAX_MATCHES } from "../../../model/tool/tool-output-limits.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { OverflowSink } from "../core/overflow-sink.manager.js";
import { Path } from "@/api/common/util/path.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";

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

type GrepToolOutput = {
    readonly matches: readonly VfsGrepMatch[];
    readonly total: number;
    readonly truncated: boolean;
};

type GlobToolOutput = {
    readonly paths: readonly string[];
    readonly total: number;
    readonly truncated: boolean;
};

export const FileTools = {
    /**
     * 构造内置工作区文件工具。
     *
     * nm-style: keep-public — 内置工具工厂是本模块唯一产物，BuiltinTools.register 只做注册编排；4 个测试文件直接构造工具，内联等于把整段工具定义并进注册器。
     *
     * 访问范围由 `ctx.allowedPaths` 决定：每个工具入口先用 `VfsPathScopePolicy` 校验路径
     * （越界报 VFS_FORBIDDEN），列表 / 搜索结果按范围过滤；`ctx.allowedPaths` 未给时不限制。
     */
    create(): readonly Tool<any, any, VfsToolContext>[] {
        const read: Tool<{ path: string; offset?: number; limit?: number }, ReadToolOutput, VfsToolContext> = {
            name: "read",
            description: () => `读取单个文件的文本内容。只读，不修改文件。path 使用树内完整绝对路径。

用法：
- 首次读取：提供 path；默认从第 1 行起返回一段内容
- 大文件续读：若返回 truncated=true，用 nextOffset 作为下次 offset 继续读；末行被截到字节预算点时（lastLineTruncated=true），被截行的尾部不可续读，续读从下一行开始
- 指定范围：offset 为起始行号（从 1 起），limit 为最多返回行数
- 输出预算：单次最多约 50KB（UTF-8 字节），预算内尽量填满；单行超长时末行截到预算点

与 write 区别：write 整文件覆盖；与 edit 区别：edit 做局部替换。需要先看清文件再改时，优先 read。`,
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
            run(input, ctx) {
                return InFlightRequest.completed(executeRead(input, ctx));
            },
        };

        const write: Tool<{ path: string; content: string }, Record<string, never>, VfsToolContext> = {
            name: "write",
            description: () => `写入或整文件覆盖指定路径的内容。会创建不存在的文件。path 使用树内完整绝对路径。

用法：
- 新建或全文重写：path + content

约定（技能与智能体定义直接用文件工具管理）：
- 新建技能：用合规 name（小写字母、数字、连字符，1-64 字符）在 /meta/skills/ 或 /projects/{pid}/meta/skills/ 下建目录，SKILL.md 的 frontmatter 写 name（须与目录名一致）与 displayName（展示名，可中文）
- 新建智能体定义：在 /meta/agents/ 或 /projects/{pid}/meta/agents/ 下建 agent-{编号}.yaml，文件名即身份需唯一，文件内 name 为展示名需唯一

与 edit 区别：write 替换整个文件；小改动、局部替换请用 edit。与 read 配合：先 read 确认现状再 write。`,
            inputSchema: {
                type: "object",
                properties: {
                    path: { type: "string", minLength: 1, description: "目标文件的完整绝对路径；不存在则创建" },
                    content: { type: "string", description: "写入后的完整文件内容（UTF-8 文本）" },
                },
                required: ["path", "content"],
            },
            outputSchema: { type: "object", properties: {} },
            run(input, ctx) {
                return InFlightRequest.completed(executeWrite(input, ctx));
            },
        };

        const edit: Tool<{
            path: string;
            oldString: string;
            newString?: string;
            options?: { replaceAll?: boolean };
        }, { replacements: number }, VfsToolContext> = {
            name: "edit",
            description: () => `在单个文件内做精确文本替换（单次或 replaceAll）。适合小范围修改，避免整文件 write。path 使用树内完整绝对路径。

用法：
- 常规替换：oldString 为文件中待替换片段，newString 为替换结果；oldString 须在文件中唯一匹配
- 尾追（追加）：以文件末尾一小段唯一文本为锚点，oldString=锚点，newString=锚点+要追加的新内容
- 全文替换：options.replaceAll=true 时替换所有匹配项
- 删除片段：newString 传空串 ""（或省略该字段）即把 oldString 从文件中删掉

注意：默认要求 oldString 唯一；匹配 0 次或多于 1 次（且非 replaceAll）会报错。大段重写请用 write。`,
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
            run(input, ctx) {
                return InFlightRequest.completed(executeEdit(input, ctx));
            },
        };

        const fs: Tool<{
            action: "ls" | "rm" | "rmdir" | "mv" | "cp" | "mkdir";
            path?: string;
            from?: string;
            paths?: string[];
            to?: string;
            recursive?: boolean;
        }, FsCommandResult, VfsToolContext> = {
            name: "fs",
            description: () => `执行单条文件系统命令（非 shell）。每次调用仅一条命令，通过结构化参数指定动作与路径。路径使用树内完整绝对路径。

支持的 action：
- ls：列目录；path 省略时列树根；recursive=true 递归列出
- rm：删文件或目录；recursive=true 强制递归删目录（不传时若目标是目录也会自动递归删）
- rmdir：删空目录
- mv：移动或重命名；单条用 from + to，批量移动用 paths（源路径列表）+ to（目标目录），目标已有同名条目或源不存在的跳过
- cp：复制文件或目录；需 from + to；recursive=true 递归复制目录
- mkdir：创建目录

参数说明：
- action：必填，上述子命令之一
- path：ls / rm / rmdir / mkdir 的目标绝对路径
- from / to：单条 mv / cp 的源与目标绝对路径；批量 mv 时 to 是目标目录
- paths：mv 批量移动的源路径列表
- recursive：ls / rm / cp 的递归标记

路径可以是任意字符串（含空格、中文等），不需要担心 shell 转义。与 read/write/edit 区别：fs 管路径级操作（增删移复制、列目录）；改文件内容用 write/edit。`,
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
            run(input, ctx) {
                return InFlightRequest.completed(executeFs(input, ctx));
            },
        };

        const glob: Tool<{ pattern: string; options?: { cwd?: string } }, GlobToolOutput, VfsToolContext> = {
            name: "glob",
            description: () => `按 glob 模式查找路径列表。只返回路径，不读文件内容，返回的路径均为树内完整绝对路径。

用法：
- pattern：glob 模式，如 \`**/*.ts\`、\`src/**\`
- options.cwd：可选，限定搜索根目录的完整绝对路径；省略则在整棵树范围搜索

结果过多时会截断（见返回 truncated/total）。找到路径后通常再用 read 读取内容。`,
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
            run(input, ctx) {
                return InFlightRequest.completed(executeGlob(input, ctx));
            },
        };

        const grep: Tool<{
            pattern: string;
            options?: {
                pathPrefix?: string;
                pathGlob?: string;
                matchMode?: "auto" | "literal" | "regex";
                caseInsensitive?: boolean;
                invert?: boolean;
                contextLines?: number;
                oneMatchPerFile?: boolean;
            };
        }, GrepToolOutput, VfsToolContext> = {
            name: "grep",
            description: () => `在文件**内容**中搜索，返回 path、行号、列号与 excerpt。

用法：
- pattern：搜索模式；默认 matchMode=auto（先尝试正则，失败则按字面量子串）
- pathPrefix / pathGlob：缩小搜索文件范围（完整绝对路径前缀或 glob，如 \`**/*.md\`）
- caseInsensitive：忽略大小写
- invert：为 true 时返回**不包含** pattern 的行
- contextLines：在 excerpt 中附带命中行上下若干行上下文
- oneMatchPerFile：每个文件至多返回一条命中

与 glob 区别：glob 按路径名匹配；grep 读文件内容。结果过多时会截断（最多 100 条 / 50KB）。`,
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
            run(input, ctx) {
                return InFlightRequest.completed(executeGrep(input, ctx));
            },
        };

        return [read, write, edit, fs, glob, grep];
    },
} as const;

/** 六个文件工具的执行体：同步落定的工作，不监听取消。 */

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeRead(input: { path: string; offset?: number; limit?: number }, ctx: VfsToolContext): Promise<Result<ReadToolOutput, AppError>> {
        const offset = input.offset ?? 1;
        const limit = input.limit ?? TOOL_OUTPUT_MAX_LINES;
        const scoped = VfsPathScopePolicy.check(input.path, "read", ctx.allowedPaths);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const raw = await CoreContainer.get("vfsManager").read(scoped.value);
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

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeWrite(input: { path: string; content: string }, ctx: VfsToolContext): Promise<Result<Record<string, never>, AppError>> {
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
        const result = await CoreContainer.get("vfsManager").write(scoped.value, input.content);
        if (!result.ok) {
            return Result.err(result.error);
        }
        await OverflowSink.upsertFileCacheAfterWrite(ctx, logicalPath, input.content);
        return Result.ok({});
}

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeEdit(input: {             path: string;             oldString: string;             newString?: string;             options?: { replaceAll?: boolean };         }, ctx: VfsToolContext): Promise<Result<{ replacements: number }, AppError>> {
        const scoped = VfsPathScopePolicy.check(input.path, "write", ctx.allowedPaths);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const edited = await CoreContainer.get("vfsManager").edit(scoped.value, input.oldString, input.newString ?? "", input.options);
        if (!edited.ok) {
            return Result.err(edited.error);
        }
        return Result.ok(edited.value);
}

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeFs(input: {             action: "ls" | "rm" | "rmdir" | "mv" | "cp" | "mkdir";             path?: string;             from?: string;             paths?: string[];             to?: string;             recursive?: boolean;         }, ctx: VfsToolContext): Promise<Result<FsCommandResult, AppError>> {
        const parsed = FsCommandParser.parse(input);
        if (!parsed.ok) {
            return Result.err(parsed.error);
        }
        return CoreContainer.get("fsCommandManager").execute(parsed.value, ctx.allowedPaths);
}

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeGlob(input: { pattern: string; options?: { cwd?: string } }, ctx: VfsToolContext): Promise<Result<GlobToolOutput, AppError>> {
        let options = input.options;
        if (options?.cwd != null) {
            const scopedCwd = VfsPathScopePolicy.check(options.cwd, "read", ctx.allowedPaths);
            if (!scopedCwd.ok) {
                return Result.err(scopedCwd.error);
            }
            options = { ...options, cwd: scopedCwd.value };
        }
        const allPaths = await CoreContainer.get("vfsManager").glob(input.pattern, options);
        if (!allPaths.ok) {
            return Result.err(allPaths.error);
        }
        const visiblePaths = allPaths.value.filter((path) => VfsPathScopePolicy.allows(path, "read", ctx.allowedPaths));
        const capped = ToolOutputLimits.capMatchList(visiblePaths, TOOL_OUTPUT_MAX_MATCHES, (p) => p);
        return Result.ok({ paths: capped.items, total: capped.total, truncated: capped.truncated });
}

// nm-style: keep-public — 工具对象是带类型标注的字面量、放不下第二个方法，执行体只能提出成文件内函数，run 只负责包成在途请求（2026-12-29 负责人拍板：所有工具返回 inFlight）。
async function executeGrep(input: {             pattern: string;             options?: {                 pathPrefix?: string;                 pathGlob?: string;                 matchMode?: "auto" | "literal" | "regex";                 caseInsensitive?: boolean;                 invert?: boolean;                 contextLines?: number;                 oneMatchPerFile?: boolean;             };         }, ctx: VfsToolContext): Promise<Result<GrepToolOutput, AppError>> {
        let options = input.options;
        if (options?.pathPrefix != null) {
            const scopedPrefix = VfsPathScopePolicy.check(options.pathPrefix, "read", ctx.allowedPaths);
            if (!scopedPrefix.ok) {
                return Result.err(scopedPrefix.error);
            }
            options = { ...options, pathPrefix: scopedPrefix.value };
        }
        const rawMatches = await CoreContainer.get("vfsManager").grep(input.pattern, options);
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
