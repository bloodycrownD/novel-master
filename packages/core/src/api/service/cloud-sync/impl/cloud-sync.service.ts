/**
 * 云同步服务实现：对 config manager / flow manager 的逐方法转调面
 * （rules §五：业务编排住管理器，服务逐方法转调；service-rules R12）。
 *
 * 行为不变口径：syncNow 经 flow manager 编排（互斥/取消登记/记账/换代时序）
 * 后驱动协调器（infra 引擎）；配置读写与连接测试经 config manager（键面
 * 逐字迁移，红线 R1）。租约锁与换代哨兵逻辑在协调器内不动。
 *
 * @module api/service/cloud-sync/impl/cloud-sync.service
 */

import { CloudSyncPaths } from "@/internal/infra/cloud-sync/logic/paths.js";
import { CloudSyncStatusParser } from "@/internal/domain/component/cloud-sync/cloud-sync-status-parser.js";
import { CloudSyncConfigManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-config.manager.js";
import { CloudSyncFlowManager } from "@/internal/domain/manager/cloud-sync/cloud-sync-flow.manager.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { CloudSyncPullRequest, CloudSyncPushRequest, CloudSyncService, CloudSyncServiceDeps } from "../port/cloud-sync.port.js";
import type { CloudSyncConfig, CloudSyncConfigInput, CloudSyncTestOutcome } from "@/api/model/cloud-sync/cloud-sync-config.js";
import type { PullResult, PushResult } from "@/internal/infra/cloud-sync/impl/cloud-sync-coordinator.js";

/** 云同步服务：管理器转调面，按 runtime 装配的工厂产物（§4.2 工厂产物经契约字段传递）。 */
class DefaultCloudSyncService implements CloudSyncService {
    /** 远端对象键派生（status.json 键与快照键，与协调器同源）。 */
    readonly remotePaths = CloudSyncPaths;

    constructor(private readonly config: CloudSyncConfigManager, private readonly flow: CloudSyncFlowManager) {}

    async syncNow(request: CloudSyncPullRequest): Promise<Result<PullResult, AppError>>;
    async syncNow(request: CloudSyncPushRequest): Promise<Result<PushResult, AppError>>;
    async syncNow(request: CloudSyncPullRequest | CloudSyncPushRequest): Promise<Result<PullResult | PushResult, AppError>> {
        if (request.kind === "pull") return this.flow.pull(request.deps, request.options);
        return this.flow.push(request.deps, request.options);
    }

    getConfig(): Promise<Result<CloudSyncConfig, AppError>> {
        return this.config.getConfig();
    }

    saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>> {
        return this.config.saveConfig(input);
    }

    isConfigured(): Promise<boolean> {
        return this.config.isConfigured();
    }

    testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>> {
        return this.config.testConnection();
    }

    readRemoteRev(): Promise<Result<number, AppError>> {
        return this.flow.readRemoteRev();
    }

    cancelSync(id: string): void {
        this.flow.cancelSync(id);
    }

    setEnabled(enabled: boolean): Promise<void> {
        return this.config.setEnabled(enabled);
    }

    /** 本机同步记账直通（R12 换代记账通道）：一行转调 config manager patchLocalStatus。 */
    patchLocalStatus(patch: { lastSyncedRev?: number; lastPullAt?: string; lastPushAt?: string; lastPullResult?: string; lastPushResult?: string }): Promise<void> {
        return this.config.patchLocalStatus(patch);
    }
}

/**
 * 云同步服务工厂：两端装配段（create-desktop-runtime / create-mobile-runtime）
 * 传平台端口与 KKV 服务实例造服务；产物存 runtime 契约字段（字段类型标服务接口）。
 */
export const CloudSyncServiceFactory = {
    create(deps: CloudSyncServiceDeps): CloudSyncService {
        const config = new CloudSyncConfigManager({ kkv: deps.kkv, secretStore: deps.secretStore, probeStorage: deps.probeStorage });
        const flow = new CloudSyncFlowManager({ config, createStorage: deps.createStorage, parseStatusJson: CloudSyncStatusParser.parse });
        return new DefaultCloudSyncService(config, flow);
    },
} as const;
