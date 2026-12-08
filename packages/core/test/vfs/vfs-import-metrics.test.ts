/**
 * Step 0 打点验收：导入三段耗时里 core 负责的两段（解析、每片写库）以
 * `vfs.import` scope 发事件——打点被删、字段改名、分片条数变化都会红。
 * （读字节段在 mobile 的 DocumentIo，由该包自己的测试锁。）
 *
 * 耗时数值不卡线（RULE 明禁墙钟卡线），只断言事件条数、字段存在与类型。
 *
 * 统一路径模型：导入目标 = 项目 workplace 根绝对路径（六合法根之一）。
 *
 * @module test/vfs/vfs-import-metrics
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { CharacterCardImportManager } from "../../src/internal/domain/manager/vfs/character-card-import.manager.js";
import { VfsZipIoManager } from "../../src/internal/domain/manager/vfs/vfs-zip-io.manager.js";
import { VfsZipBuild } from "../../src/internal/domain/component/zip/vfs-zip-build.js";
import { ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK } from "../../src/internal/domain/component/vfs/vfs-import-chunk.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogDetail } from "../../src/internal/infra/log/log-record.js";
import type { LogRecord } from "@novel-master/core/common";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import { openNovelMasterTestConnection, type NovelMasterTestContext } from "../helpers/novel-master.js";
import { testIsolationSuffix } from "../helpers/novel-master-fixture.js";

/** 分片大小上界（与实现共用常量，防止测试悄悄跟实现漂移）。 */
const CHUNK = ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK;

function pad(n: number): string {
    return String(n).padStart(4, "0");
}

function filesMap(count: number): Map<string, string> {
    const map = new Map<string, string>();
    for (let i = 0; i < count; i++) {
        map.set(`f${pad(i)}.md`, `body-${i}-正文`);
    }
    return map;
}

/** 收集测试期间的 vfs.import 事件；返回摘除函数，用例 finally 里必须调。 */
function collectImportEvents(): {records: LogRecord[]; detach: () => void} {
    const records: LogRecord[] = [];
    const detach = LogFactory.addSink({
        write: (record) => {
            if (record.scope === "vfs.import") {
                records.push(record);
            }
        },
    });
    return {records, detach};
}

/** detail 兜底类型（LogDetail 是宽 Record，逐字段 narrow）。 */
function detailOf(record: LogRecord): LogDetail {
    assert.ok(record.detail != null, `事件 ${record.message} 必须带 detail`);
    return record.detail;
}

describe("Step 0 导入打点（vfs.import）", () => {
    let ctx: NovelMasterTestContext;
    let conn: TdbcConnection;

    before(async () => {
        ctx = await openNovelMasterTestConnection();
        conn = ctx.conn;
    });

    after(async () => {
        await ctx.conn.close();
    });

    it("zip 导入 450 文件：1 条 parse + 每片一条 shard write，files 合计等于文件数", async () => {
        const project = (await ctx.projects.create(`P-metric-zip-${testIsolationSuffix()}`));
        assert.ok(project.ok);
        if (!project.ok) return;
        const root = `/projects/${project.value.id}/workplace`;
        const {records, detach} = collectImportEvents();
        try {
            // 钉住每片 200：耗时自适应的片边界会漂移，这里要恰好 3 片。
            const imported = await new VfsZipIoManager(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv, testHook: { fixedShardSize: CHUNK } }).import(
                VfsZipBuild.build(filesMap(450)),
                { confirmed: true, directoryPath: root }
            );
            assert.ok(imported.ok, "导入本身必须成功");

            const parses = records.filter((r) => r.message === "parse");
            assert.equal(parses.length, 1, "解析段恰好一条事件");
            const parse = detailOf(parses[0]!);
            assert.equal(parse.format, "zip");
            assert.equal(parse.entries, 450);
            assert.equal(typeof parse.ms, "number");

            const shards = records.filter((r) => r.message === "shard write");
            assert.equal(shards.length, Math.ceil(450 / CHUNK), "每提交一片恰好一条事件");
            assert.deepEqual(shards.map((r) => detailOf(r).index), [1, 2, 3]);
            const shardFiles = shards.map((r) => detailOf(r).files as number);
            assert.equal(shardFiles.reduce((a, b) => a + b, 0), 450, "分片事件的 files 合计必须对账");
            assert.ok(shardFiles.every((n) => n <= CHUNK), "单片 ≤ 200 上限");
            assert.ok(shards.every((r) => typeof detailOf(r).ms === "number"));
            assert.ok(shards.every((r) => detailOf(r).fastPath === true), "全新路径的片必须走批量快路径");
        } finally {
            detach();
        }
    });

    it("disableFastPath 注入：shard 事件的 fastPath 为 false（字段不是摆设）", async () => {
        const project = (await ctx.projects.create(`P-metric-slow-${testIsolationSuffix()}`));
        assert.ok(project.ok);
        if (!project.ok) return;
        const root = `/projects/${project.value.id}/workplace`;
        const {records, detach} = collectImportEvents();
        try {
            const imported = await new VfsZipIoManager(conn, new SqliteVfsEntryRepository(conn), {
                sessionKkv: ctx.sessionKkv,
                testHook: { disableFastPath: true, fixedShardSize: CHUNK },
            }).import(VfsZipBuild.build(filesMap(450)), { confirmed: true, directoryPath: root });
            assert.ok(imported.ok);

            const shards = records.filter((r) => r.message === "shard write");
            assert.equal(shards.length, Math.ceil(450 / CHUNK));
            assert.ok(shards.every((r) => detailOf(r).fastPath === false));
        } finally {
            detach();
        }
    });

    it("角色卡导入：parse 事件带 format character-card 与条目数", async () => {
        const project = (await ctx.projects.create(`P-metric-card-${testIsolationSuffix()}`));
        assert.ok(project.ok);
        if (!project.ok) return;
        const root = `/projects/${project.value.id}/workplace`;
        const card = {
            spec: "chara_card_v2",
            data: {
                description: "打点用卡",
                character_book: {
                    entries: [
                        { comment: "设定一", keys: ["k1"], content: "正文一" },
                        { comment: "设定二", keys: ["k2"], content: "正文二" },
                    ],
                },
            },
        };
        const bytes = new TextEncoder().encode(JSON.stringify(card));
        const {records, detach} = collectImportEvents();
        try {
            const imported = await new CharacterCardImportManager(conn, new SqliteVfsEntryRepository(conn), { sessionKkv: ctx.sessionKkv }).importFromBytes(
                bytes,
                { confirmed: true, directoryPath: root }
            );
            assert.ok(imported.ok, "导入本身必须成功");

            const parses = records.filter((r) => r.message === "parse");
            assert.equal(parses.length, 1, "解析段恰好一条事件");
            const parse = detailOf(parses[0]!);
            assert.equal(parse.format, "character-card");
            assert.equal(parse.entries, 3, "entries 是解析出的文件条数（description + 2 条世界书）");
            assert.equal(parse.bytes, bytes.length);
            assert.equal(typeof parse.ms, "number");
        } finally {
            detach();
        }
    });
});
