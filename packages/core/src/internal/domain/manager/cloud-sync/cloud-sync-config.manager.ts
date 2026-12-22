/**
 * 云同步配置管理器：KKV module `nm-cloud-sync` + 密钥管理器 `cloud-sync/s3-secret-key`
 * 的非密钥与密钥读写、四项校验、UUIDv4 设备号、路径前缀归一、「已配置」判定与
 * 连接测试编排（service-rules R12：两端各写的 desktop cloud-sync-config.store 与
 * mobile cloud-sync-config.service 合并，键与 ref 字面量逐字迁移，红线 R1）。
 *
 * `enabled` 键仅 desktop 链路读写（A12 口径）：读取照常返回现值，写入只经
 * {@link CloudSyncConfigManager.setEnabled}（saveConfig 不触达它，与 desktop
 * setConfig 现状一致——desktop setConfig 固定写 "true"，由 saveConfig 内保留）。
 *
 * @module domain/manager/cloud-sync/cloud-sync-config.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Coerce, Kkv, Path } from "@/api/common/index.js";
import { Random } from "@/api/common/util/random.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { ObjectStorageRegistry } from "@/api/driver/cloud-sync.js";
import { CLOUD_SYNC_SECRET_REF } from "@/api/model/cloud-sync/cloud-sync-config.js";
import type { CloudSyncConfig, CloudSyncConfigInput, CloudSyncStorageConfig, CloudSyncTestOutcome } from "@/api/model/cloud-sync/cloud-sync-config.js";

/** KKV 模块名（红线 R1：逐字迁移） */
export const CLOUD_SYNC_KKV_MODULE = "nm-cloud-sync";
/** 默认云同步路径前缀（红线 R1：逐字迁移） */
export const DEFAULT_CLOUD_SYNC_PATH_PREFIX = "novel-master/sync/";

const CLOUD_SYNC_KEY_ENDPOINT = "endpoint";
const CLOUD_SYNC_KEY_BUCKET = "bucket";
const CLOUD_SYNC_KEY_REGION = "region";
const CLOUD_SYNC_KEY_PATH_PREFIX = "pathPrefix";
const CLOUD_SYNC_KEY_ACCESS_KEY_ID = "accessKeyId";
const CLOUD_SYNC_KEY_FORCE_PATH_STYLE = "forcePathStyle";
const CLOUD_SYNC_KEY_DEVICE_ID = "deviceId";
const CLOUD_SYNC_KEY_DEVICE_LABEL = "deviceLabel";
const CLOUD_SYNC_KEY_ENABLED = "enabled";
const CLOUD_SYNC_KEY_LAST_SYNCED_REV = "lastSyncedRev";
const CLOUD_SYNC_KEY_LAST_PULL_AT = "lastPullAt";
const CLOUD_SYNC_KEY_LAST_PUSH_AT = "lastPushAt";
const CLOUD_SYNC_KEY_LAST_PULL_RESULT = "lastPullResult";
const CLOUD_SYNC_KEY_LAST_PUSH_RESULT = "lastPushResult";

/** 14 个 KKV 键一次并行读齐的展开形状（KKV 原始字符串，未 parse）。 */
type CloudSyncRawConfig = {
    endpoint?: string;
    bucket?: string;
    region?: string;
    pathPrefix?: string;
    accessKeyId?: string;
    forcePathStyle?: string;
    deviceId?: string;
    deviceLabel?: string;
    enabledRaw?: string;
    lastSyncedRev?: string;
    lastPullAt?: string;
    lastPushAt?: string;
    lastPullResult?: string;
    lastPushResult?: string;
};

/**
 * 云同步配置管理器（业务编排住管理器，rules §二）。
 */
export class CloudSyncConfigManager {
    /** 依赖构造参数改取值属性（对象装配拍板②）：kkv / secretManager 行间取，探针端口经 ObjectStorageRegistry.resolve() 取（cloudSyncStorage 条目退役）。 */
    private get kkvManager() { return CoreContainer.get("kkvManager"); }

    private get secretManager() { return CoreContainer.get("secretManager"); }

    /** 云同步平台存储驱动（cloudSyncStorage 条目退役后改经驱动登记表取；probeStorage / createStorage 形状与调用不变）。 */
    private get cloudSyncStorage() { return ObjectStorageRegistry.resolve(); }

    /** 读侧主链：14 个键并行读齐、任一已知失败整包 err（desktop readPublicConfig 同款），原始字符串原样返回。 */
    private async readRaw(): Promise<Result<CloudSyncRawConfig, AppError>> {
        const keys = [
            CLOUD_SYNC_KEY_ENDPOINT,
            CLOUD_SYNC_KEY_BUCKET,
            CLOUD_SYNC_KEY_REGION,
            CLOUD_SYNC_KEY_PATH_PREFIX,
            CLOUD_SYNC_KEY_ACCESS_KEY_ID,
            CLOUD_SYNC_KEY_FORCE_PATH_STYLE,
            CLOUD_SYNC_KEY_DEVICE_ID,
            CLOUD_SYNC_KEY_DEVICE_LABEL,
            CLOUD_SYNC_KEY_ENABLED,
            CLOUD_SYNC_KEY_LAST_SYNCED_REV,
            CLOUD_SYNC_KEY_LAST_PULL_AT,
            CLOUD_SYNC_KEY_LAST_PUSH_AT,
            CLOUD_SYNC_KEY_LAST_PULL_RESULT,
            CLOUD_SYNC_KEY_LAST_PUSH_RESULT,
        ];
        const results = await Promise.all(keys.map((key) => Kkv.getOptional(this.kkvManager, CLOUD_SYNC_KKV_MODULE, key)));
        for (const r of results) {
            if (!r.ok) {
                return Result.err(r.error);
            }
        }
        const [endpoint, bucket, region, pathPrefix, accessKeyId, forcePathStyle, deviceId, deviceLabel, enabledRaw, lastSyncedRev, lastPullAt, lastPushAt, lastPullResult, lastPushResult] = results.map((r) => (r.ok ? r.value : undefined));
        return Result.ok({ endpoint, bucket, region, pathPrefix, accessKeyId, forcePathStyle, deviceId, deviceLabel, enabledRaw, lastSyncedRev, lastPullAt, lastPushAt, lastPullResult, lastPushResult });
    }

    /** 配置全量读写面：KKV 非密钥字段 + 密钥在位标记 + 本机同步记账 + enabled 现值。 */
    async getConfig(): Promise<Result<CloudSyncConfig, AppError>> {
        const raw = await this.readRaw();
        if (!raw.ok) {
            return Result.err(raw.error);
        }
        const foundSecret = await this.secretManager.queryByRef(CLOUD_SYNC_SECRET_REF);
        if (!foundSecret.ok) {
            return Result.err(foundSecret.error);
        }
        const hasSecretKey = foundSecret.value != null;
        // lastSyncedRev 解析（desktop/mobile 同款：空串/缺省=0，非负整数外回落 0）。
        const revParsed = raw.value.lastSyncedRev == null || raw.value.lastSyncedRev.trim() === "" ? 0 : Number.parseInt(raw.value.lastSyncedRev, 10);
        return Result.ok({
            endpoint: raw.value.endpoint ?? "",
            bucket: raw.value.bucket ?? "",
            region: raw.value.region ?? "",
            pathPrefix: raw.value.pathPrefix ?? DEFAULT_CLOUD_SYNC_PATH_PREFIX,
            accessKeyId: raw.value.accessKeyId ?? "",
            // forcePathStyle 解析（desktop 口径：仅 "true" 为真）与 mobile 口径
            // （"true"/"1" 为真）并集——desktop 现网只写 "true"/"false"，mobile 兼容历史 "1"。
            forcePathStyle: raw.value.forcePathStyle === "true" || raw.value.forcePathStyle === "1",
            deviceId: raw.value.deviceId ?? "",
            deviceLabel: raw.value.deviceLabel ?? "",
            hasSecretKey,
            enabled: raw.value.enabledRaw === "true",
            lastSyncedRev: Number.isFinite(revParsed) && revParsed >= 0 ? revParsed : 0,
            lastPullAt: raw.value.lastPullAt ?? "",
            lastPushAt: raw.value.lastPushAt ?? "",
            lastPullResult: raw.value.lastPullResult ?? "",
            lastPushResult: raw.value.lastPushResult ?? "",
        });
    }

    /** 同步入口预检（desktop buildCoordinator 与 mobile pull/push 入口同口径）：五项齐才算已配置，不含 enabled。 */
    async isConfigured(): Promise<boolean> {
        const cfg = await this.buildStorageConfig();
        return cfg.ok;
    }

    /** 保存配置：四项校验（endpoint/bucket/accessKeyId 非空 + SK 已存或新填二选一）、UUIDv4 设备号生成（若缺）、路径前缀归一、9 键并行写 + 密钥写入。 */
    async saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>> {
        const invalidField = CloudSyncConfigManager.nonEmptyError("Endpoint", input.endpoint) ?? CloudSyncConfigManager.nonEmptyError("Bucket", input.bucket) ?? CloudSyncConfigManager.nonEmptyError("Access Key", input.accessKeyId);
        if (invalidField != null) {
            return Result.err(invalidField);
        }

        const existing = await this.readRaw();
        if (!existing.ok) {
            return Result.err(existing.error);
        }
        const foundSecret = await this.secretManager.queryByRef(CLOUD_SYNC_SECRET_REF);
        if (!foundSecret.ok) {
            return Result.err(foundSecret.error);
        }
        const hasSecret = foundSecret.value != null;
        const secret = input.secretAccessKey?.trim() ?? "";
        if (!hasSecret && secret.length === 0) {
            return Result.err(new AppError("CLI_INVALID_ARGUMENT", { detail: "Secret Key 不能为空" }));
        }

        const deviceId = Coerce.nonEmptyText(existing.value.deviceId) ?? Random.uuid();
        const normalizedPrefix = Path.ensureTrailingSlash(input.pathPrefix.trim() || DEFAULT_CLOUD_SYNC_PATH_PREFIX);

        const written = await Promise.all([
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_ENDPOINT, input.endpoint.trim()),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_BUCKET, input.bucket.trim()),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_REGION, input.region.trim()),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_PATH_PREFIX, normalizedPrefix),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_ACCESS_KEY_ID, input.accessKeyId.trim()),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_FORCE_PATH_STYLE, input.forcePathStyle ? "true" : "false"),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_DEVICE_ID, deviceId),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_DEVICE_LABEL, (input.deviceLabel ?? existing.value.deviceLabel ?? "").trim()),
            this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_ENABLED, "true"),
        ]);
        for (const write of written) {
            if (!write.ok) {
                return Result.err(write.error);
            }
        }
        if (secret.length > 0) {
            const saved = await this.secretManager.insertByRef(CLOUD_SYNC_SECRET_REF, secret);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
        }
        return this.getConfig();
    }

    /** enabled 键写入（desktop-only 链路，A12 口径：mobile 不触达本成员）。 */
    setEnabled(enabled: boolean): Promise<Result<void, AppError>> {
        return this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_ENABLED, enabled ? "true" : "false");
    }

    /** 更新本机 Pull/Push 结果与时间戳（mobile B4 记账契约：flow manager 收口写入，值为展示枚举）。 */
    async patchLocalStatus(patch: { lastSyncedRev?: number; lastPullAt?: string; lastPushAt?: string; lastPullResult?: string; lastPushResult?: string }): Promise<Result<void, AppError>> {
        const tasks: Promise<Result<void, AppError>>[] = [];
        if (patch.lastSyncedRev != null) {
            tasks.push(this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_LAST_SYNCED_REV, String(patch.lastSyncedRev)));
        }
        if (patch.lastPullAt != null) {
            tasks.push(this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_LAST_PULL_AT, patch.lastPullAt));
        }
        if (patch.lastPushAt != null) {
            tasks.push(this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_LAST_PUSH_AT, patch.lastPushAt));
        }
        if (patch.lastPullResult != null) {
            tasks.push(this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_LAST_PULL_RESULT, patch.lastPullResult));
        }
        if (patch.lastPushResult != null) {
            tasks.push(this.kkvManager.set(CLOUD_SYNC_KKV_MODULE, CLOUD_SYNC_KEY_LAST_PUSH_RESULT, patch.lastPushResult));
        }
        const written = await Promise.all(tasks);
        for (const write of written) {
            if (!write.ok) {
                return Result.err(write.error);
            }
        }
        return Result.ok(undefined);
    }

    /** 由已存配置组装存储驱动配置；五项不齐收 `CLOUD_SYNC_NOT_CONFIGURED`，读失败沿 `Result.err` 上行（desktop buildStorageConfig / mobile buildS3StorageConfig 合并）。 */
    async buildStorageConfig(overrides?: Partial<CloudSyncConfigInput>): Promise<Result<CloudSyncStorageConfig, AppError>> {
        const cfg = await this.getConfig();
        if (!cfg.ok) {
            return Result.err(cfg.error);
        }
        const overrideSecretKey = overrides?.secretAccessKey?.trim() ?? "";
        let secretKey = overrideSecretKey;
        if (secretKey.length === 0) {
            const foundSecret = await this.secretManager.queryByRef(CLOUD_SYNC_SECRET_REF);
            if (!foundSecret.ok) {
                return Result.err(foundSecret.error);
            }
            secretKey = foundSecret.value ?? "";
        }
        if (!cfg.value.endpoint.trim() || !cfg.value.bucket.trim() || !cfg.value.accessKeyId.trim() || !secretKey) {
            return Result.err(new AppError("CLOUD_SYNC_NOT_CONFIGURED", { detail: "请先配置云存储" }));
        }
        return Result.ok({
            endpoint: overrides?.endpoint?.trim() || cfg.value.endpoint.trim(),
            bucket: overrides?.bucket?.trim() || cfg.value.bucket.trim(),
            region: overrides?.region?.trim() ?? cfg.value.region.trim(),
            accessKeyId: overrides?.accessKeyId?.trim() || cfg.value.accessKeyId.trim(),
            secretAccessKey: secretKey,
            forcePathStyle: overrides?.forcePathStyle ?? cfg.value.forcePathStyle,
        });
    }

    /** 连接测试编排：拼存储配置（可带输入覆盖，mobile 表单测试同款）→ 探针端口探测。 */
    async testConnection(input?: CloudSyncConfigInput): Promise<Result<CloudSyncTestOutcome, AppError>> {
        const cfg = await this.buildStorageConfig(input);
        if (!cfg.ok) {
            return Result.err(cfg.error);
        }
        return this.cloudSyncStorage.probeStorage(cfg.value);
    }

    /** 参数校验：空值属用户可纠正的已知失败，返回错误对象由调用方沿 `Result.err` 收口（desktop nonEmptyError 同款）。 */
    private static nonEmptyError(label: string, value: string): AppError | null {
        return value.trim().length === 0 ? new AppError("CLI_INVALID_ARGUMENT", { detail: `${label}不能为空` }) : null;
    }
}
