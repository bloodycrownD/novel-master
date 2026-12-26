import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { freshCore } from "../helpers/fresh-core.js";
import { AppErrorOps } from "@novel-master/core/common";
import type { VfsService } from "@novel-master/core/service/vfs";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { BuiltinGeneralAgent, GENERAL_AGENT_FILE_PATH } from "../../src/internal/bootstrap/agent/seed-general-agent.js";
import { GENERAL_AGENT_ID } from "../../src/api/model/agent/general-agent.js";
import { AgentPaths } from "../../src/api/model/agent/agent-paths.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { rejectsErr, unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

function brokenVfs(ctx: ReturnType<typeof getNovelMasterTestContext>): VfsService {
    return ctx.globalVfs();
}

/** 不可删门精确口径（T-AG2，现行 AgentManager.deleteByParams）：valid general 拒删、invalid general 可删、缺失重种兜回。 */
describe("AgentManager delete 的文件形态（原 delete 不解码契约的翻修）", () => {
    it("损坏（invalid）的 general 可经 deleteByParams 删除，删后启动重种兜回", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const vfs = brokenVfs(ctx);
        // 把 general.yaml 改写成 decode 必败内容（文件还在，deleteByParams 判定的是 valid 性）。
        unwrap(await vfs.write(GENERAL_AGENT_FILE_PATH, "schemaVersion: 1\nprompts: 不是对象\n"));
        unwrap(await manager.deleteByParams({ layer: "global", id: GENERAL_AGENT_ID }));
        const found = unwrap(await (new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn))).queryByPath(GENERAL_AGENT_FILE_PATH));
        assert.ok(found == null, "坏文件已删除");
        // 启动重种兜回（任何通道删掉后缺失时启动重种）。
        const seeded = await BuiltinGeneralAgent.seed(ctx.conn);
        assert.ok(seeded.ok);
        assert.ok(unwrap(await (new SqliteVfsEntryRepository(new TdbcTemplate(ctx.conn))).queryByPath(GENERAL_AGENT_FILE_PATH)) != null, "重种后 general.yaml 回来");
    });

    it("valid 的 general 被 deleteByParams 拒绝（不可删门精确口径）", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        await rejectsErr(
            () => manager.deleteByParams({ layer: "global", id: GENERAL_AGENT_ID }),
            (e: unknown) => assert.ok(AppErrorOps.is(e as never, "AGENT_INVALID_SCHEMA")),
        );
    });

    it("损坏的普通 agent 文件可删除，读回视同不存在", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        const vfs = brokenVfs(ctx);
        const brokenId = `agent-del-broken-${testIsolationSuffix()}`;
        unwrap(await vfs.write(AgentPaths.file("global", null, brokenId), "schemaVersion: 1\nname: broken\nprompts: 不是对象\n"));
        unwrap(await manager.deleteByParams({ layer: "global", id: brokenId }));
        const agents = unwrap(await manager.queryByParams({ layer: "global" }));
        assert.ok(!agents.some((agent) => agent.id === brokenId), "删除后清单不含该文件");
        assert.equal(unwrap(await manager.queryAgentFromGlobal(brokenId)), null, "读回视同不存在");
    });

    it("不存在的 agent 删除报 AGENT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const manager = freshCore(ctx.conn).get("agentManager");
        await rejectsErr(
            () => manager.deleteByParams({ layer: "global", id: `agent-missing-${testIsolationSuffix()}` }),
            (err: unknown) => assert.ok(AppErrorOps.is(err as never, "AGENT_NOT_FOUND")),
        );
    });
});