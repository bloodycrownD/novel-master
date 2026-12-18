/**
 * VFS 导入管理器：整子树替换与批量写文件（单个事务，失败整体回滚）。
 *
 * 事务范围行（CORE_SCOPE_KEYS）：事务内实例经 scope.get("vfsImportManager") 取，
 * 容器换成事务范围容器后仓储自动绑定事务连接；方法与事务外同一签名。
 * 目标目录的前置检查（规范化、不是根、在允许导入的范围内、不是文件、目标下已有哪些文件）与 zip 条目名的 projects/ 顶层前缀判断也在这里。
 * 批量写入按「目录一批、正文一批、条目一批、版本一批」落库；不补规则、不做分片补偿。
 *
 * @module domain/manager/vfs/vfs-import
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { VfsWriteFilesOutcome } from "@/api/model/vfs/vfs-io.js";
import { VfsPathScopePolicy } from "@/internal/domain/component/vfs/vfs-path-scope.policy.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { VfsImportTarget } from "@/api/model/vfs/vfs-io.js";

/** 前置检查最多列出的目标目录下已存在文件数。 */
const IMPORT_CONFLICT_LIMIT = 50;

export class VfsImportManager extends BaseManager {
    protected readonly row = "vfsImportManager";

    private get entryRepository() {
        return this.container.get("vfsEntryRepository");
    }

    private get vfsManager() {
        return this.container.get("vfsManager");
    }

    private get vfsContentRepository() {
        return this.container.get("vfsContentRepository");
    }

    private get vfsVersionManager() {
        return this.container.get("vfsVersionManager");
    }

    /**
     * 整树导入的目标前置检查（事务外查询）：规范化 → 不能是根目录 → 在允许导入的范围内（全局 / 所属项目 / 所属会话各自的 meta 与 workplace）→ 是文件则报不是目录。
     * 目标目录不要求已存在；成功返回规范化后的目标路径与它下面已有的文件（最多 IMPORT_CONFLICT_LIMIT 条）。
     */
    async checkTarget(targetPath: string): Promise<Result<VfsImportTarget, AppError>> {
        const resolved = Path.normalize(targetPath);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        if (resolved.value === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: "/", detail: "不能导入到根目录" }));
        }
        const session = VfsRoots.sessionContextOfPath(resolved.value);
        const project = VfsRoots.projectIdOfPath(resolved.value);
        const roots = [VfsRoots.globalMeta(), VfsRoots.globalWorkplace()];
        if (project != null) {
            roots.push(VfsRoots.projectMeta(project), VfsRoots.projectWorkplace(project));
        }
        if (session != null) {
            roots.push(VfsRoots.sessionMeta(session.projectId, session.sessionId), VfsRoots.sessionWorkplace(session.projectId, session.sessionId));
        }
        const scoped = VfsPathScopePolicy.check(resolved.value, "write", roots);
        if (!scoped.ok) {
            return Result.err(scoped.error);
        }
        const existing = await this.entryRepository.queryByPath(scoped.value);
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        if (existing.value?.entryKind === "file") {
            return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: scoped.value, detail: `Not a directory: ${scoped.value}` }));
        }
        const files = await this.entryRepository.queryByPrefix({ pathPrefix: scoped.value });
        if (!files.ok) {
            return Result.err(files.error);
        }
        const conflicts = files.value.filter((entry) => entry.entryKind === "file").map((entry) => entry.path).sort().slice(0, IMPORT_CONFLICT_LIMIT);
        return Result.ok({ targetPath: scoped.value, conflicts });
    }

    /** zip 条目名（已去掉尾斜杠）是否带 projects/ 顶层前缀：这种包是把别的项目的整棵树打进来了，不能挂到目标目录下。不分大小写。 */
    hasProjectsTopPrefix(entryName: string): boolean {
        const lower = entryName.toLowerCase();
        return lower.startsWith("projects/") || lower.startsWith("/projects/");
    }

    /**
     * 整子树替换：删掉 targetPath 下旧子树 → 保证 targetPath 目录存在 → 批量写目录、正文、条目、版本。
     * 全程一个事务，任何一步失败整体回滚；返回写入的文件数。
     */
    async replaceSubtree(p: { targetPath: string; files: ReadonlyMap<string, string>; directoryPaths: readonly string[] }): Promise<Result<number, AppError>> {
        return this.transactional(async (self) => {
            const resolvedTarget = Path.normalize(p.targetPath);
            if (!resolvedTarget.ok) {
                return Result.err(resolvedTarget.error);
            }
            const targetPath = resolvedTarget.value;
            const files: Array<{ readonly path: string; readonly content: string }> = [];
            for (const [rawPath, content] of p.files) {
                const resolved = Path.normalize(rawPath);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                files.push({ path: resolved.value, content });
            }
            const directoryPaths = new Set<string>();
            for (const rawPath of p.directoryPaths) {
                const resolved = Path.normalize(rawPath);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                directoryPaths.add(resolved.value);
            }
            const existingMetas = await self.entryRepository.queryByPrefix({ pathPrefix: Path.stripTrailingSlash(targetPath) });
            if (!existingMetas.ok) {
                return Result.err(existingMetas.error);
            }
            const ruleJsonByPath = new Map<string, string | null>();
            for (const meta of existingMetas.value) {
                if (meta.entryKind === "directory" && !VfsRuleCodec.isDefault(meta.rule)) {
                    ruleJsonByPath.set(meta.path, VfsRuleCodec.serialize(meta.rule));
                }
            }
            const removed = await self.entryRepository.deleteByPrefix(Path.stripTrailingSlash(targetPath));
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (targetPath !== "/") {
                const parent = Path.dirname(targetPath);
                if (!parent.ok) {
                    return Result.err(parent.error);
                }
                const ensured = await self.vfsManager.ensureDir(parent.value);
                if (!ensured.ok) {
                    return Result.err(ensured.error);
                }
            }
            const neededDirs = new Set<string>(directoryPaths);
            neededDirs.add(targetPath);
            for (const path of [...directoryPaths, ...files.map((file) => file.path)]) {
                const ancestors = Path.ancestorDirectories(path);
                if (!ancestors.ok) {
                    return Result.err(ancestors.error);
                }
                for (const dir of ancestors.value) {
                    if (dir !== "/" && Path.hasPrefix(dir, targetPath)) {
                        neededDirs.add(dir);
                    }
                }
            }
            const existingDirs = await self.entryRepository.queryByPaths([...neededDirs]);
            if (!existingDirs.ok) {
                return Result.err(existingDirs.error);
            }
            const newDirs: string[] = [];
            for (const dir of neededDirs) {
                const existing = existingDirs.value.get(dir);
                if (existing == null) {
                    newDirs.push(dir);
                    continue;
                }
                if (existing.entryKind !== "directory") {
                    return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: dir, detail: `Not a directory: ${dir}` }));
                }
            }
            const insertedDirs = await self.entryRepository.insertBatch(newDirs.map((path) => ({ path, entryKind: "directory" as const, ruleJson: ruleJsonByPath.get(path) ?? null })));
            if (!insertedDirs.ok) {
                return Result.err(insertedDirs.error);
            }
            if (files.length > 0) {
                const hashes = await self.vfsContentRepository.putMany(files.map((file) => file.content));
                if (!hashes.ok) {
                    return Result.err(hashes.error);
                }
                const mtimeMs = Date.now();
                const entries = files.map((file, index) => ({ path: file.path, entryKind: "file" as const, contentHash: hashes.value[index]!, headVersion: 0, mtimeMs }));
                const insertedFiles = await self.entryRepository.insertBatch(entries);
                if (!insertedFiles.ok) {
                    return Result.err(insertedFiles.error);
                }
                const recorded = await self.vfsVersionManager.record(files.map((file) => file.path), "user", "valid");
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            return Result.ok(files.length);
        });
    }

    /**
     * 批量新增或覆盖文件（不删其它文件）。
     * overwrite 为 false 且文件已存在时不写，把冲突路径放 conflicts 返回；
     * overwrite 为 true 时已存在的文件走文件树管理器 write 覆盖，不存在的新建。
     */
    async writeFiles(p: { targetDir: string; files: ReadonlyMap<string, string>; directoryPaths: readonly string[]; overwrite: boolean }): Promise<Result<VfsWriteFilesOutcome, AppError>> {
        return this.transactional(async (self): Promise<Result<VfsWriteFilesOutcome, AppError>> => {
            const resolvedTarget = Path.normalize(p.targetDir);
            if (!resolvedTarget.ok) {
                return Result.err(resolvedTarget.error);
            }
            const targetDir = resolvedTarget.value;
            const files: Array<{ readonly path: string; readonly content: string }> = [];
            for (const [rawPath, content] of p.files) {
                const resolved = Path.normalize(rawPath);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                files.push({ path: resolved.value, content });
            }
            const directoryPaths = new Set<string>();
            for (const rawPath of p.directoryPaths) {
                const resolved = Path.normalize(rawPath);
                if (!resolved.ok) {
                    return Result.err(resolved.error);
                }
                directoryPaths.add(resolved.value);
            }
            const directoryPathSet = new Set<string>(directoryPaths);
            if (targetDir !== "/") {
                directoryPathSet.add(targetDir);
            }
            let conflictPath: string | null = null;
            let conflictDetail: string | null = null;
            for (const dirPath of directoryPathSet) {
                if (files.some((file) => file.path === dirPath)) {
                    conflictPath = dirPath;
                    conflictDetail = `Path cannot be both file and directory: ${dirPath}`;
                    break;
                }
            }
            if (conflictPath == null) {
                const allPaths = [...files.map((file) => file.path), ...directoryPathSet];
                for (const file of files) {
                    let childPath: string | null = null;
                    for (const otherPath of allPaths) {
                        if (otherPath.startsWith(`${file.path}/`)) {
                            childPath = otherPath;
                            break;
                        }
                    }
                    if (childPath != null) {
                        conflictPath = file.path;
                        conflictDetail = `Cannot place ${childPath} under file: ${file.path}`;
                        break;
                    }
                }
            }
            if (conflictPath == null || conflictDetail == null) {
                const existingFiles = await self.entryRepository.queryByPaths(files.map((file) => file.path));
                if (!existingFiles.ok) {
                    return Result.err(existingFiles.error);
                }
                const conflicts = files.filter((file) => existingFiles.value.has(file.path)).map((file) => file.path);
                if (p.overwrite || conflicts.length === 0) {
                    if (targetDir !== "/") {
                        const ensured = await self.vfsManager.ensureDir(targetDir);
                        if (!ensured.ok) {
                            return Result.err(ensured.error);
                        }
                    }
                    const neededDirs = new Set<string>(directoryPaths);
                    neededDirs.add(targetDir);
                    for (const path of [...directoryPaths, ...files.map((file) => file.path)]) {
                        const ancestors = Path.ancestorDirectories(path);
                        if (!ancestors.ok) {
                            return Result.err(ancestors.error);
                        }
                        for (const dir of ancestors.value) {
                            if (dir !== "/" && Path.hasPrefix(dir, targetDir)) {
                                neededDirs.add(dir);
                            }
                        }
                    }
                    const existingDirs = await self.entryRepository.queryByPaths([...neededDirs]);
                    if (!existingDirs.ok) {
                        return Result.err(existingDirs.error);
                    }
                    const newDirs: string[] = [];
                    for (const dir of neededDirs) {
                        const existing = existingDirs.value.get(dir);
                        if (existing == null) {
                            newDirs.push(dir);
                            continue;
                        }
                        if (existing.entryKind !== "directory") {
                            return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: dir, detail: `Not a directory: ${dir}` }));
                        }
                    }
                    const insertedDirs = await self.entryRepository.insertBatch(newDirs.map((path) => ({ path, entryKind: "directory" as const })));
                    if (!insertedDirs.ok) {
                        return Result.err(insertedDirs.error);
                    }
                    const newFiles: Array<{ readonly path: string; readonly content: string }> = [];
                    const overwrittenFiles: Array<{ readonly path: string; readonly content: string }> = [];
                    for (const file of files) {
                        if (existingFiles.value.has(file.path)) {
                            overwrittenFiles.push(file);
                        } else {
                            newFiles.push(file);
                        }
                    }
                    for (const file of overwrittenFiles) {
                        const written = await self.vfsManager.write(file.path, file.content);
                        if (!written.ok) {
                            return Result.err(written.error);
                        }
                    }
                    if (newFiles.length > 0) {
                        const hashes = await self.vfsContentRepository.putMany(newFiles.map((file) => file.content));
                        if (!hashes.ok) {
                            return Result.err(hashes.error);
                        }
                        const mtimeMs = Date.now();
                        const entries = newFiles.map((file, index) => ({ path: file.path, entryKind: "file" as const, contentHash: hashes.value[index]!, headVersion: 0, mtimeMs }));
                        const inserted = await self.entryRepository.insertBatch(entries);
                        if (!inserted.ok) {
                            return Result.err(inserted.error);
                        }
                    }
                    const writtenPaths = files.map((file) => file.path);
                    if (writtenPaths.length > 0) {
                        const recorded = await self.vfsVersionManager.record(writtenPaths, "user", "valid");
                        if (!recorded.ok) {
                            return Result.err(recorded.error);
                        }
                    }
                    return Result.ok({ written: writtenPaths, conflicts: [] });
                }
                return Result.ok({ written: [], conflicts });
            }
            return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: conflictPath, detail: conflictDetail }));
        });
    }
}
