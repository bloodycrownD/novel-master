/**
 * 取消链路 IPC 测试（signal-abort-scope T-S21 / T-S15 主进程侧）：
 *
 * - `nm:run/abort`：未知 kind → `IPC_INVALID_ABORT_TARGET`；id 缺省/空串静默 ok
 *   且不触发取消分派；合法 `{kind,id}` 分派到对应域取消成员（service-rules §二
 *   取消定案：泛化 abortRegistry 撤出 runtime，各域取消成员直达核心编排内部的
 *   同一登记表，键空间不变）；`nm:agent/abort` 转发别名改调 `agentTurn.abortRun`。
 * - `models`（R19 壳层）：fetch 调核心 `fetchByProviderId(providerId)`，等它在途
 *   请求的 Outcome；失败错误键原样上行；取消分支 → `IPC_ABORTED`。
 * - `usageStats` 异步段同样在 100ms 内 settle 并释放登记（登记面住核心
 *   queryStats，替身按同契约镜写：runId 登记 → checkpoint 判停 → settle 释放）。
 *
 * runtime 走 module hook（与 usage-stats-ipc.test.ts 同范式）：先把
 * desktop-runtime-singleton 重定向到 run-abort-runtime-stub.mjs，再动态导入
 * handler。renderer 按钮断言属 Step 14 UI（本分片不含 renderer 文件），这里
 * 只锁 preload 白名单（IpcChannel 收敛）与主进程契约。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { afterEach, describe, it } from "node:test";

import { type AbortScope } from "@novel-master/core/model/abort";
import { AbortScopeFactory } from "@novel-master/core/common";
import { AppError, Result } from "@novel-master/core/common";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：原出口单例 MaintenanceService 已删（方案「行名」表），行名 maintenance（常驻行），经登记表取——与生产 handler 模块级取的是同一实例，方法级替身仍生效。
const MaintenanceService = CoreServices.get("maintenanceService");
import { IPC_CHANNELS, type IpcChannel } from "../shared/ipc-types.js";

register(new URL("./run-abort-runtime-hook.mjs", import.meta.url));
const { RunAbort } = await import("../src/main/ipc/handlers/run-abort.js");
const { UsageStats } = await import("../src/main/ipc/handlers/usage-stats.js");
const { Models, ModelFetchRequests } = await import("../src/main/ipc/handlers/models.js");
const { RunScope } = await import("../src/main/ipc/run-scope.js");

/** 各域取消成员的分派记录（替身；backup/dbmaint 走 MaintenanceService 方法替身，见 dispatchSpies）。 */
type DispatchCalls = {
    stats: string[];
    models: string[];
    sync: string[];
    compaction: string[];
    agent: string[];
};

type StubRuntime = {
    usageStats: Record<string, unknown>;
    models: Record<string, unknown>;
    cloudSyncSeams: { readonly service: { readonly cancelSync: (id: string) => void } };
    compactionRun: { readonly cancelManualCompaction: (sessionId: string) => void };
    agentTurn: { readonly abortRun: (sessionId: string) => Promise<unknown> };
};

const SUMMARY = {
    calls: 1,
    promptTokens: 10,
    completionTokens: 20,
    totalTokens: 30,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    billedInputTokens: 10,
    avgFirstTokenMs: null,
    avgTokensPerSecond: null,
};

function installRuntime(overrides: Partial<StubRuntime> = {}): { rt: StubRuntime; calls: DispatchCalls } {
    const calls: DispatchCalls = { stats: [], models: [], sync: [], compaction: [], agent: [] };
    const rt: StubRuntime = {
        usageStats: { cancelStats: (id: string) => { calls.stats.push(id); } },
        models: {},
        cloudSyncSeams: { service: { cancelSync: (id: string) => { calls.sync.push(id); } } },
        compactionRun: { cancelManualCompaction: (sessionId: string) => { calls.compaction.push(sessionId); } },
        agentTurn: { abortRun: async (sessionId: string) => { calls.agent.push(sessionId); return Result.ok(undefined); } },
        ...overrides,
    };
    (globalThis as unknown as { __runAbortTestRuntime?: StubRuntime }).__runAbortTestRuntime = rt;
    return { rt, calls };
}

/** backup/dbmaint 取消成员住核心 MaintenanceService 单例：方法级替身（用例内替换，finally 还原）。 */
function spyMaintenanceCancel(): { backup: string[]; dbmaint: string[]; restore: () => void } {
    const backup: string[] = [];
    const dbmaint: string[] = [];
    const originalBackup = MaintenanceService.cancelBackup;
    const originalDbMaint = MaintenanceService.cancelDbMaintenance;
    MaintenanceService.cancelBackup = (runId: string) => { backup.push(runId); };
    MaintenanceService.cancelDbMaintenance = (runId: string) => { dbmaint.push(runId); };
    return {
        backup,
        dbmaint,
        restore: () => {
            MaintenanceService.cancelBackup = originalBackup;
            MaintenanceService.cancelDbMaintenance = originalDbMaint;
        },
    };
}

afterEach(() => {
    delete (globalThis as unknown as { __runAbortTestRuntime?: StubRuntime }).__runAbortTestRuntime;
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

function tick(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

function errorCodeOf(result: { ok: boolean; error?: { code: string } }): string | undefined {
    return result.ok ? undefined : result.error?.code;
}

describe("nm:run/abort（T-S21）", () => {
    it("preload 白名单：IpcChannel 收敛 nm:run/abort", () => {
        const channel: IpcChannel = IPC_CHANNELS.NM_RUN_ABORT;
        assert.equal(channel, "nm:run/abort");
    });

    it("未知 kind → IPC_INVALID_ABORT_TARGET（含缺省请求体）", async () => {
        installRuntime();
        const unknown = await RunAbort.abort({ kind: "nope" as never, id: "x" });
        assert.equal(unknown.ok, false);
        assert.equal(errorCodeOf(unknown), "IPC_INVALID_ABORT_TARGET");
        if (!unknown.ok) assert.equal(unknown.error.message, "无法识别的取消目标");

        const missing = await RunAbort.abort(undefined);
        assert.equal(missing.ok, false);
        assert.equal(errorCodeOf(missing), "IPC_INVALID_ABORT_TARGET");
    });

    it("id 缺省 / 空串：静默 ok 且不触发取消分派", async () => {
        installRuntime();
        const spies = spyMaintenanceCancel();
        try {
            for (const req of [{ kind: "backup" as const, id: "" }]) {
                const res = await RunAbort.abort(req);
                assert.equal(res.ok, true);
            }
            assert.deepEqual(spies.backup, [], "空 id 不得到达域取消成员");
        } finally {
            spies.restore();
        }
    });

    it("合法 { kind, id } 分派到对应域取消成员（backup）", async () => {
        installRuntime();
        const spies = spyMaintenanceCancel();
        try {
            const res = await RunAbort.abort({ kind: "backup", id: "r1" });
            assert.equal(res.ok, true);
            assert.deepEqual(spies.backup, ["r1"], "backup 分派到 MaintenanceService.cancelBackup");
        } finally {
            spies.restore();
        }
    });

    it("六个 kind 的取消成员分派一致（backup/dbmaint/stats/models/sync/compaction）", async () => {
        const installed = installRuntime();
        const spies = spyMaintenanceCancel();
        // models 取消成员住 models.ts 的 ModelFetchRequests 在途表：挂一条在途请求，
        // 经统一取消入口触发它的 abort 回调。
        ModelFetchRequests.hold("x4", {
            result: new Promise((resolve) => {
                void resolve;
            }),
            abort: () => {
                installed.calls.models.push("x4");
            },
        });
        try {
            const cases = [
                ["backup", "x1"],
                ["dbmaint", "x2"],
                ["stats", "x3"],
                ["models", "x4"],
                ["sync", "local"],
                ["compaction", "x5"],
            ] as const;
            for (const [kind, id] of cases) {
                const res = await RunAbort.abort({ kind, id });
                assert.equal(res.ok, true);
            }
            assert.deepEqual(spies.backup, ["x1"], "backup 应分派 cancelBackup");
            assert.deepEqual(spies.dbmaint, ["x2"], "dbmaint 应分派 cancelDbMaintenance");
            assert.deepEqual(installed.calls.stats, ["x3"], "stats 应分派 usageStats.cancelStats");
            assert.deepEqual(installed.calls.models, ["x4"], "models 应分派 ModelFetchRequests.abort");
            assert.deepEqual(installed.calls.sync, ["local"], "sync 应分派 cloudSyncSeams.service.cancelSync");
            assert.deepEqual(installed.calls.compaction, ["x5"], "compaction 应分派 compactionRun.cancelManualCompaction");
        } finally {
            ModelFetchRequests.byProvider.delete("x4");
            spies.restore();
        }
    });

    it("nm:agent/abort 转发别名：改调核心 agentTurn.abortRun（键空间随编排住核心）", async () => {
        const { calls } = installRuntime();

        const res = await RunAbort.abortAlias({ sessionId: "s1" });
        assert.equal(res.ok, true);
        assert.deepEqual(calls.agent, ["s1"], "别名应分派 agentTurn.abortRun(sessionId)");
    });
});

describe("runAbortable 边界三分派（T-S15 骨架）", () => {
    it("completed → ipcOk；failed → formatIpcError；cancelled / replaced → IPC_ABORTED", async () => {
        const completed = await RunScope.abortable(async () => ({ kind: "completed", value: 42 }));
        assert.deepEqual(completed, { ok: true, data: 42 });

        const failed = await RunScope.abortable(async () => ({
            kind: "failed",
            error: new AppError("INFRA_UNEXPECTED_ERROR", { detail: "业务失败" }),
        }));
        assert.equal(failed.ok, false);
        assert.equal(errorCodeOf(failed), "INFRA_UNEXPECTED_ERROR");

        const cancelled = await RunScope.abortable(async () => ({ kind: "cancelled", reason: "timeout" }));
        assert.equal(cancelled.ok, false);
        assert.equal(errorCodeOf(cancelled), "IPC_ABORTED");

        const replaced = await RunScope.abortable(async () => ({ kind: "replaced" }));
        assert.equal(replaced.ok, false);
        assert.equal(errorCodeOf(replaced), "IPC_ABORTED");
    });
});

describe("Models 取消与并发（T-S15 / T-S21，R19 壳层）", () => {
    it("fetch 调 fetchByProviderId(providerId) 并透传 failed Outcome 的错误键", async () => {
        const seen: string[] = [];
        installRuntime({
            models: {
                fetchByProviderId: async (providerId: string) => {
                    seen.push(providerId);
                    return {
                        result: Promise.resolve({ kind: "failed", error: new AppError("PROVIDER_MODELS_IN_FLIGHT", { detail: "p1" }) }),
                        abort: () => {},
                    };
                },
            },
        });

        const conflict = await Models.fetch({ providerId: "p1" });
        assert.equal(conflict.ok, false);
        assert.equal(errorCodeOf(conflict), "PROVIDER_MODELS_IN_FLIGHT");
        assert.deepEqual(seen, ["p1"]);
    });

    it("在途请求被取消（Outcome cancelled）→ IPC_ABORTED", async () => {
        installRuntime({
            models: {
                fetchByProviderId: async () => ({
                    result: Promise.resolve({ kind: "cancelled", reason: "user-stop" }),
                    abort: () => {},
                }),
            },
        });
        const res = await Models.fetch({ providerId: "p1" });
        assert.equal(res.ok, false);
        assert.equal(errorCodeOf(res), "IPC_ABORTED");
    });
});

describe("usageStats 取消（T-S15）", () => {
    it("异步段 abort → 100ms 内 IPC_ABORTED，登记释放（登记面住核心 queryStats，替身同契约）", async () => {
        const gate = deferred<ReturnType<typeof Result.ok<typeof SUMMARY>>>();
        // 核心契约镜写：queryStats 按 runId 登记 scope → 异步段后 checkpoint 判停
        // → settle 时释放；cancelStats 中断在途登记。登记面本身不属 handler
        //（handler 只传 runId/timeoutMs 现值，见 handleQuery），替身按同契约承载。
        const registered = new Map<string, AbortScope>();
        installRuntime({
            usageStats: {
                queryStats: (params: { runId?: string }) => {
                    const scope = AbortScopeFactory.create();
                    if (params.runId != null) registered.set(params.runId, scope);
                    return gate.promise.then((value) => {
                        const hit = scope.checkpoint();
                        if (params.runId != null) registered.delete(params.runId);
                        if (hit != null) return hit;
                        return { kind: "completed", value };
                    });
                },
                cancelStats: (runId: string) => {
                    registered.get(runId)?.abort("user-stop");
                },
            },
        });

        const pending = UsageStats.handleQuery({ kind: "summary", filter: {}, runId: "u1" });
        await tick();
        assert.equal(registered.has("u1"), true, "在途期间登记可取消（登记面住核心 queryStats）");

        await RunAbort.abort({ kind: "stats", id: "u1" });
        const abortAt = Date.now();
        gate.resolve(Result.ok(SUMMARY));
        const settled = await pending;
        assert.ok(Date.now() - abortAt < 100, "abort 后应在 100ms 内 settle");
        assert.equal(settled.ok, false);
        assert.equal(errorCodeOf(settled), "IPC_ABORTED");
        assert.equal(registered.has("u1"), false, "settle 后登记释放");
    });
});
