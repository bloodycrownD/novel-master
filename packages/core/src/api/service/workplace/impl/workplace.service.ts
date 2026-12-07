/**
 * Default workplace service.
 *
 * 统一路径模型（变更点 35）：服务绑定工作区根绝对路径（rootPath），规则行以树内
 * 绝对路径为键；VFS 扫描、规则读取、缓存键共用该根。
 *
 * @module domain/manager/workplace/workplace.service
 */

import { AppError } from "@/internal/errors/app-error.js";
import { Result } from "@/internal/errors/either.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import { Path } from "@/internal/common/path.js";
import type { WorkplaceRepository } from "@/internal/domain/repo/workplace/port/workplace.port.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/internal/domain/model/workplace/default-dir-rule.js";
import { WorkplaceTree } from "@/internal/domain/component/workplace/workplace-tree.js";
import { WorkplaceMaterializeEngine } from "@/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import { WorkplaceFileTree } from "@/internal/domain/component/workplace/workplace-file-tree.js";
import { WorkplaceRuleEngine } from "@/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import type { SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "@/internal/domain/model/workplace/workplace-types.js";
import type { WorkplaceRuleContext, WorkplaceRuleView } from "@/internal/domain/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplaceMaterialized, WorkplacePersistBlock, WorkplaceService } from "@/internal/domain/model/workplace/workplace.js";
import type { SmartRuleRowsProvider, SmartRulesProvider } from "@/internal/domain/model/workplace/workplace.js";
import { WorkplaceViewCache, type WorkplaceViewCacheValue, type WorkplaceViewSigs } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";

/** Dependencies for {@link DefaultWorkplaceService}. */
interface WorkplaceServiceDeps {
    /** 工作区根绝对路径（如 `/projects/{pid}/sessions/{sid}/workplace`）。 */
    readonly rootPath: string;
    /** conn 级 L1 memo 的 WeakMap key（见 workplace-view-cache.ts）。 */
    readonly conn: TdbcConnection;
    readonly vfs: VfsEntryRepository;
    readonly workplace: WorkplaceRepository;
    /** 懒加载智能规则 provider；缺省时 smart 排序退化为自然排序（D4）。 */
    readonly smartRules?: SmartRulesProvider;
    /** 智能规则原始行 provider（L1 签名采样，core/B-3）；缺省时该来源不参与失效。 */
    readonly smartRuleRows?: SmartRuleRowsProvider;
}

/**
 * Workplace service backed by vfs_entry and workplace tables.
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

export class DefaultWorkplaceService implements WorkplaceService {
    readonly rootPath: string;

    constructor(private readonly deps: WorkplaceServiceDeps) {
        this.rootPath = deps.rootPath;
    }

    async setDirRule(input: SetDirRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.dirPath);
        if (!resolved.ok) return Result.err(resolved.error);
        const dirPath = resolved.value;
        if (input.ruleEnabled === false && dirPath === this.rootPath) {
            return Result.err(new AppError("WORKPLACE_ROOT_RULE_LOCKED", { detail: "cannot disable rules on root directory" }));
        }
        const existingRule = await this.deps.workplace.findDirRule(dirPath);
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
        const upserted = await this.deps.workplace.upsertDirRule(rule);
        if (!upserted.ok) return Result.err(upserted.error);
        return Result.ok(undefined);
    }

    async getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>> {
        const resolved = Path.normalize(dirPath);
        if (!resolved.ok) return Result.err(resolved.error);
        const normalized = resolved.value;
        const rule = await this.deps.workplace.findDirRule(normalized);
        if (!rule.ok) return Result.err(rule.error);
        return Result.ok(rule.value ?? undefined);
    }

    async listDirRules(): Promise<WorkplaceDirRule[]> {
        return this.deps.workplace.listDirRulesUnderPrefix(this.rootPath);
    }

    async setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        if (!resolved.ok) return Result.err(resolved.error);
        const upserted = await this.deps.workplace.upsertFileRule({ path: resolved.value, inclusionMode: input.inclusionMode });
        if (!upserted.ok) return Result.err(upserted.error);
        return Result.ok(undefined);
    }

    async deleteRules(pathPrefix: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(pathPrefix);
        if (!resolved.ok) return Result.err(resolved.error);
        const deleted = await this.deps.workplace.deleteRulesUnderPrefix(resolved.value);
        if (!deleted.ok) return Result.err(deleted.error);
        return Result.ok(undefined);
    }

    async renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        const oldResolved = Path.normalize(oldPrefix);
        if (!oldResolved.ok) return Result.err(oldResolved.error);
        const newResolved = Path.normalize(newPrefix);
        if (!newResolved.ok) return Result.err(newResolved.error);
        const renamed = await this.deps.workplace.renameRulesUnderPrefix(oldResolved.value, newResolved.value);
        if (!renamed.ok) return Result.err(renamed.error);
        return Result.ok(undefined);
    }

    /** @deprecated 使用 {@link materializeLiveView} / {@link materializePersistBlock}。 */
    async materialize(): Promise<Result<WorkplaceMaterialized, AppError>> {
        const [live, persist] = await Promise.all([this.materializeLiveView(), this.materializePersistBlock()]);
        if (!live.ok) return Result.err(live.error);
        if (!persist.ok) return Result.err(persist.error);
        return Result.ok({
            listRows: live.value.listRows,
            workplaceDisplay: persist.value.workplaceDisplay,
            filetreeDisplay: live.value.filetreeDisplay,
        });
    }

    async materializeLiveView(): Promise<Result<WorkplaceLiveView, AppError>> {
        // 并发去重由 conn 级缓存 entry.inFlight 承接（升级为跨实例，语义等价于
        // 原实例级 liveViewInFlight 的合并行为）。
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        return Result.ok({ listRows: value.value.view.rows, filetreeDisplay: value.value.filetreeDisplay });
    }

    async materializePersistBlock(): Promise<Result<WorkplacePersistBlock, AppError>> {
        const value = await this.evaluateCachedView();
        if (!value.ok) return Result.err(value.error);
        // 缓存命中时复用缓存 ctx 的 mtimeByPath：mtime 变化必然改变 vfs 签名
        // 触发整条重算，读-改-写一致性不受损。
        const workplaceDisplay = await WorkplaceMaterializeEngine.materializeBlockFromView(value.value.view, this.deps.vfs, value.value.ctx.mtimeByPath);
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

    /** nm-style: keep-public — WorkplaceService 端口契约方法；内联等于删端口声明。 */
    async renderDisplay(): Promise<Result<string, AppError>> {
        const block = await this.materializePersistBlock();
        if (!block.ok) return Result.err(block.error);
        return Result.ok(block.value.workplaceDisplay);
    }

    async renderFileTree(): Promise<Result<string, AppError>> {
        const live = await this.materializeLiveView();
        if (!live.ok) return Result.err(live.error);
        return Result.ok(live.value.filetreeDisplay);
    }

    /**
   * 读时校验的缓存化评估：采样签名 → 命中直接返回缓存 → 未命中经 entry.inFlight
   * 并发去重计算（loadContextMetadata + evaluate + filetree render）→ 发布时
   * 携带计算**前**采样的 sigs（计算期间有写时下一个读者自愈，脏结果最多存活一次）。
   *
   * 采样口径：vfs 聚合签名（1 条 SQL）+ 根子树规则全量重读按路径排序后的
   * 确定性 JSON 序列化（规则表无版本列且存在同数改写，不做聚合指纹）+
   * smart_sort_rule 全量按 sort_order 排序后的确定性序列化（原始行不编译，
   * core/B-3：增删改/启停/调序智能规则都会反映到签名，改规则后排序即时刷新）。
   */
    private async evaluateCachedView(): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        const conn = this.deps.conn;
        const cacheKey = this.rootPath;
        // VFS 侧缓存签名：新模型单树全库签名（任何变更都会令签名失效，宁过失效不欠失效）
        const vfs = await this.deps.vfs.computeEntrySignature();
        const dirRules = await this.deps.workplace.listDirRulesUnderPrefix(cacheKey);
        const fileRules = await this.deps.workplace.listFileRulesUnderPrefix(cacheKey);
        dirRules.sort(byKey((r) => r.dirPath));
        fileRules.sort(byKey((r) => r.path));
        // 无条件采样（表小成本可忽略，管理页改规则低频，过度失效可接受）；
        // listOrdered 已按 sort_order 排序，行对象由 repo 字面量构造，序列化确定。
        const smartRuleRows = this.deps.smartRuleRows != null ? await this.deps.smartRuleRows() : [];
        const sigs: WorkplaceViewSigs = { vfs, rules: JSON.stringify([dirRules, fileRules]), smartRules: JSON.stringify(smartRuleRows) };
        const entry = WorkplaceViewCache.ensureEntry(conn, cacheKey);
        const cached = WorkplaceViewCache.getCached(entry, sigs);
        if (cached != null) return Result.ok(cached);
        if (entry.inFlight != null) return entry.inFlight;
        const computing = (async (): Promise<Result<WorkplaceViewCacheValue, AppError>> => {
            const ctx = await this.loadContextMetadata();
            if (!ctx.ok) return Result.err(ctx.error);
            const evaluated = WorkplaceRuleEngine.evaluateView(this.rootPath, ctx.value);
            if (!evaluated.ok) return Result.err(evaluated.error);
            const filetree = WorkplaceFileTree.renderForMacro({
                rootPath: this.rootPath,
                allDirs: ctx.value.allDirs,
                fileSet: ctx.value.fileSet,
                dirRuleMap: ctx.value.dirRuleMap,
                mtimeByPath: ctx.value.mtimeByPath,
                smartRules: ctx.value.smartRules,
                dirMtimeByPath: ctx.value.dirMtimeByPath,
                displayByPath: evaluated.value.displayByPath,
            });
            if (!filetree.ok) return Result.err(filetree.error);
            return Result.ok({ ctx: ctx.value, view: evaluated.value, filetreeDisplay: filetree.value });
        })();
        entry.inFlight = computing;
        try {
            const value = await computing;
            if (!value.ok) return Result.err(value.error);
            WorkplaceViewCache.publish(conn, cacheKey, sigs, value.value);
            return value;
        } finally {
            if (entry.inFlight === computing) entry.inFlight = undefined;
        }
    }

    /**
   * Loads path/mtime/rules context without scanning file content.
   *
   * nm-style: keep-local — 独立读盘管线：文件/目录/规则/智能规则的查询编排成 WorkplaceRuleContext，
   * 内联进 evaluateCachedView 的 inFlight 闭包会把 IO 阶段与并发去重状态机搅在一起。
   */
    private async loadContextMetadata(): Promise<Result<WorkplaceRuleContext, AppError>> {
        const rootPath = this.rootPath;
        // VFS 侧扫描前缀 = 工作区根（子树范围扫描，含根目录行自身）
        const fileMeta = await this.deps.vfs.listFileMetaUnderPrefix(rootPath);
        // 目录行查询提前到 buildWorkplaceDirSet 之前：既要喂给 allDirs，也要
        // 作为「目录真实存在」的判据过滤幽灵规则路径并进 ctx.dirPathSet
        // （listDir 的边界判定用，复用同一条 SQL，零新增查询）。
        const dirPaths = await this.deps.vfs.listDirectoryPathsUnderPrefix(rootPath);
        const dirRules = await this.deps.workplace.listDirRulesUnderPrefix(rootPath);
        const fileRules = await this.deps.workplace.listFileRulesUnderPrefix(rootPath);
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
        for (const row of await this.deps.vfs.listDirectoryMetaUnderPrefix(rootPath)) {
            dirMtimeByPath.set(row.path, row.mtimeMs);
        }
        // 懒加载（Step 6）：仅当存在 sortField='smart' 的目录规则时才查表编译。
        // 与排序消费端（sortFilesForDir / sortDirPaths）共用同一基线口径——只看
        // sortField、不看 ruleEnabled：disabled 目录规则的排序配置仍生效（与
        // created/updated 的 disabled-仍生效基线对齐），单条规则是否启用由编译
        // 结果决定（disabled 规则不参与编译），不在加载侧预过滤。
        const smartRules = this.deps.smartRules != null && [...dirRuleMap.values()].some((r) => r.sortField === "smart") ? await this.deps.smartRules() : undefined;
        if (smartRules != null && !smartRules.ok) return Result.err(smartRules.error);
        return Result.ok({
            dirRuleMap,
            fileRuleMap,
            fileSet,
            mtimeByPath,
            allDirs: allDirs.value,
            dirPathSet,
            smartRules: smartRules?.value,
            dirMtimeByPath,
        });
    }
}
