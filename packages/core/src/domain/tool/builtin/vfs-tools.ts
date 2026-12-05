/**
 * Builtin workspace file tools backed by {@link VfsService}.
 *
 * @module domain/tool/builtin/vfs-tools
 */

import { z } from "zod";

import type { Tool } from "../model/tool.js";
import type { VfsGrepMatch, VfsReadResult } from "@/domain/vfs/ports/vfs-service.port.js";
import type { BuiltinToolContext } from "./builtin-tool-context.js";
import { FsCommand, type FsCommandResult } from "../logic/fs-command.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_LINES, TOOL_OUTPUT_MAX_MATCHES } from "../logic/tool-output-limits.js";
import { AppError, AppErrorOps } from "@/errors/app-error.js";
import { Result } from "@/errors/either.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE } from "@/domain/session-kkv/model/session-kkv-domains.js";
import { RuleSnapshotCodec } from "@/domain/workplace/logic/rule-snapshot-codec.js";
import { Path } from "@/common/path.js";
import { ImportDirRules } from "@/service/vfs/logic/ensure-import-dir-rules.js";
import { LogFactory } from "@/infra/log/logger.js";

const log = LogFactory.create("tool.vfs");

/** Registered builtin file tool names (insertion order). */
export const FILE_TOOL_NAMES = ["read", "write", "edit", "fs", "glob", "grep"] as const;

/** nm-style: keep-public — 主入口 index.ts 再导出的工具名联合类型（FILE_TOOL_NAMES 元素），脚本不统计同文件泛型实参引用。 */
export type FileToolName = (typeof FILE_TOOL_NAMES)[number];

/** V1 文件工具名 → V2 替代写法提示（错误消息 / UI toast 共用，勿在调用点另抄一份）。 */
export const LEGACY_FILE_TOOL_HINTS: Readonly<Record<string, string>> = {
    replace: "edit",
    delete: "fs (rm / rm -r)",
    move: "fs (mv)",
    copy: "fs (cp / cp -r)",
    mkdir: "fs (mkdir)",
    list: "fs (ls / ls -r)",
};

/**
 * Tools that mutate session file content (checkpoint-eligible).
 *
 * nm-style: keep-public — 工具名契约集合：同文件 isMutatingName 直接持有它，脚本不统计同文件 Set.has 引用；测试也直接锁集合内容。
 */
export const MUTATING_FILE_TOOL_NAMES = new Set<FileToolName>(["write", "edit", "fs"]);

/** Tools whose results can open a file in the workspace preview. */
export const FILE_OPEN_TOOL_NAMES = new Set<FileToolName>(["read", "write", "edit"]);

type ReadToolOutput = {
    readonly path: string;
    readonly content: string;
    readonly version: number;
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
   * Returns whether a tool name performs file mutations for checkpoint purposes.
   *
   * nm-style: keep-public — 工具名 mutating 契约（集合 + 谓词同属一处）；消费方 tool-use-mutates-workspace 只做 agent 策略组合，内联会把工具名定义下沉进策略逻辑，且 4 处测试断言直接锁该谓词。
   */
    isMutatingName(name: string): boolean {
        return MUTATING_FILE_TOOL_NAMES.has(name as FileToolName);
    },

    /** Maps legacy agent policy `vfs.read` → `read`. */
    normalizeAgentToolPolicyName(name: string): string {
        return name.startsWith("vfs.") ? name.slice(4) : name;
    },

    /**
   * Creates the builtin workspace file tools (V2: 6 tools).
   *
   * nm-style: keep-public — 内置工具工厂是本模块唯一产物，BuiltinTools.register 只做注册编排；4 个测试文件直接构造工具，内联等于把整段工具定义并进注册器。
   *
   * @remarks
   * Visibility and access rules come from the injected `VfsService` instance
   * (global / project / session scope). Mutations append revisions via the revision-aware wrapper.
   * 已知失败走返回值通道（四期门⑦）：工具闭包内 `Result` 失败 `return r` 接力，tool-runner 框架级统一收口。
   */
    create(): readonly Tool<any, any, BuiltinToolContext>[] {
        const read: Tool<{ path: string; offset?: number; limit?: number }, ReadToolOutput, BuiltinToolContext> = {
            name: "read",
            description: () => `读取单个文件的文本内容。只读，不修改文件。path 使用树内完整绝对路径。

用法：
- 首次读取：提供 path；默认从第 1 行起返回一段内容
- 大文件续读：若返回 truncated=true，用 nextOffset 作为下次 offset 继续读；末行被截到字节预算点时（lastLineTruncated=true），被截行的尾部不可续读，续读从下一行开始
- 指定范围：offset 为起始行号（从 1 起），limit 为最多返回行数
- 输出预算：单次最多约 50KB（UTF-8 字节），预算内尽量填满；单行超长时末行截到预算点

与 write 区别：write 整文件覆盖；与 edit 区别：edit 做局部替换。需要先看清文件再改时，优先 read。`,
            inputSchema: z.object({
                path: z.string().min(1).describe("文件的完整绝对路径，如 `/projects/{pid}/sessions/{sid}/workplace/大纲.md`"),
                offset: z.number().int().min(1).optional().describe("起始行号（从 1 起）；省略则从第 1 行开始"),
                limit: z.number().int().min(1).optional().describe("最多返回的行数；省略则使用默认上限"),
            }),
            outputSchema: z.object({
                path: z.string(),
                content: z.string(),
                version: z.number().int(),
                mtimeMs: z.number(),
                offset: z.number().int(),
                limit: z.number().int(),
                totalLines: z.number().int(),
                returnedLines: z.number().int(),
                truncated: z.boolean(),
                lastLineTruncated: z.boolean().optional(),
                nextOffset: z.number().int().optional(),
            }),
            async run(input, ctx) {
                const offset = input.offset ?? 1;
                const limit = input.limit ?? TOOL_OUTPUT_MAX_LINES;
                const raw = await ctx.vfs.read(input.path);
                if (!raw.ok) return Result.err(raw.error);
                const lines = raw.value.content.split("\n");
                const totalLines = lines.length;

                if (offset > 1 && totalLines === 0) {
                    return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "read", detail: `offset ${offset} exceeds file length (0 lines)` }));
                }
                if (totalLines > 0 && offset > totalLines) {
                    return Result.err(new AppError("TOOL_INVALID_ARGUMENT", { toolName: "read", detail: `offset ${offset} exceeds file length (${totalLines} lines)` }));
                }

                const { slice, nextOffset: lineNextOffset } = ToolOutputLimits.sliceLinesFromOffset(lines, offset, limit);
                // 50KB 单一预算（不再按 2000 字符截行）：预算内尽量填满，单行超长
                // 时末行截到预算点（不切半个字符）。行号分页保留（sliceLinesFromOffset）。
                const byteCapped = ToolOutputLimits.capUtf8BytesFill(slice);
                const content = byteCapped.lines.join("\n");
                const returnedLines = byteCapped.lines.length;
                // 字节预算截断（末行部分保留/整行丢弃）或行数帽（limit 截断且文件
                // 还有剩余行）任一命中即 truncated。
                const truncated = byteCapped.truncated || lineNextOffset != null;

                let nextOffset: number | undefined;
                if (truncated) {
                    if (byteCapped.truncated) {
                        // 末行被截到预算点：该行不完整，重读同一行会因预算不变再次
                        // 截断（死循环）——nextOffset 跳过该行从下一行续读，被截行
                        // 尾部不可续读（lastLineTruncated 提示注明）。若该行因剩余
                        // 预算为 0 被整行丢弃，则 nextOffset 恰指向该行，下一轮预算
                        // 重置后整行重读。被截行是文件末行时跳过后无剩余内容，不给
                        // nextOffset（避免续读 offset 超界报错），truncated 已说明。
                        const candidate = offset + returnedLines;
                        if (candidate <= totalLines) {
                            nextOffset = candidate;
                        }
                    } else {
                        nextOffset = lineNextOffset;
                    }
                }

                // v1.5.30 unref 回迁：read 不再对 revision.ref_count 做同步 +1，
                // 输出也不携带 entryId / contentHash / totalBytes 三件套——
                // tool_result 恒走全文形态，prompt 侧拿到的是带行号的 wire 全文。
                // （保活链的两类持有者 checkpoint 指针 + live head 不受本版影响。）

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
            },
        };

        const write: Tool<{ path: string; content: string }, { version: number }, BuiltinToolContext> = {
            name: "write",
            description: () => `写入或整文件覆盖指定路径的内容。会创建不存在的文件。path 使用树内完整绝对路径。

用法：
- 新建或全文重写：path + content

约定（技能与智能体定义直接用文件工具管理）：
- 新建技能：用合规 name（小写字母、数字、连字符，1-64 字符）在 /meta/skills/ 或 /projects/{pid}/meta/skills/ 下建目录，SKILL.md 的 frontmatter 写 name（须与目录名一致）与 displayName（展示名，可中文）
- 新建智能体定义：在 /meta/agents/ 或 /projects/{pid}/meta/agents/ 下建 agent-{编号}.yaml，文件名即身份需唯一，文件内 name 为展示名需唯一

与 edit 区别：write 替换整个文件；小改动、局部替换请用 edit。与 read 配合：先 read 确认现状再 write。`,
            inputSchema: z.object({
                path: z.string().min(1).describe("目标文件的完整绝对路径；不存在则创建"),
                content: z.string().describe("写入后的完整文件内容（UTF-8 文本）"),
            }),
            outputSchema: z.object({ version: z.number().int() }),
            async run(input, ctx) {
                // write 固定 last-write-wins：不带版本校验，写入内容直接成为最新
                // 版本（read 后再 write 校验版本对 LLM 无意义，纯增加往返）。各端
                // 编辑器保存链路同样不做版本比对，保存即覆盖。
                // 入口只收完整绝对路径（统一路径模型删除「相对路径补 /」宽容入口，
                // §3.6）：相对路径报 VFS_INVALID_PATH。
                const resolved = Path.normalize(input.path.trim());
                if (!resolved.ok) return Result.err(resolved.error);
                const logicalPath = resolved.value;
                // B-1：仅新建文件时补父链规则——编辑已有文件不得静默把存量无行目录翻成 rule_on。
                // 未注入 workplace 时无补规则可谈，连探测也一并跳过（旧 ctx 的 vfs 可能没有 read）。
                // 探测原语用 vfs.read：NOT_FOUND → 新建；其余结果（读到内容、撞目录行、探测自身出错）
                // 一律保守视作「已存在」跳过补规则——宁可少补、不可误翻存量。
                let isNewFile = false;
                if (ctx.workplace != null) {
                    const probe = await ctx.vfs.read(logicalPath);
                    if (!probe.ok) {
                        if (AppErrorOps.is(probe.error, "VFS_NOT_FOUND")) isNewFile = true;
                        else log.debug(`write 前探测 ${logicalPath} 失败，保守跳过补规则`, { error: probe.error });
                    }
                }
                const result = await ctx.vfs.write(logicalPath, input.content);
                if (!result.ok) return Result.err(result.error);
                // 整文件 write 成功 → upsert file_cache full:{path}（edit 等不碰缓存）
                await FileTools.upsertFileCacheAfterWrite(ctx, logicalPath, input.content);
                // 仅新建：为各层祖先目录补默认目录规则（文件本身不是目录，只补父链）
                if (isNewFile) {
                    const slash = logicalPath.lastIndexOf("/");
                    await FileTools.ensureDirRulesForNewPath(ctx, slash <= 0 ? "/" : logicalPath.slice(0, slash));
                }
                return Result.ok(result.value);
            },
        };

        const edit: Tool<
            {
                path: string;
                oldString: string;
                newString?: string;
                options?: { replaceAll?: boolean };
            },
            { version: number; replacements: number },
            BuiltinToolContext
        > = {
            name: "edit",
            description: () => `在单个文件内做精确文本替换（单次或 replaceAll）。适合小范围修改，避免整文件 write。path 使用树内完整绝对路径。

用法：
- 常规替换：oldString 为文件中待替换片段，newString 为替换结果；oldString 须在文件中唯一匹配
- 尾追（追加）：以文件末尾一小段唯一文本为锚点，oldString=锚点，newString=锚点+要追加的新内容
- 全文替换：options.replaceAll=true 时替换所有匹配项
- 删除片段：newString 传空串 ""（或省略该字段）即把 oldString 从文件中删掉

注意：默认要求 oldString 唯一；匹配 0 次或多于 1 次（且非 replaceAll）会报错。大段重写请用 write。`,
            inputSchema: z.object({
                path: z.string().min(1).describe("要修改的文件的完整绝对路径"),
                oldString: z.string().min(1).describe("要被替换的原文；须在文件中唯一定位（replaceAll 时除外）。不得为空串——空串会在文件开头「假命中」，或让 replaceAll 死循环。尾追时取文件末尾唯一锚点"),
                newString: z.string().optional().describe("替换后的文本；尾追时设为 oldString 与追加内容拼接；删除片段时传空串或省略此字段"),
                options: z.object({ replaceAll: z.boolean().optional().describe("true 时替换所有匹配项；默认 false 且要求唯一匹配") }).optional().describe("高级选项"),
            }),
            outputSchema: z.object({
                version: z.number().int(),
                replacements: z.number().int(),
            }),
            async run(input, ctx) {
                const replaced = await ctx.vfs.replace(input.path, input.oldString, input.newString ?? "", input.options);
                if (!replaced.ok) return Result.err(replaced.error);
                return Result.ok(replaced.value);
            },
        };

        const fs: Tool<
            {
                action: "ls" | "rm" | "rmdir" | "mv" | "cp" | "mkdir";
                path?: string;
                from?: string;
                to?: string;
                recursive?: boolean;
            },
            FsCommandResult,
            BuiltinToolContext
        > = {
            name: "fs",
            description: () => `执行单条文件系统命令（非 shell）。每次调用仅一条命令，通过结构化参数指定动作与路径。路径使用树内完整绝对路径。

支持的 action：
- ls：列目录；path 省略时列树根；recursive=true 递归列出
- rm：删文件或目录；recursive=true 强制递归删目录（不传时若目标是目录也会自动递归删）
- rmdir：删空目录
- mv：移动或重命名；需 from + to
- cp：复制文件或目录；需 from + to；recursive=true 递归复制目录
- mkdir：创建目录

参数说明：
- action：必填，上述子命令之一
- path：ls / rm / rmdir / mkdir 的目标绝对路径
- from / to：mv / cp 的源与目标绝对路径
- recursive：ls / rm / cp 的递归标记

路径可以是任意字符串（含空格、中文等），不需要担心 shell 转义。与 read/write/edit 区别：fs 管路径级操作（增删移复制、列目录）；改文件内容用 write/edit。`,
            inputSchema: z.object({
                action: z.enum(["ls", "rm", "rmdir", "mv", "cp", "mkdir"]).describe("子命令，决定本次操作类型"),
                path: z.string().optional().describe("ls / rm / rmdir / mkdir 的目标完整绝对路径；ls 省略时列树根"),
                from: z.string().optional().describe("mv / cp 的源完整绝对路径"),
                to: z.string().optional().describe("mv / cp 的目标完整绝对路径"),
                recursive: z.boolean().optional().describe("ls / rm / cp 的递归标记"),
            }),
            outputSchema: z.union([
                z.object({ ok: z.literal(true) }),
                z.object({
                    entries: z.array(z.object({ path: z.string(), kind: z.enum(["file", "directory"]) })),
                    total: z.number().int(),
                    truncated: z.boolean(),
                    omitted: z.number().int().optional(),
                }),
            ]),
            async run(input, ctx) {
                const parsed = FsCommand.parse(input);
                if (!parsed.ok) return Result.err(parsed.error);
                const result = await FsCommand.execute(ctx.vfs, parsed.value);
                if (!result.ok) return Result.err(result.error);
                // mkdir 成功后为新目录及其祖先补默认目录规则；其余子命令不碰
                if (parsed.value.kind === "mkdir") {
                    const resolved = Path.normalize(parsed.value.path.trim());
                    if (!resolved.ok) return Result.err(resolved.error);
                    await FileTools.ensureDirRulesForNewPath(ctx, resolved.value);
                }
                return result;
            },
        };

        const glob: Tool<{ pattern: string; options?: { cwd?: string } }, GlobToolOutput, BuiltinToolContext> = {
            name: "glob",
            description: () => `按 glob 模式查找路径列表。只返回路径，不读文件内容，返回的路径均为树内完整绝对路径。

用法：
- pattern：glob 模式，如 \`**/*.ts\`、\`src/**\`
- options.cwd：可选，限定搜索根目录的完整绝对路径；省略则在整棵树范围搜索

结果过多时会截断（见返回 truncated/total）。找到路径后通常再用 read 读取内容。`,
            inputSchema: z.object({
                pattern: z.string().min(1).describe("glob 模式，例如 `**/*.md` 或 `src/**/*.ts`"),
                options: z.object({ cwd: z.string().optional().describe("可选：搜索根目录的完整绝对路径") }).optional().describe("搜索范围选项"),
            }),
            outputSchema: z.object({
                paths: z.array(z.string()),
                total: z.number().int(),
                truncated: z.boolean(),
            }),
            async run(input, ctx) {
                const allPaths = await ctx.vfs.glob(input.pattern, input.options);
                if (!allPaths.ok) return Result.err(allPaths.error);
                const capped = ToolOutputLimits.capMatchList(allPaths.value, TOOL_OUTPUT_MAX_MATCHES, (p) => p);
                return Result.ok({
                    paths: capped.items,
                    total: capped.total,
                    truncated: capped.truncated,
                });
            },
        };

        const grep: Tool<
            {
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
            },
            GrepToolOutput,
            BuiltinToolContext
        > = {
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
            inputSchema: z.object({
                pattern: z.string().min(1).describe("搜索模式；auto 模式下合法正则按正则匹配，否则字面量"),
                options: z.object({ pathPrefix: z.string().optional().describe("仅搜索路径以该完整绝对路径前缀开头的文件"), pathGlob: z.string().optional().describe("仅搜索路径匹配该 glob 的文件，如 `**/*.ts`"), matchMode: z.enum(["auto", "literal", "regex"]).optional().describe("auto：先正则后字面量；literal：子串；regex：纯正则"), caseInsensitive: z.boolean().optional().describe("忽略大小写"), invert: z.boolean().optional().describe("为 true 时返回不匹配 pattern 的行"), contextLines: z.number().int().min(0).optional().describe("excerpt 中附带命中行前后各 N 行上下文"), oneMatchPerFile: z.boolean().optional().describe("为 true 时每个文件至多一条命中") }).optional().describe("高级搜索选项"),
            }),
            outputSchema: z.object({
                matches: z.array(z.object({ path: z.string(), line: z.number().int(), column: z.number().int(), excerpt: z.string() })),
                total: z.number().int(),
                truncated: z.boolean(),
            }),
            async run(input, ctx) {
                const rawMatches = await ctx.vfs.grep(input.pattern, input.options);
                if (!rawMatches.ok) return Result.err(rawMatches.error);
                const withTruncatedExcerpts = rawMatches.value.map((m) => ({
                    ...m,
                    excerpt: ToolOutputLimits.truncateLine(m.excerpt).line,
                }));
                const capped = ToolOutputLimits.capMatchList(withTruncatedExcerpts, TOOL_OUTPUT_MAX_MATCHES, (m) => JSON.stringify(m));
                return Result.ok({
                    matches: capped.items,
                    total: capped.total,
                    truncated: capped.truncated,
                });
            },
        };

        return [read, write, edit, fs, glob, grep];
    },

    /**
   * 整文件 write 成功后写入 session `file_cache` 的 `full:{path}`。
   * 无 `sessionKkv` 时跳过（运行时未注入）。
   *
   * 导出供 overflow-sink 复用（超预算落盘后同样 upsert，同会话后续
   * read 命中免重读盘）。
   */
    async upsertFileCacheAfterWrite(ctx: BuiltinToolContext, logicalPath: string, content: string): Promise<void> {
        if (ctx.sessionKkv == null) {
            return;
        }
        const key = RuleSnapshotCodec.fileCacheKey("full", logicalPath);
        await ctx.sessionKkv.set(ctx.sessionId, SESSION_KKV_DOMAIN_FILE_CACHE, key, RuleSnapshotCodec.serializeFileCachePayload({ body: content, mtimeMs: Date.now() }));
    },

    /**
   * 新建路径后为其目录链（含自身目录，跳过树根 `/`）补默认目录规则行。
   *
   * WHY：无 `workplace_dir_rule` 行的目录在规则评估时被判 rule_off，
   * 而 write / mkdir 创建新目录的预期是默认启用规则。这里一次
   * `listDirRules` 拉全量后在内存求差集（B-2：替代逐层 getDirRule 的
   * N 次查询），仅对无行层级 `setDirRule({ dirPath })`（缺省字段
   * 即默认启用）；已有行——含显式 rule_off——不覆盖。
   *
   * 目录规则是辅助展示配置：任何失败只吞掉，不让 write / mkdir 失败，
   * 但 catch 里留一行 debug trace（失败路径 + 错误信息）便于排查。
   * 无 `workplace` 注入时跳过（旧测试 ctx / 未装配运行时）。
   *
   * 导出供 overflow-sink 复用（超预算落盘到会话 workplace 的 tmp 段后补默认目录规则）。
   */
    async ensureDirRulesForNewPath(ctx: BuiltinToolContext, dirPath: string): Promise<void> {
        if (ctx.workplace == null || dirPath === "/") {
            return;
        }
        try {
            // 入参已是规范化绝对路径（write / mkdir 侧均经 Path.normalize）；规则行
            // 以树内绝对路径为键（变更点 35），目录链即绝对路径逐段下钻。
            const parts = dirPath.split("/").filter((p) => p !== "");
            const chain: string[] = [];
            let current = "";
            for (const part of parts) {
                current += `/${part}`;
                chain.push(current);
            }
            const existing = new Set((await ctx.workplace.listDirRules()).map((rule) => rule.dirPath));
            // 求差 / 路径规范化内核与导入链路共享；写入载体仍是 service
            // 层的 setDirRule（缺省字段即默认启用），BuiltinToolContext 依赖形状不变。
            const workplace = ctx.workplace;
            const backfilled = await ImportDirRules.backfillMissing(chain, existing, (ruleDirPath) => workplace.setDirRule({ dirPath: ruleDirPath }));
            if (!backfilled.ok) {
                log.debug(`补目录规则失败（${dirPath}）`, { error: backfilled.error });
            }
        } catch (error) {
            // 吞错但不无声：文件/目录已落盘，补规则失败不阻断主流程。
            log.debug(`补目录规则失败（${dirPath}）`, { error });
        }
    },
} as const;

export type { VfsReadResult };
export type { BuiltinToolContext } from "./builtin-tool-context.js";
/** @deprecated Use {@link BuiltinToolContext}. */
export type { VfsToolContext } from "./builtin-tool-context.js";
