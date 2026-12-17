/**
 * Workplace manager.
 *
 * 统一路径模型：工作区根绝对路径（rootPath）是每个用到它的方法的首个参数，
 * 规则行以树内绝对路径为键；VFS 扫描、规则读取、缓存键共用该根。实现自
 * `api/service/workplace` 门面原样下沉（只换宿主）；门面只保留应用在调的方法，
 * `listDirRules`/`renderFileTree` 等仅内部消费的方法随实现落在本管理器。
 *
 * @module domain/manager/workplace/workplace.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repository/workplace/impl/sqlite-workplace.repository.js";
import { SqliteSmartSortRuleRepository } from "@/internal/domain/repository/smart-sort-rule/impl/sqlite-smart-sort-rule.repository.js";
import { Path } from "@/api/common/path.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "@/api/model/workplace/default-dir-rule.js";
import { WorkplaceTree } from "@/internal/domain/component/workplace/workplace-tree.js";
import { WorkplaceMaterializeEngine } from "@/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import { WorkplaceFileTree } from "@/internal/domain/component/workplace/workplace-file-tree.js";
import { WorkplaceRuleEngine } from "@/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import type { SetDirRuleInput, SetFileRuleInput, WorkplaceDirEntry, WorkplaceDirRule, WorkplaceListRow } from "@/api/model/workplace/workplace-types.js";
import type { WorkplaceRuleContext, WorkplaceRuleView } from "@/api/model/workplace/workplace-rule-view.js";
import type { WorkplaceLiveView, WorkplacePersistBlock } from "@/api/model/workplace/workplace-views.js";
import { type WorkplaceViewCacheValue, type WorkplaceViewSigs } from "@/internal/domain/manager/workplace/workplace-view-cache.manager.js";

/**
 * Workplace 能力契约：规则读写、视图物化、目录列取（管理器层的原子能力接口，
 * 自原 model/workplace/workplace.ts 归位）。
 *
 * 实现是本文件的 {@link WorkplaceManager}；消费方经内部行 workplaceManager、
 * R3 已登记的跨管理器边（chat→workplace）或 api/service 门面取用。
 *
 * 统一路径模型：无 scope 维度，工作区根绝对路径（rootPath）是每个用到它的
 * 方法的首个参数，规则行以树内绝对路径为键（dir_rule 的
 * dir_path / file_rule 的 path），方法入参均为该坐标系下的绝对路径。
 */
export interface WorkplacePort {
    setDirRule(rootPath: string, input: SetDirRuleInput): Promise<Result<void, AppError>>;

    getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>>;

    /** 拉取根子树内全部目录规则行（工具侧一次取全量、内存求差集用）。 */
    listDirRules(rootPath: string): Promise<Result<WorkplaceDirRule[], AppError>>;

    setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>>;

    /** 删除绝对路径及其子路径下的 workplace 纳入/目录规则（VFS 删除后清理 Explorer 幽灵目录）。 */
    deleteRules(pathPrefix: string): Promise<Result<void, AppError>>;

    /**
   * 批量重命名绝对路径及其子路径下的规则（rename 目录时用）。
   *
   * 一条 SQL UPDATE 替代逐条 get+set，70 文件目录从 ~1s 降到几 ms。
   */
    renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>>;

    /**
   * 评估规则视图（不含文件正文）。
   * 供常驻工作区 assemble 在空 `rule_snapshot` 时写入快照。
   */
    evaluateRuleView(rootPath: string): Promise<Result<WorkplaceRuleView, AppError>>;

    /** 工作区列表行。 */
    buildListRows(rootPath: string): Promise<Result<WorkplaceListRow[], AppError>>;

    /**
   * 某目录的直接子项（UI 列表一次调用拿齐：纳入状态、展示状态、目录规则、
   * 文件数、mtime，顺序即排序结果）。
   *
   * 口径：目录行只出 VFS 真实目录行；文件只出 live 文件；幽灵规则路径不产行。
   * 边界：`dir` 只接受 `rootPath` 自身或它子树内的目录，子树之外（含 `rootPath`
   * 的祖先）报 `VFS_INVALID_PATH`；`dir` 不是目录行且不是根 → `VFS_NOT_FOUND`；
   * `dir` 指向文件 → `VFS_NOT_A_DIRECTORY`；根 `/` 永远合法。无目录行但前缀下
   * 有 live 文件的隐含目录放行（对齐 `vfs.list`：无行无子项才算不存在）。无规则
   * 行的目录 `rule` 为 undefined（消费侧按默认目录规则 DEFAULT_WORKPLACE_DIR_RULE 处理）。
   * 条目携带必填 `relativePath`（相对 `rootPath`，仅用于展示）。
   */
    listDir(rootPath: string, dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>;

    /**
   * `path` 相对工作区根 `rootPath` 的展示用相对路径（同步纯方法，无 IO）。
   * `path` 不在 `rootPath` 之下报路径错误；`path === rootPath` 返回空串。
   */
    relativePath(rootPath: string, path: string): Result<string, AppError>;

    /**
   * `{{$filetree}}` 宏树。
   */
    renderFileTree(rootPath: string): Promise<Result<string, AppError>>;
}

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

export class WorkplaceManager implements WorkplacePort {
    // 对象装配拍板②：依赖在类内部、用的时候才取——仓储经事务入口 repos 行取件
    // （this.repos.get 按类现造）；smart 规则两 provider 改取 smartSortRule
    // 行（类内不存和某一代绑定的实例）。本类登记内部行 workplaceManager（零参构造，
    // 负责人追加定稿「不做按参数现造的行」），rootPath 是每个用到它的方法的首个数据参数。
    private get repos() { return CoreContainer.get("repositoryManager"); }

    /** 评估链 L1 缓存槽（一行一代：install 换代清缓存即冷缓存，与原 WeakMap 以连接为键语义一致）。 */
    private get workplaceViewCache() { return CoreContainer.get("workplaceViewCacheSlot"); }

    async setDirRule(rootPath: string, input: SetDirRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.dirPath);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const dirPath = resolved.value;
        if (input.ruleEnabled === false && dirPath === rootPath) {
            return Result.err(new AppError("WORKPLACE_ROOT_RULE_LOCKED", { detail: "cannot disable rules on root directory" }));
        }
        const existingRule = await this.repos.get(SqliteWorkplaceRepository).findDirRule(dirPath);
        if (!existingRule.ok) {
            return Result.err(existingRule.error);
        }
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
        const upserted = await this.repos.get(SqliteWorkplaceRepository).upsertDirRule(rule);
        if (!upserted.ok) {
            return Result.err(upserted.error);
        }
        return Result.ok(undefined);
    }

    async getDirRule(dirPath: string): Promise<Result<WorkplaceDirRule | undefined, AppError>> {
        const resolved = Path.normalize(dirPath);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const normalized = resolved.value;
        const rule = await this.repos.get(SqliteWorkplaceRepository).findDirRule(normalized);
        if (!rule.ok) {
            return Result.err(rule.error);
        }
        return Result.ok(rule.value ?? undefined);
    }

    // nm-style: keep-public — WorkplacePort 端口契约方法（本文件接口声明，本类 implements 该端口）：tool 域 overflow-sink / builtin-tool-context / curl-tool 经就地窄切片消费；内联等于删端口声明与实现，接口直接编译失败。
    async listDirRules(rootPath: string): Promise<Result<WorkplaceDirRule[], AppError>> {
        return this.repos.get(SqliteWorkplaceRepository).listDirRulesUnderPrefix(rootPath);
    }

    async setFileRule(input: SetFileRuleInput): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(input.path);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const upserted = await this.repos.get(SqliteWorkplaceRepository).upsertFileRule({ path: resolved.value, inclusionMode: input.inclusionMode });
        if (!upserted.ok) {
            return Result.err(upserted.error);
        }
        return Result.ok(undefined);
    }

    // nm-style: keep-public — WorkplaceManager 删除规则原语：会话删除补偿链与测试失败注入消费，端口/管理器边界保留。
    async deleteRules(pathPrefix: string): Promise<Result<void, AppError>> {
        const resolved = Path.normalize(pathPrefix);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const deleted = await this.repos.get(SqliteWorkplaceRepository).deleteRulesUnderPrefix(resolved.value);
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(undefined);
    }

    async renameRules(oldPrefix: string, newPrefix: string): Promise<Result<void, AppError>> {
        const oldResolved = Path.normalize(oldPrefix);
        if (!oldResolved.ok) {
            return Result.err(oldResolved.error);
        }
        const newResolved = Path.normalize(newPrefix);
        if (!newResolved.ok) {
            return Result.err(newResolved.error);
        }
        const renamed = await this.repos.get(SqliteWorkplaceRepository).renameRulesUnderPrefix(oldResolved.value, newResolved.value);
        if (!renamed.ok) {
            return Result.err(renamed.error);
        }
        return Result.ok(undefined);
    }

    /** 实现内部函数（不在 WorkplacePort 端口上）：buildListRows / renderFileTree 的共享取数管线（conn 级缓存 + inFlight 去重）。 */
    async materializeLiveView(rootPath: string): Promise<Result<WorkplaceLiveView, AppError>> {
        // 并发去重由 conn 级缓存 entry.inFlight 承接（升级为跨实例，语义等价于
        // 原实例级 liveViewInFlight 的合并行为）。
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        return Result.ok({ listRows: value.value.view.rows, filetreeDisplay: value.value.filetreeDisplay });
    }

    /** 实现内部函数（不在 WorkplacePort 端口上）：持久 workplace 块物化（直读 VFS 的 live materialize）。 */
    // nm-style: keep-public — 测试接缝：run 链已不调它（agent-runner-captured-block 钉 callCount=0），
    // workplace-materialize / workplace-list-order 两份测试直接对拍物化产物与 DFS 顺序（断言意图不变）；
    // 物化语义由 WorkplaceMaterializeEngine 单测与这里两处覆盖，实现内部函数保留为测试支持 API。
    async materializePersistBlock(rootPath: string): Promise<Result<WorkplacePersistBlock, AppError>> {
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        // 缓存命中时复用缓存 ctx 的 mtimeByPath：mtime 变化必然改变 vfs 签名
        // 触发整条重算，读-改-写一致性不受损。
        const workplaceDisplay = await WorkplaceMaterializeEngine.materializeBlockFromView(value.value.view, value.value.ctx.mtimeByPath);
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

    async buildListRows(rootPath: string): Promise<Result<WorkplaceListRow[], AppError>> {
        const live = await this.materializeLiveView(rootPath);
        if (!live.ok) {
            return Result.err(live.error);
        }
        return Result.ok([...live.value.listRows]);
    }

    // nm-style: keep-public — WorkplacePort 端口契约方法（workplace.port.ts），mobile VfsListManager.reloadRows 单点消费；端口方法不能内联进调用方，内联等于删端口声明
    async listDir(rootPath: string, dir: string): Promise<Result<WorkplaceDirEntry[], AppError>> {
        const resolved = Path.normalize(dir);
        if (!resolved.ok) {
            return Result.err(resolved.error);
        }
        const normalized = resolved.value;
        // 必填 relativePath 的参照点是 rootPath：子树之外（含 rootPath 的祖先）无法换算，入口即拒。
        if (!Path.hasPrefix(normalized, rootPath)) {
            return Result.err(new AppError("VFS_INVALID_PATH", { path: normalized, detail: `Directory ${normalized} is outside workplace root ${rootPath}` }));
        }
        const value = await this.evaluateCachedView(rootPath);
        if (!value.ok) {
            return Result.err(value.error);
        }
        const { ctx, view } = value.value;
        const childPrefix = `${normalized}/`;
        const fileCountByDir = new Map<string, number>();
        let hasLiveChild = false;
        for (const file of ctx.fileSet) {
            if (file.startsWith(childPrefix)) {
                hasLiveChild = true;
            }
            const parent = Path.dirname(file);
            if (!parent.ok) {
                continue;
            }
            fileCountByDir.set(parent.value, (fileCountByDir.get(parent.value) ?? 0) + 1);
        }
        // 边界口径：根永远合法；文件行 → VFS_NOT_A_DIRECTORY；非真实目录行且前缀下
        // 无 live 文件 → VFS_NOT_FOUND。隐含目录（无目录行但有 live 文件）放行——对齐
        // vfs.list 语义（无行无子项才算不存在），其文件照常返回；幽灵规则路径两侧都不沾，NOT_FOUND。
        if (normalized !== rootPath && !ctx.dirPathSet.has(normalized)) {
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
            if (row.path === normalized || !rowParent.ok || rowParent.value !== normalized) {
                continue;
            }
            const relative = Path.relative(rootPath, row.path);
            if (!relative.ok) {
                return Result.err(relative.error);
            }
            if (row.kind === "dir") {
                if (!ctx.dirPathSet.has(row.path)) {
                    continue;
                }
                entries.push({ kind: "dir", path: row.path, relativePath: relative.value, mtimeMs: ctx.dirMtimeByPath?.get(row.path) ?? 0, rule: ctx.dirRuleMap.get(row.path), fileCount: fileCountByDir.get(row.path) ?? 0 });
            } else {
                entries.push({ kind: "file", path: row.path, relativePath: relative.value, mtimeMs: ctx.mtimeByPath.get(row.path) ?? 0, inclusionMode: row.inclusionMode, displayState: row.displayState });
            }
        }
        return Result.ok(entries);
    }

    /** nm-style: keep-public — WorkplacePort 端口契约方法；内联等于删端口声明。 */
    relativePath(rootPath: string, path: string): Result<string, AppError> {
        return Path.relative(rootPath, path);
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
   * 采样口径：vfs 聚合签名（1 条 SQL）+ 根子树规则全量重读按路径排序后的
   * 确定性 JSON 序列化（规则表无版本列且存在同数改写，不做聚合指纹）+
   * smart_sort_rule 全量按 sort_order 排序后的确定性序列化（原始行不编译，
   * core/B-3：增删改/启停/调序智能规则都会反映到签名，改规则后排序即时刷新）。
   */
    private async evaluateCachedView(rootPath: string): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        const cacheKey = rootPath;
        // VFS 侧缓存签名：新模型单树全库签名（任何变更都会令签名失效，宁过失效不欠失效）
        const vfsSignature = await this.repos.get(SqliteVfsEntryRepository).computeEntrySignature();
        if (!vfsSignature.ok) {
            return Result.err(vfsSignature.error);
        }
        const vfs = vfsSignature.value;
        const dirRulesResult = await this.repos.get(SqliteWorkplaceRepository).listDirRulesUnderPrefix(cacheKey);
        if (!dirRulesResult.ok) {
            return Result.err(dirRulesResult.error);
        }
        const fileRulesResult = await this.repos.get(SqliteWorkplaceRepository).listFileRulesUnderPrefix(cacheKey);
        if (!fileRulesResult.ok) {
            return Result.err(fileRulesResult.error);
        }
        const dirRules = dirRulesResult.value;
        const fileRules = fileRulesResult.value;
        dirRules.sort(byKey((r) => r.dirPath));
        fileRules.sort(byKey((r) => r.path));
        // 无条件采样（表小成本可忽略，管理页改规则低频，过度失效可接受）；
        // listOrdered 已按 sort_order 排序，行对象由 repo 字面量构造，序列化确定。
        const smartRuleRows = await this.repos.get(SqliteSmartSortRuleRepository).listOrdered();
        if (!smartRuleRows.ok) {
            return Result.err(smartRuleRows.error);
        }
        const sigs: WorkplaceViewSigs = { vfs, rules: JSON.stringify([dirRules, fileRules]), smartRules: JSON.stringify(smartRuleRows.value) };
        const entry = this.workplaceViewCache.ensureEntry(cacheKey);
        // 命中读取（WorkplaceViewCache.getCached 内联）：entry 已发布（四件套齐全）
        // 且三组校验值与刚采样的一致才返回缓存结果，否则 miss 走计算路径。
        if (entry.sigs != null && entry.ctx != null && entry.view != null && entry.filetreeDisplay != null
            && entry.sigs.vfs === sigs.vfs && entry.sigs.rules === sigs.rules && entry.sigs.smartRules === sigs.smartRules) {
            return Result.ok({ ctx: entry.ctx, view: entry.view, filetreeDisplay: entry.filetreeDisplay });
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
            this.workplaceViewCache.publish(cacheKey, sigs, value.value);
            return value;
        } finally {
            if (entry.inFlight === computing) {
                entry.inFlight = undefined;
            }
        }
    }

    // 缓存未命中时的全量计算：调用即返回进行中的 Promise，evaluateCachedView
    // 把它挂进 entry.inFlight 做并发去重（原内联 async 箭头函数提成方法，消掉 IIFE 站点）。
    // nm-style: keep-local — 本方法承载 in-flight 并发去重不变量：返回的 Promise 身份被捕获进 entry.inFlight 做同代合并，内联回调用点必须包成立即调用的 async 箭头（立即函数门拦），单引用是形态代价不是待内联信号。
    private async computeFreshView(rootPath: string): Promise<Result<WorkplaceViewCacheValue, AppError>> {
        // context 元数据加载（原 loadContextMetadata 内联）：不扫文件内容的
        // path/mtime/rules 查询编排，normalize 失败沿 Result 上交。
        // VFS 侧扫描前缀 = 工作区根（子树范围扫描，含根目录行自身）
        const fileMetaResult = await this.repos.get(SqliteVfsEntryRepository).listFileMetaUnderPrefix(rootPath);
        if (!fileMetaResult.ok) {
            return Result.err(fileMetaResult.error);
        }
        const fileMeta = fileMetaResult.value;
        // 目录行查询提前到 buildWorkplaceDirSet 之前：既要喂给 allDirs，也要
        // 作为「目录真实存在」的判据过滤幽灵规则路径并进 ctx.dirPathSet
        // （listDir 的边界判定用，复用同一条 SQL，零新增查询）。
        const dirPathsResult = await this.repos.get(SqliteVfsEntryRepository).listDirectoryPathsUnderPrefix(rootPath);
        if (!dirPathsResult.ok) {
            return Result.err(dirPathsResult.error);
        }
        const dirPaths = dirPathsResult.value;
        const dirRulesResult = await this.repos.get(SqliteWorkplaceRepository).listDirRulesUnderPrefix(rootPath);
        if (!dirRulesResult.ok) {
            return Result.err(dirRulesResult.error);
        }
        const fileRulesResult = await this.repos.get(SqliteWorkplaceRepository).listFileRulesUnderPrefix(rootPath);
        if (!fileRulesResult.ok) {
            return Result.err(fileRulesResult.error);
        }
        const dirRules = dirRulesResult.value;
        const fileRules = fileRulesResult.value;
        const dirRuleMap = new Map(dirRules.map((r) => [r.dirPath, r]));
        const fileRuleMap = new Map(fileRules.map((r) => [r.path, r]));
        const fileSet = new Set<string>();
        for (const row of fileMeta) {
            const resolved = Path.normalize(row.path);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            fileSet.add(resolved.value);
        }
        // VFS 中真实存在的目录行（normalize 后作判据；喂 allDirs 用同一份数据）
        const dirPathSet = new Set<string>();
        for (const dir of dirPaths) {
            const resolved = Path.normalize(dir);
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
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
            if (!resolved.ok) {
                return Result.err(resolved.error);
            }
            const n = resolved.value;
            if (n === rootPath) {
                keptPaths.push(raw);
                continue;
            }
            const prefix = `${n}/`;
            const asDirKeep = dirRuleMap.has(n) && (dirPathSet.has(n) || files.some((f) => f.startsWith(prefix)));
            const asFileKeep = fileRuleMap.has(n) && fileSet.has(n);
            if (asDirKeep || asFileKeep) {
                keptPaths.push(raw);
            }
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
        if (!allDirs.ok) {
            return Result.err(allDirs.error);
        }
        for (const dir of dirPathSet) {
            allDirs.value.add(dir);
        }
        const dirMtimeByPath = new Map<string, number>();
        const dirMeta = await this.repos.get(SqliteVfsEntryRepository).listDirectoryMetaUnderPrefix(rootPath);
        if (!dirMeta.ok) {
            return Result.err(dirMeta.error);
        }
        for (const row of dirMeta.value) {
            dirMtimeByPath.set(row.path, row.mtimeMs);
        }
        // 懒加载（Step 6）：仅当存在 sortField='smart' 的目录规则时才查表编译。
        // 与排序消费端（sortFilesForDir / sortDirPaths）共用同一基线口径——只看
        // sortField、不看 ruleEnabled：disabled 目录规则的排序配置仍生效（与
        // created/updated 的 disabled-仍生效基线对齐），单条规则是否启用由编译
        // 结果决定（disabled 规则不参与编译），不在加载侧预过滤。
        const smartRules = [...dirRuleMap.values()].some((r) => r.sortField === "smart") ? await CoreContainer.get("smartSortRuleService").listCompiledRules() : undefined;
        if (smartRules != null && !smartRules.ok) {
            return Result.err(smartRules.error);
        }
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
        const evaluated = WorkplaceRuleEngine.evaluateView(rootPath, ctx);
        if (!evaluated.ok) {
            return Result.err(evaluated.error);
        }
        const filetree = WorkplaceFileTree.renderForMacro({
            rootPath,
            allDirs: ctx.allDirs,
            fileSet: ctx.fileSet,
            dirRuleMap: ctx.dirRuleMap,
            mtimeByPath: ctx.mtimeByPath,
            smartRules: ctx.smartRules,
            dirMtimeByPath: ctx.dirMtimeByPath,
            displayByPath: evaluated.value.displayByPath,
        });
        if (!filetree.ok) {
            return Result.err(filetree.error);
        }
        return Result.ok({ ctx, view: evaluated.value, filetreeDisplay: filetree.value });
    }
}
