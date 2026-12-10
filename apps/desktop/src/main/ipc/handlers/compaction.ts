/**
 * 手动压缩 IPC —— R21：编排（`ABORT_KEY.compaction(sessionId)` scope 登记与
 * 独占 claim、入口 + hide 前两道检查点、`getHideStartDepth` 读深度、
 * `trigger:'manual'`、finally 反注册）住核心 `runManualCompaction`（hide-message
 * + kkv 清理 + token cache 失效），桌面差异语义由 `cancel` 数据参数逐字承载；
 * handler 边界只剩 AGENT_RUN_IN_FLIGHT 预检、composer status 刷新与
 * `RunScope.abortable` 三分派转码。
 *
 * 成功后触发 composer status 刷新（置位/压缩同口径：project∪annotate）。
 *
 * 2026-10-07 起与置位走同一条实现路径（对齐 handleMessagesSetFloor）：核心操作
 * 落库即返回，**不做任何显式暖机**——token 读数交给 renderer chip 的常规两阶段
 * 刷新（估算首帧 + 后台精确升级）自然跟进。UI 读数不时间敏感，跳变/短暂旧值可
 * 接受（用户重新拍板放宽了「压缩跳变也消掉」的旧口径）。
 *
 * **run 在途门禁**：Agent 回合在跑时拒绝手动压缩（与置位/回滚/分叉的 running
 * 拦截同口径）。判活源复用 {@link isDesktopSessionRunInFlight}（core run 单元
 * isRunActive，判据写在 agent.ts）。renderer 侧**不做**预拦截：包装函数在模块级，
 * 拿不到组件的 running 态，所以 main 侧门禁是唯一守卫；renderer 现有
 * `!result.ok → showToast(result.error.message)` 链路会自动弹出这里的文案，零改动。
 *
 * namespace 注：本文件按文件名应叫 `Compaction`，为与 core 压缩域符号
 * （`CompactionRunService` / `CompactionConditionsService` 等）保持距离，按内容
 * 主体起名 `CompactionIpc`（§9.7 冲突逃生口；handler-registry 以此名绑定）。
 */
import { AppError } from "@novel-master/core/common";
import type {
    CompactionManualRequest,
    IpcResult,
} from "../../../../shared/ipc-types.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { ComposerStatusRefresh } from "../../services/notify-composer-status-after-kkv-clear.js";
import { FormatIpcError } from "../format-ipc-error.js";
import { IpcResults } from "../ipc-result.js";
import { RunScope } from "../run-scope.js";
import { Agent } from "./agent.js";

export const CompactionIpc = {
    /**
   * 手动压缩 IPC（R21）：timeout 180s、独占 claim（key 固定为 sessionId，同会话
   * 并发压缩时第二个请求不得覆盖在途 scope）与冲突错误由 `cancel` 数据参数逐字
   * 承载，scope 与两道检查点住核心编排。`hide → token cache 失效 → KKV 清理` 与
   * 批量 `hideRange`/`showRange` 是**不可中断尾段**——中途抛错会留下「消息已隐藏、
   * 缓存未清」的半应用态，所以取消只承诺「真正开始前可取消」。
   */
    async handleManual(req: CompactionManualRequest): Promise<IpcResult<{ ok: boolean }>> {
        const built = await DesktopRuntimeSingleton.get();
        // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
        if (!built.ok) return IpcResults.err(FormatIpcError.format(built.error));
        const rt = built.value;
        // run 在途即拒：压缩是 hide-message 式的可见性重排，落在回合中段会与
        // core 那边「回合内前缀冻结」的自动压缩语义打架。返回既有 IpcResult 失败
        // 分支（不引入 data 层 reason 字段，IPC 契约零变更）。
        if (Agent.isDesktopSessionRunInFlight(rt, req.sessionId)) {
            return IpcResults.err({
                // 机器码走 SCREAMING_SNAKE，与 `IpcErrorPayload.code` 家族其余成员一致
                //（同语义先例 `AGENT_BUSY`）。
                code: "AGENT_RUN_IN_FLIGHT",
                message: "Agent 运行中无法压缩",
            });
        }
        // cancel 现值逐字（spec §二 R21）：{timeoutMs: 180_000, exclusive: true,
        // conflictError: 压缩进行中}。completed{ok:true} 即压缩成功，刷新 composer
        // status（端上投影，留 handler）；其余三态交边界三分派转码。
        return RunScope.abortable(async () => {
            const outcome = await rt.compactionRun.runManualCompaction({ projectId: req.projectId, sessionId: req.sessionId, cancel: { timeoutMs: 180_000, exclusive: true, conflictError: new AppError("CLI_INVALID_ARGUMENT", { detail: "压缩进行中，请稍后再试" }) } });
            if (outcome.kind === "completed" && outcome.value.ok) {
                // 置位/压缩：project∪annotate；禁止终态强制 []
                await ComposerStatusRefresh.afterFloorOrCompaction({ projectId: req.projectId, sessionId: req.sessionId });
            }
            return outcome;
        });
    },
} as const;
