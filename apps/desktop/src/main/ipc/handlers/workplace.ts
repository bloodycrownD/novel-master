/**
 * Workplace IPC handlers — buildListRows, directory/file rules.
 *
 * @module ipc/handlers/workplace
 */
import type {
    IpcResult,
    WorkplaceBuildListRowsRequest,
    WorkplaceGetDirRuleRequest,
    WorkplaceListRowDto,
    WorkplaceSetDirRuleRequest,
    WorkplaceSetFileRuleRequest,
} from "../../../../shared/ipc-types.js";
import { WorkplaceOpsService } from "@novel-master/core/service/workplace";
import { Path } from "@novel-master/core/common";
import { VfsRoots } from "@novel-master/core/model/vfs";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { WorkspaceMutatedForwarder } from "../forward-workspace-mutated.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";

export const Workplace = {
    /**
   * 规则保存后：evaluate→写 rule_snapshot canon→clear file_cache。
   * workplace 差集 suggest 已废止。
   *
   * 镜像注：mobile 同名入口在 apps/mobile/src/services/workplace-rule-delta-draft.service.ts。
   * 两端形态不同（本端从会话 workplace 根解析 sessionId，mobile 由调用方传入已解析的
   * workplace/sessionId），共同语义只有 core 的 refreshRuleSnapshot（RuleSnapshot.refresh 转调）调用，故不收敛。
   */
    async refreshRuleSnapshotAfterRuleChange(rt: DesktopNovelMasterRuntime, rootPath: string): Promise<void> {
        // 反推下沉核心层（VfsRoots.sessionContextOfPath），并保持「精确等于会话
        // 工作区根」才刷新的口径：会话根之下的元数据文件等非 workplace 根路径不刷新。
        const session = VfsRoots.sessionContextOfPath(rootPath);
        if (session == null || rootPath !== VfsRoots.sessionWorkplace(session.projectId, session.sessionId)) {
            return;
        }
        await WorkplaceOpsService.refreshRuleSnapshot(session.sessionId, {
            sessionKkv: rt.sessionKkv,
            workplace: rt.workplace(rootPath),
        });
    },

    async buildListRows(req: WorkplaceBuildListRowsRequest): Promise<IpcResult<WorkplaceListRowDto[]>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            // DTO 映射层：core 行只带绝对路径，名字 / 父目录 / 相对路径这三个渲染期
            // 同步消费的字段在这里补齐（显示用，不许当路径用）。
            const workplace = built.value.workplace(req.rootPath);
            const rows = await workplace.buildListRows();
            if (!rows.ok) return IpcResults.err(FormatIpcError.format(rows.error));
            const data: WorkplaceListRowDto[] = rows.value.map((row) => {
                // 行必在面板根子树内（buildListRows 契约），relativePath / dirname 的
                // Err 不可达；兜底退文件名 / 全树根，同 displayRelative 的 null 语义。
                const relative = workplace.relativePath(row.path);
                const relativePath = relative.ok ? relative.value : Path.basename(row.path);
                const parent = Path.dirname(row.path);
                const parentPath = parent.ok ? parent.value : "/";
                if (row.kind === "file") return { ...row, name: Path.basename(row.path), parentPath, relativePath };
                return { ...row, parentPath, relativePath };
            });
            return { ok: true, data };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setDirRule(req: WorkplaceSetDirRuleRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            await rt.workplace(req.rootPath).setDirRule({
                dirPath: req.dirPath,
                ruleEnabled: req.ruleEnabled,
                sortField: req.sortField,
                sortOrder: req.sortOrder,
                headCount: req.headCount,
                tailCount: req.tailCount,
                fillPolicy: req.fillPolicy,
            });
            WorkspaceMutatedForwarder.notify({ changedDirs: [req.dirPath] });
            await Workplace.refreshRuleSnapshotAfterRuleChange(rt, req.rootPath);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setFileRule(req: WorkplaceSetFileRuleRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            await rt.workplace(req.rootPath).setFileRule({
                path: req.path,
                inclusionMode: req.inclusionMode,
            });
            WorkspaceMutatedForwarder.notify({ changedDirs: [req.path] });
            await Workplace.refreshRuleSnapshotAfterRuleChange(rt, req.rootPath);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async getDirRule(req: WorkplaceGetDirRuleRequest): Promise<IpcResult<WorkplaceSetDirRuleRequest | null>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const rule = await rt.workplace(req.rootPath).getDirRule(req.dirPath);
            if (!rule.ok) return IpcResults.err(FormatIpcError.format(rule.error));
            if (rule.value == null) {
                return { ok: true, data: null };
            }
            const rawFillPolicy = rule.value.fillPolicy;
            let fillPolicy: WorkplaceSetDirRuleRequest["fillPolicy"];
            if (rawFillPolicy === "full") {
                fillPolicy = "hidden";
            } else if (rawFillPolicy === "hidden" || rawFillPolicy === "filename" || rawFillPolicy === "header") {
                fillPolicy = rawFillPolicy;
            }
            return {
                ok: true,
                data: {
                    rootPath: req.rootPath,
                    dirPath: rule.value.dirPath,
                    ruleEnabled: rule.value.ruleEnabled,
                    sortField: rule.value.sortField,
                    sortOrder: rule.value.sortOrder,
                    headCount: rule.value.headCount,
                    tailCount: rule.value.tailCount,
                    fillPolicy,
                },
            };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;

