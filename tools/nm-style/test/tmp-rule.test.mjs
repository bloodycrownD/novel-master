import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpRuleBaselinePayload, tmpRuleGateCompare, tmpRuleSitesOfText, parseTmpRuleBaseline } from "../dist/rules/tmp-rule.js";

const scan = (file, text) => tmpRuleSitesOfText(file, text).map((site) => `${site.rule}:${site.symbol}`);

test("T-TR1 manager-publish：管理器目录里发领域事件收，服务层里发不收", () => {
    const body = "class X {\n    go() {\n        this.bus.publish(EVENT_SESSION_DELETE, { sessions: [] });\n        this.bus.publish(EVENT_AGENT_RUN_STARTED, {});\n    }\n}\n";
    assert.deepEqual(scan("packages/core/src/internal/domain/manager/a/x.manager.ts", body), ["manager-publish:go"]);
    assert.deepEqual(scan("packages/core/src/api/service/session/impl/session.service.ts", body), []);
});

test("T-TR2 service-arrow-prop：服务类里「属性存箭头函数」收，普通方法和 private 的不收", () => {
    const body = "class S implements P {\n    readonly list: P['list'] = (id) => this.repo.list(id);\n    create(id: string) { return this.repo.create(id); }\n    private readonly helper = () => 1;\n}\n";
    assert.deepEqual(scan("packages/core/src/api/service/project/impl/project.service.ts", body), ["service-arrow-prop:list"]);
    assert.deepEqual(scan("apps/mobile/src/lib/service/sessions/impl/sessions.service.ts", body), ["service-arrow-prop:list"]);
    assert.deepEqual(scan("packages/core/src/internal/domain/manager/project/project.manager.ts", body), []);
});

test("T-TR3 comment-history：注释里的日期、期数、原文件名收；只讲约束的不收", () => {
    const bad = "/** 2026-12-13 口径锚位。 */\nexport const A = 1;\n/** 五期迁移时定的。 */\nexport const B = 2;\n/** 原 manager/vfs/filtering-vfs.manager.ts 的过滤壳。 */\nexport const C = 3;\n/** 事件同步发：订阅者抛错只记日志，不影响发布方。 */\nexport const D = 4;\n";
    assert.deepEqual(scan("packages/core/src/a/x.ts", bad).map((s) => s.split(":").slice(0, 2).join(":")), ["comment-history:<top>", "comment-history:<top>", "comment-history:<top>"]);
});

test("T-TR4 file-export-name：文件名里的词没出现在导出里收，对得上不收", () => {
    const body = "export interface VfsEntryMeta { path: string }\nexport interface VfsStat { size: number }\n";
    const stale = scan("packages/core/src/api/model/vfs/vfs-list-entry.ts", body);
    assert.equal(stale.length, 1);
    assert.ok(stale[0].startsWith("file-export-name:VfsEntryMeta,VfsStat"));
    assert.deepEqual(scan("packages/core/src/api/model/vfs/vfs-entry-meta.ts", body), []);
    assert.deepEqual(scan("packages/core/src/api/model/vfs/index.ts", body), []);
});

test("T-TR5 test-hook-param：生产管理器方法参数里带测试钩子收", () => {
    const body = "export async function rm(path: string, options?: { recursive?: boolean; createWorkplaceRepo?: (tx: TxRepositories) => WorkplaceRepository }): Promise<Result<void, AppError>> {\n    return Result.ok(undefined);\n}\n";
    assert.deepEqual(scan("packages/core/src/internal/domain/manager/vfs/rm.ts", body), ["test-hook-param:rm"]);
});

test("T-TR6 fact-as-param：管理器方法参数里带 contentHash / mtimeMs 收，只收路径不收", () => {
    const file = "packages/core/src/internal/domain/manager/vfs/record.ts";
    const bad = "export function recordInTransaction(repos: TxRepositories, input: { path: string; contentHash: string | null; mtimeMs: number }): Promise<Result<number, AppError>> {\n    return Promise.resolve(Result.ok(1));\n}\n";
    assert.deepEqual(scan(file, bad), ["fact-as-param:recordInTransaction.contentHash", "fact-as-param:recordInTransaction.mtimeMs"]);
    const ok = "export function record(path: string, source: VfsRevisionSource): Promise<Result<number, AppError>> {\n    return Promise.resolve(Result.ok(1));\n}\n";
    assert.deepEqual(scan(file, ok), []);
});

test("T-TR7 带 keep-tmp-rule 且写了理由的豁免；没写理由的不豁免", () => {
    const withReason = "// nm-style: keep-tmp-rule — 回滚链按检查点指定版本号补历史，不能走 record\nfunction backfill(input: { path: string; contentHash: string | null; mtimeMs: number }) {}\n";
    const withoutReason = "// nm-style: keep-tmp-rule\nfunction backfill(input: { path: string; contentHash: string | null; mtimeMs: number }) {}\n";
    const file = "packages/core/src/internal/domain/manager/message-checkpoint/backfill.ts";
    assert.deepEqual(scan(file, withReason), []);
    assert.deepEqual(scan(file, withoutReason), ["fact-as-param:backfill.contentHash", "fact-as-param:backfill.mtimeMs"]);
});

test("T-TR9 manager-row-name：行名必须是类名首字母小写，且登记进行表与事务范围名单", () => {
    const registry = 'export const coreRows = {\n    vfsManager: () => new VfsManager(),\n};\nexport const CORE_SCOPE_KEYS = ["vfsManager"] as const;\n';
    const good = "export class VfsManager extends ManagerBase {\n    static readonly row = \"vfsManager\" as const;\n}\n";
    const badName = "export class VfsVersionManager extends ManagerBase {\n    static readonly row = \"vfsVersion\" as const;\n}\n";
    const unregistered = "export class ProjectManager extends ManagerBase {\n    static readonly row = \"projectManager\" as const;\n}\n";
    const file = "packages/core/src/internal/domain/manager/vfs/a.ts";
    const rows = (text) => tmpRuleSitesOfText(file, text, registry).map((s) => `${s.rule}:${s.symbol}`).filter((s) => s.startsWith("manager-row-name"));
    assert.deepEqual(rows(good), []);
    assert.deepEqual(rows(badName), ["manager-row-name:VfsVersionManager.row：「vfsVersion」应为「vfsVersionManager」"]);
    assert.deepEqual(rows(unregistered), ["manager-row-name:ProjectManager.row：「projectManager」没登记进行表或事务范围名单"]);
    assert.deepEqual(tmpRuleSitesOfText("packages/core/src/api/registry/core-rows.ts", registry + good).filter((s) => s.rule === "manager-row-name"), []);
});

test("T-TR8 门禁：只拦基线里没有的键，键消失算清理", () => {
    const sites = tmpRuleSitesOfText("packages/core/src/internal/domain/manager/a/f.ts", "export function f(contentHash: string) {}\n");
    assert.deepEqual(sites.map((site) => site.rule), ["fact-as-param"]);
    const baseline = tmpRuleBaselinePayload(sites, "n", false);
    const same = tmpRuleGateCompare(baseline, sites);
    assert.deepEqual(same.added, []);
    assert.deepEqual(same.dropped, []);
    const next = tmpRuleSitesOfText("packages/core/src/internal/domain/manager/a/f.ts", "export function f(contentHash: string) {}\nexport function g(mtimeMs: number) {}\n").filter((site) => site.rule === "fact-as-param");
    const cmp = tmpRuleGateCompare(baseline, next);
    assert.deepEqual(cmp.added.map((site) => site.symbol), ["g.mtimeMs"]);
    const gone = tmpRuleGateCompare(baseline, []);
    assert.deepEqual(gone.added, []);
    assert.deepEqual(gone.dropped, [sites[0].key]);
    assert.deepEqual(Object.keys(parseTmpRuleBaseline(JSON.stringify(baseline)).sites), [sites[0].key]);
});
