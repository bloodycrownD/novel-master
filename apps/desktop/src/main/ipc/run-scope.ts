/**
 * 桌面长任务 IPC 边界的 Outcome 三分派转码出口（signal-abort-scope §五）。
 *
 * 编排下沉核心后（service-rules §二取消定案），scope 创建、`ABORT_KEY.*` 登记、
 * deadline 与独占 claim 全部住进核心服务成员内部（`cancel` 数据参数承载差异），
 * desktop 侧只剩 handler 边界的收口形态：核心编排返回 `Outcome<T>` →
 * `RunScope.abortable` 三分派——`cancelled`/`replaced` 转 `throw AbortError.create()`
 * （再经 `formatIpcError` 映射 `IPC_ABORTED`）、`failed` 转 `throw e`、`completed`
 * 正常返回。本文件是这条转码通道的唯一主人。
 *
 * 两条硬约束不变：
 * - **禁止**在边界套竞速早 settle：备份导入 / 云同步 pull 这类多资源补偿链必须
 *   与底层流程同生命周期（spec §五策略表）；核心编排内部的取消检查点即其边界。
 * - 取消是控制流信号不是业务错误：核心编排用 `Outcome`，`Result` 只装业务失败。
 *
 * @module ipc/run-scope
 */
import { AbortError } from "@novel-master/core/common";
import { Outcome } from "@novel-master/core/common";
import { LogFactory } from "@novel-master/core/common";
import type { IpcResult } from "../../../shared/ipc-types.js";
import { FormatIpcError } from "./format-ipc-error.js";
import { IpcResults } from "./ipc-result.js";

const log = LogFactory.create("desktop.ipc.run-scope");

export const RunScope = {
    /**
   * 核心编排 `Outcome` → IPC 边界三分派转码。
   *
   * `cancelled`/`replaced` 在边界转异常交统一错误出口 `formatIpcError`
   * （映射 `IPC_ABORTED`）；`failed` 的业务失败同通道转码。
   */
    async abortable<T>(doWork: () => Promise<Outcome<T>>): Promise<IpcResult<T>> {
        try {
            const outcome = await doWork();
            // 控制流在 handler 边界转异常：取消/替换 → AbortError、业务失败 → throw e。
            // 两者都交给统一错误出口 formatIpcError（取消映射 IPC_ABORTED）。
            return Outcome.match(outcome, {
                completed: (value) => IpcResults.ok(value),
                cancelled: (reason) => {
                    log.info("run aborted", { reason, phase: "handler" });
                    throw AbortError.create(); // nm-throw: keep — 本项目 IPC 取消约定（P4 协议）：IpcResult 线格式无「取消」表达，可中止 handler 统一边界转码，依赖方 formatIpcError 映射 IPC_ABORTED
                },
                replaced: () => {
                    log.info("run replaced", { phase: "handler" });
                    throw AbortError.create(); // nm-throw: keep — 本项目 IPC 取消约定（P4 协议）：同上，replaced 亦映射 IPC_ABORTED
                },
                failed: (error) => {
                    // nm-throw: keep — 本项目 IPC handler 边界转码约定（signal-abort-scope §五三分派）：failed 的业务失败在此转 throw，依赖方是同函数 catch，收进 formatIpcError 转码，与上方 cancelled/replaced 分支同款
                    throw error;
                },
            });
        } catch (err) {
            // 取消 / 业务失败 / 未知异常统一转码（error-matrix-final：控制流哨兵已退役）。
            return IpcResults.err(FormatIpcError.format(err));
        }
    },
} as const;
