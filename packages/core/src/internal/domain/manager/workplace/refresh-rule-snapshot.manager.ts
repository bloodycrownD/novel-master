/**
 * 规则保存后刷新会话规则快照并清空文件缓存。
 *
 * deps 只收 `conn` + `workplace`（R4 定案⑦：会话快照刷新进核心后，端上不再为
 * 这一次调用持有 sessionKkv 实例——管理器内部经 createSessionKkvService 现构，
 * repo 无状态、与 runtime 单例行为等价）。
 *
 * @module domain/manager/workplace/refresh-rule-snapshot
 */

import { RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT } from "@/api/model/session-kkv/session-kkv-domains.js";
import { RuleSnapshotCodec } from "@/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { WorkplacePort } from "@/internal/domain/manager/workplace/workplace.manager.js";

/** {@link RuleSnapshot.refresh} 依赖面。 */
export type RefreshRuleSnapshotDeps = {
    readonly workplace: Pick<WorkplacePort, "evaluateRuleView">;
    /** 规则评估的会话工作区根（服务不再绑定根，随 deps 上传）。 */
    readonly workplaceRootPath: string;
};

/** 会话规则快照刷新集合（evaluate → 写快照 → 清 file_cache）。 */
export const RuleSnapshot = {
    /**
   * 规则保存后：evaluate → 写 `rule_snapshot`/`canon` → `clearDomain(file_cache)`。
   * 不改 Composer attachments（投影已无 workplace 半边，无规则 chip）。
   *
   * deps 不再收 conn：会话 KKV 是登记表内部行（对象装配拍板②），经 CoreContainer
   * 取值属性取当代实例（原 createSessionKkvService 现构随工厂退役删除）。
   */
    // nm-style: keep-public — 会话规则快照刷新入口：规则变更链与测试消费，evaluate→写快照→清 file_cache 三步不可拆。
    async refresh(sessionId: string, deps: RefreshRuleSnapshotDeps): Promise<Result<void, AppError>> {
        const view = await deps.workplace.evaluateRuleView(deps.workplaceRootPath);
        if (!view.ok) {
            return Result.err(view.error);
        }
        const sessionKkv = CoreContainer.get("sessionKkv");
        const entries = RuleSnapshotCodec.ruleViewToEntries(view.value);
        const saved = await sessionKkv.set(sessionId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, RULE_SNAPSHOT_CANON_KEY, RuleSnapshotCodec.serialize(entries));
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        const cleared = await sessionKkv.clearDomain(sessionId, SESSION_KKV_DOMAIN_FILE_CACHE);
        if (!cleared.ok) {
            return Result.err(cleared.error);
        }
        return Result.ok(undefined);
    },
} as const;
