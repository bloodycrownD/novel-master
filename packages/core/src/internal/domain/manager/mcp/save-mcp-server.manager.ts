/**
 * MCP 服务器保存编排（service-rules §二 R13②，负责人裁决 B）：桌面 saveServer
 * 的校验 + create / 原地保存 / 换 ID 三分支 + bearer 写入时机 + 连接作废
 * 全住本管理器，服务类只逐方法转调。密钥经密钥管理器读写（配置存在键值存储里，
 * 两条链路不同事务，顺序按失败后留下的状态最不坏来定）：
 * - 新建 / 原地保存：先写密钥再保存配置；配置保存失败时把这次刚写的密钥按旧值写回
 *   （写之前先读一次旧值，旧值不存在就删掉新值）；
 * - 换 ID：密钥复制 / 配置改名 / 收尾 / 清旧 ref 由 {@link McpServerRename.withAfterStep}
 *   编排，行内 afterRename 写用户新填的 bearer；
 * - 删除：在 mcp-config 管理器的 remove 里先删配置再清三个密钥。
 *
 * @module domain/manager/mcp/save-mcp-server
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpServerConfigOps } from "@/api/model/mcp/mcp-server-config.js";
import type { McpAuthConfig, McpServerConfig, McpServerConfigInput, McpTransportConfig } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import { McpConfigStoreFactory } from "../../repository/mcp/impl/mcp-config-store.repository.js";
import { McpSecretRefs } from "../../repository/mcp/port/mcp-config-store.port.js";
import { McpServerRename } from "./rename-mcp-server.manager.js";

export const McpServerWriter = {
    /** 密钥管理器（secretManager 行）、kkvService 行与 mcp 运行时宿主行，供保存编排现取。 */
    get secretManager() { return CoreContainer.get("secretManager"); },

    get kkvService() { return CoreContainer.get("kkvService"); },

    get runtime() { return CoreContainer.get("mcpRuntime"); },

    /** 表单值 → 归一 {@link McpServerConfig}（transport 联合 / auth 联合 / timeout 钳制）。 */
    normalize: (input: McpServerConfigInput): McpServerConfig => {
        let transport: McpTransportConfig;
        if (input.transportType === "stdio") {
            transport = { type: "stdio" };
        } else if (input.transportType === "sse") {
            transport = { type: "sse", url: input.url ?? "" };
        } else {
            transport = { type: "http", url: input.url ?? "" };
        }
        let auth: McpAuthConfig;
        if (input.authType === "oauth") {
            auth = { type: "oauth" };
        } else if (input.authType === "bearer") {
            auth = { type: "bearer", secretRef: McpSecretRefs.bearer(input.id) };
        } else {
            auth = { type: "none" };
        }
        return {
            id: input.id,
            description: input.description,
            enabled: input.enabled !== false,
            transport,
            timeoutMs: input.timeoutMs != null && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? Math.max(MCP_MIN_TIMEOUT_MS, Math.trunc(input.timeoutMs)) : MCP_DEFAULT_TIMEOUT_MS,
            auth,
        };
    },

    /**
     * saveServer 全编排：ID / URL 校验（错误码 `INFRA_VALIDATION_FAILED` 与
     * detail 文案双端原样）→ 归一 → 三分支落库（bearer 时机见文件头）→
     * 作废连接缓存。配置存储与密钥管理器的失败沿 `Result.err` 交还。
     */
    async upsert(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>> {
        const secretManager = this.secretManager;
        const configStore = McpConfigStoreFactory.create({ kkv: this.kkvService });
        const id = input.id.trim();
        if (!McpServerConfigOps.isValidId(id)) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "ID 只能使用英文字母、数字和下划线" }));
        }
        const url = input.url?.trim() ?? "";
        if (input.transportType !== "stdio" && !/^https?:\/\//i.test(url)) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: "URL 必须以 http:// 或 https:// 开头" }));
        }
        const config = McpServerWriter.normalize({ id, description: input.description.trim(), enabled: input.enabled, transportType: input.transportType, url, authType: input.authType, timeoutMs: input.timeoutMs });
        const previousId = input.previousId?.trim();
        const bearerRef = McpSecretRefs.bearer(id);
        const bearerValue = input.authType === "bearer" ? input.bearerToken : undefined;
        const putBearer = async (value: string | null): Promise<Result<void, AppError>> => {
            if (value == null || value === "") {
                const deleted = await secretManager.deleteByRefs([bearerRef]);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                return Result.ok(undefined);
            }
            return secretManager.insertByRef(bearerRef, value);
        };
        let oauthMigrated: boolean | undefined;
        if (previousId != null && previousId !== "" && previousId !== id) {
            // 换 ID：复制密钥 → 配置改名 → afterRename 写用户新填的 bearer → 清旧 ref；
            // 收尾失败在 McpServerRename.withAfterStep 里回滚配置并清新 ref。
            const writeRenewedBearer = async (): Promise<Result<void, AppError>> => {
                return bearerValue == null ? Result.ok(undefined) : putBearer(bearerValue);
            };
            const renamed = await McpServerRename.withAfterStep(previousId, config, writeRenewedBearer);
            if (!renamed.ok) {
                return Result.err(renamed.error);
            }
            oauthMigrated = renamed.value.oauthMigrated;
            this.runtime.connectionManager.invalidate(previousId);
        } else {
            let previousBearer: string | null = null;
            if (bearerValue != null) {
                const found = await secretManager.queryByRef(bearerRef);
                if (!found.ok) {
                    return Result.err(found.error);
                }
                previousBearer = found.value;
                const written = await putBearer(bearerValue);
                if (!written.ok) {
                    return Result.err(written.error);
                }
            }
            const stored = input.create === true ? await configStore.create(config) : await configStore.save(config);
            if (!stored.ok) {
                if (bearerValue != null) {
                    const restored = await putBearer(previousBearer);
                    if (!restored.ok) {
                        return Result.err(restored.error);
                    }
                }
                return Result.err(stored.error);
            }
        }
        // 配置变了，旧连接与缓存作废；作废是保存的一致性动作。连接是另一个原子操作
        // （connectionManager.connect），存完要不要连由界面按场景决定——这里不连。
        this.runtime.connectionManager.invalidate(id);
        return Result.ok({ serverId: id, ...(oauthMigrated === undefined ? {} : { oauthMigrated }) });
    },
} as const;
