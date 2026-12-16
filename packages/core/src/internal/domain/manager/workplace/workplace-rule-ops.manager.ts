/**
 * Workplace 规则操作编排管理器（R4 定名五成员 + 下一态查询）。
 *
 * 规则族两端各写一份的合并单源：desktop vfs.ts 的 rename 编排（kind 判定 → 通道
 * 分派 → 目录迁移规则）与 mobile vfs-entry.service 的 renameEntry/cycleFileInclusion/
 * toggleDirRuleEnabled/moveBatch。业务编排住本管理器；workplace 形参用结构切片
 * （定案②：调用方按自己的根构造实例传入，管理器不持根状态）；会话通道不直接依赖
 * 服务——经注入适配器 sessionChannel（BatchIngestWriter 同款先例），通道判读
 * （统一 tool turn 旗标 + sessionContextOfPath）随编排进核心内部（§一表 31）。
 *
 * 批量移动的 toast / 错误文案映射不进核心：成员返回结构化 failures，由端上
 * hook 映射文案（展示面）；批次末 composer 投影刷新同样留两端（R20 先例），
 * 成员返回 moved 计数由端上刷。
 *
 * @module internal/domain/manager/workplace/workplace-rule-ops
 */

import { Path } from "@/api/common/path.js";
import { AppError, AppErrorOps } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import type { VfsEntryMeta } from "@/api/model/vfs/vfs-entry-meta.js";
import type { InclusionMode, SetDirRuleInput } from "@/api/model/workplace/workplace-types.js";
import { VfsInclusionCycle } from "@/internal/domain/component/workplace/vfs-inclusion-cycle.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { userVfsUnifiedToolTurnFlag } from "@/internal/infra/config/user-vfs-unified-tool-turn.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { WorkplacePort } from "@/internal/domain/manager/workplace/workplace.manager.js";

/** 本管理器消费的 workplace 能力切片（定案②；应用侧门面满足该切片）。根锁判定用的 rootPath 随参数上传（服务不再绑定根）。 */
export type WorkplaceRuleOpsSlice = Pick<WorkplacePort, "setDirRule" | "setFileRule" | "renameRules">;

/**
 * 会话通道 rename 适配器（端上注入）：desktop 包 executeSessionOp 调 userVfsTurn.rename、
 * mobile 经 userVfsTurnManager.sessionRenameFile，`skipComposerStatusRefresh` 是 mobile
 * 批量移动的批次末统一投影开关（desktop 单项 rename 无此选项，忽略即可）。
 */
export type SessionRenameChannel = (p: { readonly sessionId: string; readonly oldPath: string; readonly newPath: string; readonly skipComposerStatusRefresh?: boolean }) => Promise<Result<void, AppError>>;

/** {@link WorkplaceRuleOps.migrateRulesForRename} 参数。单树 VFS 不进参数（workplace 域不引 vfs 域——R3 账上无 manager:workplace → manager:vfs 边）：编排体内经取件口取登记表 `vfs` 行的现造函数（两端调用方原先传入的 `rt.vfs()` / `this.vfs()` 与行体同源）。 */
export type MigrateRulesForRenameParams = {
    readonly workplace: WorkplaceRuleOpsSlice | null;
    readonly oldPath: string;
    readonly newPath: string;
    /** 已知条目类型（mobile 调用方持有）；缺省由核心在 rename 前查（旧路径消失后查不到）。 */
    readonly isDir?: boolean;
    /** 会话通道适配器；缺省（或旗标关闭 / 源路径不在会话子树）走普通通道移动。 */
    readonly session?: SessionRenameChannel;
};

/** 批量移动的单项失败（结构化：文案映射留端上 hook）。 */
export type BatchMoveFailure =
    | { readonly path: string; readonly reason: "self" }
    | { readonly path: string; readonly reason: "protected"; readonly message: string }
    | { readonly path: string; readonly reason: "exists"; readonly error: AppError }
    | { readonly path: string; readonly reason: "error"; readonly error: unknown };

/** {@link WorkplaceRuleOps.moveEntriesBatch} 参数。 */
export type MoveEntriesBatchParams = {
    readonly workplace: WorkplaceRuleOpsSlice | null;
    readonly paths: readonly string[];
    readonly targetDir: string;
    /** 条目类型速查（mobile hook 现算持有）；`dir` 值或 dirPathSet 命中都算目录。 */
    readonly kindByPath?: ReadonlyMap<string, "dir" | "file">;
    readonly dirPathSet?: ReadonlySet<string>;
    /** 当前浏览目录：被移动目录命中时经 onDirRemapped 通知端上重映射。 */
    readonly currentPath?: string;
    /** 保护路径判定（端上注入；返回文案字符串即拦下，null 放行）。 */
    readonly isProtectedPath?: (path: string) => string | null;
    readonly onDirRemapped?: (oldPath: string, newPath: string) => void;
    readonly session?: SessionRenameChannel;
};

/** 批量移动汇总：moved / skipped 计数 + 结构化失败清单（文案映射留端上）。 */
export type MoveEntriesBatchReport = {
    readonly moved: number;
    readonly skipped: number;
    readonly failures: readonly BatchMoveFailure[];
};

// nm-style: keep-public — 唯一生产消费在 core api 服务（workplace-ops.service 的 R4 规则族成员逐方法转调，编排住管理器），检测器生产口径不含 packages/core/src/api 层引用故计 0，不可删。
export const WorkplaceRuleOps = {
    /** 下一纳入态（auto→show→hide 循环；菜单「下一步」文案与写规则同一来源）。 */
    nextInclusionMode(current: InclusionMode): InclusionMode {
        return VfsInclusionCycle.cycledFrom(current);
    },

    /** 循环文件纳入态并写规则（auto→show→hide→auto）；写失败沿 Result 上行。 */
    async cycleFileInclusion(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode }): Promise<Result<InclusionMode, AppError>> {
        const next = VfsInclusionCycle.cycledFrom(p.currentMode);
        const saved = await p.workplace.setFileRule({path: p.path, inclusionMode: next});
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        return Result.ok(next);
    },

    /** 切换目录规则启用（根目录规则不可关闭，rootPath 即工作区根）；写失败沿 Result 上行。 */
    async toggleDirRuleEnabled(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirPath: string; readonly currentlyEnabled: boolean }): Promise<Result<boolean, AppError>> {
        const nextEnabled = !p.currentlyEnabled;
        if (!nextEnabled && p.dirPath === p.rootPath) {
            return Result.err(new AppError("WORKPLACE_ROOT_RULE_LOCKED", {descriptor: {key: "ui.vfs.root_rule_locked"}}));
        }
        const ruled = await p.workplace.setDirRule(p.rootPath, {dirPath: p.dirPath, ruleEnabled: nextEnabled});
        if (!ruled.ok) {
            return Result.err(ruled.error);
        }
        return Result.ok(nextEnabled);
    },

    /**
   * 改名编排：kind 判定（调用方已知则直用，否则 rename 前查——执行后旧路径已消失，
   * parent list 查不到）→ 通道分派移动（统一 tool turn 旗标开启且源路径在会话子树
   * → 注入的会话适配器；否则普通移动）→ 目录迁移 workplace 规则。
   * 规则迁移失败沿 `Result.err` 回传、不推翻改名（改名本体已成功）：desktop 转
   * IPC 错误、mobile 出 toast 后仍按改名成功呈现——两端既定差异由调用方处理。
   */
    async migrateRulesForRename(p: MigrateRulesForRenameParams): Promise<Result<void, AppError>> {
        let isDir = p.isDir;
        if (isDir === undefined) {
            // findKindBeforeRename 的异步壳（组件拆纯后壳住调用方）：kind 必须在 rename
            // 前探测——执行后旧路径条目已消失，parent list 里查不到；查不到按「非目录」
            // 处理，不迁移规则。
            const parentDir = Path.dirname(p.oldPath);
            if (!parentDir.ok) {
                return Result.err(parentDir.error);
            }
            const siblings = await CoreContainer.get("vfsManager").ls(parentDir.value);
            if (!siblings.ok) {
                return Result.err(siblings.error);
            }
            isDir = siblings.value.find((e: VfsEntryMeta) => e.path === p.oldPath)?.kind === "directory";
        }
        const sessionCtx = userVfsUnifiedToolTurnFlag.isEnabled() ? VfsRoots.sessionContextOfPath(p.oldPath) : null;
        let renamed: Result<void, AppError>;
        if (sessionCtx != null && p.session != null) {
            renamed = await p.session({sessionId: sessionCtx.sessionId, oldPath: p.oldPath, newPath: p.newPath});
        } else {
            renamed = await CoreContainer.get("vfsManager").mv(p.oldPath, p.newPath);
        }
        if (!renamed.ok) {
            return Result.err(renamed.error);
        }
        if (isDir && p.workplace != null) {
            const migrated = await p.workplace.renameRules(p.oldPath, p.newPath);
            if (!migrated.ok) {
                return Result.err(migrated.error);
            }
        }
        return Result.ok(undefined);
    },

    /** 新建目录随建默认规则（Core merge 语义，表单由端上映射）；spec R4 定名成员。 */
    async setDefaultDirRule(p: { readonly workplace: WorkplaceRuleOpsSlice; readonly rootPath: string; readonly dirRule: SetDirRuleInput }): Promise<Result<void, AppError>> {
        return p.workplace.setDirRule(p.rootPath, p.dirRule);
    },

    /**
   * 批量移动：逐项自交与祖先拦截、目标合成、保护路径校验、单项失败计 skipped 并
   * 记入 failures（不中断批次）；目录改名迁移规则并回报当前目录重映射。通道分派
   * 随逐项编排进核心（会话通道批量恒 `skipComposerStatusRefresh: true`，投影由
   * 端上按返回的 moved 计数在批次末统一刷一次）。`newPath === sourcePath` 的
   * 自身项跳过且不计 skipped（与两端现行为一致）。
   */
    async moveEntriesBatch(p: MoveEntriesBatchParams): Promise<MoveEntriesBatchReport> {
        let moved = 0;
        let skipped = 0;
        const failures: BatchMoveFailure[] = [];
        const session = p.session;
        for (const sourcePath of p.paths) {
            // 自交与祖先拦截：目标等于源自身或落在源子树。
            if (Path.hasPrefix(p.targetDir, sourcePath)) {
                failures.push({path: sourcePath, reason: "self"});
                skipped += 1;
                continue;
            }
            const destination = Path.join(p.targetDir, Path.basename(sourcePath));
            if (!destination.ok) {
                failures.push({path: sourcePath, reason: "error", error: destination.error});
                skipped += 1;
                continue;
            }
            const newPath = destination.value;
            if (newPath === sourcePath) {
                continue;
            }
            const kind = p.kindByPath?.get(sourcePath);
            const isDir = kind === "dir" || (p.dirPathSet?.has(sourcePath) ?? false);
            const protectReason = p.isProtectedPath?.(sourcePath) ?? null;
            if (protectReason != null) {
                failures.push({path: sourcePath, reason: "protected", message: protectReason});
                skipped += 1;
                continue;
            }
            try {
                const renamed = await this.migrateRulesForRename({
                    workplace: p.workplace,
                    oldPath: sourcePath,
                    newPath,
                    isDir,
                    session: session == null ? undefined : (q) => session({sessionId: q.sessionId, oldPath: q.oldPath, newPath: q.newPath, skipComposerStatusRefresh: true}),
                });
                if (!renamed.ok) {
                    const exists = AppErrorOps.is(renamed.error, "VFS_ALREADY_EXISTS");
                    failures.push(exists ? {path: sourcePath, reason: "exists", error: renamed.error} : {path: sourcePath, reason: "error", error: renamed.error});
                    skipped += 1;
                    continue;
                }
                if (isDir && (p.currentPath === sourcePath || p.currentPath?.startsWith(`${sourcePath}/`))) {
                    p.onDirRemapped?.(sourcePath, newPath);
                }
                moved += 1;
            } catch (err) {
                failures.push({path: sourcePath, reason: "error", error: err});
                skipped += 1;
            }
        }
        return {moved, skipped, failures};
    },
} as const;
