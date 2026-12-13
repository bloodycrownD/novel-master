/**
 * 批量写入（角色卡 / ZIP / 项目复制）后的**纯版本播种**。
 *
 * 职责收窄：只服务 replaceSubtree 链——ZIP / 角色卡 / 项目复制
 * 与模板拉取；fork/copy 的版本行唯一执行主体是 `ForkCopySeeder.prepareTarget`。
 * 统一路径 + 全局发号形态下播种 = 为每个 live head 走统一全局
 * 发号入口新建 revision 行（content_hash 复用既有 blob，blob 触发器自动计数），
 * 并把 entry head_version 重指向全局号；不再有任何 ref_count 维护。
 * 「(entryId,version) 已存在跳过」的防双建去重在全局发号下天然失效——同一链上
 * 不双建版本行由单一执行点（本模块被调用一次）保证。
 *
 * 对象装配拍板② + D.1：原对象字面量补成类，登记内部行 liveHeadRevisionSeeder
 * （构造零参）——全部调用方都在事务回调里，只留 InTransaction 形态；仓储
 * （entry / revision / contentStore）在方法体内经取件口取，调用时才知道的值
 * （路径前缀、文件清单、来源）是方法参数。
 *
 * @module domain/manager/vfs/seed-live-head-revisions
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import type { VfsRevisionSource } from "@/internal/domain/model/vfs/vfs-revision.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { VfsExcludePrefixes } from "../../component/vfs/vfs-exclude-prefixes.js";

export class LiveHeadRevisionSeeder {
    /**
   * 为前缀下每个 live file head 播种 revision 行并重指向全局号。
   *
   * @returns Result.ok 新写入的 revision 行数
   * @remarks `excludePrefixes` 非空时跳过排除前缀下的 head（隔离豁免，与
   * replaceVfsSubtree 三侧对齐）。content_hash 为 NULL 的 file head 是
   * tombstone-head 形态的受损行，不播种、不重指向（避免把 NULL hash 写回 head）。
   * `ensureMissingBlobs` 为 true 时批量确保 blob 存在（同库复制时全部已存在；
   * 缺失时逐个 ensureBlob——回退路径，同库复制不会走到），缺省 false 跳过
   * （fork/copy 链自验 blob 存在性，原 contentStore 缺参调用方的行为）。
   */
    @Transactional
    async seedUnderPrefixInTransaction(repos: TxRepositories, p: { pathPrefix: string; excludePrefixes?: readonly string[]; ensureMissingBlobs?: boolean; source: VfsRevisionSource }): Promise<Result<number, AppError>> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const revisionRepo = repos.get(SqliteVfsRevisionRepository);
        const excludes = p.excludePrefixes ?? [];
        const scanned = await entryRepo.scanFileEntriesWithMeta(p.pathPrefix);
        if (!scanned.ok) return Result.err(scanned.error);
        const heads = scanned.value.filter((h) => !VfsExcludePrefixes.isPathExcluded(h.path, excludes) && h.contentHash != null);
        if (heads.length === 0) {
            return Result.ok(0);
        }

        // 批量确保 blob 存在（同库复制时全部已存在）；缺失时逐个 ensureBlob
        //（回退路径；同库复制不会走到）。
        const hashes = [...new Set(heads.map((h) => h.contentHash!))];
        if (p.ensureMissingBlobs === true) {
            const contentStore = repos.get(SqliteVfsContentStore);
            const existingBlobs = await contentStore.findExistingBlobHashes(hashes);
            for (const hash of hashes.filter((h) => !existingBlobs.has(h))) {
                await contentStore.ensureBlob(hash, null);
            }
        }

        // 基准号 + 序数连续取号：同一事务内单调，不与任何并发写共享号段。
        const base = (await revisionRepo.selectMaxVersion()) + 1;
        let version = base;
        for (const head of heads) {
            const hash = head.contentHash!;
            await revisionRepo.append({version, path: head.path, contentHash: hash, status: "active", mtimeMs: head.mtimeMs, source: p.source});
            const pointed = await entryRepo.setHeadContentHash(head.path, {version, contentHash: hash, mtimeMs: head.mtimeMs});
            if (!pointed.ok) return Result.err(pointed.error);
            version += 1;
        }
        return Result.ok(heads.length);
    }

    /**
   * 分片批量快路径（zip / 角色卡整子树替换后的新树）：片内路径全部无 entry 时，
   * 把逐条路径每文件 6~7 条语句压成「每文件 1 次 blob put + 1 条批量 INSERT entry
   * + 1 批全局号 revision 行」。
   *
   * 失败形态刻意收敛在写库开始之前：判定（findExistingPaths
   * 非空）→ `ok("fallback")`，调用方回退 {@link LiveHeadRevisionSeeder.insertFileSeedingInTransaction}
   * （它能处理已存在 entry 的续号）；批量执行中的失败回 `Result.err`——调用方在事务
   * 回调内把失败写成 failed Outcome 分支交入口回滚**整片**，不做片内回退。
   *
   * revision 播种只针对**本片**刚插入的文件集（全局发号下按前缀整扫会把前序
   * 片已播种的 head 再播一遍，多片导入会双建版本行）。
   */
    @Transactional
    async insertFreshFilesBatchInTransaction(repos: TxRepositories, p: { targetDir: string; files: ReadonlyArray<{readonly logicalPath: string; readonly content: string}>; source: VfsRevisionSource }): Promise<Result<"fallback" | "seeded", AppError>> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const revisionRepo = repos.get(SqliteVfsRevisionRepository);
        const contentStore = repos.get(SqliteVfsContentStore);
        const existing = await entryRepo.findExistingPaths(p.files.map((f) => f.logicalPath));
        if (!existing.ok) return Result.err(existing.error);
        if (existing.value.size > 0) {
            return Result.ok("fallback");
        }
        // 父目录链一次补齐（逐条路径靠 ParentDirs.ensure 逐个建）：目录行缺失会让
        // 段 R 的 listDirectoryPathsUnderPrefix 扫不到目录、目录规则行不补，VFS 导航也看不到目录。
        const dirs = new Set<string>();
        for (const file of p.files) {
            const parts = file.logicalPath.split("/").filter(Boolean);
            for (let i = 1; i < parts.length; i++) {
                dirs.add(`/${parts.slice(0, i).join("/")}`);
            }
        }
        const dirList = [...dirs];
        if (dirList.length > 0) {
            const existingDirs = await entryRepo.findExistingPaths(dirList);
            if (!existingDirs.ok) return Result.err(existingDirs.error);
            const newDirs = dirList.filter((d) => !existingDirs.value.has(d));
            if (newDirs.length > 0) {
                const insertedDirs = await entryRepo.batchInsertDirectoryEntries(newDirs);
                if (!insertedDirs.ok) return Result.err(insertedDirs.error);
            }
        }
        // blob 先落：revision 行的触发器要 bump blob ref_count，行必须已存在；
        // put 幂等（同 hash 复用行），同片重复内容不会重复落行。
        const mtimeMs = Date.now();
        const base = (await revisionRepo.selectMaxVersion()) + 1;
        const entries: Array<{path: string; contentHash: string; headVersion: number; mtimeMs: number}> = [];
        const rows: Array<{version: number; path: string; contentHash: string; status: "active"; mtimeMs: number; source: VfsRevisionSource}> = [];
        let version = base;
        for (const file of p.files) {
            const hash = await contentStore.put(file.content);
            entries.push({path: file.logicalPath, contentHash: hash, headVersion: version, mtimeMs});
            rows.push({version, path: file.logicalPath, contentHash: hash, status: "active", mtimeMs, source: p.source});
            version += 1;
        }
        const inserted = await entryRepo.batchInsertFileEntriesWithHash(entries);
        if (!inserted.ok) return Result.err(inserted.error);
        for (const row of rows) {
            await revisionRepo.append(row);
        }
        return Result.ok("seeded");
    }

    /**
   * 插入文件并立即播种 revision（zip / 角色卡的逐条回退路径），对齐
   * RevisionAwareVfsService 新建路径的全局发号语义。
   */
    @Transactional
    async insertFileSeedingInTransaction(repos: TxRepositories, p: { logicalPath: string; content: string; source: VfsRevisionSource }): Promise<Result<{ version: number }, AppError>> {
        const entryRepo = repos.get(SqliteVfsEntryRepository);
        const revisionRepo = repos.get(SqliteVfsRevisionRepository);
        const found = await entryRepo.findByPath(p.logicalPath);
        if (!found.ok) return Result.err(found.error);
        const version = (await revisionRepo.selectMaxVersion()) + 1;
        if (found.value != null) {
            const updated = await entryRepo.update(p.logicalPath, p.content, version);
            if (!updated.ok) return Result.err(updated.error);
        } else {
            const inserted = await entryRepo.insertAtVersion(p.logicalPath, p.content, version);
            if (!inserted.ok) return Result.err(inserted.error);
        }
        const after = await entryRepo.findByPath(p.logicalPath);
        if (!after.ok) return Result.err(after.error);
        const contentHash = await entryRepo.findContentHash(p.logicalPath);
        if (!contentHash.ok) return Result.err(contentHash.error);
        await revisionRepo.append({version, path: p.logicalPath, contentHash: contentHash.value, status: "active", mtimeMs: after.value?.mtimeMs ?? Date.now(), source: p.source});
        return Result.ok({ version });
    }
}
