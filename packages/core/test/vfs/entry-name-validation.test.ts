/**
 * VFS 条目名校验的 service 层接入测试：
 * - 创建（write 创建分支 / mkdir）拒绝非法名，错误 code 为 INVALID_NAME 且
 *   message 为中文 reason；
 * - 「只拦创建」：手插的存量脏名条目（模拟 zip 导入历史）内容更新不受影响；
 * - 中文名等核心场景照常放行。
 *
 * renamePath / renamePrefix 的目标名校验用例不在此文件：RevisionAware.rename*
 * 事务内自建 entry repo、无法注入内存版 VfsContentStore（G-9 窗口内 canonical
 * DDL 无 pack 表，运行期炸 no such table），且 rename 链本身归 Step 4 重写——
 * 名校验断言随其测试翻修落位。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  RevisionAwareVfsService  } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  AppError, AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  VfsErrorForUser  } from "../../src/internal/domain/component/vfs/format-vfs-error-for-user.js";
import {  tCore  } from "../helpers/core-i18n.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  freshCore  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/** 内存版 VfsContentStore（hash 为递增确定性串）。 */
function memoryContentStore(): VfsContentStore {
    const blobs = new Map<string, string>();
    let seq = 0;
    return {
        put: async (plain) => {
            const hash = `hash-${seq += 1}`;
            blobs.set(hash, plain);
            return hash;
        },
        get: async (hash) => {
            const plain = blobs.get(hash);
            return plain != null ? Result.ok(plain) : Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `blob 缺失: ${hash}`, contentHash: hash }));
        },
        getMany: async (hashes) => {
            const map = new Map<string, string>();
            for (const hash of hashes) {
                const plain = blobs.get(hash);
                if (plain != null) map.set(hash, plain);
            }
            return Result.ok(map);
        },
        gc: async () => 0,
        ensureBlob: async (hash, fallbackPlain) => {
            if (!blobs.has(hash)) {
                if (fallbackPlain == null) throw new AppError("VFS_NOT_FOUND", { detail: `blob 缺失: ${hash}` });
                blobs.set(hash, fallbackPlain);
            }
            return hash;
        },
        findExistingBlobHashes: async (hashes) => new Set([...hashes].filter((hash) => blobs.has(hash))),
    };
}

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: DefaultVfsService; store: VfsContentStore }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const store = memoryContentStore();
    // di 测试改道（对象装配方案「测试」节）：RevisionAwareVfsService / 维护调度器经 CoreInternal
    // 取件（gc / maintenance 任务行），装一代把本 conn 绑进登记表。
    freshCore(conn);
    return { conn, store, vfs: new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(conn, store))) };
}

describe("VFS entry name validation (service)", () => {
    it("write 创建带换行的文件名被拒（INVALID_NAME）", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.write("/坏\n名.txt", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
                assert.equal(tCore(VfsErrorForUser.format(e)), "文件名不能包含换行或控制字符");
            });
        } finally {
            await conn.close();
        }
    });

    it("write 创建带制表符/首尾空格的文件名被拒", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.write("/带\t制表.txt", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
            });
            await rejectsErr(() => vfs.write("/ 首空格.txt", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
                assert.equal(tCore(VfsErrorForUser.format(e)), "文件名不能以空格开头或结尾");
            });
        } finally {
            await conn.close();
        }
    });

    it("mkdir 带控制字符的目录名被拒", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.mkdir("/目录\u0007"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
            });
        } finally {
            await conn.close();
        }
    });

    it("存量脏名条目（模拟 zip 导入历史）内容更新不受校验影响", async () => {
        const { conn, vfs, store } = await openVfs();
        try {
            // 与 vfs 共用同一 store 实例（hash 表共享，read 侧解得到 blob）
            const seedRepo = new SqliteVfsEntryRepository(conn, store);
            const legacyPath = "/历史\n导入名.txt";
            // zip 导入同款落库路径（repo 直写，不经 service 校验；不 append revision——
            // revision 链的旧 append 契约随 Step 2 mapper 重写已断，Step 4 收口）
            unwrap(await seedRepo.insertWithContentHash(legacyPath, await store.put("初始内容")));
            // 内容更新（非创建）不重新审判存量名字
            const updated = unwrap(await vfs.write(legacyPath, "new content"));
            assert.ok(updated.version >= 2);
            assert.equal(unwrap(await vfs.read(legacyPath)).content, "new content");
        } finally {
            await conn.close();
        }
    });

    it("中文名/中间空格/括号等核心场景照常创建与重命名", async () => {
        const { conn, vfs, store } = await openVfs();
        try {
            const zh = "/第 2 章【修订】.txt";
            unwrap(await vfs.write(zh, "内容"));
            assert.equal(unwrap(await vfs.read(zh)).content, "内容");

            // rename 走 RevisionAware（Step 4 起 rename 链按 §3.2 契约发 source='rename'
            // 版本行，须注入绕开 pack member 语句的 content store——G-9 窗口）
            const renamed = "/第 3 章【终稿】.txt";
            const revVfs = new RevisionAwareVfsService(new VfsManager(new SqliteVfsEntryRepository(conn, store)), { contentStore: store });
            unwrap(await revVfs.renamePath(zh, renamed));
            assert.equal(unwrap(await vfs.read(renamed)).content, "内容");

            const dir = "/中文目录";
            unwrap(await vfs.mkdir(dir));
            const entries = unwrap(await vfs.list("/"));
            assert.ok(entries.some((e) => e.path === dir));
        } finally {
            await conn.close();
        }
    });

    it("VfsErrorForUser.format 对 INVALID_NAME 直接透出中文 reason", () => {
        const message = tCore(VfsErrorForUser.format(
            new AppError("VFS_INVALID_NAME", {path: "坏\n名", detail: "文件名不能包含换行或控制字符"}),
        ));
        // 未迁移的裸中文 message：translator 对未知 key 原样回显（与旧透传语义一致）
        assert.equal(message, "文件名不能包含换行或控制字符");
    });
});
