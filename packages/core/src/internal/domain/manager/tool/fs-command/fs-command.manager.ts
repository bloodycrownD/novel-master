/**
 * `fs` 命令工具的管理器：把一次工具调用分类成是否突变 / 涉及哪些路径（write、edit、fs、skill），
 * 以及在 VfsManager 上执行解析后的 rm / rmdir / mv / mvBatch / cp / mkdir / ls 命令。
 */
import { SkillPathsResolver } from "@/internal/domain/component/skills/skill-paths.resolver.js";
import { SKILLS_ROOT } from "@/api/model/vfs/vfs-roots.js";
import { FsCommandParser, type FsCommandClassification, type FsCommandResult, type ParsedFsCommand } from "@/internal/domain/component/command/fs-command.parser.js";
import type { VfsEntryKind } from "@/internal/domain/model/vfs/vfs-entry.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { VfsPathScopePolicy, type VfsPathPrefixes } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { SKILL_TOOL_NAME } from "@/internal/domain/manager/tool/core/tool.manager.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/model/tool/tool-output-limits.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

export class FsCommandManager extends BaseManager {
    protected readonly row = "fsCommandManager";

    // nm-style: keep-local — 依赖写成私有取值属性，方法体只经属性取（nm-tmp-rule 3.11）。
    private get vfsManager(): VfsManager { return this.container.get("vfsManager"); }

    /**
     * 分类单次 tool 调用是否突变及涉及路径（write / edit / fs / skill）。
     *
     * - write / edit：有非空 `path` 时返回 `[path]`，否则 `paths=null`。
     * - fs：委托 `FsCommandParser.classify`；无 action 时 `paths=null`（不串行化）。
     * - skill：load/read/list 只读；write/edit 突变，按域 + 技能文件逻辑路径合成键串行化。
     * - 其他 tool：`mutating=false`、`paths=null`。
     */
    // nm-style: keep-public — 唯一生产引用在 tool/core 的 ToolRunner，另有 14 个测试直接调用；不跨包内联。
    static classifyMutatingToolCall(name: string, input: unknown): FsCommandClassification {
        if (name === "write" || name === "edit") {
            const path = (input as { path?: unknown }).path;
            return { mutating: true, paths: typeof path === "string" && path.length > 0 ? [path] : null };
        }
        if (name === "fs") {
            return FsCommandParser.classify(input);
        }
        if (name === SKILL_TOOL_NAME) {
            const record = input as { action?: unknown; name?: unknown; domain?: unknown; path?: unknown } | null | undefined;
            const action = record?.action;
            if (action !== "write" && action !== "edit") {
                return { mutating: false, paths: null };
            }
            const skillName = record?.name;
            const domain = record?.domain;
            const effectiveDomain = action === "write" && domain == null ? "project" : domain;
            if (typeof skillName !== "string" || skillName.length === 0 || (effectiveDomain !== "global" && effectiveDomain !== "project")) {
                return { mutating: true, paths: null };
            }
            const path = record?.path;
            const resolved = SkillPathsResolver.resolveRelPathCore(skillName, typeof path === "string" ? path : undefined);
            if (!resolved.ok) {
                return { mutating: true, paths: null };
            }
            return { mutating: true, paths: [`skill:${effectiveDomain}:${SKILLS_ROOT}/${skillName}/${resolved.rel}`] };
        }
        return { mutating: false, paths: null };
    }

    /** 在 VFS 上执行解析后的 fs 命令；VFS 返回的失败原样交还。 */
    async execute(parsed: ParsedFsCommand, prefixes: VfsPathPrefixes): Promise<Result<FsCommandResult, AppError>> {
        const vfs = this.vfsManager;
        switch (parsed.kind) {
            case "rm": {
                const scoped = VfsPathScopePolicy.check(parsed.path, "read", prefixes);
                if (!scoped.ok) {
                    return Result.err(scoped.error);
                }
                // rm 未带 -r 且目标是目录时自动递归删除，兼容模型常用写法。
                let recursive = parsed.recursive;
                if (!recursive) {
                    const read = await vfs.read(scoped.value);
                    if (!read.ok && read.error.key === "VFS_IS_DIRECTORY") {
                        recursive = true;
                    } else if (!read.ok && read.error.key !== "VFS_NOT_FOUND") {
                        return Result.err(read.error);
                    } else if (!read.ok) {
                        const entries = await vfs.tree(scoped.value);
                        if (!entries.ok && entries.error.key !== "VFS_NOT_FOUND") {
                            return Result.err(entries.error);
                        }
                        if (entries.ok) {
                            recursive = VfsPathScopePolicy.filterEntries(entries.value, prefixes).length > 0;
                        }
                    }
                }
                const writable = VfsPathScopePolicy.check(parsed.path, "write", prefixes);
                if (!writable.ok) {
                    return Result.err(writable.error);
                }
                const deleted = await vfs.rm(writable.value, { recursive, source: "agent" });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "rmdir": {
                const writable = VfsPathScopePolicy.check(parsed.path, "write", prefixes);
                if (!writable.ok) {
                    return Result.err(writable.error);
                }
                const deleted = await vfs.rm(writable.value, { recursive: false, source: "agent" });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mv": {
                const fromResolved = VfsPathScopePolicy.check(parsed.from, "write", prefixes);
                if (!fromResolved.ok) {
                    return Result.err(fromResolved.error);
                }
                const toResolved = VfsPathScopePolicy.check(parsed.to, "write", prefixes);
                if (!toResolved.ok) {
                    return Result.err(toResolved.error);
                }
                const moved = await vfs.mv(fromResolved.value, toResolved.value);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mvBatch": {
                const resolvedPaths: string[] = [];
                for (const source of parsed.paths) {
                    const sourceResolved = VfsPathScopePolicy.check(source, "write", prefixes);
                    if (!sourceResolved.ok) {
                        return Result.err(sourceResolved.error);
                    }
                    resolvedPaths.push(sourceResolved.value);
                }
                const targetResolved = VfsPathScopePolicy.check(parsed.targetDir, "write", prefixes);
                if (!targetResolved.ok) {
                    return Result.err(targetResolved.error);
                }
                const moved = await vfs.mv(resolvedPaths, targetResolved.value);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
                return Result.ok({ ok: true as const, moved: moved.value.moved, skipped: moved.value.skipped, movedPaths: [...moved.value.movedPaths] });
            }
            case "cp": {
                if (!parsed.recursive) {
                    const fromScoped = VfsPathScopePolicy.check(parsed.from, "read", prefixes);
                    if (!fromScoped.ok) {
                        return Result.err(fromScoped.error);
                    }
                    const source = await vfs.read(fromScoped.value);
                    if (!source.ok && source.error.key === "VFS_IS_DIRECTORY") {
                        return Result.err(source.error);
                    }
                    if (!source.ok && source.error.key === "VFS_NOT_FOUND") {
                        const tree = await vfs.tree(fromScoped.value);
                        if (tree.ok && VfsPathScopePolicy.filterEntries(tree.value, prefixes).length > 0) {
                            return Result.err(new AppError("VFS_IS_DIRECTORY", { detail: `Directory copy requires recursive: true: ${parsed.from}`, path: parsed.from }));
                        }
                    }
                }
                const fromWritable = VfsPathScopePolicy.check(parsed.from, "write", prefixes);
                if (!fromWritable.ok) {
                    return Result.err(fromWritable.error);
                }
                const toWritable = VfsPathScopePolicy.check(parsed.to, "write", prefixes);
                if (!toWritable.ok) {
                    return Result.err(toWritable.error);
                }
                const copied = await vfs.cp(fromWritable.value, toWritable.value);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mkdir": {
                const writable = VfsPathScopePolicy.check(parsed.path, "write", prefixes);
                if (!writable.ok) {
                    return Result.err(writable.error);
                }
                const made = await vfs.mkdir(writable.value);
                if (!made.ok) {
                    return Result.err(made.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "ls": {
                const scopedDir = VfsPathScopePolicy.check(parsed.dir, "read", prefixes);
                if (!scopedDir.ok) {
                    return Result.err(scopedDir.error);
                }
                const listed = parsed.recursive ? await vfs.tree(scopedDir.value) : await vfs.ls(scopedDir.value);
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const entries = VfsPathScopePolicy.filterEntries(listed.value, prefixes);
                const lines = entries.map((entry) => `${entry.path}\t${entry.kind}`);
                const capped = ToolOutputLimits.capUtf8Bytes(lines, TOOL_OUTPUT_MAX_BYTES);
                const formattedEntries = capped.lines.map((line): { path: string; kind: VfsEntryKind } => {
                    const tab = line.indexOf("\t");
                    const path = tab >= 0 ? line.slice(0, tab) : line;
                    const kind = tab >= 0 && line.slice(tab + 1) === "directory" ? "directory" : "file";
                    return { path, kind };
                });
                const omitted = capped.truncated ? entries.length - formattedEntries.length : undefined;
                return Result.ok({
                    entries: formattedEntries,
                    total: entries.length,
                    truncated: capped.truncated,
                    ...(omitted != null && omitted > 0 ? { omitted } : {}),
                });
            }
        }
    }
}
