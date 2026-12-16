import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { VfsEntryPort } from "../../src/internal/domain/repository/vfs/port/vfs-entry.port.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  SqliteWorkplaceRepository  } from "../../src/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import {  WorkplaceManager  } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";

function createSpyingWorkplaceService(
    conn: import("@novel-master/core").TdbcConnection,
    projectId: string,
) {
    const baseRepo = new SqliteVfsEntryRepository(conn);
    const calls = {
        scanContents: 0,
        findByPath: 0,
        listFileMetaUnderPrefix: 0,
    };

    const vfs: VfsEntryPort = {
        list: (...args) => baseRepo.list(...args),
        findByPath: async (...args) => {
            calls.findByPath += 1;
            return baseRepo.findByPath(...args);
        },
        findContentHash: (...args) => baseRepo.findContentHash(...args),
        insert: (...args) => baseRepo.insert(...args),
        insertWithContentHash: (...args) => baseRepo.insertWithContentHash(...args),
        insertAtVersion: (...args) => baseRepo.insertAtVersion(...args),
        insertDirectory: (...args) => baseRepo.insertDirectory(...args),
        update: (...args) => baseRepo.update(...args),
        updateWithContentHash: (...args) => baseRepo.updateWithContentHash(...args),
        setHeadContentHash: (...args) => baseRepo.setHeadContentHash(...args),
        delete: (...args) => baseRepo.delete(...args),
        listAllPaths: (...args) => baseRepo.listAllPaths(...args),
        listDirectoryPathsUnderPrefix: (...args) =>
            baseRepo.listDirectoryPathsUnderPrefix(...args),
        listDirectoryMetaUnderPrefix: (...args) =>
            baseRepo.listDirectoryMetaUnderPrefix(...args),
        listEntriesUnderPrefix: (...args) =>
            baseRepo.listEntriesUnderPrefix(...args),
        listFileMetaUnderPrefix: async (...args) => {
            calls.listFileMetaUnderPrefix += 1;
            return baseRepo.listFileMetaUnderPrefix(...args);
        },
        listFileHeadsUnderPrefix: (...args) =>
            baseRepo.listFileHeadsUnderPrefix(...args),
        scanContents: async (...args) => {
            calls.scanContents += 1;
            return baseRepo.scanContents(...args);
        },
        computeEntrySignature: (...args) => baseRepo.computeEntrySignature(...args),
    };

    // di 测试改道（对象装配拍板②）：WorkplaceManager 零参收 rootPath，vfs / workplace 仓储改经
    // repos 行取——登记按仓储类拦截的假 repos（vfs 为计数 spy、workplace 绑本库连接），其余转投真 repos。
    const workplaceRepo = new SqliteWorkplaceRepository(conn);
    const realRepos = getInternalRow("repos");
    registerInternalRow("repos", {
        get: (ctor: abstract new (...args: never[]) => unknown, ...rest: never[]) => ctor === SqliteVfsEntryRepository ? (vfs as never) : ctor === SqliteWorkplaceRepository ? (workplaceRepo as never) : realRepos.get(ctor as never, ...rest),
        execute: (fn: never) => Transactional.execute(fn),
    } as typeof realRepos);

    const wt = boundWorkplace(new WorkplaceManager(), `/projects/${projectId}/workplace`);

    return { wt, calls, vfs: baseRepo };
}


novelMasterTestFixture();

describe("worktree materialize", () => {
    it("buildListRows list path never calls scanContents", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/hidden/a.md`, "A");
        await pvfs.write(`${root}/hidden/b.md`, "B");
        await pvfs.write(`${root}/visible/c.md`, "C");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setFileRule({
            path: `${root}/visible/c.md`,
            inclusionMode: "show",
        });

        calls.scanContents = 0;
        calls.findByPath = 0;
        const rows = unwrap(await wt.buildListRows());
        assert.ok(rows.length >= 4);
        assert.equal(calls.scanContents, 0);
        assert.equal(calls.findByPath, 0);
    });

    it("filename fill display never calls findByPath", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/fn/a.md`, "BODY-A");
        await pvfs.write(`${root}/fn/b.md`, "BODY-B");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setDirRule({
            dirPath: `${root}/fn`,
            ruleEnabled: true,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "filename",
        });

        calls.findByPath = 0;
        const block = unwrap(await wt.materializePersistBlock());
        assert.equal(calls.findByPath, 0);
        assert.match(block.workplaceDisplay, /a\.md/);
        assert.match(block.workplaceDisplay, /b\.md/);
        assert.doesNotMatch(block.workplaceDisplay, /BODY-A/);
    });

    it("lazy findByPath only for visible full/header files", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        for (let i = 0; i < 10; i += 1) {
            await pvfs.write(`${root}/batch/f${i}.md`, `body-${i}`);
        }
        await pvfs.write(`${root}/batch/show-a.md`, "FULL-A");
        await pvfs.write(`${root}/batch/show-b.md`, "FULL-B");

        const { wt, calls } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setFileRule({
            path: `${root}/batch/show-a.md`,
            inclusionMode: "show",
        });
        await wt.setFileRule({
            path: `${root}/batch/show-b.md`,
            inclusionMode: "show",
        });
        await wt.setDirRule({
            dirPath: `${root}/batch`,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "hidden",
        });

        calls.findByPath = 0;
        const block = unwrap(await wt.materializePersistBlock());
        assert.equal(
            calls.findByPath,
            2,
            "only show (full) files read content; auto files hidden",
        );
        assert.match(block.workplaceDisplay, /show-a\.md/);
        assert.match(block.workplaceDisplay, /show-b\.md/);
    });

    it("renderFileTree 含加载后缀", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { wt } = createSpyingWorkplaceService(ctx.conn, project.id);
        await wt.setFileRule({
            path: `${root}/a.md`,
            inclusionMode: "show",
        });

        const fileTree = unwrap(await wt.renderFileTree());
        assert.match(fileTree, /a\.md 全部加载/);
    });
});
