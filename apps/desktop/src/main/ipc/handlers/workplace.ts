/**
 * Workplace IPC handlers — buildListRows, entry rules.
 *
 * 列表行在应用端组装：文件树服务取根下全部条目元信息，智能排序规则编译后经
 * `WorkplaceEval.evaluate` 评估一次，`buildListRows` 纯推导平铺行。
 *
 * @module ipc/handlers/workplace
 */
import type {
    IpcResult,
    WorkplaceBuildListRowsRequest,
    WorkplaceCycleInclusionRequest,
    WorkplaceCycleInclusionResponse,
    WorkplaceGetRuleRequest,
    WorkplaceGetRuleResponse,
    WorkplaceListRowDto,
    WorkplaceToggleDirRuleRequest,
    WorkplaceToggleDirRuleResponse,
    WorkplaceUpdateRuleRequest,
} from "../../../../shared/ipc-types.js";
import type { VfsEntryRule } from "@novel-master/core/model/vfs";
import { AppError, Path, Result, WorkplaceEval } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";
import { WorkspaceMutatedForwarder } from "../forward-workspace-mutated.js";
import { IpcResults } from "../ipc-result.js";

const VfsService = CoreServices.get("vfsService");
const VfsMetaService = CoreServices.get("vfsMetaService");
const SmartSortRuleService = CoreServices.get("smartSortRuleService");

/** 经父目录列目录读出条目当前规则（条目不存在返回 VFS_NOT_FOUND）。 */
async function readEntryRule(path: string): Promise<Result<VfsEntryRule, AppError>> {
    const parent = Path.dirname(path);
    if (!parent.ok) {
        return Result.err(parent.error);
    }
    const listed = await VfsService.ls(parent.value);
    if (!listed.ok) {
        return Result.err(listed.error);
    }
    const entry = listed.value.find((meta) => meta.path === path);
    return entry != null ? Result.ok(entry.rule) : Result.err(new AppError("VFS_NOT_FOUND", { path }));
}

export const Workplace = {
    async buildListRows(req: WorkplaceBuildListRowsRequest): Promise<IpcResult<WorkplaceListRowDto[]>> {
        return IpcResults.from(async () => {
            const tree = await VfsService.tree(req.rootPath);
            if (!tree.ok) {
                return Result.err(tree.error);
            }
            const rules = await SmartSortRuleService.queryByParams({});
            if (!rules.ok) {
                return Result.err(rules.error);
            }
            const compiled = WorkplaceEval.compileSmartSortRules(rules.value);
            if (!compiled.ok) {
                return Result.err(compiled.error);
            }
            const view = WorkplaceEval.evaluate(req.rootPath, tree.value, compiled.value);
            if (!view.ok) {
                return Result.err(view.error);
            }
            const data: WorkplaceListRowDto[] = WorkplaceEval.buildListRows(view.value).map((row) => {
                const relative = Path.relative(req.rootPath, row.path);
                const relativePath = relative.ok ? relative.value : Path.basename(row.path);
                const parent = Path.dirname(row.path);
                const parentPath = parent.ok ? parent.value : "/";
                if (row.kind === "file") {
                    return { ...row, name: Path.basename(row.path), parentPath, relativePath };
                }
                return { ...row, parentPath, relativePath };
            });
            return Result.ok(data);
        });
    },

    /** 更新条目规则：整份覆盖条目元信息上的规则。 */
    async updateRule(req: WorkplaceUpdateRuleRequest): Promise<IpcResult<void>> {
        return IpcResults.from(async () => {
            const updated = await VfsMetaService.update(req.path, req.rule);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            WorkspaceMutatedForwarder.notify({ changedDirs: [req.path] });
            return Result.ok(undefined);
        });
    },

    /** 读取条目当前规则（走文件树 ls 元信息）。 */
    async getRule(req: WorkplaceGetRuleRequest): Promise<IpcResult<WorkplaceGetRuleResponse>> {
        const rule = await readEntryRule(req.path);
        return IpcResults.from(rule.map((value) => ({ rule: value })));
    },

    /** 切换文件纳入方式：读当前规则 → nextInclusionMode → 写回。 */
    async cycleInclusion(req: WorkplaceCycleInclusionRequest): Promise<IpcResult<WorkplaceCycleInclusionResponse>> {
        return IpcResults.from(async () => {
            const current = await readEntryRule(req.path);
            if (!current.ok) {
                return Result.err(current.error);
            }
            if (current.value.kind !== "file") {
                return Result.err(new AppError("VFS_IS_DIRECTORY", { path: req.path }));
            }
            const nextMode = WorkplaceEval.nextInclusionMode(current.value.inclusionMode);
            const nextRule: VfsEntryRule = { kind: "file", inclusionMode: nextMode };
            const updated = await VfsMetaService.update(req.path, nextRule);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            WorkspaceMutatedForwarder.notify({ changedDirs: [req.path] });
            return Result.ok({ inclusionMode: nextMode });
        });
    },

    /** 开关目录规则：读当前规则 → 取反 enabled → 写回（根目录规则不可关闭）。 */
    async toggleDirRule(req: WorkplaceToggleDirRuleRequest): Promise<IpcResult<WorkplaceToggleDirRuleResponse>> {
        return IpcResults.from(async () => {
            const current = await readEntryRule(req.path);
            if (!current.ok) {
                return Result.err(current.error);
            }
            if (current.value.kind !== "directory") {
                return Result.err(new AppError("VFS_NOT_A_DIRECTORY", { path: req.path }));
            }
            const enabled = !current.value.enabled;
            if (enabled || req.path !== req.rootPath) {
                const nextRule: VfsEntryRule = { kind: "directory", enabled, sortField: current.value.sortField, sortOrder: current.value.sortOrder, headCount: current.value.headCount, tailCount: current.value.tailCount, fillPolicy: current.value.fillPolicy };
                const updated = await VfsMetaService.update(req.path, nextRule);
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                WorkspaceMutatedForwarder.notify({ changedDirs: [req.path] });
                return Result.ok({ enabled });
            }
            return Result.err(new AppError("WORKPLACE_ROOT_RULE_LOCKED", { descriptor: { key: "ui.vfs.root_rule_locked" } }));
        });
    },
} as const;
