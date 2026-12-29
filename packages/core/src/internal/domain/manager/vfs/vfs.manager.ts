/**
 * VFS 管理器：单树文件树操作（入参即全树绝对路径）。
 *
 * @module domain/manager/vfs/vfs.manager
 */

import picomatch from "picomatch";
import { AppError } from "@/api/common/errors/app-error.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Result } from "@/api/common/errors/result.js";
import { Path } from "@/api/common/util/path.js";
import { KeyedAsyncMutex } from "@/api/common/util/concurrency.js";
import { VfsEditCalculator } from "@/internal/domain/component/vfs/vfs-edit-calculator.js";
import { VfsEntryNameValidator } from "@/internal/domain/component/vfs/vfs-entry-name.validator.js";
import { VfsGrepCalculator } from "@/internal/domain/component/vfs/vfs-grep-calculator.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { VfsGrepMatch, VfsGrepOptions, VfsReadResult } from "@/api/model/vfs/vfs-reading.js";
import type { VfsSaveResult } from "@/api/model/vfs/vfs-save.js";
import type { VfsBatchMoveOutcome, VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";

const log = LogFactory.create("vfs.manager");

// 模块级而不是实例字段：事务里会现造本类的「事务内实例」，锁必须是所有实例共用的那一份。
const editLocks = new KeyedAsyncMutex();

/** 删除的可选项：`recursive` 为 true 才删非空目录；`source` 是删除记录记成谁做的，不传按用户操作。 */
export interface VfsRmOptions {
    readonly recursive?: boolean;
    readonly source?: VfsRevisionSource;
}

/**
 * 文件树管理器。写、改、移、拷不记版本；save 记一个来源为 user 的 valid 版本，删文件 / 目录树记 deleted 版本。
 *
 * 事务内外同一个方法：事务里取到的实例（`scope.get("vfsManager")`）直接执行；事务外取到的实例经 transactional
 * 开事务、换到事务里的实例再执行——所以下面带写操作的方法体里一律用回调参数 `vfs`，不用外层的 `this`。
 * 本类的方法只返回 Result、不抛错；`assert` 只用在不变量上，抛出去就是编程错误，由最外层兜。
 */
export class VfsManager extends BaseManager {
    protected readonly row = "vfsManager";

    private get entryRepository() { return this.container.get("vfsEntryRepository"); }
    private get vfsContentRepository() { return this.container.get("vfsContentRepository"); }
    private get vfsVersionManager() { return this.container.get("vfsVersionManager"); }
    // nm-style: keep-public — 依赖取值属性按 nm-tmp-rule 3.11 统一写法，单点使用也照写。
    private get revisionRepository() { return this.container.get("vfsRevisionRepository"); }
    private get vfsTreeManager() { return this.container.get("vfsTreeManager"); }
    private get vfsMetaManager() { return this.container.get("vfsMetaManager"); }

    async ls(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const found = await this.entryRepository.queryByPath(resolved.value);
        if (!found.ok) {
            return Result.err(found.error);
        }
        if (found.value == null) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: resolved.value, detail: `Path not found: ${resolved.value}` }));
        }
        if (found.value.entryKind !== "directory") {
            return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: resolved.value, detail: `Not a directory: ${resolved.value}` }));
        }
        const children = await this.entryRepository.queryByParent(resolved.value);
        if (!children.ok) {
            return Result.err(children.error);
        }
        const metas: VfsEntryMeta[] = [];
        for (const entry of children.value) {
            const rule = VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
            if (!rule.ok) {
                log.warn("条目规则解析失败，ls 跳过该条目", { path: entry.path });
                continue;
            }
            metas.push({ path: entry.path, kind: entry.entryKind, mtimeMs: entry.mtimeMs, version: entry.version, rule: rule.value });
        }
        return Result.ok(metas);
    }

    async tree(path: string): Promise<Result<VfsEntryMeta[], AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const entries = await this.entryRepository.queryByPrefix(resolved.value);
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        if (resolved.value !== "/" && entries.value.length === 0) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path: resolved.value, detail: `Path not found: ${resolved.value}` }));
        }
        const metas: VfsEntryMeta[] = [];
        for (const entry of entries.value) {
            if (entry.path === resolved.value) {
                continue;
            }
            const rule = VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
            if (!rule.ok) {
                log.warn("条目规则解析失败，tree 跳过该条目", { path: entry.path });
                continue;
            }
            metas.push({ path: entry.path, kind: entry.entryKind, mtimeMs: entry.mtimeMs, version: entry.version, rule: rule.value });
        }
        return Result.ok(metas);
    }

    async read(path: string): Promise<Result<VfsReadResult, AppError>> {
        const entry = await this.entryRepository.queryByPath(path);
        if (!entry.ok) {
            return Result.err(entry.error);
        }
        if (entry.value == null) {
            return Result.err(new AppError("VFS_NOT_FOUND", { path, detail: `Path not found: ${path}` }));
        }
        if (entry.value.entryKind === "directory") {
            return Result.err(new AppError("VFS_IS_DIRECTORY", { path, detail: `Path is a directory: ${path}` }));
        }
        const contentHash = entry.value.contentHash;
        if (contentHash != null && contentHash.length > 0) {
            const contents = await this.vfsContentRepository.queryByHashes([contentHash]);
            if (!contents.ok) {
                return Result.err(contents.error);
            }
            const content = contents.value.get(contentHash);
            if (content != null) {
                return Result.ok({ path: entry.value.path, content, version: entry.value.version, mtimeMs: entry.value.mtimeMs });
            }
            return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { path, contentHash, detail: `文件正文不存在: ${contentHash}` }));
        }
        return Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { path, detail: "文件没有正文" }));
    }

    async ensureDir(path: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        if (resolved.value === "/") {
            return Result.ok(undefined);
        }
        // 从根到它自己排成一条链，逐级看：是目录就过，是文件就报错，不在就建。
        const chain = [resolved.value];
        let current = Path.dirname(resolved.value);
        while (current.ok && current.value !== "/") {
            chain.unshift(current.value);
            current = Path.dirname(current.value);
        }
        if (!current.ok) {
            return Result.err(current.error);
        }
        for (const dir of chain) {
            const nameCheck = VfsEntryNameValidator.assertValid(dir);
            if (!nameCheck.ok) {
                return Result.err(nameCheck.error);
            }
            const existing = await this.entryRepository.queryByPath(dir);
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            if (existing.value?.entryKind === "file") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: dir, detail: `Not a directory: ${dir}` }));
            }
            if (existing.value == null) {
                const inserted = await this.entryRepository.insert({ path: dir, entryKind: "directory" });
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
            }
        }
        return Result.ok(undefined);
    }

    async write(path: string, content: string): Promise<Result<void, AppError>> {
        return this.transactional(async (vfs) => {
            const resolved = Path.normalize(path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const normalized = resolved.value;
            const found = await vfs.entryRepository.queryByPath(normalized);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value?.entryKind === "directory") {
                return Result.err(new AppError("VFS_IS_DIRECTORY", { path: normalized, detail: `Path is a directory: ${normalized}` }));
            }
            if (found.value == null) {
                const nameCheck = VfsEntryNameValidator.assertValid(normalized);
                if (!nameCheck.ok) {
                    return Result.err(nameCheck.error);
                }
                const parent = Path.dirname(normalized);
                if (!parent.ok) {
                    return Result.err(parent.error);
                }
                const parentsReady = await vfs.ensureDir(parent.value);
                if (!parentsReady.ok) {
                    return Result.err(parentsReady.error);
                }
            }
            const put = await vfs.vfsContentRepository.insert(content);
            if (!put.ok) {
                return Result.err(put.error);
            }
            const entryWritten = await vfs.entryRepository.updateByPath(normalized, { contentHash: put.value, mtimeMs: Date.now(), fileOnly: true, insertIfMissing: true });
            if (!entryWritten.ok) {
                return Result.err(entryWritten.error);
            }
            return Result.ok(undefined);
        });
    }

    /** 用户保存文件：内容与当前相同不写不记版本；不同则在一个事务里写文件并记一个来源为 user 的版本。 */
    async save(path: string, content: string): Promise<Result<VfsSaveResult, AppError>> {
        return this.transactional(async (vfs): Promise<Result<VfsSaveResult, AppError>> => {
            const resolved = Path.normalize(path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const normalized = resolved.value;
            const current = await vfs.read(normalized);
            if (current.ok) {
                if (current.value.content === content) {
                    return Result.ok({ changed: false, version: null });
                }
            } else if (current.error.key !== "VFS_NOT_FOUND") {
                return Result.err(current.error);
            }
            const written = await vfs.write(normalized, content);
            if (!written.ok) {
                return Result.err(written.error);
            }
            const recorded = await vfs.vfsVersionManager.record([normalized], "user", "valid");
            if (!recorded.ok) {
                return Result.err(recorded.error);
            }
            return Result.ok({ changed: true, version: recorded.value[0]! });
        });
    }

    /**
     * 编辑是「读全文 → 内存里替换 → 整份写回」：读在写事务之外，同一文件的并发编辑会各自基于同一份原文写回，后写的盖掉先写的。
     * 所以按路径加锁串行，不同文件互不等待。
     * 持锁期间只做 read / write，不要在里面再调 edit：同一把锁重入会永久等待。
     */
    async edit(path: string, oldString: string, newString: string, options?: { replaceAll?: boolean }): Promise<Result<{ replacements: number }, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        return editLocks.run(resolved.value, async () => {
            const current = await this.read(resolved.value);
            if (!current.ok) {
                return Result.err(current.error);
            }
            const computed = VfsEditCalculator.calculate(current.value.content, oldString, newString, { replaceAll: options?.replaceAll, path });
            if (!computed.ok) {
                return Result.err(computed.error);
            }
            const written = await this.write(resolved.value, computed.value.content);
            if (!written.ok) {
                return Result.err(written.error);
            }
            return Result.ok({ replacements: computed.value.replacements });
        });
    }

    async mkdir(path: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const normalized = resolved.value;
        if (normalized === "/") {
            return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot mkdir root", detail: `Invalid path ${path}: cannot mkdir root` }));
        }
        const nameCheck = VfsEntryNameValidator.assertValid(normalized);
        if (!nameCheck.ok) {
            return Result.err(nameCheck.error);
        }
        const existing = await this.entryRepository.queryByPath(normalized);
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        if (existing.value != null) {
            const alreadyDirectory = existing.value.entryKind === "directory";
            return Result.err(new AppError(alreadyDirectory ? "VFS_ALREADY_EXISTS" : "VFS_NOT_A_DIRECTORY", { path: normalized, detail: alreadyDirectory ? `Path already exists: ${normalized}` : `Not a directory: ${normalized}` }));
        }
        const parent = Path.dirname(normalized);
        if (!parent.ok) {
            return Result.err(parent.error);
        }
        if (parent.value !== "/") {
            const parentEntry = await this.entryRepository.queryByPath(parent.value);
            if (!parentEntry.ok) {
                return Result.err(parentEntry.error);
            }
            if (parentEntry.value == null) {
                return Result.err(new AppError("VFS_PARENT_NOT_FOUND", { path: parent.value, detail: `Parent not found: ${parent.value}` }));
            }
            if (parentEntry.value.entryKind !== "directory") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: parent.value, detail: `Not a directory: ${parent.value}` }));
            }
        }
        return this.entryRepository.insert({ path: normalized, entryKind: "directory" });
    }

    async rm(path: string, options?: VfsRmOptions): Promise<Result<void, AppError>> {
        return this.transactional(async (vfs) => {
            const source = options?.source ?? "user";
            const recursive = options?.recursive === true;
            const resolved = Path.normalize(path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const normalized = resolved.value;
            if (normalized === "/") {
                return Result.err(new AppError("VFS_INVALID_PATH", { path, reason: "cannot delete root", detail: `Invalid path ${path}: cannot delete root` }));
            }
            const found = await vfs.entryRepository.queryByPath(normalized);
            if (!found.ok) {
                return Result.err(found.error);
            }
            // 目录行不在：不带 recursive 一律算不存在；带了 recursive，下面还有东西（没有目录行的幽灵子树）才值得删。
            if (found.value == null) {
                const under = await vfs.entryRepository.queryByPrefix(normalized);
                if (!under.ok) {
                    return Result.err(under.error);
                }
                if (!recursive || under.value.length === 0) {
                    return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
                }
            }
            const filePaths: string[] = [];
            if (recursive) {
                const heads = await vfs.entryRepository.queryByPrefix(normalized, "file");
                if (!heads.ok) {
                    return Result.err(heads.error);
                }
                filePaths.push(...heads.value.map((head) => head.path));
            }
            if (!recursive && found.value?.entryKind === "file") {
                filePaths.push(normalized);
            }
            if (filePaths.length > 0) {
                const recorded = await vfs.vfsVersionManager.record(filePaths, source, "deleted");
                if (!recorded.ok) {
                    return Result.err(recorded.error);
                }
            }
            if (!recursive) {
                const children = await vfs.entryRepository.queryByParent(normalized);
                if (!children.ok) {
                    return Result.err(children.error);
                }
                if (children.value.length > 0) {
                    return Result.err(new AppError("VFS_DIRECTORY_NOT_EMPTY", { path: normalized, detail: `Directory not empty: ${normalized}` }));
                }
            }
            let removed: Result<number, AppError>;
            if (recursive) {
                removed = await vfs.entryRepository.deleteByParams({ pathPrefix: normalized });
            } else {
                removed = await vfs.entryRepository.deleteByParams({ paths: [normalized] });
            }
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (removed.value === 0) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized, detail: `Path not found: ${normalized}` }));
            }
            return Result.ok(undefined);
        });
    }

    /** 移动一个条目到目标路径。 */
    async mv(from: string, to: string): Promise<Result<void, AppError>>;
    /** 把一批条目移进目标目录；目标里已有同名条目或源不存在的计入 skipped，其它失败整批回滚。 */
    async mv(paths: readonly string[], targetDir: string): Promise<Result<VfsBatchMoveOutcome, AppError>>;
    async mv(from: string | readonly string[], to: string): Promise<Result<void | VfsBatchMoveOutcome, AppError>> {
        if (typeof from !== "string") {
            const sources = from;
            return this.transactional(async (vfs): Promise<Result<VfsBatchMoveOutcome, AppError>> => {
            const resolvedDir = Path.normalize(to);
            if (!resolvedDir.ok) {
                return Result.err(resolvedDir.error);
            }
            const targetDir = Path.stripTrailingSlash(resolvedDir.value);
            if (targetDir !== "/") {
                const dir = await vfs.entryRepository.queryByPath(targetDir);
                if (!dir.ok) {
                    return Result.err(dir.error);
                }
                if (dir.value == null || dir.value.entryKind !== "directory") {
                    return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: targetDir, detail: `Not a directory: ${targetDir}` }));
                }
            }
            const self = vfs.container.get("vfsManager");
            const movedPaths: string[] = [];
            let skipped = 0;
            for (const source of sources) {
                const target = Path.join(targetDir, Path.basename(source));
                if (!target.ok) {
                    return Result.err(target.error);
                }
                const moved = await self.mv(source, target.value);
                if (moved.ok) {
                    movedPaths.push(source);
                    continue;
                }
                if (moved.error.key === "VFS_ALREADY_EXISTS" || moved.error.key === "VFS_NOT_FOUND") {
                    skipped += 1;
                    continue;
                }
                return Result.err(moved.error);
            }
            return Result.ok({ moved: movedPaths.length, skipped, movedPaths });
            });
        }
        const fromPath = from;
        return this.transactional(async (vfs): Promise<Result<void, AppError>> => {
            const resolvedFrom = Path.normalize(fromPath);
            if (!resolvedFrom.ok) {
                return Result.err(resolvedFrom.error);
            }
            const source = resolvedFrom.value;
            const resolvedTo = Path.normalize(to);
            if (!resolvedTo.ok) {
                return Result.err(resolvedTo.error);
            }
            const target = resolvedTo.value;
            if (target !== source && !target.startsWith(`${source}/`)) {
                const nameCheck = VfsEntryNameValidator.assertValid(target);
                if (!nameCheck.ok) {
                    return Result.err(nameCheck.error);
                }
                const entryRepo = vfs.entryRepository;
                const existingTarget = await entryRepo.queryByPath(target);
                if (!existingTarget.ok) {
                    return Result.err(existingTarget.error);
                }
                if (existingTarget.value == null) {
                    const targetUnder = await entryRepo.queryByPrefix(target);
                    if (!targetUnder.ok) {
                        return Result.err(targetUnder.error);
                    }
                    if (targetUnder.value.length === 0) {
                        const found = await entryRepo.queryByPath(source);
                        if (!found.ok) {
                            return Result.err(found.error);
                        }
                        // 文件：改一行路径。目录（含没有目录行的幽灵子树）：整段前缀一起改。
                        // 移动不改内容，所以不动修改时间、不记版本；但版本是按路径记的，版本行要跟着改路径。
                        if (found.value?.entryKind === "file") {
                            const moved = await entryRepo.updateByPath(source, { newPath: target });
                            if (!moved.ok) {
                                return Result.err(moved.error);
                            }
                            return vfs.revisionRepository.updatePath(source, target);
                        }
                        if (found.value != null) {
                            const moved = await entryRepo.updateByPrefix(source, target);
                            if (!moved.ok) {
                                return Result.err(moved.error);
                            }
                            return vfs.revisionRepository.updatePathByPrefix(source, target);
                        }
                        const sourceUnder = await entryRepo.queryByPrefix(source);
                        if (!sourceUnder.ok) {
                            return Result.err(sourceUnder.error);
                        }
                        if (sourceUnder.value.length > 0) {
                            const moved = await entryRepo.updateByPrefix(source, target);
                            if (!moved.ok) {
                                return Result.err(moved.error);
                            }
                            return vfs.revisionRepository.updatePathByPrefix(source, target);
                        }
                        return Result.err(new AppError("VFS_NOT_FOUND", { path: source, detail: `Path not found: ${source}` }));
                    }
                }
                return Result.err(new AppError("VFS_ALREADY_EXISTS", { path: target, detail: `Path already exists: ${target}` }));
            }
            return Result.err(new AppError("VFS_INVALID_PATH", { path: target, reason: "cannot move path into its own subtree", detail: `Invalid path ${target}: cannot move ${source} into its own subtree` }));
        });
    }

    async cp(from: string, to: string): Promise<Result<void, AppError>> {
        return this.transactional(async (vfs) => {
            const resolvedFrom = Path.normalize(from);
            if (!resolvedFrom.ok) {
                return Result.err(resolvedFrom.error);
            }
            const source = resolvedFrom.value;
            const resolvedTo = Path.normalize(to);
            if (!resolvedTo.ok) {
                return Result.err(resolvedTo.error);
            }
            const target = resolvedTo.value;
            const entryRepo = vfs.entryRepository;
            const existingTarget = await entryRepo.queryByPath(target);
            if (!existingTarget.ok) {
                return Result.err(existingTarget.error);
            }
            if (existingTarget.value != null) {
                return Result.err(new AppError("VFS_ALREADY_EXISTS", { path: target, detail: `Path already exists: ${target}` }));
            }
            const targetUnder = await entryRepo.queryByPrefix(target);
            if (!targetUnder.ok) {
                return Result.err(targetUnder.error);
            }
            if (targetUnder.value.length > 0) {
                return Result.err(new AppError("VFS_ALREADY_EXISTS", { path: target, detail: `Path already exists: ${target}` }));
            }
            const found = await entryRepo.queryByPath(source);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const nameCheck = VfsEntryNameValidator.assertValid(target);
            if (!nameCheck.ok) {
                return Result.err(nameCheck.error);
            }
            if (found.value == null || found.value.entryKind === "directory") {
                // 目录复制：目录行不在但下面有东西（没有目录行的幽灵子树）也算目录；什么都没有就是不存在。
                const underSource = await entryRepo.queryByPrefix(source);
                if (!underSource.ok) {
                    return Result.err(underSource.error);
                }
                if (underSource.value.length > 0) {
                    const targetReady = await vfs.ensureDir(target);
                    if (!targetReady.ok) {
                        return Result.err(targetReady.error);
                    }
                    return vfs.vfsTreeManager.copy({ from: source, to: target });
                }
                return Result.err(new AppError("VFS_NOT_FOUND", { path: source, detail: `Path not found: ${source}` }));
            }
            if (found.value.contentHash != null) {
                const targetParent = Path.dirname(target);
                if (!targetParent.ok) {
                    return Result.err(targetParent.error);
                }
                const parentsReady = await vfs.ensureDir(targetParent.value);
                if (!parentsReady.ok) {
                    return Result.err(parentsReady.error);
                }
                const entryWritten = await entryRepo.updateByPath(target, { contentHash: found.value.contentHash, mtimeMs: found.value.mtimeMs, fileOnly: true, insertIfMissing: true });
                if (!entryWritten.ok) {
                    return Result.err(entryWritten.error);
                }
                const rule = VfsRuleCodec.parse(found.value.entryKind, found.value.ruleJson);
                if (!rule.ok) {
                    return Result.err(rule.error);
                }
                if (!VfsRuleCodec.isDefault(rule.value)) {
                    const ruleCopied = await vfs.vfsMetaManager.update(target, { rule: rule.value });
                    if (!ruleCopied.ok) {
                        return Result.err(ruleCopied.error);
                    }
                }
                return Result.ok(undefined);
            }
            return Result.err(new AppError("VFS_CONTENT_CORRUPT", { detail: `source file has no content hash: ${source}` }));
        });
    }

    // nm-style: keep-public — 文件树能力方法，工具与 AgentVfsManager 经容器取实例调用。
    async glob(pattern: string, options?: { cwd?: string }): Promise<Result<string[], AppError>> {
        const entries = await this.entryRepository.queryByPrefix("/");
        if (!entries.ok) {
            return Result.err(entries.error);
        }
        const cwd = options?.cwd;
        // picomatch 比的是去掉开头斜杠的整条路径；dot: true 让 `**` 也进点开头的目录。
        const isMatch = picomatch(pattern.replace(/^\/+/, ""), { dot: true });
        return Result.ok(entries.value.filter((entry) => entry.entryKind === "file").map((entry) => entry.path).filter((entryPath) => {
            const insideCwd = cwd == null || cwd === "/" || entryPath === cwd || entryPath.startsWith(`${cwd}/`);
            return insideCwd && isMatch(entryPath.replace(/^\/+/, ""));
        }));
    }

    // nm-style: keep-public — 文件树能力方法，工具与 AgentVfsManager 经容器取实例调用。
    async grep(pattern: string, options?: VfsGrepOptions): Promise<Result<VfsGrepMatch[], AppError>> {
        const rows = await this.entryRepository.queryByPrefix(options?.pathPrefix ?? "/", "file");
        if (!rows.ok) {
            return Result.err(rows.error);
        }
        const hashes = [...new Set(rows.value.map((row) => row.contentHash).filter((hash): hash is string => hash != null && hash.length > 0))];
        const contents = await this.vfsContentRepository.queryByHashes(hashes);
        if (!contents.ok) {
            return Result.err(contents.error);
        }
        const rowsWithContent: Array<{ path: string; content: string }> = [];
        for (const row of rows.value) {
            if (row.contentHash == null || row.contentHash.length === 0) {
                log.warn("文件没有正文，grep 跳过该文件", { path: row.path, contentHash: row.contentHash });
                continue;
            }
            const content = contents.value.get(row.contentHash);
            if (content == null) {
                log.warn("文件正文不存在，grep 跳过该文件", { path: row.path, contentHash: row.contentHash });
                continue;
            }
            rowsWithContent.push({ path: row.path, content });
        }
        const pathMatch = options?.pathGlob != null ? picomatch(options.pathGlob.replace(/^\/+/, ""), { dot: true }) : null;
        const candidates = pathMatch != null ? rowsWithContent.filter((row) => pathMatch(row.path.replace(/^\/+/, ""))) : rowsWithContent;
        return VfsGrepCalculator.grepContents(candidates, pattern, options);
    }

}
