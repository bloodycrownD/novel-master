import { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { AgentYamlCodec } from "../../src/internal/domain/component/agent/agent-yaml-codec.js";
import {  freshCore  } from "../helpers/fresh-core.js";
import { RevisionAwareVfsService } from "../../src/internal/domain/manager/vfs/revision-aware.manager.js";
import {  DefaultVfsService  } from "../../src/api/service/vfs/impl/vfs.service.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 契约翻转后的载体（T-AG1）：单文件损坏不再炸整个清单——invalid 降级并标注。 */
describe("AgentRegistry list 的坏文件降级（原 decode-error 契约翻转）", () => {
    it("坏文件跳过并标 invalid，其余智能体正常", async () => {
        const ctx = getNovelMasterTestContext();
        const registry = freshCore(ctx.conn).get("agentRegistry");
        const vfs = new RevisionAwareVfsService(new DefaultVfsService(new VfsManager(new SqliteVfsEntryRepository(ctx.conn))));
        const goodId = `agent-good-${testIsolationSuffix()}`;
        const brokenId = `agent-broken-${testIsolationSuffix()}`;
        const goodName = `正常-${testIsolationSuffix()}`;
        unwrap(await registry.upsert(goodId, { name: goodName, prompts: { persist: [], dynamic: [] } } as never));
        // 直写一个 decode 必败的文件（prompts 是标量形状，schema 拒绝）。
        unwrap(await vfs.write(`/meta/agents/${brokenId}.yaml`, "schemaVersion: 1\nname: broken\nprompts: 不是对象\n"));

        const entries = await registry.list("proj-decode-test");
        const broken = entries.find((e) => e.fileName === brokenId);
        const good = entries.find((e) => e.fileName === goodId);
        assert.ok(broken != null && broken.kind === "invalid", "坏文件应为 invalid 条目且仍在清单中");
        if (broken.kind === "invalid") assert.ok(broken.reason.length > 0);
        assert.ok(good != null && good.kind === "valid", "其余智能体不受坏文件影响");

        // invalid 条目不参与解析：get 回落链里视同不存在。
        const got = await registry.get("proj-decode-test", brokenId);
        assert.ok(!got.ok && got.error.details == null ? true : !got.ok, "get(invalid id) 不应返回定义");
        // listAgentIds 只收 valid 文件。
        const ids = await registry.listAgentIds("proj-decode-test");
        assert.ok(!ids.includes(brokenId), "invalid 文件不进 listAgentIds");
        assert.ok(ids.includes(goodId));
    });

    it("YAML 语法损坏同样降级 invalid（YamlCodec 失败路径）", () => {
        const decoded = AgentYamlCodec.decode("schemaVersion: 1\nname: [未闭合\n");
        assert.ok(!decoded.ok);
    });
});
