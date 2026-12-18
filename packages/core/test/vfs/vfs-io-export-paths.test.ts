import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  unzipSync  } from "fflate";
import { DefaultVfsIoService } from "../../src/api/service/vfs/impl/vfs-io.service.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function dec(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

/** 统一路径模型：io 服务单参请求，targetDir 是全树绝对路径且必须落在六合法根内（§3.6）。 */
async function projectIo(): Promise<{project: { readonly id: string }; projectRoot: string; io: DefaultVfsIoService}> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const projectRoot = `/projects/${project.id}/workplace`;
    const io = new DefaultVfsIoService();
    return {project, projectRoot, io};
}

/** 多路径 ZIP 导出（mobile 多选导出的 core 入口）；单路径导出也是同一个入口，基准目录取选中路径自己。 */
describe("VfsIoService.exportZip（一组路径 ZIP 导出）", () => {
    it("多个文件：各选中文件按去掉当前目录前缀的相对名进包", async () => {
        const {project, projectRoot, io} = await projectIo();
        const vfs = getNovelMasterTestContext().projectVfs(project.id);
        await vfs.write(`${projectRoot}/a.md`, "内容-a");
        await vfs.write(`${projectRoot}/b.md`, "内容-b");

        const zipped = unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/a.md`, `${projectRoot}/b.md`]}));
        const entries = unzipSync(zipped);
        assert.deepEqual([...Object.keys(entries)].sort(), ["a.md", "b.md"]);
        assert.equal(dec(entries["a.md"]!), "内容-a");
        assert.equal(dec(entries["b.md"]!), "内容-b");
    });

    it("含目录：目录子树进包且相对名带目录名前缀，子树目录保留标记条目", async () => {
        const {project, projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(project.id);
        await vfs.write(`${projectRoot}/设定/x.md`, "x-内容");
        await vfs.write(`${projectRoot}/设定/sub/y.md`, "y-内容");

        const zipped = unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/设定`]}));
        const entries = unzipSync(zipped);
        assert.deepEqual([...Object.keys(entries)].sort(), ["设定/", "设定/sub/", "设定/sub/y.md", "设定/x.md"]);
        assert.equal(dec(entries["设定/x.md"]!), "x-内容");
        assert.equal(dec(entries["设定/sub/y.md"]!), "y-内容");
        assert.equal(entries["设定/"]!.length, 0);
        assert.equal(entries["设定/sub/"]!.length, 0);
    });

    it("嵌套选中去重：目录与其子文件同时选中，文件只打包一次", async () => {
        const {project, projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(project.id);
        await vfs.write(`${projectRoot}/设定/x.md`, "x-内容");
        await vfs.write(`${projectRoot}/设定/y.md`, "y-内容");

        const zipped = unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/设定`, `${projectRoot}/设定/x.md`]}));
        const entries = unzipSync(zipped);
        const fileNames = Object.keys(entries).filter((name) => !name.endsWith("/"));
        assert.deepEqual(fileNames.sort(), ["设定/x.md", "设定/y.md"]);
        assert.equal(dec(entries["设定/x.md"]!), "x-内容");
        assert.equal(dec(entries["设定/y.md"]!), "y-内容");

        // 反序同理：先选子文件再选目录，也不重复。
        const reversed = unzipSync(unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/设定/x.md`, `${projectRoot}/设定`]})));
        assert.deepEqual([...Object.keys(reversed)].sort(), [...Object.keys(entries)].sort());
    });

    it("选中的空目录保留目录标记条目", async () => {
        const {project, projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(project.id);
        await vfs.write(`${projectRoot}/keep.md`, "keep");
        unwrap(await vfs.mkdir(`${projectRoot}/空目录`));

        const zipped = unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/空目录`]}));
        const entries = unzipSync(zipped);
        assert.deepEqual([...Object.keys(entries)], ["空目录/"]);
        assert.equal(entries["空目录/"]!.length, 0);
    });

    it("不同子目录下的同名文件靠相对路径自然区分", async () => {
        const {project, projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(project.id);
        await vfs.write(`${projectRoot}/卷A/第一章.md`, "A 版第一章");
        await vfs.write(`${projectRoot}/卷B/第一章.md`, "B 版第一章");

        const zipped = unwrap(await io.exportZip({baseDirectory: projectRoot, paths: [`${projectRoot}/卷A`, `${projectRoot}/卷B`]}));
        const entries = unzipSync(zipped);
        assert.equal(dec(entries["卷A/第一章.md"]!), "A 版第一章");
        assert.equal(dec(entries["卷B/第一章.md"]!), "B 版第一章");
    });

    it("单路径导出回归：基准目录取自己时产物是相对它的裸名 + 目录标记，且单选同一棵子树时逐字节一致", async () => {
        const {project, projectRoot, io} = await projectIo();
        const ctx = getNovelMasterTestContext();
        const vfs = ctx.projectVfs(project.id);
        await vfs.write(`${projectRoot}/a/x.md`, "中文内容-x");
        await vfs.write(`${projectRoot}/a/sub/y.md`, "y-内容");

        const legacyEntries = unzipSync(unwrap(await io.exportZip({baseDirectory: `${projectRoot}/a`, paths: [`${projectRoot}/a`]})));
        assert.deepEqual([...Object.keys(legacyEntries)].sort(), ["sub/", "sub/y.md", "x.md"]);
        assert.equal(dec(legacyEntries["x.md"]!), "中文内容-x");
        assert.equal(dec(legacyEntries["sub/y.md"]!), "y-内容");
        assert.equal(legacyEntries["sub/"]!.length, 0);

        // 同一棵子树导出两次逐字节一致（相对名规则确定）。
        const viaPaths = unwrap(await io.exportZip({baseDirectory: `${projectRoot}/a`, paths: [`${projectRoot}/a`]}));
        assert.ok(Buffer.from(viaPaths).equals(Buffer.from(unwrap(await io.exportZip({baseDirectory: `${projectRoot}/a`, paths: [`${projectRoot}/a`]})))));

        // 导出基准目录是文件 → 仍拒 VFS_ZIP_INVALID_PATH。
        await rejectsErr(() => io.exportZip({baseDirectory: `${projectRoot}/a/x.md`, paths: [`${projectRoot}/a/x.md`]}), (e: unknown) => {
            assert.ok(AppErrorOps.is(e, "VFS_ZIP_INVALID_PATH"));
        });
    });
});
