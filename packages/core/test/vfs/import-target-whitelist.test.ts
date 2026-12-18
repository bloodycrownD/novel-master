import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  unwrap, unwrapErr  } from "../helpers/result-unwrap.js";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * 导入目标六根白名单定向测试。
 *
 * ZIP / 角色卡导入的目标路径必须落在六个合法根之一内（/meta、/workplace、
 * /projects/{pid}/meta|workplace、/projects/{pid}/sessions/{sid}/meta|workplace）；
 * 匹配 = 等于根或以「根 + /」为前缀；根目录 `/` 与根外路径都被拒。
 * 判定在导入管理器的目标前置检查（checkTarget）里，服务在解析包内容之前先调它，
 * 所以任何写库之前就失败。
 */

const LEGAL_ROOTS = ["/meta", "/meta/skills/中文技能", "/workplace", "/workplace/tmp/x.md", "/projects/p1/meta", "/projects/p1/meta/skills/s", "/projects/p1/workplace", "/projects/p1/workplace/故事/001.md", "/projects/p1/sessions/s1/meta", "/projects/p1/sessions/s1/meta/x", "/projects/p1/sessions/s1/workplace", "/projects/p1/sessions/s1/workplace/tmp/t.md"];
const ILLEGAL_ROOTS = ["/projects", "/projects/p1", "/projects/p1/sessions", "/projects/p1/sessions/s1", "/projects/p1/sessions/s1/other", "/projects/p1/other", "/tmp", "/skills", "/meta2", "/workplaceX"];

async function openConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 管理器经 CoreContainer 取仓储，装一代把本 conn 绑进登记表。
    freshCore(conn);
    return conn;
}

describe("VfsImportManager.checkTarget 的目标范围（六根白名单）", () => {
    for (const path of LEGAL_ROOTS) {
        it(`合法根内：${path}`, async () => {
            const conn = await openConn();
            try {
                const target = unwrap(await getInternalRow("vfsImportManager").checkTarget(path));
                assert.equal(target.targetPath, path);
                assert.deepEqual(target.conflicts, []);
            } finally {
                await conn.close();
            }
        });
    }

    for (const path of ILLEGAL_ROOTS) {
        it(`根外拒绝：${path}`, async () => {
            const conn = await openConn();
            try {
                assert.equal(unwrapErr(await getInternalRow("vfsImportManager").checkTarget(path)).key, "VFS_FORBIDDEN");
            } finally {
                await conn.close();
            }
        });
    }

    it("根目录 / 被拒（不能整库导入）", async () => {
        const conn = await openConn();
        try {
            const err = unwrapErr(await getInternalRow("vfsImportManager").checkTarget("/"));
            assert.equal(err.key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("空串 / 非法路径被拒", async () => {
        const conn = await openConn();
        try {
            assert.equal(unwrapErr(await getInternalRow("vfsImportManager").checkTarget("")).key, "VFS_INVALID_PATH");
            assert.equal(unwrapErr(await getInternalRow("vfsImportManager").checkTarget("relative/path")).key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });
});

describe("导入服务的目标路径在任何写库之前失败", () => {
    async function countEntries(conn: TdbcConnection): Promise<number> {
        const rows = await conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM vfs_entry", []);
        return Number(rows[0]!.n);
    }

    it("ZIP 导入：目标在根外被拒，包内容根本不解析", async () => {
        const conn = await openConn();
        try {
            const service = new DefaultVfsIoService();
            const err = unwrapErr(await service.importZip({ bytes: new TextEncoder().encode("PK"), targetPath: "/somewhere" }));
            assert.equal(err.key, "VFS_FORBIDDEN");
            assert.equal(await countEntries(conn), 0);
        } finally {
            await conn.close();
        }
    });

    it("ZIP 导入：目标是根目录被拒", async () => {
        const conn = await openConn();
        try {
            const err = unwrapErr(await new DefaultVfsIoService().importZip({ bytes: new TextEncoder().encode("PK"), targetPath: "/" }));
            assert.equal(err.key, "VFS_INVALID_PATH");
        } finally {
            await conn.close();
        }
    });

    it("角色卡导入：目标在根外被拒", async () => {
        const conn = await openConn();
        try {
            const err = unwrapErr(await new DefaultVfsIoService().importCharacterCard({ bytes: new TextEncoder().encode("{}"), targetPath: "/projects/p1/other" }));
            assert.equal(err.key, "VFS_FORBIDDEN");
        } finally {
            await conn.close();
        }
    });

    it("目标是已存在的文件：报不是目录", async () => {
        const conn = await openConn();
        try {
            unwrap(await freshCore(conn).get("vfsManager").write("/workplace/a.md", "x"));
            const err = unwrapErr(await new DefaultVfsIoService().importZip({ bytes: new TextEncoder().encode("PK"), targetPath: "/workplace/a.md" }));
            assert.equal(err.key, "VFS_NOT_A_DIRECTORY");
        } finally {
            await conn.close();
        }
    });
});
