/**
 * 统一取消入口 IPC（signal-abort-scope §五）：`nm:run/abort` 与 `nm:agent/abort`
 * 转发别名。
 *
 * `kind` 选择取消目标类别，`id` 由 renderer 在发起任务时生成并持有：
 * backup / dbmaint / stats 用 runId（uuid）、models 用 providerId、sync 固定
 * `"local"`、compaction 用 sessionId。id 缺省/空串或目标不存在时**静默 ok**
 * （与既有 `nm:agent/abort` 的 no-op 语义一致）；未知 kind 回
 * `IPC_INVALID_ABORT_TARGET`。
 *
 * 取消分派按 kind 直达各域服务取消成员（service-rules §二取消定案）：泛化
 * `abortRegistry` 已收进核心内部（裁决②），desktop 不再持有登记表，本文件
 * 只剩分派面——各域取消成员打到核心编排内部的同一登记表，键空间不变。
 *
 * @module ipc/handlers/run-abort
 */
import { AppError } from "@novel-master/core/common";
import { LogFactory } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";
import type { AgentAbortRequest, IpcResult, RunAbortRequest, RunAbortResponse } from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import type { DesktopNovelMasterRuntime } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { ProviderModelFetchRequests } from "./provider-models.js";
import { IpcResults } from "../ipc-result.js";

const log = LogFactory.create("desktop.ipc.run-abort");
/** 维护域长任务取消成员（登记表常驻行 maintenance：与今天模块级单例同代同实例）。 */
const MaintenanceService = CoreServices.get("maintenanceService");

type RunAbortKind = "backup" | "dbmaint" | "stats" | "models" | "sync" | "compaction";

/** kind → 取消成员；键集合与 shared `RunAbortRequest.kind` 一一对应，成员归属见 §二取消定案。 */
const CANCEL_BY_KIND: Readonly<Record<RunAbortKind, (rt: DesktopNovelMasterRuntime, id: string) => void>> = {
    backup: (_rt, id) => MaintenanceService.cancelBackup(id),
    dbmaint: (_rt, id) => MaintenanceService.cancelDbMaintenance(id),
    stats: (rt, id) => rt.usageStats.cancelStats(id),
    models: (_rt, id) => ProviderModelFetchRequests.abort(id),
    sync: (rt, id) => rt.cloudSyncSeams.service.cancelSync(id),
    compaction: (rt, id) => rt.compactionRun.cancelManualCompaction(id),
};

export const RunAbort = {
    /** `nm:run/abort`：`{ kind, id }` → 按域取消成员直达（runtime 未就绪时静默 no-op）。 */
    async abort(req: RunAbortRequest | undefined): Promise<RunAbortResponse> {
        const kind: unknown = req?.kind;
        // 渲染进程可能传来任意字符串：`Object.hasOwn` 做运行时收窄（不信任 DTO 联合）。
        const cancel = typeof kind === "string" && Object.hasOwn(CANCEL_BY_KIND, kind) ? CANCEL_BY_KIND[kind as RunAbortKind] : null;
        if (cancel == null) {
            return IpcResults.err(FormatIpcError.format(new AppError("IPC_INVALID_ABORT_TARGET", { detail: `unknown kind: ${String(kind)}` })));
        }
        const id = req?.id;
        if (id == null || id === "") {
            return IpcResults.ok(null);
        }
        const built = await DesktopRuntimeSingleton.get();
        if (!built.ok) {
            log.warn("abort before runtime ready", { kind, id, error: built.error });
            return IpcResults.ok(null);
        }
        cancel(built.value, id);
        return IpcResults.ok(null);
    },

    /** `nm:agent/abort` 转发别名：改调核心 `AgentTurnService.abortRun`（R14 取消成员）。 */
    async abortAlias(req: AgentAbortRequest): Promise<IpcResult<void>> {
        const built = await DesktopRuntimeSingleton.get();
        // runtime 未就位时无在途 run 可中断，留痕后返回（与 agent.ts abort 同口径）。
        if (!built.ok) {
            log.warn("abort before runtime ready", { sessionId: req.sessionId, error: built.error });
            return IpcResults.ok(undefined);
        }
        const aborted = await built.value.agentTurn.abortRun(req.sessionId);
        // 中断信号只负责发出；失败留痕（不向 renderer 回错，与 agent.ts abort 同口径）。
        if (!aborted.ok) {
            log.warn("agent abort failed", { sessionId: req.sessionId, error: aborted.error });
        }
        return IpcResults.ok(undefined);
    },
} as const;
