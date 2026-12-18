/**
 * vfs-path-interface §5.4：三个新 IPC 处理函数的直测。
 *
 * - VfsPathIpc.resolveRoot：四种 scope 的根合成（VfsRoots 单源）+ 参数不全报参数错误。
 * - VfsPathIpc.pathOp：join / relative / basename / dirname / displayRelative /
 *   hasPrefix 六种操作（含恒等返回空串、`/` 端点、越界、不属于任何业务根 → null）。
 * - VfsPathIpc.resolveChatLink：候选根探测顺序（会话工作区 → 项目工作区 → 全局
 *   工作区，chat-link-route 原顺序断言自 test/chat-link-route.test.ts 迁入）、
 *   目录算未命中、都不命中返回 null。
 *
 * resolveRoot / pathOp 是纯函数直调；resolveChatLink 走真库
 * （setupDesktopDbTestEnv + 直调 handler，仿 workplace-handlers.test.ts）。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AppError, Result } from "@novel-master/core/common";
import { VfsPathIpc } from "../src/main/ipc/handlers/vfs-path.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

describe("VfsPathIpc.resolveRoot（四种 scope）", () => {
    it("sessionWorkplace：projectId + sessionId → 会话工作区根", async () => {
        const result = await VfsPathIpc.resolveRoot({ scope: "sessionWorkplace", projectId: "p1", sessionId: "s1" });
        assert.equal(result.ok, true);
        if (result.ok) {
            assert.equal(result.data.rootPath, "/projects/p1/sessions/s1/workplace");
        }
    });

    it("projectWorkplace / globalWorkplace / skills（global 与 project）", async () => {
        const project = await VfsPathIpc.resolveRoot({ scope: "projectWorkplace", projectId: "p1" });
        assert.ok(project.ok && project.data.rootPath === "/projects/p1/workplace");
        const globalWp = await VfsPathIpc.resolveRoot({ scope: "globalWorkplace" });
        assert.ok(globalWp.ok && globalWp.data.rootPath === "/workplace");
        const globalSkills = await VfsPathIpc.resolveRoot({ scope: "skills", skillDomain: "global" });
        assert.ok(globalSkills.ok && globalSkills.data.rootPath === "/meta/skills");
        const projectSkills = await VfsPathIpc.resolveRoot({ scope: "skills", skillDomain: "project", projectId: "p1" });
        assert.ok(projectSkills.ok && projectSkills.data.rootPath === "/projects/p1/meta/skills");
    });

    it("参数不全 → 参数错误（不猜根）", async () => {
        const missingSession = await VfsPathIpc.resolveRoot({ scope: "sessionWorkplace", projectId: "p1" });
        assert.equal(missingSession.ok, false);
        if (!missingSession.ok) assert.equal(missingSession.error.code, "CLI_INVALID_ARGUMENT");
        const missingProject = await VfsPathIpc.resolveRoot({ scope: "projectWorkplace" });
        assert.equal(missingProject.ok, false);
        const missingSkillProject = await VfsPathIpc.resolveRoot({ scope: "skills", skillDomain: "project" });
        assert.equal(missingSkillProject.ok, false);
        const missingDomain = await VfsPathIpc.resolveRoot({ scope: "skills" });
        assert.equal(missingDomain.ok, false);
        const unknownScope = await VfsPathIpc.resolveRoot({ scope: "nope" as never });
        assert.equal(unknownScope.ok, false);
    });
});

describe("VfsPathIpc.pathOp（六种操作）", () => {
    it("join：根 + 多段、尾斜杠 base、`..` 越界报错", async () => {
        const rootJoin = await VfsPathIpc.pathOp({ op: "join", base: "/", segments: ["notes", "a.md"] });
        assert.ok(rootJoin.ok && rootJoin.data.path === "/notes/a.md");
        const trailing = await VfsPathIpc.pathOp({ op: "join", base: "/notes/", segments: ["sub"] });
        assert.ok(trailing.ok && trailing.data.path === "/notes/sub");
        const escape = await VfsPathIpc.pathOp({ op: "join", base: "/a", segments: [".."] });
        assert.equal(escape.ok, false);
        if (!escape.ok) assert.equal(escape.error.code, "VFS_INVALID_PATH");
    });

    it("relative：相对路径、恒等返回空串（非 Node 的 \" .\"）、不在之下报错", async () => {
        const rel = await VfsPathIpc.pathOp({ op: "relative", path: "/a/设定/人物.md", relativeTo: "/a" });
        assert.ok(rel.ok && rel.data.path === "设定/人物.md");
        const same = await VfsPathIpc.pathOp({ op: "relative", path: "/a", relativeTo: "/a" });
        assert.ok(same.ok && same.data.path === "");
        const outside = await VfsPathIpc.pathOp({ op: "relative", path: "/b", relativeTo: "/a" });
        assert.equal(outside.ok, false);
        if (!outside.ok) assert.equal(outside.error.code, "VFS_INVALID_PATH");
    });

    it("basename / dirname：`/` 端点（basename → `/`，dirname → 自身）", async () => {
        const base = await VfsPathIpc.pathOp({ op: "basename", path: "/a/b.md" });
        assert.ok(base.ok && base.data.path === "b.md");
        const baseRoot = await VfsPathIpc.pathOp({ op: "basename", path: "/" });
        assert.ok(baseRoot.ok && baseRoot.data.path === "/");
        const dir = await VfsPathIpc.pathOp({ op: "dirname", path: "/a/b" });
        assert.ok(dir.ok && dir.data.path === "/a");
        const dirTop = await VfsPathIpc.pathOp({ op: "dirname", path: "/a" });
        assert.ok(dirTop.ok && dirTop.data.path === "/");
        const dirRoot = await VfsPathIpc.pathOp({ op: "dirname", path: "/" });
        assert.ok(dirRoot.ok && dirRoot.data.path === "/");
    });

    it("displayRelative：归属根相对路径；会话/项目元数据与根自身 → null", async () => {
        const sessionFile = await VfsPathIpc.pathOp({ op: "displayRelative", path: "/projects/p1/sessions/s1/workplace/设定/主角.md" });
        assert.ok(sessionFile.ok && sessionFile.data.path === "设定/主角.md");
        const projectFile = await VfsPathIpc.pathOp({ op: "displayRelative", path: "/projects/p1/workplace/ch1.md" });
        assert.ok(projectFile.ok && projectFile.data.path === "ch1.md");
        const globalSkills = await VfsPathIpc.pathOp({ op: "displayRelative", path: "/meta/skills/demo/SKILL.md" });
        assert.ok(globalSkills.ok && globalSkills.data.path === "demo/SKILL.md");
        const sessionMeta = await VfsPathIpc.pathOp({ op: "displayRelative", path: "/projects/p1/sessions/s1/meta/x.md" });
        assert.ok(sessionMeta.ok && sessionMeta.data.path === null);
        const rootSelf = await VfsPathIpc.pathOp({ op: "displayRelative", path: "/projects/p1/workplace" });
        assert.ok(rootSelf.ok && rootSelf.data.path === null);
    });

    it("hasPrefix：之下/相等为真，同前缀兄弟为假", async () => {
        const under = await VfsPathIpc.pathOp({ op: "hasPrefix", path: "/a/b/c", prefix: "/a/b" });
        assert.ok(under.ok && under.data.ok === true);
        const equal = await VfsPathIpc.pathOp({ op: "hasPrefix", path: "/a/b", prefix: "/a/b" });
        assert.ok(equal.ok && equal.data.ok === true);
        const sibling = await VfsPathIpc.pathOp({ op: "hasPrefix", path: "/a/bx", prefix: "/a/b" });
        assert.ok(sibling.ok && sibling.data.ok === false);
    });
});

describe("VfsPathIpc.resolveChatLink（候选根探测）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let sessionWorkplaceRoot: string;
    let projectWorkplaceRoot: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-path-"));

        const project = await Projects.create({ name: "vfs-path-ipc" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;

        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }

        const session = await Sessions.create({ projectId, title: "vfs-path-session" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;
        sessionWorkplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        projectWorkplaceRoot = `/projects/${projectId}/workplace`;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("探测顺序：会话工作区 → 项目工作区 → 全局工作区，命中即止", async () => {
        const writeSession = await Vfs.write({ path: `${sessionWorkplaceRoot}/notes.md`, content: "s" });
        assert.equal(writeSession.ok, true);
        const writeProject = await Vfs.write({ path: `${projectWorkplaceRoot}/notes.md`, content: "p" });
        assert.equal(writeProject.ok, true);

        const hit = await VfsPathIpc.resolveChatLink({ target: "notes.md", projectId, sessionId });
        assert.ok(hit.ok && hit.data != null);
        if (hit.ok && hit.data != null) {
            assert.equal(hit.data.path, `${sessionWorkplaceRoot}/notes.md`);
        }
    });

    it("目录算未命中：会话根同名目录不挡项目根同名文件", async () => {
        const mkdir = await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/folder` });
        assert.equal(mkdir.ok, true);
        const writeProject = await Vfs.write({ path: `${projectWorkplaceRoot}/folder`, content: "f" });
        assert.equal(writeProject.ok, true);

        const hit = await VfsPathIpc.resolveChatLink({ target: "folder", projectId, sessionId });
        assert.ok(hit.ok && hit.data != null);
        if (hit.ok && hit.data != null) {
            assert.equal(hit.data.path, `${projectWorkplaceRoot}/folder`);
        }
    });

    it("全部候选根未命中 → null（界面弹「路径不存在」）", async () => {
        const miss = await VfsPathIpc.resolveChatLink({ target: "不存在.md", projectId, sessionId });
        assert.ok(miss.ok && miss.data === null);
    });

    it("无会话上下文（projectId/sessionId 缺省）只探全局工作区", async () => {
        const writeGlobal = await Vfs.write({ path: "/workplace/g.md", content: "g" });
        assert.equal(writeGlobal.ok, true);
        const hit = await VfsPathIpc.resolveChatLink({ target: "g.md" });
        assert.ok(hit.ok && hit.data != null);
        if (hit.ok && hit.data != null) {
            assert.equal(hit.data.path, "/workplace/g.md");
        }
    });
});

describe("主进程统一文件树入口（会话路径直接调文件树服务，无会话通道）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let sessionWorkplaceRoot: string;
    let rtLoaded = false;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-vfs-channel-"));
        const project = await Projects.create({ name: "vfs-channel" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;
        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }
        const session = await Sessions.create({ projectId, title: "vfs-channel-session" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;
        sessionWorkplaceRoot = `/projects/${projectId}/sessions/${sessionId}/workplace`;
        rtLoaded = true;
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("projects/全库视图下写会话元数据文件统一走 VfsService.save", async () => {
        if (!rtLoaded) return;
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        // 会话通道已砍：会话路径与其它路径一样，handler 直接调文件树服务的 save；
        // 注入 save 失败 → 写入报错，证明没有绕过文件树服务的旧通道分支。
        const file = `/projects/${projectId}/sessions/${sessionId}/meta/notes/a.md`;
        const original = rt.vfs().save;
        let savedPath: string | null = null;
        rt.vfs().save = async (path) => {
            savedPath = path;
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "注入 VfsService.save 失败" }));
        };
        try {
            const result = await Vfs.write({ path: file, content: "x" });
            assert.equal(result.ok, false, "会话元数据文件写入应统一经 VfsService.save（注入失败即报错）");
            assert.equal(savedPath, file);
        } finally {
            rt.vfs().save = original;
        }
        // 注入解除后同一路径可正常写（文件落在树内）。
        const write = await Vfs.write({ path: file, content: "x" });
        assert.equal(write.ok, true);
    });

    it("projects/全库视图下删/改名会话工作区文件统一走文件树服务", async () => {
        if (!rtLoaded) return;
        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const rt = rtR.value;
        const file = `${sessionWorkplaceRoot}/通道.md`;
        const write = await Vfs.write({ path: file, content: "x" });
        assert.equal(write.ok, true);

        // 会话通道已砍：删除直接走文件树服务的 rm，注入失败 → IPC 报错。
        const originalRm = rt.vfs().rm;
        rt.vfs().rm = async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "注入 VfsService.rm 失败" }));
        try {
            const removed = await Vfs.remove({ path: file, recursive: true });
            assert.equal(removed.ok, false, "会话工作区文件删除应统一经 VfsService.rm（注入失败即报错）");
        } finally {
            rt.vfs().rm = originalRm;
        }
        const cleanup = await Vfs.remove({ path: file, recursive: true });
        assert.equal(cleanup.ok, true);

        // 改名同口径：会话工作区目录改名直接走文件树服务的 mv，注入失败 → 报错。
        const mkdir = await Vfs.mkdir({ path: `${sessionWorkplaceRoot}/改名目录` });
        assert.equal(mkdir.ok, true);
        const originalMv = rt.vfs().mv;
        rt.vfs().mv = async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "注入 VfsService.mv 失败" }));
        try {
            const renamed = await Vfs.rename({ oldPath: `${sessionWorkplaceRoot}/改名目录`, newPath: `${sessionWorkplaceRoot}/改名后` });
            assert.equal(renamed.ok, false, "会话工作区目录改名应统一经 VfsService.mv（注入失败即报错）");
        } finally {
            rt.vfs().mv = originalMv;
        }
        const renamed = await Vfs.rename({ oldPath: `${sessionWorkplaceRoot}/改名目录`, newPath: `${sessionWorkplaceRoot}/改名后` });
        assert.equal(renamed.ok, true);
    });
});

