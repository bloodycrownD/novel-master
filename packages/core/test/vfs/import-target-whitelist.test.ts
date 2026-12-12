import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unwrapErr  } from "../helpers/result-unwrap.js";
import {  ImportTargetContext  } from "../../src/internal/domain/component/vfs/import-target-context.js";
import {  VfsZipIoManager  } from "../../src/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import {  CharacterCardImportManager  } from "../../src/internal/domain/manager/vfs/character-card-import.manager.js";
import {  VfsBatchIoManager  } from "../../src/internal/domain/manager/vfs/vfs-batch-io.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";

/**
 * 导入目标六根白名单定向测试（变更点 17 的 Step 4 段）。
 *
 * §3.6：ZIP / 角色卡 / 批量导入的 targetDir 必须落在六个合法根之一内
 * （/meta、/workplace、/projects/{pid}/meta|workplace、
 * /projects/{pid}/sessions/{sid}/meta|workplace）；匹配 = 等于根或以
 * 「根 + /」为前缀；缺省 `/`（整库导入）语义删除后被拒。白名单判定在
 * confirmed 门闸之后、任何写库之前（零副作用快速失败）。
 */

describe("ImportTargetContext.withinLegalImportRoot（六根白名单）", () => {
    const legal = ["/meta", "/meta/skills/中文技能", "/workplace", "/workplace/tmp/x.md", "/projects/p1/meta", "/projects/p1/meta/skills/s", "/projects/p1/workplace", "/projects/p1/workplace/故事/001.md", "/projects/p1/sessions/s1/meta", "/projects/p1/sessions/s1/meta/x", "/projects/p1/sessions/s1/workplace", "/projects/p1/sessions/s1/workplace/tmp/t.md"];
    const illegal = ["/", "", "/meta2", "/workplaceX", "/projects", "/projects/p1", "/projects/p1/sessions", "/projects/p1/sessions/s1", "/projects/p1/sessions/s1/other", "/projects/p1/other", "/tmp", "/skills"];

    for (const path of legal) {
        it(`合法根内：${path}`, () => {
            assert.equal(ImportTargetContext.withinLegalImportRoot(path), true);
        });
    }
    for (const path of illegal) {
        it(`根外拒绝：${path === "" ? "(空串)" : path}`, () => {
            assert.equal(ImportTargetContext.withinLegalImportRoot(path), false);
        });
    }
});

describe("三条导入链的 targetDir 白名单快速失败", () => {
    async function openConn(): Promise<TdbcConnection> {
        BetterSqlite3Register.register();
        return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    }

    it("ZIP 导入：targetDir 缺省（/）被白名单拒绝，任何写库之前失败", async () => {
        const conn = await openConn();
        // 构造参数整改：零参构造，conn 经 freshCore 装进登记表当代。
        freshCore(conn);
        const service = new VfsZipIoManager();
        const err = unwrapErr(await service.import(new TextEncoder().encode("PK"), { confirmed: true }));
        assert.equal(err.key, "VFS_INVALID_PATH");
        const err2 = unwrapErr(await service.import(new TextEncoder().encode("PK"), { confirmed: true, directoryPath: "/somewhere" }));
        assert.equal(err2.key, "VFS_INVALID_PATH");
    });

    it("角色卡导入：targetDir 根外被白名单拒绝", async () => {
        const conn = await openConn();
        freshCore(conn);
        const service = new CharacterCardImportManager();
        const err = unwrapErr(await service.import(new Map([["a.md", "x"]]), { confirmed: true, directoryPath: "/projects/p1/other" }));
        assert.equal(err.key, "VFS_CHARACTER_CARD_INVALID_PATH");
    });

    it("批量导入：planBatchIngest 的 targetDir 根外被白名单拒绝", async () => {
        const conn = await openConn();
        freshCore(conn);
        const service = new VfsBatchIoManager();
        const err = unwrapErr(await service.planBatchIngest("/", []));
        assert.equal(err.key, "VFS_INVALID_PATH");
    });
});
