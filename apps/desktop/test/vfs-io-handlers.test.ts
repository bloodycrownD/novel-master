/**
 * T-D2 / T-D3：桌面端 zip 导入导出、角色卡导入、批量导入、单文件另存、
 * 拖拽导出 staging 五条链路改经 runtime `vfsIo()` 后对外行为不变。
 *
 * - T-D2：zip 导入导出与角色卡导入经 VfsIoPort 行为不变；角色卡导入失败
 *   （损坏字节）时 IPC 返回错误而不是 imported（旧账修复）。
 * - T-D3：批量导入（needs_confirm 逐条目 conflicts、skippedBinary、report.failed
 *   形状）、单文件另存、staging 三条链路返回的 DTO 与改前一致。
 *
 * 统一路径模型：targetDir 一律树内绝对路径（项目 workplace 前缀）；writer 分支
 * 判据 = 路径前缀命中会话子树 + flag（变更点 37）。
 *
 * dialog 走 electron-stub 同一引用改写（参照 vfs-zip-export-name.test.ts）；
 * 真库直调 handler，模式同 vfs-delete-handler.test.ts。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { app, dialog } from "electron";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
// VfsZipBuild / VfsZipParse 经 shim 直连 dist 深文件（zip 合法性由 VfsZipParse.parse 判定）。
import { VfsZipBuild, VfsZipParse, userVfsUnifiedToolTurnFlag } from "./core-shim.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const originalShowSaveDialog = dialog.showSaveDialog;
const originalShowOpenDialog = dialog.showOpenDialog;

function mockSaveDialogTo(filePath: string): void {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog;
}

function mockOpenDialogFrom(filePath: string): void {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [filePath] })) as typeof dialog.showOpenDialog;
}

describe("T-D2/T-D3 VFS IO 链路经 vfsIo() 行为不变", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let projectRoot: string;
    let sessionWorkplaceRoot: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-io-handlers-"));

        const project = await Projects.create({ name: "vfs-io-handlers" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        // 新 core 下 session 创建要求 workspace 已配置 agent。
        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }

        const session = await Sessions.create({ projectId, title: "vfs-io-handlers-session" });
        assert.equal(session.ok, true);
        if (!session.ok) {
            return;
        }
        sessionId = session.data.id;
        projectRoot = `/projects/${projectId}/workplace`;
        sessionWorkplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
    });

    after(async () => {
        dialog.showSaveDialog = originalShowSaveDialog;
        dialog.showOpenDialog = originalShowOpenDialog;
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("T-D2：zip 导入（目标无已有文件直接写入；已有文件时覆盖确认框取消不写、继续则整棵替换）", async () => {
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const zipBytes = VfsZipBuild.build(new Map([["包内文件.txt", "zip 内容"]]), ["包内目录/"]);
        const target = `${projectRoot}/zip目标`;

        const imported = await Vfs.importZipBytes({ bytes: zipBytes, directoryPath: target });
        assert.equal(imported.ok, true);
        const read = await rt.vfs().read(`${target}/包内文件.txt`);
        assert.ok(read.ok, "导入后文件应落库");
        assert.equal(read.value.content, "zip 内容");

        // 目标目录已有文件：核心报 needs-confirm，主进程弹覆盖确认框；点「取消」不导入。
        const overwriteTarget = `${projectRoot}/zip覆盖目标`;
        const seeded = await Vfs.importZipBytes({ bytes: zipBytes, directoryPath: overwriteTarget });
        assert.equal(seeded.ok, true);
        const nextZipBytes = VfsZipBuild.build(new Map([["新文件.txt", "新内容"]]), []);
        let shown = 0;
        dialog.showMessageBox = async () => {
            shown += 1;
            return { response: 1, checkboxChecked: false };
        };
        const cancelled = await Vfs.importZipBytes({ bytes: nextZipBytes, directoryPath: overwriteTarget });
        assert.equal(cancelled.ok, true);
        assert.equal(shown, 1, "目标已有文件时应弹覆盖确认框");
        const kept = await rt.vfs().read(`${overwriteTarget}/包内文件.txt`);
        assert.ok(kept.ok, "覆盖确认框点取消后原文件保持");
        assert.equal(kept.value.content, "zip 内容");
        const listed = await rt.vfs().ls(overwriteTarget);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${overwriteTarget}/新文件.txt`), "点取消后新条目零写库");

        // 点「继续导入」：整棵替换，旧文件让位给新内容。
        dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
        const confirmed = await Vfs.importZipBytes({ bytes: nextZipBytes, directoryPath: overwriteTarget });
        assert.equal(confirmed.ok, true);
        const replaced = await rt.vfs().ls(overwriteTarget);
        if (!replaced.ok) throw replaced.error;
        assert.deepEqual(replaced.value.map((e) => e.path), [`${overwriteTarget}/新文件.txt`]);
        const fresh = await rt.vfs().read(`${overwriteTarget}/新文件.txt`);
        assert.ok(fresh.ok);
        assert.equal(fresh.value.content, "新内容");
    });

    it("T-D2：zip 导出经统一服务行为不变（保存框字节与库内容一致）", async () => {
        const exportTarget = join(tempDir, "导出.zip");
        mockSaveDialogTo(exportTarget);
        const exported = await Vfs.exportZip({ directoryPath: `${projectRoot}/zip目标`, fileName: "覆盖名.zip" });
        assert.equal(exported.ok, true);
        assert.equal(exported.data, "saved");

        const bytes = new Uint8Array(await readFile(exportTarget));
        const parsed = VfsZipParse.parse(bytes);
        assert.ok(parsed.ok, "导出字节应为合法 zip");
        const fileEntry = [...parsed.value.entries()].find(([name]) => name.includes("包内文件.txt"));
        assert.ok(fileEntry != null, "导出 zip 应含导入时的文件条目");
        assert.equal(new TextDecoder().decode(fileEntry[1]), "zip 内容");
    });

    it("T-D2：角色卡导入失败（损坏字节）时 IPC 返回错误而不是 imported", async () => {
        const brokenCard = join(tempDir, "坏卡.png");
        const magic = new Uint8Array(PNG_MAGIC);
        const garbage = new TextEncoder().encode("definitely-not-a-character-card");
        const broken = new Uint8Array(magic.length + garbage.length);
        broken.set(magic);
        broken.set(garbage, magic.length);
        await writeFile(brokenCard, broken);

        mockOpenDialogFrom(brokenCard);
        const result = await Vfs.characterCardImport({ directoryPath: `${projectRoot}/坏卡目标` });
        assert.equal(result.ok, false, "损坏角色卡必须返回错误，不得谎报 imported");
        if (result.ok) return;
        assert.match(result.error.code, /^VFS_CHARACTER_CARD_/);
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const listed = await rtR.value.vfs().ls(projectRoot);
        if (!listed.ok) throw listed.error;
        assert.ok(!listed.value.some((e) => e.path === `${projectRoot}/坏卡目标`), "失败导入零写库");
    });

    it("T-D2：角色卡导入成功（JSON 卡）→ imported 且文件落库", async () => {
        const goodCard = join(tempDir, "好卡.json");
        await writeFile(goodCard, JSON.stringify({ spec: "chara_card_v2", data: { description: "卡片描述", first_mes: "开场白" } }), "utf8");
        mockOpenDialogFrom(goodCard);

        const result = await Vfs.characterCardImport({ directoryPath: `${projectRoot}/卡目标` });
        assert.equal(result.ok, true);
        assert.equal(result.data, "imported");

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const cardRead = await rtR.value.vfs().read(`${projectRoot}/卡目标/角色描述.md`);
        assert.ok(cardRead.ok, "角色卡应按 md 树落库");
        assert.equal(cardRead.value.content, "卡片描述");
    });

    it("T-D3：批量导入未确认 → needs_confirm 的逐条目 conflicts 与 skippedBinary", async () => {
        const hostDir = join(tempDir, "宿主目录");
        await mkdir(hostDir, { recursive: true });
        await writeFile(join(hostDir, "已有.md"), "宿主新版", "utf8");
        await writeFile(join(hostDir, "新文件.txt"), "新内容", "utf8");
        await writeFile(join(hostDir, "二进制.bin"), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
        // 冲突按落地逻辑路径精确匹配：宿主目录名是相对结构根，冲突落在 {projectRoot}/批目标/宿主目录/已有.md。
        const seeded = await Vfs.write({ path: `${projectRoot}/批目标/宿主目录/已有.md`, content: "库内旧版" });
        assert.equal(seeded.ok, true);

        const planned = await Vfs.batchIngestFromPaths({ targetDir: `${projectRoot}/批目标`, hostPaths: [hostDir], overwriteConfirmed: false });
        assert.equal(planned.ok, true);
        if (planned.data.status !== "needs_confirm") throw new Error(`期望 needs_confirm，实际 ${planned.data.status}`);
        assert.deepEqual(planned.data.conflicts, [{ logicalPath: `/projects/${projectId}/workplace/批目标/宿主目录/已有.md`, reason: "exists" }]);
        // needs-confirm 段只带冲突清单；跳过的二进制等确认执行后的 applied 段才透出。
        assert.deepEqual(planned.data.skippedBinary, []);

        // 未确认不写入
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const untouched = await rtR.value.vfs().read(`${projectRoot}/批目标/宿主目录/已有.md`);
        assert.ok(untouched.ok);
        assert.equal(untouched.value.content, "库内旧版");
    });

    it("T-D3：批量导入确认后 applied，report 形状不变且覆盖写入", async () => {
        const hostDir = join(tempDir, "宿主目录");
        const applied = await Vfs.batchIngestFromPaths({ targetDir: `${projectRoot}/批目标`, hostPaths: [hostDir], overwriteConfirmed: true });
        assert.equal(applied.ok, true);
        if (applied.data.status !== "applied") throw new Error(`期望 applied，实际 ${applied.data.status}`);
        assert.deepEqual(applied.data.report.failed, []);
        assert.ok(applied.data.report.written.includes(`${projectRoot}/批目标/宿主目录/已有.md`), "冲突项确认后覆盖写入");
        assert.ok(applied.data.report.written.includes(`${projectRoot}/批目标/宿主目录/新文件.txt`));
        assert.deepEqual(applied.data.skippedBinary, ["宿主目录/二进制.bin"]);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const overwritten = await rtR.value.vfs().read(`${projectRoot}/批目标/宿主目录/已有.md`);
        assert.ok(overwritten.ok);
        assert.equal(overwritten.value.content, "宿主新版");
    });

    it("T-D3：批量导入会话子树走 writer 通道经 vfsIo() 后 applied", async () => {
        assert.equal(userVfsUnifiedToolTurnFlag.isEnabled(), true, "本用例锁定 writer 分支（flag 关闭时断言先行失败）");
        const hostDir = join(tempDir, "会话宿主");
        await mkdir(hostDir, { recursive: true });
        await writeFile(join(hostDir, "会话文件.txt"), "会话域内容", "utf8");

        const applied = await Vfs.batchIngestFromPaths({ targetDir: `${sessionWorkplaceRoot}/会话批`, hostPaths: [hostDir], overwriteConfirmed: true });
        assert.equal(applied.ok, true);
        if (applied.data.status !== "applied") throw new Error(`期望 applied，实际 ${applied.data.status}`);
        assert.deepEqual(applied.data.report.failed, []);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const read = await rtR.value.vfs().read(`${sessionWorkplaceRoot}/会话批/会话宿主/会话文件.txt`);
        assert.ok(read.ok, "writer 通道写入的文件应可读");
        assert.equal(read.value.content, "会话域内容");
    });

    it("T-D3：单文件另存经 vfsIo() 后 DTO 与写盘内容不变", async () => {
        const seeded = await Vfs.write({ path: `${projectRoot}/另存源.md`, content: "另存内容" });
        assert.equal(seeded.ok, true);
        const exportTarget = join(tempDir, "另存.md");
        mockSaveDialogTo(exportTarget);

        const saved = await Vfs.fileExport({ logicalPath: `${projectRoot}/另存源.md` });
        assert.equal(saved.ok, true);
        assert.equal(saved.data, "saved");
        assert.equal(await readFile(exportTarget, "utf8"), "另存内容");
    });

    it("T-D3：拖拽导出 staging 经 vfsIo() 后 DTO 与物化内容一致", async () => {
        const made = await Vfs.mkdir({ path: `${projectRoot}/拖拽目录` });
        assert.equal(made.ok, true);
        const seeded = await Vfs.write({ path: `${projectRoot}/拖拽目录/拖拽文件.md`, content: "拖拽内容" });
        assert.equal(seeded.ok, true);

        const staged = await Vfs.batchExportStage({ logicalPaths: [`${projectRoot}/拖拽目录`] });
        assert.equal(staged.ok, true);
        const stagingRoot = staged.data.stagingRoot;
        assert.ok(stagingRoot.startsWith(join(app.getPath("userData"), "vfs-batch-export")));
        assert.equal(staged.data.filePaths.length, 1);
        assert.equal("skipped" in staged.data, false, "无相对路径碰撞时 DTO 不含 skipped 字段");

        const topPath = staged.data.filePaths[0]!;
        const topStat = await stat(topPath);
        // 导出条目的相对路径以「选中路径的父目录」为基准：单选目录导出的顶层是所选目录本身，
        // 子文件带目录名物化在它之下（核心导出管理器口径）。
        assert.ok(topStat.isDirectory(), "单选目录导出顶层为所选目录本身");
        assert.equal(await readFile(join(topPath, "拖拽文件.md"), "utf8"), "拖拽内容");

        // 清 staging 同时清 TTL timer（参照 vfs-batch-staging.test.ts 模式）
        const cleared = await Vfs.batchClearStaging({ stagingRoot });
        assert.equal(cleared.ok, true);
    });

    it("T-D3：staging 空路径列表保持 INFRA_VALIDATION_FAILED 错误面", async () => {
        const staged = await Vfs.batchExportStage({ logicalPaths: [] });
        assert.equal(staged.ok, false, "空列表保持改前校验错误");
        if (staged.ok) return;
        assert.equal(staged.error.code, "INFRA_VALIDATION_FAILED");
    });
});
