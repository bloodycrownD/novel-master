import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import {  WorkplaceDisplayAssembler  } from "../../src/internal/domain/manager/workplace/assemble-workplace-display.manager.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE  } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import { Result } from "../../src/api/common/errors/result.js";
import {  FileCacheCodec  } from "../../src/internal/domain/component/session-kkv/file-cache-codec.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder } from "../../src/api/model/workplace/workplace.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import {  FileCache  } from "../../src/internal/domain/manager/workplace/load-or-fill-file-cache.manager.js";
import {  TextBlocks  } from "../../src/api/model/message/text-blocks.js";
import {  MessageBodyText  } from "../../src/internal/domain/component/message/message-body-text-formatter.js";
import {  PromptAssembler  } from "../../src/internal/domain/manager/chat/prompt-assembler.manager.js";
import { SqliteSessionKkvRepository } from "../../src/internal/domain/repository/session-kkv/impl/sqlite-session-kkv.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";

// di 测试改道（对象装配方案「测试」节）：PromptAssembler 补成类登记内部行 promptAssembler，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const promptAssembler: PromptAssembler = getInternalRow("promptAssembler");
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
/** di 测试改道（对象装配方案「测试」节）：装一代登记表把 conn 绑进 CoreContainer，再取内部行 sessionKkv——与原 createSessionKkvService(conn) 同形（每次调用一代新实例）。 */
function testSessionKkv(conn: TdbcConnection) {
    freshCore(conn);
    return getInternalRow("sessionKkv");
}

novelMasterTestFixture();

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

function layoutWithWorkplace(): Pick<AgentPromptLayout, "workplace"> {
    return { workplace: "【done】" };
}

function layoutWithoutWorkplace(): Pick<AgentPromptLayout, "workplace"> {
    return {};
}


/** Outcome 收窄：本文件用例只关心 completed 分支（中止语义在 abort-fingerprint 套件）。 */
async function assembleDisplay(...args: Parameters<typeof WorkplaceDisplayAssembler.assemble>) {
    return outcomeValue(await WorkplaceDisplayAssembler.assemble(...args));
}

describe("assembleWorkplaceDisplay", () => {
    it("T-WP1: 无 worktree 块返回空且不写 kkv（不写 file_cache）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/a.md`, "hello");
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);

        const out = await assembleDisplay(
            session.id,
            {
                workplace: wt, workplaceRootPath: root,
                vfs,
                layout: layoutWithoutWorkplace(),
            }
        );
        assert.equal(out.workplaceDisplay, "");
        assert.deepEqual(out.prefixPaths, []);
        assert.equal(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", `${root}/a.md`))), null, "无 workplace 块时不写 file_cache");
    });

    it("T-WP2: 空 kkv + 有 worktree 块 → 写 file_cache，display 含 file", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/note.md`, "hello-world");
        await setFileRule({ path: `${root}/note.md`, inclusionMode: "show" });

        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        const out = await assembleDisplay(
            session.id,
            {
                workplace: wt, workplaceRootPath: root,
                vfs,
                layout: layoutWithWorkplace(),
            }
        );
        assert.match(out.workplaceDisplay, /<file /);
        assert.match(out.workplaceDisplay, /hello-world/);
        assert.equal((out.workplaceDisplay.match(/<workplace>/g) ?? []).length, 1, "T-WP4: 恰好一层开标签");
        assert.equal((out.workplaceDisplay.match(/<\/workplace>/g) ?? []).length, 1, "T-WP4: 恰好一层闭标签");
        assert.equal(out.workplaceDisplay.includes("<<workplace>"), false);
        assert.equal(out.workplaceDisplay.includes("<workplace>\n<workplace>"), false);
        assert.deepEqual(out.prefixPaths, [`${root}/note.md`]);
        // file_cache 回填是 fire-and-forget（2026-09-30 冷路径优化：压缩+落库
        // 推迟到宏任务，不挡 assemble 返回），所以「最终被回填」要在 settle
        // 闸门之后断言，而不是 assemble 返回那一刻。
        await FileCache.settlePendingBackfills();
        assert.ok((unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", `${root}/note.md`)))) != null);
    });

    // T-SR4：kkv canon=[] 后 assemble 仍能对有规则文件产出非空 display（空 [] 不粘住）
    it("T-WP3: 二次 assemble 不重复 vfs.read", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        testSessionKkv(ctx.conn);
        const baseVfs = ctx.sessionVfs(project.id, session.id);
        await baseVfs.write(`${root}/once.md`, "body");
        await setFileRule({ path: `${root}/once.md`, inclusionMode: "show" });

        const read = mock.fn(async (path: string) => baseVfs.read(path));
        const vfs = new Proxy(baseVfs, {
            get(target, prop, receiver) {
                if (prop === "read") {
                    return read;
                }
                return Reflect.get(target, prop, receiver);
            },
        });

        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        const deps = {
            workplace: wt, workplaceRootPath: root,
            vfs: vfs as typeof baseVfs,
            layout: layoutWithWorkplace(),
        };
        // 第一次 assemble：冷 miss，读 VFS + 后台回填。
        await assembleDisplay(session.id, deps);
        const firstReads = read.mock.callCount();
        assert.ok(firstReads >= 1);
        // 等回填落定再跑第二次：后台写是 fire-and-forget（推迟一个宏任务），
        // 不等的话第二次仍会 miss 而多读一次 VFS——那是「后台写还在跑时又
        // miss」的已知边界（与现状 miss 行为一致，非回归），不是本用例的考点。
        // 本用例考点是：缓存落定后，命中路径不再读 VFS。
        await FileCache.settlePendingBackfills();
        await assembleDisplay(session.id, deps);
        assert.equal(read.mock.callCount(), firstReads);
    });

    // 已知边界的显式记录（2026-09-30 冷路径优化引入）：后台写还没落定时，
    // 紧接着的第二次 assemble 仍会 miss 并重读一次 VFS。这不是回归——
    // 优化前是「先写回再返回」，优化后是「先返回再写回」，两者在「第二次
    // 组装紧跟第一次」的窗口里读次数相同。钉在这里是为了让未来有人看到
    // 读次数变化时知道该往哪看，而不是误判成缓存坏了。
    it("T-WP3b 已知边界：后台回填未落定时的紧邻第二次 assemble 仍会重读 VFS", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        testSessionKkv(ctx.conn);
        const baseVfs = ctx.sessionVfs(project.id, session.id);
        await baseVfs.write(`${root}/race.md`, "body");
        await setFileRule({ path: `${root}/race.md`, inclusionMode: "show" });

        const read = mock.fn(async (path: string) => baseVfs.read(path));
        const vfs = new Proxy(baseVfs, {
            get(target, prop, receiver) {
                if (prop === "read") {
                    return read;
                }
                return Reflect.get(target, prop, receiver);
            },
        });
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        const deps = { workplace: wt, workplaceRootPath: root, vfs: vfs as typeof baseVfs, layout: layoutWithWorkplace() };

        await assembleDisplay(session.id, deps);
        const firstReads = read.mock.callCount();
        // 不 settle：后台写还在宏任务队列里，缓存必然 miss
        const out = await assembleDisplay(session.id, deps);
        assert.match(out.workplaceDisplay, /body/, "重读也要出正文，不能空");
        assert.equal(read.mock.callCount(), firstReads + 1, "miss 时重读一次 VFS");
        await FileCache.settlePendingBackfills();
    });

    it("T-WP4: clearSession 清掉缓存后再度 assemble 重读 VFS，拿到新正文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/again.md`, "v1");
        await setFileRule({ path: `${root}/again.md`, inclusionMode: "show" });

        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        const deps = {
            workplace: wt, workplaceRootPath: root,
            vfs,
            layout: layoutWithWorkplace(),
        };
        const first = await assembleDisplay(session.id, deps);
        assert.match(first.workplaceDisplay, /v1/);
        await FileCache.settlePendingBackfills();
        const cacheKey = FileCacheCodec.fileCacheKey("full", `${root}/again.md`);
        assert.notEqual(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null, "首次组装后 file_cache 有一行");

        // repositoryManager 行已退役（两步取件形态没了）：clearSession 挂在仓储本体，直构 src 侧仓储接同一库。
        unwrap(await new SqliteSessionKkvRepository(new TdbcTemplate(ctx.conn)).clearSession(session.id));
        assert.equal(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, cacheKey)), null);

        await vfs.write(`${root}/again.md`, "v2-after-clear");
        const out = await assembleDisplay(session.id, deps);
        assert.match(out.workplaceDisplay, /v2-after-clear/);
        assert.deepEqual(out.prefixPaths, [`${root}/again.md`]);
        await FileCache.settlePendingBackfills();
    });

    it("超大文件降级：display 含占位、不含正文、不写 file_cache，正常文件不受影响", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-oversize-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const sk = testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/毒卡/巨型设定.md`, "poison-body");
        await vfs.write(`${root}/正常.md`, "hello-world");
        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        await setFileRule({ path: `${root}/毒卡/巨型设定.md`, inclusionMode: "show" });
        await setFileRule({ path: `${root}/正常.md`, inclusionMode: "show" });

        // 伪造毒数据：体积探测（vfsVersionManager.stat）对这份文件报超闸门大小
        // （真实毒卡是 8MiB 以上的正文，这里拦在探测口，避免夹具里真的写 MB 级字符串）
        const realVersionManager = getInternalRow("vfsVersionManager");
        const giantPath = `${root}/毒卡/巨型设定.md`;
        registerInternalRow("vfsVersionManager", new Proxy(realVersionManager, {
            get(target, prop) {
                if (prop === "stat") {
                    return async (path: string, version?: number) => {
                        const result = await target.stat(path, version);
                        if (result.ok && path === giantPath) {
                            return Result.ok({ ...result.value, size: 9 * 1024 * 1024 });
                        }
                        return result;
                    };
                }
                const value = target[prop as keyof typeof target];
                return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
            },
        }) as never);

        const out = await assembleDisplay(
            session.id,
            {
                workplace: wt, workplaceRootPath: root,
                vfs,
                layout: layoutWithWorkplace(),
            }
        );

        // 超大文件：占位符进 display，正文不进，file_cache 不写；占位块时间属性
        // 必须是行真实 mtime 而非 1970（CR-1：mtimeMs=0 会被渲染成 1970-01-01 假时间戳）
        assert.match(out.workplaceDisplay, /（文件过大，已跳过，约 \d+ 字符）/);
        const placeholderBlock = out.workplaceDisplay.match(/<file path="[^"]*\/毒卡\/巨型设定\.md" createdAt="([^"]*)" updatedAt="[^"]*"/);
        assert.ok(placeholderBlock, "占位块带 file 头属性");
        assert.equal(placeholderBlock[1]!.startsWith("1970"), false, `占位块时间应为真实 mtime，实际：${placeholderBlock[1]}`);
        assert.equal(out.workplaceDisplay.includes("poison-body"), false);
        assert.equal(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", `${root}/毒卡/巨型设定.md`))), null);
        // 正常文件不受降级影响：正文照常进 display 并写 cache
        // （回填是 fire-and-forget，落定后再断言缓存）
        assert.equal(out.workplaceDisplay.includes("hello-world"), true);
        await FileCache.settlePendingBackfills();
        assert.notEqual(unwrap(await sk.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, FileCacheCodec.fileCacheKey("full", `${root}/正常.md`))), null);
    });

    it("filename 档不得渲染 1970 假时间戳", async () => {
        // filename 档此前直接返回 `{ body: "", mtimeMs: 0 }`，组装层 `DateTime.localDateTime(0)`
        // ⇒ 提示词里出现 createdAt="1970-01-01 08:00:00"。断言写成「不含 1970」而不是
        // 「等于某个具体时间」——后者会锁死夹具 mtime，脆且无额外价值。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        testSessionKkv(ctx.conn);
        const vfs = ctx.sessionVfs(project.id, session.id);
        await vfs.write(`${root}/卷/第一章.md`, "正文一");
        await vfs.write(`${root}/卷/第二章.md`, "正文二");
        await vfs.write(`${root}/卷/第三章.md`, "正文三");

        const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
        // head/tail 归零 + fillPolicy=filename ⇒ 非优先文件一律走 filename 档
        await setDirRule({
            dirPath: `${root}/卷`,
            ruleEnabled: true,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "filename",
        });

        const out = await assembleDisplay(session.id, { workplace: wt, workplaceRootPath: root, vfs, layout: layoutWithWorkplace() });

        assert.match(out.workplaceDisplay, /<file path="[^"]*\/卷\//, "应有 filename 档文件块");
    assert.equal(out.workplaceDisplay.includes('createdAt="1970'), false, `filename 档不得渲染 1970 假时间戳：${out.workplaceDisplay}`);
    assert.equal(out.workplaceDisplay.includes("正文一"), false, "filename 档不渲正文");
  });
});

/**
 * S0 双读（task-attach-unref Step 12）：`prefixPaths` 收窄为**仅 full 档**，
 * `visiblePaths` 保持全量可见语义（= v1.5.29 旧 prefixPaths）。
 *
 * 默认配置（tail 集合覆盖全部文件）下两者恒等；只有显式 `fillPolicy:"header"`
 * 且文件落在 fill 分支时才会分家——那正是「没加载全量却被 S0 吞附件」的真缺口。
 */
describe("assembleWorkplaceDisplay S0 双读（prefixPaths / visiblePaths）", () => {
  // 早退②（有块但快照为空）在本文件里**没有**单测覆盖：`loadOrCreateRuleSnapshot`
  // 把空数组视为未就绪，`sk.set(..., "[]")` 之后照样回落到真 evaluateRuleView，
  // 走的是正常装配而不是早退分支。那里 `visiblePaths` 漏补会被全仓 typecheck
  // （返回类型必填字段）拦下，单测冗余，故此用例只钉早退①。
  it("T-WP-VP1: 早退①：无 workplace 块时补齐 visiblePaths: []", async () => {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    testSessionKkv(ctx.conn);
    const vfs = ctx.sessionVfs(project.id, session.id);
    await vfs.write(`${root}/a.md`, "hello");
    const wt = boundWorkplace(getInternalRow("workplaceManager"), root);

    const noLayout = await assembleDisplay(session.id, {
      workplace: wt, workplaceRootPath: root,
      vfs,
      layout: layoutWithoutWorkplace(),
    });
    assert.deepEqual(noLayout.prefixPaths, []);
    assert.deepEqual(noLayout.visiblePaths, []);
  });

  it("T-WP-VP2: full 档进 prefixPaths 与 visiblePaths；header 档只进 visiblePaths", async () => {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    const vfs = ctx.sessionVfs(project.id, session.id);
    await vfs.write(`${root}/full.md`, "full-body");
    await vfs.write(`${root}/hdr.md`, "header-body");

    // 规则直接配在根目录条目上：name 升序下 full.md 名次 0 进 head 得 full 档，
    // hdr.md 名次 1 落在 fill 分支（header）得 header 档。
    await setDirRule({ dirPath: root, headCount: 1, tailCount: 0, fillPolicy: "header" });

    const out = await assembleDisplay(
      session.id,
      {
        workplace: boundWorkplace(getInternalRow("workplaceManager"), root),
        workplaceRootPath: root,
        vfs,
        layout: layoutWithWorkplace(),
      }
    );

    assert.deepEqual(out.visiblePaths, [`${root}/full.md`, `${root}/hdr.md`], "visiblePaths = 全量可见集");
    assert.deepEqual(out.prefixPaths, [`${root}/full.md`], "prefixPaths = 仅 full 档");
    // 默认配置语义不变：两档都在 display 里按各自 status 渲染。
    assert.match(out.workplaceDisplay, /full-body/);
  });

  it("T-S01-E2E: 显式 header 目录 → 规则引擎出 header 档 → 只进 visiblePaths → attach 拿全文", async () => {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
    const sk = testSessionKkv(ctx.conn);
    const vfs = ctx.sessionVfs(project.id, session.id);
    await vfs.write(`${root}/hdr.md`, "HEADER-BODY");

    const wt = boundWorkplace(getInternalRow("workplaceManager"), root);
    // 显式 header 目录：head/tail 都收 0 ⇒ 优先集为空，没有文件走 full；
    // fill=header ⇒ 落在 fill 分支的 .md 得 header 档（非 .md 直接 hidden）。
    // 这套组合是 prefixPaths 与 visiblePaths 唯一会分家的配置。
    await setDirRule({
      dirPath: root,
      fillPolicy: "header",
      headCount: 0,
      tailCount: 0,
    });

    // 段②：assemble 走真 evaluateRuleView（规则引擎段①的产物就是这里的输入）。
    const out = await assembleDisplay(session.id, { workplace: wt, workplaceRootPath: root, vfs, layout: layoutWithWorkplace() });

    // 牙齿：header 档进 visiblePaths、不进 prefixPaths。
    assert.equal(out.visiblePaths.includes(`${root}/hdr.md`), true, `规则引擎应把 /hdr.md 判成 header 档并进 visiblePaths，实际 visiblePaths=${JSON.stringify(out.visiblePaths)}`);
    assert.equal(out.prefixPaths.includes(`${root}/hdr.md`), false, "header 档没加载全量正文，不得进 prefixPaths（否则会吞掉后续 attach）");

    // 段③：按真实接线（prefixPaths→seenPaths、visiblePaths→workplaceSeenPaths）
    // 喂 prepare，断言同路径 attach 拿到全文而不是 alreadyReferenced 短提示。
    const prepared = unwrap(await promptAssembler.prepare(
      [
        {
          id: "e2e-attach",
          sessionId: session.id,
          seq: 1,
          role: "user",
          content: new TextBlocks("看设定"),
          provider: null,
          raw: null,
          createdAtMs: 0,
          hidden: false,
          attachments: [
            {
              name: `${root}/hdr.md`,
              source: "attach",
              type: "text",
              content: null,
              path: `${root}/hdr.md`,
            },
          ],
        },
      ],
      {
        sessionId: session.id,
        sessionKkv: sk,
        vfs,
        seenPaths: out.prefixPaths,
        workplaceSeenPaths: out.visiblePaths,
      }
    ));
    const body = MessageBodyText.fromBlocks(prepared[0]!.content.blocks);
    assert.match(body, /<action name="userAttach">/);
    assert.match(body, /"display": "full"/);
    assert.match(body, /1\|HEADER-BODY/, "header 档路径的 attach 必须拿到全文");
    assert.equal(body.includes("alreadyReferenced"), false, "header 档不在 prefixPaths 里，不该被 S0 判成已引用");
    // 组装侧的后台回填是 fire-and-forget，落定后再出本用例，别把在途宏
    // 任务带进后面的用例。
    await FileCache.settlePendingBackfills();
  });
});
