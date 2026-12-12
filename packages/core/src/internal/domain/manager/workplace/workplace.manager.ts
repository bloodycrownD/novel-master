/**
 * Workplace manager.
 *
 * 统一路径模型：服务绑定工作区根绝对路径（rootPath），规则行以树内
 * 绝对路径为键；VFS 扫描、规则读取、缓存键共用该根。实现自
 * `api/service/workplace` 门面原样下沉（只换宿主）；门面只保留应用在调的方法，
 * `listDirRules`/`renderFileTree` 等仅内部消费的方法随实现落在本管理器。
 *
 * @module domain/manager/workplace/workplace.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repo/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { Path } from "@/api/common/path.js";
import type { WorkplaceRepository } from "@/internal/domain/repo/workplace/port/workplace.port.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";
import { WorkplaceTree } from "@/internal/domain/component/workplace/workplace-tree.js";
import { WorkplaceMaterializeEngine } from "@/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import { WorkplaceFileTree } from "@/internal/domain/component/workplace/workplace-file-tree.js";
import { WorkplaceRuleEngine } from "@/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import type { SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "@/api/model/workplace/workplace-types.js";
import type { WorkplaceRuleContext, WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock, WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import type { SmartRuleRowsProvider, SmartRulesProvider } from "@/internal/domain/model/workplace/workplace.js";
import { WorkplaceViewCache, type WorkplaceViewCacheValue, type WorkplaceViewSigs } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";

/**
 * Workplace manager backed by vfs_entry and workplace tables.
 */
/** 规则行按路径键的确定性排序比较器（读时校验签名采样用，零捕获纯函数）。 */
const byKey = <T>(key: (row: T) => string) => (a: T, b: T): number => {
    const ka = key(a);
    const kb = key(b);
    if (ka < kb) {
        return -1;
    }
    if (ka > kb) {
        return 1;
    }
    return 0;
};

export class WorkplaceManager implements WorkplaceService {
    /** 工作区根绝对路径（如 `/projects/{pid}/sessions/{sid}/workplace`）。 */
    readonly rootPath: string;

    // 对象装配拍板②：依赖在类内部、用的时候才取——连接经 CoreInternal 取当代
    // 登记表条目，两个仓储按当代连接现造；smart 规则两 provider 改取 smartSortRule
    // 行（类内不存和某一代绑定的实例）。实例仍按根路径参数现造（workplaceAt 行
    // 缓存「造实例的函数」，本类不是登记行），rootPath 是真正的数据参数。
    private get conn() { return CoreInternal.get("conn"); }
    private get vfs(): VfsEntryRepository { return new SqliteVfsEntryRepository(this.conn); }
    private get workplace(): WorkplaceRepository { return new SqliteWorkplaceRepository(this.conn); }
    /** 懒加载智能规则 provider：仅当存在 sortField='smart' 的目录规则时才被调用（查表 + 编译，启用过滤由 service 承担）。 */
    private get smartRules(): SmartRulesProvider { return () => CoreInternal.get("smartSortRule").listCompiledRules(); }
    /** 智能规则原始行 provider（L1 签名采样，core/B-3）：仅查表不编译，同一 repo 类（每次新建实例、共享同一 conn）。 */
    private get smartRuleRows(): SmartRuleRowsProvider { return () => new SqliteSmartSortRuleRepository(this.conn).listOrdered(); }

    constructor(rootPath: string) {
        this.rootPath = rootPath;
    }

    async setDirRule(input: SetDirRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.dirPath);
        if (!resolved.ok) return Result.err(resolved.error);
        const dirPath = resolved.value;
        if (input.ruleEnabled === false && dirPath === this.rootPath) {
            return Result.err(new AppError("WORKPLACE_ROOT_RULE_LOCKED", { detail: "cannot disable rules on root directory" }));
        }
        const existingRule = await this.workplace.findDirRule(dirPath);
        if (!existingRule.ok) return Result.err(existingRule.error);
        const existing = existingRule.value;
        // Any save without explicit --rule off enables rules (do not preserve prior rule_off).
        const rule: WorkplaceDirRule = {
            dirPath,
            ruleEnabled: input.ruleEnabled === false ? false : true,
            sortField: input.sortField ?? existing?.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField,
            sortOrder: input.sortOrder ?? existing?.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder,
            headCount: input.headCount ?? existing?.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount,
            tailCount: input.tailCount ?? existing?.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount,
            fillPolicy: input.fillPolicy ?? existing?.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy,
        };
        const upserted = await this.workplace.upsertDirRule(rule);
        if (!upserted.ok) return Result.err(upserted.error);
        return Result.ok(undefined);
    }

    async getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>> {
        const resolved = Path.normalize(dirPath);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rule = await this.workplace.findDirRule(normalized);
        if (!rule.ok) return Result.err(rule.error);
        return Result.ok(rule.value ?? undefined);
    }

    // nm-style: keep-public — WorkplaceService 端口契约方法（model/workplace/workplace.ts:57 声明，本类 implements 该端口）：tool 域 overflow-sink / builtin-tool-context / curl-tool 经 Pick<WorkplaceService, …> 切片消费；内联等于删端口声明与实现，接口直接编译失败。
    async listDirRules(): Promise<WorkplaceDirRule[]> {
        return this.workplace.listDirRulesUnderPrefix(this.rootPath);
    }

    async setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        if (!resolved.ok) return Result.err(resolved.error);
        const upserted = await this.workplace.upsertFileRule({ path: resolved.value, inclusionMode: input.inclusionMode });
        if (!upserted.ok) return Result.err(upserted.error);
        return Result.ok(undefined);
    }

    async deleteRules(pathPrefix: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(pathPrefix);
        if (!resolved.ok) return Result.err(resolved.error);
        const deleted = await this.workplace.deleteRulesUnderPrefix(resolved.value);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    async renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        const oldResolved = Path.normalize(oldPrefix);
        if (!oldResolved.ok) return Result.err(oldResolved.error);
        const newResolved = Path.normalize(newPrefix);
        if (!newResolved.ok) return Result.err(newResolved.error);
        const renamed = await this.workplace.renameRulesUnderPrefix(oldResolved.value, newResolved.value);
        if (!renamed.ok) return Result.err(renamed.error);
        return Result.ok(undefined);
    }

    /** 实现内部函数（不在 WorkplaceService 端口上）：buildListRows / renderFileTree 的共享取数管线（conn 级缓存 + inFlight 去重）。 */
    async materializeLiveView(): Promise<Result<WorkplaceLiveView, AppError>> {
        // 并发去重由 conn 级缓存 entry.inFlight 承接（升级为跨实例，语义等价于
        // 原实例级 liveViewInFlight 的合并行为）。
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        return Result.ok({ listRows: value.value.view.rows, filetreeDisplay: value.value.filetreeDisplay });
    }

    /** 实现内部函数（不在 WorkplaceService 端口上）：持久 workplace 块物化（直读 VFS 的 live materialize）。 */
    // nm-style: keep-public — 测试接缝：run 链已不调它（agent-runner-captured-block 钉 callCount=0），
    // workplace-materialize / workplace-list-order 两份测试直接对拍物化产物与 DFS 顺序（断言意图不变）；
    // 物化语义由 WorkplaceMaterializeEngine 单测与这里两处覆盖，实现内部函数保留为测试支持 API。
    async materializePersistBlock(): Promise<Result<WorkplacePersistBlock, AppError>> {
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        // 缓存命中时复用缓存 ctx 的 mtimeByPath：mtime 变化必然改变 vfs 签名
        // 触发整条重算，读-改-写一致性不受损。
        const workplaceDisplay = await WorkplaceMaterializeEngine.materializeBlockFromView(value.value.view, value.value.ctx.mtimeByPath);
        if (!workplaceDisplay.ok) return Result.err(workplaceDisplay.error);
        return Result.ok({ workplaceDisplay: workplaceDisplay.value });
    }

    async evaluateRuleView(): Promise<Result<WorkplaceRuleView, AppError>> {
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        return Result.ok(value.value.view);
    }

    async buildListRows(): Promise<Result<WorkplaceListRow[], AppError>> {
        const live = await this.materializeLiveView();
        if (!live.ok) return Result.err(live.error);
        return Result.ok([...live.value.listRows]);
    }

    // nm-style: keep-public — WorkplaceService 端口契约方法（workplace.port.ts），mobile VfsListManager.reloadRows 单点消费；端口方法不能内联进调用方，内联等于删端口声明
    async listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>> {
        const resolved = Path.normalize(dir);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        // 必填 relativePath 的参照点是 rootPath：子树之外（含 rootPath 的祖先）无法换算，入口即拒。
        if (!Path.hasPrefix(normalized, this.rootPath)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: normalized, detail: `Directory ${normalized} is outside workplace root ${this.rootPath}` }));
        }
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        const { ctx, view } = value.value;
        const childPrefix = `${normalized}/`;
        const fileCountByDir = new Map<string, number>();
        let hasLiveChild = false;
        for (const file of ctx.fileSet) {
            if (file.startsWith(childPrefix)) hasLiveChild = true;
            const parent = Path.dirname(file);
            if (!parent.ok) continue;
            fileCountByDir.set(parent.value, (fileCountByDir.get(parent.value) ?? 0) + 1);
        }
        // 边界口径：根永远合法；文件行 → VFS_NOT_A_DIRECTORY；非真实目录行且前缀下
        // 无 live 文件 → VFS_NOT_FOUND。隐含目录（无目录行但有 live 文件）放行——对齐
        // vfs.list 语义（无行无子项才算不存在），其文件照常返回；幽灵规则路径两侧都不沾，NOT_FOUND。
        if (normalized !== this.rootPath && !ctx.dirPathSet.has(normalized)) {
            if (ctx.fileSet.has(normalized)) {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: normalized }));
            }
            if (!hasLiveChild) {
                return Result.err(new AppError("VFS_NOT_FOUND", { path: normalized }));
            }
        }
        // DFS 的直接子项在 rows 里不连续，逐行过滤保序；目录行再按 dirPathSet 滤掉
        // 隐含目录（allDirs 含规则侧隐含目录，rows 的 dir 行来自它）。`row.path ===
        // normalized` 把根行自己挡在外面（rootPath === "/" 列根时根行不能成为自己的子项）。
        const entries: WorkplaceDirEntry[] = [];
        for (const row of view.rows) {
            const rowParent = Path.dirname(row.path);
            if (row.path === normalized || !rowParent.ok || rowParent.value !== normalized) continue;
            const relative = Path.relative(this.rootPath, row.path);
            if (!relative.ok) return Result.err(relative.error);
            if (row.kind === "dir") {
                if (!ctx.dirPathSet.has(row.path)) continue;
                entries.push({ kind: "dir", path: row.path, relativePath: relative.value, mtimeMs: ctx.dirMtimeByPath?.get(row.path) ?? 0, rule: ctx.dirRuleMap.get(row.path), fileCount: fileCountByDir.get(row.path) ?? 0 });
            } else {
                entries.push({ kind: "file", path: row.path, relativePath: relative.value, mtimeMs: ctx.mtimeByPath.get(row.path) ?? 0, inclusionMode: row.inclusionMode, displayState: row.displayState });
            }
        }
        return Result.ok(entries);
    }

    /** nm-style: keep-public — WorkplaceService 端口契约方法；内联等于删端口声明。 */
    relativePath(path: string): Result<string, AppError> {
        return Path.relative(this.rootPath, path);
    }

    async renderFileTree(): Promise<Result<string, AppError>> {
        const live = await this.materializeLiveView();
        if (!live.ok) return Result.err(live.error);
        return Result.ok(live.value.filetreeDisplay);
    }

    /**
   * 读时校验的缓存化评估：采样签名 → 命中直接返回缓存 → 未命中经 entry.inFlight
   * 并发去重计算（context 元数据加载 + evaluate + filetree render）→ 发布时
   * 携带计算**前**采样的 sigs（计算期间有写时下一个读者自愈，脏结果最多存活一次）。
   *
   * 采样口径：vfs 聚合签名（1 条 SQL）+ 根子树规则全量重读按路径排序后的
   * 确定性 JSON 序列化（规则表无版本列且存在同数改写，不做聚合指纹）+
   * smart_sort_rule 全量按 sort_order 排序后的确定性序列化（原始行不编译，
   * core/B-3：增删改/启停/调序智能规则都会反映到签名，改规则后排序即时刷新）。
   */
    private async evaluateCachedView(): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        const cacheKey = this.rootPath;
        // VFS 侧缓存签名：新模型单树全库签名（任何变更都会令签名失效，宁过失效不欠失效）
        const vfs = await this.vfs.computeEntrySignature();
        const dirRules = await this.workplace.listDirRulesUnderPrefix(cacheKey);
        const fileRules = await this.workplace.listFileRulesUnderPrefix(cacheKey);
        dirRules.sort(byKey((r) => r.dirPath));
        fileRules.sort(byKey((r) => r.path));
        // 无条件采样（表小成本可忽略，管理页改规则低频，过度失效可接受）；
        // listOrdered 已按 sort_order 排序，行对象由 repo 字面量构造，序列化确定。
        const smartRuleRows = this.smartRuleRows != null ? await this.smartRuleRows() : [];
        const sigs: WorkplaceViewSigs = { vfs, rules: JSON.stringify([dirRules, fileRules]), smartRules: JSON.stringify(smartRuleRows) };
        const entry = WorkplaceViewCache.ensureEntry(cacheKey);
        // 命中读取（WorkplaceViewCache.getCached 内联）：entry 已发布（四件套齐全）
        // 且三组校验值与刚采样的一致才返回缓存结果，否则 miss 走计算路径。
        if (entry.sigs != null && entry.ctx != null && entry.view != null && entry.filetreeDisplay != null
            && entry.sigs.vfs === sigs.vfs && entry.sigs.rules === sigs.rules && entry.sigs.smartRules === sigs.smartRules) {
            return Result.ok({ ctx: entry.ctx, view: entry.view, filetreeDisplay: entry.filetreeDisplay });
        }
        if (entry.inFlight != null) return entry.inFlight;
        const computing = (async (): Promise<Result<WorkplaceViewCacheValue, AppError>> => {
            // context 元数据加载（原 loadContextMetadata 内联）：不扫文件内容的
            // path/mtime/rules 查询编排，normalize 失败沿 Result 上交。
            const rootPath = this.rootPath;
            // VFS 侧扫描前缀 = 工作区根（子树范围扫描，含根目录行自身）
            const fileMeta = await this.vfs.listFileMetaUnderPrefix(rootPath);
            // 目录行查询提前到 buildWorkplaceDirSet 之前：既要喂给 allDirs，也要
            // 作为「目录真实存在」的判据过滤幽灵规则路径并进 ctx.dirPathSet
            // （listDir 的边界判定用，复用同一条 SQL，零新增查询）。
            const dirPaths = await this.vfs.listDirectoryPathsUnderPrefix(rootPath);
            const dirRules = await this.workplace.listDirRulesUnderPrefix(rootPath);
            const fileRules = await this.workplace.listFileRulesUnderPrefix(rootPath);
            const dirRuleMap = new Map(dirRules.map((r) => [r.dirPath, r]));
            const fileRuleMap = new Map(fileRules.map((r) => [r.path, r]));
            const fileSet = new Set<string>();
            for (const row of fileMeta) {
                const resolved = Path.normalize(row.path);
                if (!resolved.ok) return Result.err(resolved.error);
                fileSet.add(resolved.value);
            }
            // VFS 中真实存在的目录行（normalize 后作判据；喂 allDirs 用同一份数据）
            const dirPathSet = new Set<string>();
            for (const dir of dirPaths) {
                const resolved = Path.normalize(dir);
                if (!resolved.ok) return Result.err(resolved.error);
                dirPathSet.add(resolved.value);
            }
            // 过滤幽灵规则路径：rename/删除残留的规则路径（VFS 目录行与文件都已不存在）若继续喂给
            // buildWorkplaceDirSet，会把早已消失的目录整链渲染进文件树与 `{{$filetree}}` 宏。保留口径：
            // 工作区根路径永远保留；目录规则 P 在 dirPathSet 中、或前缀 `P/` 下仍有 live 文件时保留；
            // 文件规则 P 在 fileSet 中时保留。Path.normalize 失败沿 Result 原样上交调用方。
            const keptPaths: string[] = [];
            const files = [...fileSet];
            for (const raw of [...dirRules.map((r) => r.dirPath), ...fileRules.map((r) => r.path)]) {
                const resolved = Path.normalize(raw);
                if (!resolved.ok) return Result.err(resolved.error);
                const n = resolved.value;
                if (n === rootPath) {
                    keptPaths.push(raw);
                    continue;
                }
                const prefix = `${n}/`;
                const asDirKeep = dirRuleMap.has(n) && (dirPathSet.has(n) || files.some((f) => f.startsWith(prefix)));
                const asFileKeep = fileRuleMap.has(n) && fileSet.has(n);
                if (asDirKeep || asFileKeep) keptPaths.push(raw);
            }
            const mtimeByPath = new Map<string, number>();
            for (const row of fileMeta) {
                mtimeByPath.set(row.path, row.mtimeMs);
            }
            const allDirs = WorkplaceTree.buildDirSet({
                rootPath,
                filePaths: [...fileSet],
                configuredPaths: keptPaths,
            });
            if (!allDirs.ok) return Result.err(allDirs.error);
            for (const dir of dirPathSet) {
                allDirs.value.add(dir);
            }
            const dirMtimeByPath = new Map<string, number>();
            for (const row of await this.vfs.listDirectoryMetaUnderPrefix(rootPath)) {
                dirMtimeByPath.set(row.path, row.mtimeMs);
            }
            // 懒加载（Step 6）：仅当存在 sortField='smart' 的目录规则时才查表编译。
            // 与排序消费端（sortFilesForDir / sortDirPaths）共用同一基线口径——只看
            // sortField、不看 ruleEnabled：disabled 目录规则的排序配置仍生效（与
            // created/updated 的 disabled-仍生效基线对齐），单条规则是否启用由编译
            // 结果决定（disabled 规则不参与编译），不在加载侧预过滤。
            const smartRules = this.smartRules != null && [...dirRuleMap.values()].some((r) => r.sortField === "smart") ? await this.smartRules() : undefined;
            if (smartRules != null && !smartRules.ok) return Result.err(smartRules.error);
            const ctx: WorkplaceRuleContext = {
                dirRuleMap,
                fileRuleMap,
                fileSet,
                mtimeByPath,
                allDirs: allDirs.value,
                dirPathSet,
                smartRules: smartRules?.value,
                dirMtimeByPath,
            };
            const evaluated = WorkplaceRuleEngine.evaluateView(this.rootPath, ctx);
            if (!evaluated.ok) return Result.err(evaluated.error);
            const filetree = WorkplaceFileTree.renderForMacro({
                rootPath: this.rootPath,
                allDirs: ctx.allDirs,
                fileSet: ctx.fileSet,
                dirRuleMap: ctx.dirRuleMap,
                mtimeByPath: ctx.mtimeByPath,
                smartRules: ctx.smartRules,
                dirMtimeByPath: ctx.dirMtimeByPath,
                displayByPath: evaluated.value.displayByPath,
            });
            if (!filetree.ok) return Result.err(filetree.error);
            return Result.ok({ ctx, view: evaluated.value, filetreeDisplay: filetree.value });
        })();
        entry.inFlight = computing;
        try {
            const value = await computing;
            if (!value.ok) return Result.err(value.error);
            WorkplaceViewCache.publish(cacheKey, sigs, value.value);
            return value;
        } finally {
            if (entry.inFlight === computing) entry.inFlight = undefined;
        }
    }
}
