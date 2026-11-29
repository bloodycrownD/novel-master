/**
 * desktop 项目删除 IPC 走软删除（T-C4）：删除后 list 不再含该项目；
 * 有会话正在生成时返回 PROJECT_BUSY 并按 messageKey 出文案；
 * 打开 runtime 时触发一次已删项目的后台清理。
 *
 * @module test/project-soft-delete
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { setupDesktopDbTestEnv, teardownDesktopDbTestEnv } from "./desktop-db-test-env.js";

describe("desktop 项目删除 IPC（T-C4）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-project-delete-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    async function createProject(name: string): Promise<{ id: string; name: string }> {
        const created = await Projects.create({ name });
        assert.equal(created.ok, true, `前置：新建 ${name} 应成功`);
        if (created.ok) return created.data;
        throw new Error("unreachable");
    }

    async function listedIds(): Promise<string[]> {
        const listed = await Projects.list();
        assert.equal(listed.ok, true);
        return listed.ok ? listed.data.map((p) => p.id) : [];
    }

    it("删除现有项目后 list 里不再有它，数据行等后台清理", async () => {
        const project = await createProject(`soft-${Date.now()}`);
        const deleted = await Projects.delete({ id: project.id });
        assert.equal(deleted.ok, true);
        assert.equal((await listedIds()).includes(project.id), false, "标记后立刻从列表消失");

        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const rows = await built.value.conn.query<{ id: string }>("SELECT id FROM chat_project WHERE id = ?", [project.id]);
        assert.equal(rows.length, 1, "删除只是标记，项目行要等 purgeDeleted 才删");
    });

    it("有会话正在生成时删除返回 PROJECT_BUSY，文案来自码表，项目仍在列表里", async () => {
        const project = await createProject(`busy-${Date.now()}`);
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        await built.value.conn.execute(
            "INSERT INTO session_run_state (session_id, project_id, run_id, status, started_at_ms, text_chars, thinking_chars, partial_text, partial_thinking, pending_children_json, updated_at_ms) VALUES (?, ?, 'run-1', 'running', 1, 0, 0, NULL, NULL, NULL, 1)",
            [`s-${project.id}`, project.id],
        );

        const deleted = await Projects.delete({ id: project.id });

        assert.equal(deleted.ok, false);
        if (deleted.ok) return;
        assert.equal(deleted.error.code, "PROJECT_BUSY");
        assert.match(deleted.error.message, /删除失败，会话正在生成中|Delete failed: a session is still generating/);
        assert.equal((await listedIds()).includes(project.id), true, "忙碌时界面状态不变");

        // 任务结束后同一项目可删：上一条失败没有留下半写状态。
        await built.value.conn.execute("UPDATE session_run_state SET status = 'settled' WHERE project_id = ?", [project.id]);
        assert.equal((await Projects.delete({ id: project.id })).ok, true);
        assert.equal((await listedIds()).includes(project.id), false);
    });

    it("重新打开 runtime 时触发一次后台清理：已标记的项目行被删掉", async () => {
        const project = await createProject(`purge-${Date.now()}`);
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) throw built.error;
        const marked = await built.value.projects.delete([project.id]);
        if (!marked.ok) throw marked.error;

        const reopened = await DesktopRuntimeSingleton.rebootstrap();
        if (!reopened.ok) throw reopened.error;
        const deadline = Date.now() + 10_000;
        for (;;) {
            const rows = await reopened.value.conn.query<{ id: string }>("SELECT id FROM chat_project WHERE id = ?", [project.id]);
            if (rows.length === 0) break;
            assert.ok(Date.now() < deadline, "重开连接后 purgeDeleted 应在合理时间内删掉项目行");
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    });
});
