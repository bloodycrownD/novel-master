/**
 * fs 工具的编排段：跨工具突变分类（write / edit / fs / skill dispatch）、
 * skill 工具分类与 fs 命令执行（走注入的 VfsManager）。
 *
 * 参数解析与 fs 纯分类在 `domain/component/command/fs-command`（本模块委托它）；
 * dispatch 引 model/tool 的 SKILL_TOOL_NAME 与 component/skills 的 skill-paths。
 *
 * @module domain/manager/tool/fs-command
 */

import { SkillPaths } from "@/internal/domain/component/skills/skill-paths.js";
import { SKILLS_ROOT } from "@/api/model/vfs/vfs-roots.js";
import { FsCommand, type FsCommandClassification, type FsCommandResult, type ParsedFsCommand } from "@/internal/domain/component/command/fs-command.js";
import type { VfsEntryKind } from "@/internal/domain/model/vfs/vfs-entry.js"
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { AgentVfsManager } from "@/internal/domain/manager/vfs/agent-vfs.manager.js";

type FsCommandVfs = VfsManager | AgentVfsManager;
import { SKILL_TOOL_NAME } from "@/internal/domain/manager/tool/tool.manager.js";
import { ToolOutputLimits, TOOL_OUTPUT_MAX_BYTES } from "@/internal/domain/component/tool/tool-output-limits.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";

export const FsCommandOps = {
    /**
   * 分类单次 tool 调用是否突变及涉及路径（write / edit / fs / skill）。
   *
   * @remarks
   * - write / edit：有非空 `path` 时返回 `[path]`，否则 `paths=null`。
   * - fs：委托 {@link FsCommand.classify}；无 action 时 `paths=null`（不串行化）。
   * - skill：load/read/list 只读；write/edit 突变，按域 + 技能文件逻辑路径合成键串行化。
   * - 其他 tool：`mutating=false`、`paths=null`。
   */
    classifyMutatingToolCall(name: string, input: unknown): FsCommandClassification {
        if (name === "write" || name === "edit") {
            const path = typeof (input as { path?: unknown }).path === "string" ? (input as { path: string }).path : "";
            if (path.length === 0) {
                return { mutating: true, paths: null };
            }
            return { mutating: true, paths: [path] };
        }
        if (name === "fs") {
            return FsCommand.classify(input);
        }
        if (name === SKILL_TOOL_NAME) {
            // skill 工具分类（原 classifySkillToolCall 内联）：合成键带 `skill:{domain}:`
            // 前缀有两重目的——与 write/edit/fs 的普通路径键天然隔离（技能存 meta 域，
            // 物理上不会与工作区文件同路径）；global 与 project 同名技能是不同 scope 的
            // 两个文件，互不排队（排在一起只会白损失并行度）。write 的 domain 缺省
            // project 与 skill-tool 的 write 分支同口径；域/名字缺失或路径非法时保守
            // 不排队——这类调用会被 schema 或服务层拒绝。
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
            const resolved = SkillPaths.resolveRelPathCore(skillName, typeof path === "string" ? path : undefined);
            if (!resolved.ok) {
                return { mutating: true, paths: null };
            }
            return {
                mutating: true,
                paths: [`skill:${effectiveDomain}:${SKILLS_ROOT}/${skillName}/${resolved.rel}`],
            };
        }
        return { mutating: false, paths: null };
    },

    /** Executes a parsed fs command against the injected VFS instance.
   * 已知失败走返回值通道（四期门⑦）：VFS `Result` 失败原样接力，由调用方工具闭包 → tool-runner 框架级统一收口。
   */
    async execute(vfs: FsCommandVfs, parsed: ParsedFsCommand): Promise<Result<FsCommandResult, AppError>> {
        switch (parsed.kind) {
            case "rm": {
                // `rm` 未带 `-r` 时，若目标是目录则自动递归删除（兼容 Agent 常见用法）。
                let recursive = parsed.recursive;
                if (!recursive) {
                    const read = await vfs.read(parsed.path);
                    if (read.ok) {
                        recursive = false;
                    }
                    else if (read.error.key === "VFS_IS_DIRECTORY") {
                        recursive = true;
                    }
                    else if (read.error.key !== "VFS_NOT_FOUND") {
                        return Result.err(read.error);
                    }
                    else {
                        const entries = await vfs.tree(parsed.path);
                        if (entries.ok) {
                            recursive = entries.value.length > 0;
                        }
                        else if (entries.error.key !== "VFS_NOT_FOUND") {
                            return Result.err(entries.error);
                        }
                    }
                }
                const deleted = await vfs.rm(parsed.path, { recursive });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "rmdir": {
                // WHY: rmdir maps to non-recursive delete — VFS rejects non-empty directories.
                const deleted = await vfs.rm(parsed.path, { recursive: false });
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mv": {
                const moved = await vfs.mv(parsed.from, parsed.to);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mvBatch": {
                const moved = await vfs.mv(parsed.paths, parsed.targetDir);
                if (!moved.ok) {
                    return Result.err(moved.error);
                }
                return Result.ok({ ok: true as const, moved: moved.value.moved, skipped: moved.value.skipped, movedPaths: [...moved.value.movedPaths] });
            }
            case "cp": {
                if (!parsed.recursive) {
                    const source = await vfs.read(parsed.from);
                    if (!source.ok && source.error.key === "VFS_IS_DIRECTORY") {
                        return Result.err(source.error);
                    }
                    if (!source.ok && source.error.key === "VFS_NOT_FOUND") {
                        const tree = await vfs.tree(parsed.from);
                        if (tree.ok && tree.value.length > 0) {
                            return Result.err(new AppError("VFS_IS_DIRECTORY", { detail: `Directory copy requires recursive: true: ${parsed.from}`, path: parsed.from }));
                        }
                    }
                }
                const copied = await vfs.cp(parsed.from, parsed.to);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "mkdir": {
                const made = await vfs.mkdir(parsed.path);
                if (!made.ok) {
                    return Result.err(made.error);
                }
                return Result.ok({ ok: true as const });
            }
            case "ls": {
                const entries = parsed.recursive ? await vfs.tree(parsed.dir) : await vfs.ls(parsed.dir);
                if (!entries.ok) {
                    return Result.err(entries.error);
                }
                const lines = entries.value.map((entry) => `${entry.path}\t${entry.kind}`);
                const capped = ToolOutputLimits.capUtf8Bytes(lines, TOOL_OUTPUT_MAX_BYTES);
                const formattedEntries = capped.lines.map((line): { path: string; kind: VfsEntryKind } => {
                    const tab = line.indexOf("\t");
                    const path = tab >= 0 ? line.slice(0, tab) : line;
                    const kind = tab >= 0 ? line.slice(tab + 1) : "file";
                    return {
                        path,
                        kind: kind === "directory" ? "directory" : "file",
                    };
                });
                const omitted = capped.truncated ? entries.value.length - formattedEntries.length : undefined;
                return Result.ok({
                    entries: formattedEntries,
                    total: entries.value.length,
                    truncated: capped.truncated,
                    ...(omitted != null && omitted > 0 ? { omitted } : {}),
                });
            }
        }
    },
} as const;
