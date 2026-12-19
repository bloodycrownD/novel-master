import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  z  } from "zod";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { CoreContainer } from "../../src/api/registry/core-container.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { VfsService } from "../../src/api/service/vfs/port/vfs.port.js";

novelMasterTestFixture();

function makeToolContext(
    vfs: VfsService,
    projectId: string,
    sessionId: string,
): BuiltinToolContext {
    return {
        vfs: vfs as unknown as BuiltinToolContext["vfs"],
        projectId,
        sessionId,
    };
}

describe("ToolRunner.runParallel", () => {
    it("R6: parallel writes to three paths yield one checkpoint tree with three entries", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "write three" }],
        }));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const outcomes = await runner.runParallel([
                { name: "write", input: { path: `${wp}/a.md`, content: "A" } },
                { name: "write", input: { path: `${wp}/b.md`, content: "B" } },
                { name: "write", input: { path: `${wp}/c.md`, content: "C" } },
            ],
            ctxForTools,
        );
        assert.equal(outcomes.length, 3);
        assert.ok(outcomes.every((o) => o.ok));

        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));

        const repo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        const tree = unwrap(await repo.loadRecordTree(session.id, assistant.id));
        assert.ok(tree);
        assert.equal(tree.size, 3);
        assert.equal(tree.has("a.md"), true);
        assert.equal(tree.has("b.md"), true);
        assert.equal(tree.has("c.md"), true);
    });

    it("R7: parallel same-path writes last-write-wins in checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const assistant = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "race" }],
        }));

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const originalWrite = vfs.write.bind(vfs);
        let writeCount = 0;
        (vfs as { write: (path: string, content: string) => Promise<Result<void, AppError>> }).write = async (path, content) => {
            writeCount += 1;
            if (writeCount === 1) {
                await delay(30);
            }
            return originalWrite(path, content);
        };

        await runner.runParallel([
                { name: "write", input: { path: `${wp}/race.md`, content: "first" } },
                { name: "write", input: { path: `${wp}/race.md`, content: "second" } },
            ],
            ctxForTools,
        );

        const live = unwrap(await vfs.read(`${wp}/race.md`));
        assert.equal(live.content, "second");

        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const repo = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        const tree = unwrap(await repo.loadRecordTree(session.id, assistant.id));
        assert.ok(tree);
        // 检查点记的是该路径当前 head 版本号（每次写入 / 编辑记一版已退役，不能再拿 vfs.read 的 version 字段比）。
        const stat = unwrap(await CoreContainer.get("vfsVersionManager").stat(`${wp}/race.md`));
        assert.equal(tree.get("race.md"), stat.current.version);
        assert.equal(unwrap(await CoreContainer.get("vfsVersionManager").readVersion(`${wp}/race.md`, tree.get("race.md")!)).content, "second");
    });

    it("runs read-only tools in parallel without error", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${wp}/x.md`, "x");
        await vfs.write(`${wp}/y.md`, "y");

        mountToolRegistry();
        BuiltinTools.ensure();
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const outcomes = await runner.runParallel([
                { name: "read", input: { path: `${wp}/x.md` } },
                { name: "read", input: { path: `${wp}/y.md` } },
                { name: "fs", input: { action: "ls", path: wp } },
            ],
            ctxForTools,
            { concurrency: 2 },
        );
        assert.equal(outcomes.length, 3);
        assert.ok(outcomes.every((o) => o.ok));

        // 只读工具不产生检查点锚点（紧凑记录形态下锚点即全部状态）。
        const checkpoints = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        assert.equal(
            unwrap(await checkpoints.hasCheckpoint(session.id, "no-such-message")),
            false,
        );
        const anchors = await ctx.conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?",
            [session.id],
        );
        assert.equal(Number(anchors[0]!.n), 0);
    });

    it("respects concurrency limit", async () => {
        const registry = mountToolRegistry();
        let inFlight = 0;
        let maxInFlight = 0;
        registry.register({
            name: "test.slow",
            description: () => "slow",
            inputSchema: z.object({ id: z.number() }),
            async run() {
                inFlight += 1;
                maxInFlight = Math.max(maxInFlight, inFlight);
                await new Promise((r) => setTimeout(r, 20));
                inFlight -= 1;
                return Result.ok({ ok: true });
            },
        });

        const runner = new ToolRunner();
        await runner.runParallel(Array.from({ length: 6 }, (_, i) => ({
                name: "test.slow",
                input: { id: i },
            })),
            {},
            { concurrency: 2 },
        );
        assert.equal(maxInFlight, 2);
    });
});
