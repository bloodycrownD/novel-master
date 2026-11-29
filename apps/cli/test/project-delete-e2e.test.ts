import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { open, type TdbcConnection } from "@novel-master/core";
import { runNm } from "./helpers.js";

/**
 * CLI 项目删除走软删除（T-C4，mobile-refactor-sidebar Step 11）：
 * 删除后 list 不再含该项目；有会话正在生成时以 PROJECT_BUSY 文案失败；
 * 打开库时触发一次已删项目的后台清理。
 *
 * @module test/project-delete-e2e
 */

function listedIds(list: { status: number | null; stdout: string; stderr: string }): string[] {
  assert.equal(list.status, 0, list.stderr);
  return list.stdout
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t")[0]!);
}

async function withOpenDb<T>(dbPath: string, fn: (conn: TdbcConnection) => Promise<T>): Promise<T> {
  const conn = await open(`tdbc:sqlite:file:${dbPath}`, { driver: "better-sqlite3" });
  try {
    return await fn(conn);
  } finally {
    await conn.close();
  }
}

describe("CLI project delete e2e（T-C4）", () => {
  it("删除现有项目后 list 里不再有它", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nm-proj-del-"));
    const dbPath = join(dir, "novel.db");
    try {
      const created = runNm(["project", "create", "--name", "A", "--db", dbPath]);
      assert.equal(created.status, 0, created.stderr);
      const projectId = created.stdout.trim();
      assert.ok(listedIds(runNm(["project", "list", "--db", dbPath])).includes(projectId), "前置：新建后 list 里有它");

      const deleted = runNm(["project", "delete", "--project", projectId, "--db", dbPath]);
      assert.equal(deleted.status, 0, deleted.stderr);

      assert.equal(listedIds(runNm(["project", "list", "--db", dbPath])).includes(projectId), false, "删除后 list 里不再有它");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("有会话正在生成时删除以 PROJECT_BUSY 文案失败，项目仍在 list 里", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nm-proj-busy-"));
    const dbPath = join(dir, "novel.db");
    try {
      const created = runNm(["project", "create", "--name", "B", "--db", dbPath]);
      assert.equal(created.status, 0, created.stderr);
      const projectId = created.stdout.trim();
      await withOpenDb(dbPath, (conn) =>
        conn.execute(
          "INSERT INTO session_run_state (session_id, project_id, run_id, status, started_at_ms, text_chars, thinking_chars, partial_text, partial_thinking, pending_children_json, updated_at_ms) VALUES (?, ?, 'run-1', 'running', 1, 0, 0, NULL, NULL, NULL, 1)",
          [`s-${projectId}`, projectId],
        ),
      );

      const rejected = runNm(["project", "delete", "--project", projectId, "--db", dbPath]);

      assert.notEqual(rejected.status, 0, "忙碌时删除必须失败");
      assert.match(rejected.stderr, /删除失败，会话正在生成中|Delete failed: a session is still generating/);
      assert.doesNotMatch(rejected.stderr, /project has a session still generating/);
      assert.ok(listedIds(runNm(["project", "list", "--db", dbPath])).includes(projectId), "忙碌时项目不变");

      await withOpenDb(dbPath, (conn) => conn.execute("UPDATE session_run_state SET status = 'settled' WHERE project_id = ?", [projectId]));
      const deleted = runNm(["project", "delete", "--project", projectId, "--db", dbPath]);
      assert.equal(deleted.status, 0, deleted.stderr);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("打开库时触发一次后台清理：已标记的项目行在命令结束后被删掉", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nm-proj-purge-"));
    const dbPath = join(dir, "novel.db");
    try {
      const created = runNm(["project", "create", "--name", "C", "--db", dbPath]);
      assert.equal(created.status, 0, created.stderr);
      const projectId = created.stdout.trim();
      // 只标记不清理：模拟上一次运行在清理前被杀。
      await withOpenDb(dbPath, (conn) => conn.execute("UPDATE chat_project SET deleted_at_ms = 1 WHERE id = ?", [projectId]));

      const listed = runNm(["project", "list", "--db", dbPath]);
      assert.equal(listedIds(listed).includes(projectId), false, "已标记的项目不出现在列表里");

      const remaining = await withOpenDb(dbPath, async (conn) => {
        const rows = await conn.query<{ n: number }>("SELECT COUNT(*) AS n FROM chat_project WHERE id = ?", [projectId]);
        return Number(rows[0]!.n);
      });
      assert.equal(remaining, 0, "命令结束时后台清理已把项目行删掉");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
