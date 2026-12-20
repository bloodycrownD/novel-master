/**
 * Workplace manager.
 *
 * 统一路径模型：工作区根绝对路径（rootPath）是每个用到它的方法的首个参数，
 * 条目规则以树内绝对路径为键、从条目元信息读出；VFS 扫描、规则读取、缓存键
 * 共用该根。
 *
 * @module domain/manager/workplace/workplace.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { WorkplaceEval } from "@/api/common/workplace/workplace-eval.js";
import type { CompiledSmartSortRule } from "@/api/model/workplace/workplace.js";
import type { WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/api/model/workplace/workplace-views.js";
import { WorkplaceFileTreeFormatter } from "@/internal/domain/component/workplace/workplace-file-tree.formatter.js";
import { VfsRuleCodec } from "@/internal/domain/component/vfs/vfs-rule-codec.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { WorkplaceMaterializeEngine } from "@/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import { type WorkplaceViewCacheValue, type WorkplaceViewSigs } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";
import type { VfsEntryMeta, VfsEntryRule } from "@/api/model/vfs/vfs-entry-meta.js";

export class WorkplaceManager extends BaseManager {
    protected readonly row = "workplaceManager";

    private get entries() { return this.container.get("vfsEntryRepository"); }

    private get viewCache() { return this.container.get("workplaceViewCacheSlot"); }

    private get smartSortRuleRepository() { return this.container.get("smartSortRuleRepository"); }

    /** 实现内部函数（不在对外端口上）：renderFileTree 的共享取数管线（conn 级缓存 + inFlight 去重）。 */
    async materializeLiveView(rootPath: string): Promise<Result<WorkplaceLiveView, AppError>> {
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        return Result.ok({ listRows: value.value.view.rows, filetreeDisplay: value.value.filetreeDisplay });
    }

    /** 实现内部函数（不在对外端口上）：持久 workplace 块物化（直读 VFS 的 live materialize）。 */
    // nm-style: keep-public — 测试接缝：物化语义由 WorkplaceMaterializeEngine 单测与这里两处覆盖，实现内部函数保留为测试支持 API。
    async materializePersistBlock(rootPath: string): Promise<Result<WorkplacePersistBlock, AppError>> {
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        // 缓存命中时复用缓存 view 的 mtimeByPath：mtime 变化必然改变 vfs 签名
        // 触发整条重算，读-改-写一致性不受损。
        const workplaceDisplay = await WorkplaceMaterializeEngine.materializeBlockFromView(value.value.view, value.value.view.mtimeByPath);
        if (!workplaceDisplay.ok) {
            return Result.err(workplaceDisplay.error);
        }
        return Result.ok({ workplaceDisplay: workplaceDisplay.value });
    }

    async evaluateRuleView(rootPath: string): Promise<Result<WorkplaceRuleView, AppError>> {
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        return Result.ok(value.value.view);
    }

    async renderFileTree(rootPath: string): Promise<Result<string, AppError>> {
        const live = await this.materializeLiveView(rootPath);
        if (!live.ok) {
            return Result.err(live.error);
        }
        return Result.ok(live.value.filetreeDisplay);
    }

    /**
     * 读时校验的缓存化评估：采样签名 → 命中直接返回缓存 → 未命中经 entry.inFlight
     * 并发去重计算（context 元数据加载 + evaluate + filetree render）→ 发布时
     * 携带计算**前**采样的 sigs（计算期间有写时下一个读者自愈，脏结果最多存活一次）。
     *
     * 采样口径：vfs 聚合签名 + 根子树条目规则序列化 + smart_sort_rule 全量按 sort_order 排序后的确定性序列化。
     */
    private async evaluateCachedView(rootPath: string): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        const cacheKey = rootPath;
        // VFS 侧缓存签名：全树聚合签名
        const vfsSignature = await this.entries.computeEntrySignature();
        if (!vfsSignature.ok) {
            return Result.err(vfsSignature.error);
        }
        const ruleSigResult = await this.entries.queryByPrefix(cacheKey);
        if (!ruleSigResult.ok) {
            return Result.err(ruleSigResult.error);
        }
        const ruleSig: Array<[string, VfsEntryRule]> = [];
        for (const entry of ruleSigResult.value) {
            const rule = VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
            if (!rule.ok) {
                return Result.err(rule.error);
            }
            ruleSig.push([entry.path, rule.value]);
        }
        const rulesSignature = JSON.stringify(ruleSig);
        const smartRuleRows = await this.smartSortRuleRepository.queryByParams({});
        if (!smartRuleRows.ok) {
            return Result.err(smartRuleRows.error);
        }
        const sigs: WorkplaceViewSigs = { vfs: vfsSignature.value, rules: rulesSignature, smartRules: JSON.stringify(smartRuleRows.value) };
        const entry = this.viewCache.ensureEntry(cacheKey);
        // 命中读取：entry 已发布（三件套齐全）且校验值与刚采样的一致才返回缓存结果。
        if (entry.sigs != null && entry.view != null && entry.filetreeDisplay != null && entry.sigs.vfs === sigs.vfs && entry.sigs.rules === sigs.rules && entry.sigs.smartRules === sigs.smartRules) {
            return Result.ok({ view: entry.view, filetreeDisplay: entry.filetreeDisplay });
        }
        if (entry.inFlight != null) {
            return entry.inFlight;
        }
        const computing = this.computeFreshView(rootPath);
        entry.inFlight = computing;
        try {
            const value = await computing;
            if (!value.ok) {
                return Result.err(value.error);
            }
            this.viewCache.publish(cacheKey, sigs, value.value);
            return value;
        } finally {
            if (entry.inFlight === computing) {
                entry.inFlight = undefined;
            }
        }
    }

    // 缓存未命中时的全量计算：调用即返回进行中的 Promise，evaluateCachedView
    // 把它挂进 entry.inFlight 做并发去重。
    // nm-style: keep-local — 本方法承载 in-flight 并发去重不变量：返回的 Promise 身份被捕获进 entry.inFlight 做同代合并，内联回调用点必须包成立即调用的 async 箭头（立即函数门拦），单引用是形态代价不是待内联信号。
    private async computeFreshView(rootPath: string): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        // 一次取回根子树全部条目元信息（含规则），同时喂文件集、目录集、mtime 与两个规则映射。
        const metaResult = await this.entries.queryByPrefix(rootPath);
        if (!metaResult.ok) {
            return Result.err(metaResult.error);
        }
        const entries: VfsEntryMeta[] = [];
        for (const entry of metaResult.value) {
            const rule = VfsRuleCodec.parse(entry.entryKind, entry.ruleJson);
            if (!rule.ok) {
                return Result.err(rule.error);
            }
            entries.push({ path: entry.path, kind: entry.entryKind, mtimeMs: entry.mtimeMs, version: entry.version, rule: rule.value });
        }
        // 懒加载：仅当存在 sortField='smart' 的目录规则时才查表编译。
        const hasSmartDirRule = entries.some((meta) => meta.kind === "directory" && meta.rule.kind === "directory" && meta.rule.sortField === "smart");
        let smartRules: Result<CompiledSmartSortRule[], AppError> | undefined;
        if (hasSmartDirRule) {
            const smartRuleRows = await this.smartSortRuleRepository.queryByParams({});
            if (!smartRuleRows.ok) {
                return Result.err(smartRuleRows.error);
            }
            smartRules = WorkplaceEval.compileSmartSortRules(smartRuleRows.value);
        }
        if (smartRules != null && !smartRules.ok) {
            return Result.err(smartRules.error);
        }
        const evaluated = WorkplaceEval.evaluate(rootPath, entries, smartRules?.value ?? []);
        if (!evaluated.ok) {
            return Result.err(evaluated.error);
        }
        const view = evaluated.value;
        const filetree = WorkplaceFileTreeFormatter.renderForMacro({
            rootPath: view.rootPath,
            allDirs: view.allDirs,
            fileSet: view.fileSet,
            dirRuleMap: view.dirRuleMap,
            mtimeByPath: view.mtimeByPath,
            smartRules: view.smartRules,
            dirMtimeByPath: view.dirMtimeByPath,
            displayByPath: view.displayByPath,
        });
        if (!filetree.ok) {
            return Result.err(filetree.error);
        }
        return Result.ok({ view, filetreeDisplay: filetree.value });
    }
}
