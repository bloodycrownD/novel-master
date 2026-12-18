import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
/**
 * assembleWorkplaceDisplay 的按文件粒度中止 + 内容指纹（2026-09-30
 * 「停止要等 14 秒」与「切会话重算」治本点的回归锁）。
 *
 * - checkpoint：快照加载后 + 每个文件的缓存解析/VFS 回填之前检查，真值收成
 *   Outcome.cancelled / replaced（错误通道迁移二期：哨兵 throw 改返回值）。
 *   观测面用 vfs.read 调用次数——「下一个文件不再读」是中止真正生效的直接证据。
 * - fingerprint：`path|status|mtimeMs|bodyLength` 列表 join。同输入同指纹；
 *   任一文件的 mtime 变了、或正文体量变了指纹必须变（这是下游估算记忆
 *   「内容没变」判定的全部依据；r4-core-4 补体量段，挡「mtime 同、正文异」）。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  WorkplaceDisplayAssembler  } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import {  FileCache  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import type { WorkplaceDisplayStatus } from "../../src/api/model/workplace/workplace.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(path: string, inclusionMode: "show"): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(path, { kind: "file", inclusionMode }));
}

function layoutWithWorkplace(): Pick<AgentPromptLayout, "workplace"> {
    return { workplace: "【done】" };
}

/** 数 vfs.read 次数的包装（其余方法原样转发）。 */
function countingVfs(vfs: VfsService): { vfs: VfsService; readCalls: () => number } {
    let reads = 0;
    const wrapped = new Proxy(vfs, {
        get(target, prop, receiver) {
            if (prop === "read") {
                return async (...args: Parameters<VfsService["read"]>) => {
                    reads += 1;
                    return target.read(...args);
                };
            }
            return Reflect.get(target, prop, receiver);
        },
    }) as VfsService;
    return { vfs: wrapped, readCalls: () => reads };
}

async function seedTwoFiles() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const sk = testSessionKkv(ctx.conn);
    const realVfs = ctx.sessionVfs(project.id, session.id);
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    await realVfs.write(`${root}/a.md`, "正文甲".repeat(50));
    await realVfs.write(`${root}/b.md`, "正文乙".repeat(50));
    const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
    await setFileRule(`${root}/a.md`, "show");
    await setFileRule(`${root}/b.md`, "show");
    // 预热快照 + file_cache：让后续 assemble 走「缓存命中」路径（中止用例要
    // 的是检查点行为，不是回填 IO 的快慢）。
    await WorkplaceDisplayAssembler.assemble(session.id, { workplace: wt, workplaceRootPath: root, vfs: realVfs, layout: layoutWithWorkplace() });
    const scope = session.id;
    // 预热 assemble 的后台回填（deferBackfillWrite）落定后再交还——否则调用方
    // 紧接着的 clearDomain 可能被迟到的回填复活，逼不出逐文件重读。
    await FileCache.settlePendingBackfills();
    return { ctx, scope, sk, wt, realVfs, root };
}

describe("assembleWorkplaceDisplay：按文件粒度中止（2026-09-30 治本）", () => {
    it("评估后首个检查点即命中 → 收成 Outcome.cancelled，一个文件都不读", async () => {
        const { scope, wt, realVfs, root } = await seedTwoFiles();
        const { vfs, readCalls } = countingVfs(realVfs);
        const stopped = await WorkplaceDisplayAssembler.assemble(scope, { workplace: wt, workplaceRootPath: root, vfs, layout: layoutWithWorkplace() }, { checkpoint: () => ({ kind: "cancelled", reason: "user-stop" }) });
        assert.equal(stopped.kind, "cancelled", "checkpoint 命中必须收成 Outcome.cancelled（不再抛哨兵错误）");
        assert.equal(readCalls(), 0, "快照后命中 → 连第一个文件都不该读");
    });

    it("第一个文件读完翻真 → 收成 Outcome.cancelled，第二个文件不再读（文件粒度兑现）", async () => {
        const { scope, sk, wt, realVfs, root } = await seedTwoFiles();
        // 清 file_cache 逼出逐文件回填（回填才读 VFS）——「文件之间」的窗口
        // 只有在逐文件读时才可观测。
        unwrap(await sk.clearDomain(scope, SESSION_KKV_DOMAIN_FILE_CACHE));
        const { vfs, readCalls } = countingVfs(realVfs);
        const stopped = await WorkplaceDisplayAssembler.assemble(scope, { workplace: wt, workplaceRootPath: root, vfs, layout: layoutWithWorkplace() }, { checkpoint: () => (readCalls() >= 1 ? { kind: "cancelled", reason: "user-stop" } : null) });
        assert.equal(stopped.kind, "cancelled", "checkpoint 命中必须收成 Outcome.cancelled");
        assert.equal(readCalls(), 1, "第一个文件回填后翻真 → 第二个文件的 read 不该发生（文件粒度检查点）");
    });

    it("不传 checkpoint → 行为与原来一致（含 fingerprint 产出）", async () => {
        const { scope, wt, realVfs, root } = await seedTwoFiles();
        const out = outcomeValue(await WorkplaceDisplayAssembler.assemble(scope, {
            workplace: wt, workplaceRootPath: root,
            vfs: realVfs,
            layout: layoutWithWorkplace(),
        }));
        assert.ok(out.workplaceDisplay.length > 0);
        assert.ok(out.fingerprint.length > 0, "正常路径必须产出指纹");
    });
});

describe("assembleWorkplaceDisplay：内容指纹", () => {
    it("同输入两次组装指纹逐字符相同；文件 mtime 变化指纹必变", async () => {
        const { scope, sk, wt, realVfs, root } = await seedTwoFiles();
        const first = outcomeValue(await WorkplaceDisplayAssembler.assemble(scope, {
            workplace: wt, workplaceRootPath: root,
            vfs: realVfs,
            layout: layoutWithWorkplace(),
        }));
        // 触碰 a.md（重写内容 → mtime 前进）。mtime 毫秒粒度：循环写入直到 mtime
        // 真的变化（同毫秒内重写不前进）。
        const aPath = `${root}/a.md`;
        const mtimeBefore = unwrap(await realVfs.read(aPath)).mtimeMs;
        let mtimeAdvanced = false;
        for (let i = 0; i < 60 && !mtimeAdvanced; i++) {
            await realVfs.write(aPath, `正文甲改${i}`.repeat(50));
            mtimeAdvanced = unwrap(await realVfs.read(aPath)).mtimeMs !== mtimeBefore;
        }
        assert.ok(mtimeAdvanced, "前提不成立：60 次重写都没让 mtime 前进（无法验证敏感性）");
        // 快照的 path/status 没变，mtime 变了 → 清缓存逼出重读后指纹必须不同
        // （缓存未失效的窗口里指纹用缓存内旧 mtime 是既有 file_cache 语义，写
        // 路径负责失效；本用例只锁「指纹对真实输入敏感」）。
        unwrap(await sk.clearDomain(scope, SESSION_KKV_DOMAIN_FILE_CACHE));
        const second = outcomeValue(await WorkplaceDisplayAssembler.assemble(scope, {
            workplace: wt, workplaceRootPath: root,
            vfs: realVfs,
            layout: layoutWithWorkplace(),
        }));
        assert.notEqual(first.fingerprint, second.fingerprint, "文件内容/mtime 变了指纹必须变（估算记忆的失效依据）");
        // 稳定性：再组装一次（缓存已暖）指纹不变。
        const third = outcomeValue(await WorkplaceDisplayAssembler.assemble(scope, {
            workplace: wt, workplaceRootPath: root,
            vfs: realVfs,
            layout: layoutWithWorkplace(),
        }));
        assert.equal(second.fingerprint, third.fingerprint);
    });

    it("同 path/status/mtimeMs、正文体量不同 → 指纹必须不同（r4-core-4 bodyLength 段）", async () => {
        const { scope, sk, wt, realVfs, root } = await seedTwoFiles();
        // 「mtime 同、正文异」的现实路径：树复制（vfs-tree-copy）保留源 mtime、
        // 写侧只有毫秒精度。直接在 file_cache 里造这个形态——固定 mtime，只让
        // 正文长度变。
        const view = unwrap(await wt.evaluateRuleView(root));
        const snapshot: Array<{ path: string; status: WorkplaceDisplayStatus }> = [];
        for (const row of view.rows) {
            if (row.kind === "file" && row.displayState !== "hidden") {
                snapshot.push({ path: row.path, status: row.displayState });
            }
        }
        assert.ok(snapshot.length > 0, "前提不成立：规则视图没有可见文件");
        const FIXED_MTIME = 1_700_000_000_000;
        const shortBody = "正文";
        const longBody = "正文".repeat(20);
        assert.notEqual(shortBody.length, longBody.length, "前提：两份正文长度不同");
        const seedFixedMtimeCache = async (body: string): Promise<void> => {
            for (const entry of snapshot) {
                unwrap(await sk.set(scope, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey(entry.status, entry.path), FileCacheCodec.serializeFileCachePayload({ body, mtimeMs: FIXED_MTIME })));
            }
        };
        const assembleOnce = () =>
            WorkplaceDisplayAssembler.assemble(scope, {
                workplace: wt, workplaceRootPath: root,
                vfs: realVfs,
                layout: layoutWithWorkplace(),
            });

        await seedFixedMtimeCache(shortBody);
        const first = outcomeValue(await assembleOnce());
        await seedFixedMtimeCache(longBody);
        const second = outcomeValue(await assembleOnce());

        // 前提自检：两次的 path|status|mtimeMs 三段逐字相同（差异只可能来自
        // 体量段，否则本用例的牙不在 bodyLength 上）。
        for (const entry of snapshot) {
            const head = `${entry.path}|${entry.status}|${FIXED_MTIME}|`;
            assert.ok(first.fingerprint.includes(head), `first 缺段：${head}`);
            assert.ok(second.fingerprint.includes(head), `second 缺段：${head}`);
        }
        assert.notEqual(first.fingerprint, second.fingerprint, "mtime 相同、正文长度不同 → 指纹必须不同（否则下游记忆会复用陈旧读数）");
    });
});
