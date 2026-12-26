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
 * 结构 stub 注册内部行 cloudSyncConfigManager（patchLocalStatus 调用参数按序全量
 * 记录）；取消经 manager 公开的 cancelSync 派发（登记表 → 登记作用域 checkpoint
 * 命中 → 协调器抛 AbortError → 管理器原样上抛且账本记 cancelled 不记 error）。
 *
 * @module test/cloud-sync/flow-accounting
 */
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { AbortError } from "../../src/api/common/errors/abort-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { CloudSyncCoordinatorDeps } from "../../src/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";
import type { CloudSyncConfigManager } from "../../src/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";
import {  ensureCoreContainerBound, registerInternalRow  } from "../helpers/fresh-core.js";

// 补绑 src 侧 CoreContainer 取件口（fresh-core 的 import 副作用只绑包侧槽，src 侧管理器取件会抛未绑定）；
// 只绑不 install，与上面的 mock.module 桩不冲突。
ensureCoreContainerBound();

// di 改道（对象装配拍板②）：CloudSyncFlowManager 零参构造，config manager 经内部行
// cloudSyncConfigManager 取值属性取。登记表绑定随 fresh-core 的 import 完成（core-services
// 模块求值时 bindCoreContainer），用例只需 registerInternalRow 盖当代 stub；不调 freshCore——
// install 换代会让 mock.module 的模块桩失效（实测探针，TLA 下 mock 与 install 互斥）。

/** 协调器请求形状：管理器把 deps+options+checkpoint 摊平成单参对象，fake 只消费 checkpoint。 */
type CoordinatorRequest = { checkpoint?: () => unknown };

/** 协调器 fake 的逐用侧行为槽（默认未接线，误触发即炸）。 */
let coordinatorPull: (request: CoordinatorRequest) => Promise<unknown> = async () => {
    throw new Error("coordinatorPull not wired");
};
let coordinatorPush: (request: CoordinatorRequest) => Promise<unknown> = async () => {
    throw new Error("coordinatorPush not wired");
};

// 1) 注册协调器桩（namedExports 必须补齐管理器消费的面；mock.module 以解析后的
//    模块 URL 为键——相对路径与 manager 内部的 "@/..." import 解析到同一 URL 才
//    命中模块缓存，@/ 别名串经 mock.module 自己的 resolve 不展开 tsconfig paths，
//    键对不上 mock 就落空（assemble-backfill-no-recompress 先例同款相对写法））。
mock.module("../../src/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js", {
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

// 2) 被测链路的类型引用与延迟加载。di 改道后 config manager 经登记行 stub 注入，
//    而 CoreServices 引擎一旦被写（任一用例的 registerInternalRow），mock.module 对
//    已加载模块绑定替换就会失效（实测探针，TLA 与用例内写都触发）——manager 的首次
//    求值必须推迟到 stub 注册之后：query URL 独立缓存键，四个用例共享同一求值实例
//    （首个用例装配时求值），其协调器 import 经 mock hook 拿到桩。
type FlowManagerModule = typeof import("../../src/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js");

/** 取被测管理器类（query URL 独立缓存键，见上注释；类型面仍钉在真实模块）。 */
async function loadFlowManagerClass(): Promise<FlowManagerModule["CloudSyncFlowManager"]> {
    const moduleUrl = "../../src/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js?flow-accounting";
    const loaded: FlowManagerModule = await import(moduleUrl);
    return loaded.CloudSyncFlowManager;
}

/** 记账 stub：patchLocalStatus 的调用参数按序全量记录，配置侧恒 ok/已配置。 */
function makeConfigStub(): {
    patches: Array<Record<string, unknown>>;
    config: CloudSyncConfigManager;
} {
    const patches: Array<Record<string, unknown>> = [];
    const config = {
        getConfig: async () => Result.ok({ lastSyncedRev: 7 }),
        isConfigured: async () => true,
        patchLocalStatus: async (patch: Record<string, unknown>): Promise<Result<void, AppError>> => {
            patches.push(patch);
            return Result.ok(undefined);
        },
    };
    return { patches, config: config as unknown as CloudSyncConfigManager };
}

/** 协调器 deps stub：管理器只透传给协调器（fake 不消费），按结构给最小面。
 * isAgentActive 恒 false：记账面用例测的是 push/pull 的账本时序，agent 空闲是前提。 */
const coordinatorDeps = {
    storage: {},
    dbSync: {
        isAgentActive: (): boolean => false,
    },
    pathPrefix: "novel-master/sync/",
    deviceId: "device-under-test",
    exportTempPath: "/tmp/flow-accounting-export.nmbackup",
    computeSha256Hex: async () => "0",
    readSnapshotBytes: async () => new Uint8Array(),
    getSnapshotBytes: async () => 0,
} as unknown as CloudSyncCoordinatorDeps;

/** 现造管理器：对象装配拍板②——config manager 改内部行 cloudSyncConfigManager 取值
 * 属性，用例级注册当代 stub；createStorage / parseStatusJson 构造参数已拆（status
 * 解析直调零件层纯规则，存储工厂只在 readRemoteRev 面，不在 pull/push 记账面上）。 */
async function makeManager(config: CloudSyncConfigManager): Promise<InstanceType<FlowManagerModule["CloudSyncFlowManager"]>> {
    registerInternalRow("cloudSyncConfigManager", config);
    const FlowManager = await loadFlowManagerClass();
    return new FlowManager();
}

describe("CloudSyncFlowManager push 记账与 pull/push 取消记账（R12 下沉单元面）", () => {
    it("push 成功：账本推进 lastSyncedRev 到协调器返回 rev 且记 success", async () => {
        const { patches, config } = makeConfigStub();
        const manager = await makeManager(config);
        coordinatorPush = async () => Result.ok({ rev: 42 });

        const result = await manager.push(coordinatorDeps, { lastSyncedRev: 7 });

        assert.ok(result.ok);
        assert.equal(result.ok && result.value.rev, 42);
        assert.equal(patches.length, 1);
        assert.equal(patches[0]!.lastSyncedRev, 42);
        assert.equal(patches[0]!.lastPushResult, "success");
        assert.equal(typeof patches[0]!.lastPushAt, "string");
    });

    it("push 失败：协调器 err 账本记 error+错误明细、不推进 lastSyncedRev", async () => {
        const { patches, config } = makeConfigStub();
        const manager = await makeManager(config);
        const failure = new AppError("CLOUD_SYNC_NOT_CONFIGURED");
        coordinatorPush = async () => Result.err(failure);

        const result = await manager.push(coordinatorDeps, { lastSyncedRev: 7 });

        assert.ok(!result.ok);
        assert.equal(patches.length, 1);
        // 记账形态「枚举+明细」：明细是记账时手里错误的 message（desktop 面板
        // 「失败：<明细>」原文案的数据来源，mobile 按枚举读不受影响）。
        assert.equal(patches[0]!.lastPushResult, `error:${failure.message}`);
        assert.equal(patches[0]!.lastSyncedRev, undefined);
    });

    it("pull 取消：cancelSync 派发后协调器在 checkpoint 命中取消（user-stop）抛 AbortError，账本记 cancelled+abort 明细且原样上抛", async () => {
        const { patches, config } = makeConfigStub();
        const manager = await makeManager(config);
        coordinatorPull = async (request) => {
            // 协调器在真实阶段边界命中：先由登记表取消，再问 checkpoint。
            manager.cancelSync("local");
            assert.deepEqual(request.checkpoint?.(), { kind: "cancelled", reason: "user-stop" });
            throw AbortError.create();
        };

        // 取消不是错误：AbortError 原样上抛（不进错误映射）。
        await assert.rejects(manager.pull(coordinatorDeps, { lastSyncedRev: 7 }), (error: unknown) => {
            return error instanceof Error && error.name === "AbortError";
        });
        assert.equal(patches.length, 1);
        // 取消明细记 abort 消息（旧桌面取消分支同款数据，`失败：Request aborted`）。
        assert.equal(patches[0]!.lastPullResult, `cancelled:${AbortError.create().message}`);
    });

    it("push 取消：同款取消路径账本记 cancelled+abort 明细、不记 error", async () => {
        const { patches, config } = makeConfigStub();
        const manager = await makeManager(config);
        coordinatorPush = async (request) => {
            manager.cancelSync("local");
            assert.deepEqual(request.checkpoint?.(), { kind: "cancelled", reason: "user-stop" });
            throw AbortError.create();
        };

        await assert.rejects(manager.push(coordinatorDeps, { lastSyncedRev: 7 }), (error: unknown) => {
            return error instanceof Error && error.name === "AbortError";
        });
        assert.equal(patches.length, 1);
        assert.equal(patches[0]!.lastPushResult, `cancelled:${AbortError.create().message}`);
    });
});
