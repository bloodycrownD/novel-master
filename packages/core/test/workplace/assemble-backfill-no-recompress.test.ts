/**
 * 免重压缩优化的 spy 级回归（2026-09-30 workplace 冷路径优化配套）。
 *
 * 病根修复把「压缩 + 落库」挪到了后台，但**不能顺手把昨天的
 * 「先 hash 比对、blob 已在库则不压缩」优化改丢**。DB 层观测（blob 行数
 * 不增长）区分不了「压缩被跳过」与「压缩后被 INSERT OR IGNORE 丢弃」，
 * 所以这里用 `mock.module` 把 `FileCacheBlobCodec.compressBodyForBlob` 换成
 * 计数 spy，直接钉死调用次数。
 *
 * 独立成文件的必要性（module mock 需先于被测模块注册，同
 * message-content-decompression.test.ts 的坏行桩范式）：
 * `mock.module` 必须在被测模块被 import 之前注册，静态 import 会被提升到
 * mock 之前拿到的就不是桩。
 *
 * @module test/workplace/assemble-backfill-no-recompress
 */
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";

// 1) 先拿真实 codec 引用（mock 注册前的模块缓存，供透传）。
const realCodec = await import("../../src/internal/domain/component/session-kkv/file-cache-blob-codec.js");

let compressCalls = 0;
let hashCalls = 0;

// 2) 注册 spy（namedExports 必须补齐全，否则其它导出是 undefined）。
mock.module("../../src/internal/domain/component/session-kkv/file-cache-blob-codec.js", {
    namedExports: {
        FileCacheBlobCodec: {
            hashPayload: (value: string) => {
                hashCalls++;
                return realCodec.FileCacheBlobCodec.hashPayload(value);
            },
            compressBodyForBlob: (body: string) => {
                compressCalls++;
                return realCodec.FileCacheBlobCodec.compressBodyForBlob(body);
            },
            decodeBlobBody: (encoding: string, bytes: unknown) => realCodec.FileCacheBlobCodec.decodeBlobBody(encoding, bytes),
        },
    },
});

// 3) mock 之后再动态 import 被测链路（顺序不可换）。
const { FileCacheCodec } = await import(
    "../../src/internal/domain/component/session-kkv/file-cache-codec.js"
);
const {
    WorkplaceDisplayAssembler,
} = await import("../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js");
const { freshCore, getInternalRow, registerInternalRow } = await import(
    "../helpers/fresh-core.js"
);
const { SqliteSessionKkvRepository } = await import(
    "../../src/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js"
);
const { FileCacheRepository } = await import(
    "../../src/internal/domain/repository/session-kkv/impl/file-cache.repository.js"
);
const { TdbcTemplate } = await import("../../src/internal/infra/tdbc/logic/tdbc-template.js");
const { FileCache } = await import(
    "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js"
);
const { openNovelMasterTestConnection } = await import("../helpers/novel-master.js");

/**
 * di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer。
 * 容器默认装的 sessionKkv 行是包侧血缘仓储，而本文件的 codec spy 登记在 src 侧模块上
 * （src/dist 双血缘，包侧仓储走的是自己那份 codec，spy 拦不到）——这里补登记一个
 * src 血缘的仓储实例盖掉同名行，让直调与经 CoreContainer 取行的管理器都走 spy。
 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    const srcRepo = new SqliteSessionKkvRepository(new TdbcTemplate(conn));
    registerInternalRow("sessionKkv", srcRepo);
    // file_cache 域改走 FileCacheRepository 行：同样补登记 src 血缘实例，让经
    // CoreContainer 取行的管理器（assemble 的批量预取 / 回填写）也走 codec spy。
    registerInternalRow("fileCacheRepository", new FileCacheRepository(new TdbcTemplate(conn)));
    return srcRepo;
}


/** Outcome 收窄：本文件用例只关心 completed 分支（中止语义在 abort-fingerprint 套件）。 */
async function assembleDisplay(...args: Parameters<typeof WorkplaceDisplayAssembler.assemble>) {
    return outcomeValue(await WorkplaceDisplayAssembler.assemble(...args));
}

describe("file_cache 免重压缩（后台化后仍生效）", () => {
    it("T-BF3b blob 已在库：set 侧 hash 比对命中，不再调用压缩", async () => {
        const ctx = await openNovelMasterTestConnection();
        try {
            const sk = testSessionKkv(ctx.conn);
            const sid = `bf3b-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const value = FileCacheCodec.serializeFileCachePayload({ body: `bf3b-body-${sid}`, mtimeMs: 1 });

            unwrap(await sk.set(sid, "file_cache", "full:/bf3b.md", value));
            assert.equal(compressCalls, 1, "blob 不存在时必须真压缩一次");
            assert.ok(hashCalls >= 1, "hash 比对必须被调用");

            // blob 已在库（clearDomain 只删引用行，blob 内容寻址全库共享）
            unwrap(await sk.clearDomain(sid, "file_cache"));
            const before = compressCalls;
            unwrap(await sk.set(sid, "file_cache", "full:/bf3b.md", value));

            assert.equal(
                compressCalls,
                before,
                "blob 已存在时不得再压缩（免重压缩优化在后台化后仍生效）"
            );
            // get 的返回形态已改为整行信封（SessionKkvEntry），载荷在 .value 字段。
            assert.equal(
                unwrap(await sk.get(sid, "file_cache", "full:/bf3b.md"))?.value,
                value,
                "免压缩路径仍要逐字节还原"
            );
        } finally {
            await ctx.conn.close();
        }
    });

    it("T-BF3c 组装侧：清域后二次 assemble 走后台回填，blob 同 hash 不再压缩", async () => {
        const ctx = await openNovelMasterTestConnection();
        try {
            const project = unwrap(await ctx.projects.create(`P-bf3c-${Date.now()}`));
            const session = unwrap(await ctx.sessions.create(project.id));
            const sk = testSessionKkv(ctx.conn);
            const vfs = ctx.sessionVfs(project.id, session.id);
            const body = `bf3c-unique-${Math.random().toString(36).slice(2, 10)}`;
            const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
            await vfs.write(`${root}/bf3c.md`, body);
            unwrap(await getInternalRow("vfsMetaService").update(`${root}/bf3c.md`, { kind: "file", inclusionMode: "show" }));
            const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
            const scope = session.id;
            const deps = { workplace: wt, workplaceRootPath: root, vfs, layout: { workplace: "【done】" } };

            // 第一次：blob 不存在 → 真压缩
            const out1 = await assembleDisplay(scope, deps);
            assert.match(out1.workplaceDisplay, /bf3c-unique-/);
            await FileCache.settlePendingBackfills();
            const afterFirst = compressCalls;
            assert.ok(afterFirst > 0, "首次回填必须真压缩");

            // 清 file_cache 引用行（blob 保留）→ 二次 assemble 仍 miss，
            // 读 VFS 后台回填；此时 blob 已在库 → 免压缩
            unwrap(await sk.clearDomain(session.id, "file_cache"));
            const out2 = await assembleDisplay(scope, deps);
            assert.match(out2.workplaceDisplay, /bf3c-unique-/, "二次组装仍出正文（自愈重读）");
            await FileCache.settlePendingBackfills();

            assert.equal(
                compressCalls,
                afterFirst,
                "blob 已在库时后台回填不得再压缩（免重压缩优化没被后台化改丢）"
            );
        } finally {
            await ctx.conn.close();
        }
    });
});
