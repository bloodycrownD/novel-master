/**
 * VFS 条目名校验的 service 层接入测试：
 * - 创建（write 创建分支 / mkdir）拒绝非法名，错误 code 为 INVALID_NAME 且
 *   message 为中文 reason；
 * - 「只拦创建」：手插的存量脏名条目（模拟 zip 导入历史）内容更新不受影响；
 * - 中文名等核心场景照常放行。
 *
 * - 移动（mv）的目标名同样校验。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  Errors  } from "../../src/api/common/errors/errors.js";
import {  tCore  } from "../helpers/core-i18n.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  freshCore  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

async function openVfs(): Promise<{ conn: TdbcConnection; vfs: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 管理器经 CoreContainer 取仓储，装一代把本 conn 绑进登记表；与生产同构，仓储直构共享同一张表。
    freshCore(conn);
    return { conn, vfs: new VfsManager() };
}

describe("VFS entry name validation (service)", () => {
    it("write 创建带换行的文件名被拒（INVALID_NAME）", async () => {
        const { conn, vfs } = await openVfs();
        try {
            await rejectsErr(() => vfs.write("/坏\n名.txt", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
                assert.equal(tCore(Errors.vfsMessageForUser(e)), "文件名不能包含换行或控制字符");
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
                assert.equal(tCore(Errors.vfsMessageForUser(e)), "文件名不能以空格开头或结尾");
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
        const { conn, vfs } = await openVfs();
        try {
            // seed 直写与 vfs 读取走同一默认 content store（同一张 blob 表，read 侧解得到 blob）
            const tdbcTemplate = new TdbcTemplate(conn);
            const seedRepo = new SqliteVfsEntryRepository(tdbcTemplate);
            const legacyPath = "/历史\n导入名.txt";
            // zip 导入同款落库路径（repo 直写，不经 service 校验；不 append revision——
            // revision 链的旧 append 契约随 Step 2 mapper 重写已断，Step 4 收口）
            const initialHash = unwrap(await new SqliteVfsContentRepository(tdbcTemplate).put("初始内容"));
            unwrap(await seedRepo.insertBatch([{ path: legacyPath, entryKind: "file", contentHash: initialHash, headVersion: 1, mtimeMs: Date.now() }]));
            // 内容更新（非创建）不重新审判存量名字
            unwrap(await vfs.write(legacyPath, "new content"));
            assert.equal(unwrap(await vfs.read(legacyPath)).content, "new content");
        } finally {
            await conn.close();
        }
    });

    it("中文名/中间空格/括号等核心场景照常创建与移动", async () => {
        const { conn, vfs } = await openVfs();
        try {
            const zh = "/第 2 章【修订】.txt";
            unwrap(await vfs.write(zh, "内容"));
            assert.equal(unwrap(await vfs.read(zh)).content, "内容");

            // 移动：目标名合法则成功，内容跟着走；目标名非法则拒绝。
            const renamed = "/第 3 章【终稿】.txt";
            unwrap(await vfs.mv(zh, renamed));
            assert.equal(unwrap(await vfs.read(renamed)).content, "内容");
            await rejectsErr(() => vfs.mv(renamed, "/第 3 章【终稿】\n.txt"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_NAME"));
            });
            assert.equal(unwrap(await vfs.read(renamed)).content, "内容", "被拒的移动不改动原条目");

            const dir = "/中文目录";
            unwrap(await vfs.mkdir(dir));
            // 列根目录要先有根行（这个夹具只建了表、没走 bootstrap）。
            unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(conn)).insert({ path: "/", entryKind: "directory" }));
            const entries = unwrap(await vfs.ls("/"));
            assert.ok(entries.some((e) => e.path === dir));
        } finally {
            await conn.close();
        }
    });

});
