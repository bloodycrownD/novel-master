/**
 * 启动段 general.yaml 补种（T-AG2 的 Step 7 执行落点，spec §3.4 / 变更点 9）。
 *
 * 文件缺失 → 按 DEFAULT_SUBAGENT_DEFINITION 经统一写入口重种（revision 行
 * source='system'）；文件存在（含坏内容）一律不动；「任何通道删掉后（含 fs rm）
 * 缺失时启动重种」的启动段承接在这里。
 *
 * @module test/bootstrap/seed-general-agent
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { AgentYamlCodec } from "../../src/internal/domain/component/agent/agent-yaml-codec.js";
import { BuiltinGeneralAgent, GENERAL_AGENT_FILE_PATH } from "../../src/internal/bootstrap/agent/seed-general-agent.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { openCheckpointDb, type CheckpointDb } from "../helpers/checkpoint-db.js";
import { unwrap } from "../helpers/result-unwrap.js";

let db: CheckpointDb;

before(async () => {
    db = await openCheckpointDb();
});
after(async () => {
    await db.conn.close();
});

describe("启动段 general.yaml 补种", () => {
    it("首次 bootstrap 已种出 general.yaml，内容与出厂定义一致且经统一写入口落库", async () => {
        const found = unwrap(await db.entryRepo.findByPath(GENERAL_AGENT_FILE_PATH));
        assert.ok(found != null, "openCheckpointDb 的 bootstrap 应已补种 general.yaml");
        const read = unwrap(await db.vfs.read(GENERAL_AGENT_FILE_PATH));
        const decoded = unwrap(AgentYamlCodec.decode(read.content));
        assert.equal(decoded.name, DEFAULT_SUBAGENT_DEFINITION.name);
        // head 指向统一写入口发的 revision 行（source='system'）。
        const headVersion = found.version;
        assert.ok(headVersion > 0, "head_version 应指向 revision 行");
        const history = await db.revisionRepo.listByPath(GENERAL_AGENT_FILE_PATH);
        assert.equal(history.length, 1);
        assert.equal(history[0]!.source, "system");
        assert.equal(history[0]!.version, headVersion);
    });

    it("文件被删后 seed 重新补种（任何通道删掉后缺失时启动重种）", async () => {
        unwrap(await db.vfs.hardDelete(GENERAL_AGENT_FILE_PATH));
        const seeded = await BuiltinGeneralAgent.seed(db.conn);
        assert.ok(seeded.ok, `重种失败: ${seeded.ok ? "" : seeded.error.details}`);
        const found = unwrap(await db.entryRepo.findByPath(GENERAL_AGENT_FILE_PATH));
        assert.ok(found != null, "重种后文件回来");
        // 父链目录行随写入补齐。
        const dir = unwrap(await db.entryRepo.findByPath("/meta/agents"));
        assert.ok(dir != null && dir.entryKind === "directory");
    });

    it("文件存在（含坏内容）时不重写", async () => {
        unwrap(await db.vfs.write(GENERAL_AGENT_FILE_PATH, "::: not yaml ["));
        const before = unwrap(await db.entryRepo.findByPath(GENERAL_AGENT_FILE_PATH));
        const seeded = await BuiltinGeneralAgent.seed(db.conn);
        assert.ok(seeded.ok);
        const afterSeed = unwrap(await db.entryRepo.findByPath(GENERAL_AGENT_FILE_PATH));
        // 内容不设防：坏文件不重写（损坏走 registry 的 invalid 降级，不在这里修复）。
        assert.equal(afterSeed!.mtimeMs, before!.mtimeMs);
    });
});
