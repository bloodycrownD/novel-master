/**
 * 云同步 IPC 处理器：配置、测试连接、Pull/Push。编排（互斥/取消登记/记账/换代
 * 时序）在核心 flow manager（R12）；本文件只做端上调度与 IPC 转码。
 */
import type {
    CloudSyncConfigDto,
    CloudSyncLocalStatusDto,
    CloudSyncPullResult,
    CloudSyncPushRequest,
    CloudSyncPushResult,
    CloudSyncSetConfigRequest,
    IpcResult,
} from "../../../../shared/ipc-types.js";
import { CloudSyncService } from "../../services/cloud-sync.service.js";
import { maintenanceBusy } from "../../services/db-maintenance-busy.js";
import { FormatIpcError } from "../ipc-error.js";
import { IpcResults } from "../ipc-result.js";

export const CloudSync = {
    async getConfig(): Promise<IpcResult<CloudSyncConfigDto>> {
        try {
            const serviceR = await CloudSyncService.get();
            // runtime 装配的已知失败沿 Result 到达（错误通道迁移七期），就地转码。
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const service = serviceR.value;
            return IpcResults.from(await service.getConfig());
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setConfig(req: CloudSyncSetConfigRequest): Promise<IpcResult<void>> {
        try {
            const serviceR = await CloudSyncService.get();
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const service = serviceR.value;
            const r = await service.setConfig(req);
            if (!r.ok) return IpcResults.err(FormatIpcError.format(r.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async setEnabled(enabled: boolean): Promise<IpcResult<void>> {
        try {
            const serviceR = await CloudSyncService.get();
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const service = serviceR.value;
            await service.setEnabled(enabled);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async testConnection(): Promise<IpcResult<void>> {
        try {
            const serviceR = await CloudSyncService.get();
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const service = serviceR.value;
            const r = await service.testConnection();
            if (!r.ok) return IpcResults.err(FormatIpcError.format(r.error));
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async getLocalStatus(): Promise<IpcResult<CloudSyncLocalStatusDto>> {
        try {
            const serviceR = await CloudSyncService.get();
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const service = serviceR.value;
            const status = await service.getLocalStatus();
            if (!status.ok) return IpcResults.err(FormatIpcError.format(status.error));
            return { ok: true, data: status.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    /**
   * 云同步 pull：编排（`syncBusy` 互斥、`ABORT_KEY.cloudSync("local")` 取消登记、
   * 记账、换代时序）已下沉核心 flow manager（R12）；本 handler 只持 ic-20 外层
   * 令牌覆盖「库文件已替换、rebootstrap 尚未完成」的重建窗口（service 的
   * `onDatabaseReplaced` 回调在核心时序内驱动 rebootstrap，release 严格在
   * syncNow 返回之后）。
   *
   * 取消（renderer 经 `nm:run/abort` kind=sync 派核心 `cancelSync`）以 AbortError
   * 沿异常通道上行，由下方 catch 经 FormatIpcError 映射 IPC_ABORTED——与旧
   * RunScope cancelled 分支同语义。
   */
    async pull(): Promise<IpcResult<CloudSyncPullResult>> {
        maintenanceBusy.acquire();
        try {
            const serviceR = await CloudSyncService.get();
            if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
            const pulled = await serviceR.value.pull();
            if (!pulled.ok) return IpcResults.err(FormatIpcError.format(pulled.error));
            return { ok: true, data: pulled.value };
        } catch (err) {
            // 取消（AbortError）/业务失败/未知异常统一转码（error-matrix-final：
            // 控制流哨兵已退役；formatIpcError 对 abort-like 映射 IPC_ABORTED）。
            return IpcResults.err(FormatIpcError.format(err));
        } finally {
            maintenanceBusy.release();
        }
    },

    /**
   * 云同步 push：编排下沉核心 flow manager（记账/互斥/取消登记）；push 无
   * rebootstrap，ic-20 外层令牌不设，由 service 的 syncBusy 覆盖。
   */
    async push(req?: CloudSyncPushRequest): Promise<IpcResult<CloudSyncPushResult>> {
        const serviceR = await CloudSyncService.get();
        if (!serviceR.ok) return IpcResults.err(FormatIpcError.format(serviceR.error));
        try {
            const pushed = await serviceR.value.push({ forceOverwriteRemote: req?.forceOverwriteRemote });
            if (!pushed.ok) return IpcResults.err(FormatIpcError.format(pushed.error));
            return { ok: true, data: pushed.value };
        } catch (err) {
            // 取消（AbortError）/业务失败/未知异常统一转码，同 pull。
            return IpcResults.err(FormatIpcError.format(err));
        }
    },
} as const;
