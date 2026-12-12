import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  freshCore  } from "../helpers/fresh-core.js";
import { AppErrorOps } from "@novel-master/core/common";
import { RevisionAwareVfsService } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  BuiltinGeneralAgent, GENERAL_AGENT_FILE_PATH  } from "../../src/internal/bootstrap/agent/seed-general-agent.js";
import {  GENERAL_AGENT_ID } from "../../src/api/model/agent/general-agent.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

function brokenVfs(ctx: ReturnType<typeof getNovelMasterTestContext>): RevisionAwareVfsService {
    return new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(ctx.conn))));
}

/** 不可删门精确口径（T-AG2）：valid general 拒删、invalid general 可删、缺失重种兜回。 */
describe("AgentRegistry delete 的文件形态（原 delete 不解码契约的翻修）", () => {
    it("损坏（invalid）的 general 可经 registry.delete 删除", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const vfs = brokenVfs(ctx);
        // 把 general.yaml 改写成 decode 必败内容（文件还在，registry.delete 判定的是 valid 性）。
        unwrap(await vfs.write(GENERAL_AGENT_FILE_PATH, "schemaVersion: 1\nprompts: 不是对象\n"));
        unwrap(await registry.delete(GENERAL_AGENT_ID));
        const found = unwrap(await (new SqliteVfsEntryRepository(ctx.conn)).findByPath(GENERAL_AGENT_FILE_PATH));
        assert.ok(found == null, "坏文件已删除");
        // 启动重种兜回（任何通道删掉后缺失时启动重种）。
        const seeded = await BuiltinGeneralAgent.seed(ctx.conn);
        assert.ok(seeded.ok);
        assert.ok(unwrap(await (new SqliteVfsEntryRepository(ctx.conn)).findByPath(GENERAL_AGENT_FILE_PATH)) != null, "重种后 general.yaml 回来");
    });

    it("valid 的 general 被 registry.delete 拒绝（不可删门精确口径）", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        await rejectsErr(
            registry.delete(GENERAL_AGENT_ID),
            (e: unknown) => assert.ok(AppErrorOps.is(e, "AGENT_INVALID_SCHEMA")),
        );
    });

    it("损坏的普通 agent 文件可删除，get 仍因 decode 失败而视同不存在", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const vfs = brokenVfs(ctx);
        const brokenId = `agent-del-broken-${testIsolationSuffix()}`;
        unwrap(await vfs.write(`/meta/agents/${brokenId}.yaml`, "schemaVersion: 1\nname: broken\nprompts: 不是对象\n"));
        unwrap(await registry.delete(brokenId));
        const ids = await registry.listAgentIds("proj-del-test");
        assert.ok(!ids.includes(brokenId), "删除后清单不含该文件");
    });

    it("不存在的 agent 删除报 AGENT_NOT_FOUND", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        await rejectsErr(
            registry.delete(`agent-missing-${testIsolationSuffix()}`),
            (err: unknown) => assert.ok(AppErrorOps.is(err, "AGENT_NOT_FOUND")),
        );
    });
});
