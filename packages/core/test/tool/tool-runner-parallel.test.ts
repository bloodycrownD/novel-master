import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  z  } from "zod";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  BuiltinTools  } from "../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { BuiltinToolContext } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { CoreContainer } from "../../src/api/registry/core-container.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";
import type { VfsService } from "../../src/api/service/vfs/port/vfs.port.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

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
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content([{ type: "text", text: "write three" }]).build()));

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

        const snapshotVersion = unwrap(await ctx.messages.queryById(assistant.id))?.snapshotVersion ?? null;
        assert.ok(snapshotVersion != null && snapshotVersion.length > 0, "并行写后消息应有非空快照截断点");
        const revisionRows = await ctx.conn.query<{ path: string }>(
            "SELECT path FROM vfs_revision WHERE path >= ? AND path < ?",
            [wp, `${wp}0`],
        );
        const relativePaths = revisionRows.map((row) => row.path.slice(wp.length + 1)).sort();
        assert.deepEqual(relativePaths, ["a.md", "b.md", "c.md"], "快照记录应恰含三个写入文件");
        const maxRows = await ctx.conn.query<{ v: string | null }>(
            "SELECT MAX(version) AS v FROM vfs_revision WHERE path >= ? AND path < ?",
            [wp, `${wp}0`],
        );
        assert.equal(snapshotVersion, maxRows[0]?.v, "截断点应等于工作区根下最大版本");
    });

    it("R7: parallel same-path writes last-write-wins in checkpoint", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content([{ type: "text", text: "race" }]).build()));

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
        const snapshotVersion = unwrap(await ctx.messages.queryById(assistant.id))?.snapshotVersion ?? null;
        assert.ok(snapshotVersion != null && snapshotVersion.length > 0);
        // capture 为当前 head（second 内容）补录一版，并把它当作截断点：
        // 同一路径的并行写不产生旧版，只落后一个 head 版本。
        const stat = unwrap(await CoreContainer.get("vfsVersionManager").stat(`${wp}/race.md`));
        assert.equal(snapshotVersion, stat.current.version);
        assert.equal(unwrap(await CoreContainer.get("vfsVersionManager").readVersion(`${wp}/race.md`, snapshotVersion)).content, "second");
    });

    it("runs read-only tools in parallel without error", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await vfs.write(`${wp}/x.md`, "x");
        await vfs.write(`${wp}/y.md`, "y");
        const userMessage = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content([{ type: "text", text: "read-only" }]).build()));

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

        // 只读工具不产生快照：消息上的 snapshot_version 仍为空，会话内没有任何带截断点的消息。
        const readOnlyMessage = unwrap(await ctx.messages.queryById(userMessage.id));
        assert.equal(readOnlyMessage?.snapshotVersion ?? null, null, "只读工具轮不应产生快照截断点");
        const snapshotted = await ctx.conn.query<{ n: number }>(
            "SELECT COUNT(*) AS n FROM chat_message WHERE session_id = ? AND snapshot_version IS NOT NULL",
            [session.id],
        );
        assert.equal(Number(snapshotted[0]!.n), 0);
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
