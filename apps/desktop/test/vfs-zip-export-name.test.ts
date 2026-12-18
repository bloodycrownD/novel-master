/**
 * VFS ZIP 导出保存框默认名（T-E4）：真库直调 handleVfsZipExport，
 * 断言 VfsZipRequest.fileName 透传到 showSaveDialog defaultPath，
 * 且无覆盖时的命名规则与 mobile exportVfsZip 对齐：
 * fileName 覆盖 > 子目录末段 > 项目根目录项目名 > workspace.zip。
 *
 * 统一路径模型：directoryPath 一律绝对路径（project-meta 技能目录
 * `/projects/{pid}/meta/skills/{name}`）；项目名从 `/projects/{pid}` 路径段解析。
 *
 * dialog 走 electron-stub 同一引用改写；取消路径不触盘。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { dialog } from "electron";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

function lastDialogOptions(): { defaultPath: string } {
    if (savedDialogs.length === 0) {
        throw new Error("showSaveDialog 未被调用");
    }
    const args = savedDialogs[savedDialogs.length - 1]!;
    return args[0] as { defaultPath: string };
}

const savedDialogs: unknown[][] = [];
const originalShowSaveDialog = dialog.showSaveDialog;

describe("handleVfsZipExport 保存框默认名", () => {
    let tempDir: string;
    let projectId: string;
    const projectName = "导出命名项目";

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-zip-name-"));
        dialog.showSaveDialog = (async (...args: unknown[]) => {
            savedDialogs.push(args);
            return { canceled: true, filePath: "" };
        }) as typeof dialog.showSaveDialog;

        const project = await Projects.create({ name: projectName });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;
    });

    after(async () => {
        dialog.showSaveDialog = originalShowSaveDialog;
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("fileName 覆盖透传到 dialog defaultPath", async () => {
        const res = await Vfs.exportZip({
            directoryPath: `/projects/${projectId}/meta`,
            fileName: "技能包.zip",
        });
        assert.equal(res.ok, true);
        assert.equal(res.data, "cancelled");
        assert.equal(lastDialogOptions().defaultPath, "技能包.zip");
    });

    it("项目根目录无覆盖用项目名（路径段解析 pid → 项目名）", async () => {
        const res = await Vfs.exportZip({
            directoryPath: `/projects/${projectId}`,
        });
        assert.equal(res.ok, true);
        assert.equal(lastDialogOptions().defaultPath, `${projectName}.zip`);
    });

    it("精确等于项目根才用项目名：项目工作区（项目根之下）取末段 workplace.zip", async () => {
        // vfs-path-interface §5.4：反推下沉 VfsRoots.projectIdOfPath 后保持
        // 「directoryPath === projectRoot」精确判定，项目根之下的子树不走项目名。
        const res = await Vfs.exportZip({
            directoryPath: `/projects/${projectId}/workplace`,
        });
        assert.equal(res.ok, true);
        assert.equal(lastDialogOptions().defaultPath, "workplace.zip");
    });

    it("精确等于项目根才用项目名：项目元数据根取末段 meta.zip", async () => {
        const res = await Vfs.exportZip({
            directoryPath: `/projects/${projectId}/meta`,
        });
        assert.equal(res.ok, true);
        assert.equal(lastDialogOptions().defaultPath, "meta.zip");
    });

    it("子目录取末段（与 mobile 同规则）", async () => {
        // 导出管理器对不存在的路径报 VFS_NOT_FOUND、mkdir 不递归建父目录：先逐级建出子目录。
        const madeParent = await Vfs.mkdir({ path: `/projects/${projectId}/meta/skills` });
        assert.equal(madeParent.ok, true);
        const made = await Vfs.mkdir({ path: `/projects/${projectId}/meta/skills/写作` });
        assert.equal(made.ok, true);
        const res = await Vfs.exportZip({
            directoryPath: `/projects/${projectId}/meta/skills/写作`,
        });
        assert.equal(res.ok, true);
        assert.equal(lastDialogOptions().defaultPath, "写作.zip");
    });

    it("全库根（/）无可读末段回退 workspace.zip", async () => {
        const res = await Vfs.exportZip({ directoryPath: "/" });
        assert.equal(res.ok, true);
        assert.equal(lastDialogOptions().defaultPath, "workspace.zip");
    });
});
