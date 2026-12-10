/**
 * CloudSyncFlowManager 的 push 记账与 pull/push 取消记账（R12 下沉后的单元面）。
 *
 * R12 把 pull/push 的记账、互斥与取消登记从 mobile service 下沉到本管理器；
 * mobile cloud-sync.service.test.ts 删掉的「push 成功推进 lastSyncedRev」
 * 「pull/push abort 后账本记 cancelled」断言由本文件接住（desktop
 * cloud-sync-pull-accounting.test.ts 只盖 pull 主干端到端——lastSyncedRev 推进 /
 * 不换代 / 先换代再记账 / INCOMPLETE 换代，push 记账与取消记账两端皆无）。
 *
 * 搭法（assemble-backfill-no-recompress 坏行桩范式）：mock.module 替换
 * CloudSyncCoordinator，注册必须先于被测模块的动态 import；config manager 以
 * 结构 stub 注入（patchLocalStatus 调用参数按序全量记录）；取消经 manager
 * 公开的 cancelSync 派发（登记表 → 登记作用域 checkpoint 命中 → 协调器抛
 * AbortError → 管理器原样上抛且账本记 cancelled 不记 error）。
 *
 * @module test/cloud-sync/flow-accounting
 */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { AbortError } from "../../src/api/common/errors/abort-error.js";
import { Result } from "../../src/api/common/errors/either.js";
import type { CloudSyncCoordinatorDeps } from "../../src/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import type { CloudSyncConfigManager } from "../../src/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";

/** 协调器请求形状：管理器把 deps+options+checkpoint 摊平成单参对象，fake 只消费 checkpoint。 */
type CoordinatorRequest = { checkpoint?: () => unknown };

/** 协调器 fake 的逐用侧行为槽（默认未接线，误触发即炸）。 */
let coordinatorPull: (request: CoordinatorRequest) => Promise<unknown> = async () => {
    throw new Error("coordinatorPull not wired");
};
let coordinatorPush: (request: CoordinatorRequest) => Promise<unknown> = async () => {
    throw new Error("coordinatorPush not wired");
};

// 1) 注册协调器桩（namedExports 必须补齐管理器消费的面；说明符与 manager 内部
//    import 同串——同一解析 URL 才命中模块缓存）。
mock.module("@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js", {
    namedExports: {
        CloudSyncCoordinator: class {
            pull(request: CoordinatorRequest): Promise<unknown> {
                return coordinatorPull(request);
            }
            push(request: CoordinatorRequest): Promise<unknown> {
                return coordinatorPush(request);
            }
        },
    },
});

// 2) mock 之后动态 import 被测链路（顺序不可换）。
const { CloudSyncFlowManager } = await import(
    "../../src/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js"
);

/** 记账 stub：patchLocalStatus 的调用参数按序全量记录，配置侧恒 ok/已配置。 */
function makeConfigStub(): {
    patches: Array<Record<string, unknown>>;
    config: CloudSyncConfigManager;
} {
    const patches: Array<Record<string, unknown>> = [];
    const config = {
        getConfig: async () => Result.ok({ lastSyncedRev: 7 }),
        isConfigured: async () => true,
        patchLocalStatus: async (patch: Record<string, unknown>): Promise<void> => {
            patches.push(patch);
        },
    };
    return { patches, config: config as unknown as CloudSyncConfigManager };
}

/** 协调器 deps stub：管理器只透传给协调器（fake 不消费），按结构给最小面。 */
const coordinatorDeps = {
    storage: {},
    dbSync: {},
    pathPrefix: "novel-master/sync/",
    deviceId: "device-under-test",
    exportTempPath: "/tmp/flow-accounting-export.nmbackup",
    computeSha256Hex: async () => "0",
    readSnapshotBytes: async () => new Uint8Array(),
    getSnapshotBytes: async () => 0,
} as unknown as CloudSyncCoordinatorDeps;

/** 现造管理器：createStorage / parseStatusJson 不在 pull/push 面上，给占位实现。 */
function makeManager(config: CloudSyncConfigManager): InstanceType<typeof CloudSyncFlowManager> {
    return new CloudSyncFlowManager({
        config,
        createStorage: () => {
            throw new Error("createStorage 不在 pull/push 记账面上");
        },
        parseStatusJson: () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "unused" })),
    });
}

describe("CloudSyncFlowManager push 记账与 pull/push 取消记账（R12 下沉单元面）", () => {
    it("push 成功：账本推进 lastSyncedRev 到协调器返回 rev 且记 success", async () => {
        const { patches, config } = makeConfigStub();
        const manager = makeManager(config);
        coordinatorPush = async () => Result.ok({ rev: 42 });

        const result = await manager.push(coordinatorDeps, {});

        assert.ok(result.ok);
        assert.equal(result.ok && result.value.rev, 42);
        assert.equal(patches.length, 1);
        assert.equal(patches[0]!.lastSyncedRev, 42);
        assert.equal(patches[0]!.lastPushResult, "success");
        assert.equal(typeof patches[0]!.lastPushAt, "string");
    });

    it("push 失败：协调器 err 账本记 error+错误明细、不推进 lastSyncedRev", async () => {
        const { patches, config } = makeConfigStub();
        const manager = makeManager(config);
        const failure = new AppError("CLOUD_SYNC_NOT_CONFIGURED");
        coordinatorPush = async () => Result.err(failure);

        const result = await manager.push(coordinatorDeps, {});

        assert.ok(!result.ok);
        assert.equal(patches.length, 1);
        // 记账形态「枚举+明细」：明细是记账时手里错误的 message（desktop 面板
        // 「失败：<明细>」原文案的数据来源，mobile 按枚举读不受影响）。
        assert.equal(patches[0]!.lastPushResult, `error:${failure.message}`);
        assert.equal(patches[0]!.lastSyncedRev, undefined);
    });

    it("pull 取消：cancelSync 派发后协调器在 checkpoint 命中取消（user-stop）抛 AbortError，账本记 cancelled+abort 明细且原样上抛", async () => {
        const { patches, config } = makeConfigStub();
        const manager = makeManager(config);
        coordinatorPull = async (request) => {
            // 协调器在真实阶段边界命中：先由登记表取消，再问 checkpoint。
            manager.cancelSync("local");
            assert.deepEqual(request.checkpoint?.(), { kind: "cancelled", reason: "user-stop" });
            throw AbortError.create();
        };

        // 取消不是错误：AbortError 原样上抛（不进错误映射）。
        await assert.rejects(manager.pull(coordinatorDeps, {}), (error: unknown) => {
            return error instanceof Error && error.name === "AbortError";
        });
        assert.equal(patches.length, 1);
        // 取消明细记 abort 消息（旧桌面取消分支同款数据，`失败：Request aborted`）。
        assert.equal(patches[0]!.lastPullResult, `cancelled:${AbortError.create().message}`);
    });

    it("push 取消：同款取消路径账本记 cancelled+abort 明细、不记 error", async () => {
        const { patches, config } = makeConfigStub();
        const manager = makeManager(config);
        coordinatorPush = async (request) => {
            manager.cancelSync("local");
            assert.deepEqual(request.checkpoint?.(), { kind: "cancelled", reason: "user-stop" });
            throw AbortError.create();
        };

        await assert.rejects(manager.push(coordinatorDeps, {}), (error: unknown) => {
            return error instanceof Error && error.name === "AbortError";
        });
        assert.equal(patches.length, 1);
        assert.equal(patches[0]!.lastPushResult, `cancelled:${AbortError.create().message}`);
    });
});
