import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  z  } from "zod";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

function makeToolContext(
    vfs: BuiltinToolContext["vfs"],
    projectId: string,
    sessionId: string,
): BuiltinToolContext {
    return {
        vfs,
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

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const outcomes = await runner.runParallel(registry, 
            [
                { name: "write", input: { path: `${wp}/a.md`, content: "A" } },
                { name: "write", input: { path: `${wp}/b.md`, content: "B" } },
                { name: "write", input: { path: `${wp}/c.md`, content: "C" } },
            ],
            ctxForTools,
        );
        assert.equal(outcomes.length, 3);
        assert.ok(outcomes.every((o) => o.ok));

        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));

        const repo = new SqliteMessageCheckpointRepository(ctx.conn);
        const tree = await repo.loadRecordTree(session.id, assistant.id);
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

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const originalWrite = vfs.write.bind(vfs);
        let writeCount = 0;
        (vfs as { write: typeof vfs.write }).write = async (path, content, options) => {
            writeCount += 1;
            if (writeCount === 1) {
                await delay(30);
            }
            return originalWrite(path, content, options);
        };

        await runner.runParallel(registry, 
            [
                { name: "write", input: { path: `${wp}/race.md`, content: "first" } },
                { name: "write", input: { path: `${wp}/race.md`, content: "second" } },
            ],
            ctxForTools,
        );

        const live = unwrap(await vfs.read(`${wp}/race.md`));
        assert.equal(live.content, "second");

        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id));
        const repo = new SqliteMessageCheckpointRepository(ctx.conn);
        const tree = await repo.loadRecordTree(session.id, assistant.id);
        assert.ok(tree);
        assert.equal(tree.get("race.md"), live.version);
    });

    it("runs read-only tools in parallel without error", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${wp}/x.md`, "x");
        await vfs.write(`${wp}/y.md`, "y");

        const registry = new ToolRegistry<BuiltinToolContext>();
        BuiltinTools.register(registry);
        const runner = new ToolRunner();
        const ctxForTools = makeToolContext(vfs, project.id, session.id);

        const outcomes = await runner.runParallel(registry, 
            [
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
        const checkpoints = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await checkpoints.hasCheckpoint(session.id, "no-such-message"),
            false,
        );
        const anchors = await ctx.conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM message_checkpoint WHERE session_id = ?",
            [session.id],
        );
        assert.equal(Number(anchors[0]!.n), 0);
    });

    it("respects concurrency limit", async () => {
        const registry = new ToolRegistry();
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
                return { ok: true };
            },
        });

        const runner = new ToolRunner();
        await runner.runParallel(registry, 
            Array.from({ length: 6 }, (_, i) => ({
                name: "test.slow",
                input: { id: i },
            })),
            {},
            { concurrency: 2 },
        );
        assert.equal(maxInFlight, 2);
    });
});
