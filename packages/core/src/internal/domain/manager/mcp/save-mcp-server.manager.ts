/**
 * MCP 服务器保存编排（service-rules §二 R13②，负责人裁决 B）：桌面 saveServer
 * 的校验 + create / 原地保存 / 换 ID 回滚三分支 + bearer 写入时机 + 连接作废
 * 全住本管理器，服务类只逐方法转调。bearer 明文时机（双端现行为逐字）：
 * 新建在 create 成功之后（撞名不覆盖已有同名 server 的密钥）；换 ID 在
 * {@link McpServerRename.withAfterStep} 的 afterRename 里（落在回滚链内，
 * 密钥写入失败整体回滚）；原地编辑保持先写后存。
 *
 * @module domain/manager/mcp/save-mcp-server
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpServerConfigOps } from "@/api/model/mcp/mcp-server-config.js";
import type { McpAuthConfig, McpServerConfig, McpServerConfigInput, McpTransportConfig } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import { McpConfigStoreFactory } from "../../repository/mcp/impl/mcp-config-store.repository.js";
import { McpSecretRefs } from "../../repository/mcp/port/mcp-config-store.port.js";
import { McpServerRename } from "./rename-mcp-server.manager.js";

export const McpServerWriter = {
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
     * detail 文案双端原样）→ 归一 → 三分支落库（bearer 按上列时机写入）→
     * 作废连接缓存。store / SKSP 的 infra throw 不在此收口（沿边界冒出，
     * 与现 handler 同口径）。依赖（配置存储现造、密钥库、连接作废回调）按
     * 对象装配拍板②在方法体内经登记表取：kkv / secretStore 行间取，作废
     * 回调经 mcp 行的 connectionManager（与服务的 invalidate 同一实例）。
     */
    upsert: async (input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>> => {
        const secretStore = CoreContainer.get("compositeSecretStore");
        const configStore = McpConfigStoreFactory.create({ kkv: CoreContainer.get("kkvService"), secretStore: CoreContainer.get("compositeSecretStore") });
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
        // nm-style: keep-public — upsert 内三分支复用的局部闭包（create 成功后写 / rename afterStep 落回滚链 / 原地编辑先写后存）；检测器把嵌套局部函数按容器成员归名计 0 引用（假阳性），三分支时机是裁决 B 的 bearer 明文写入语义。
        const writeBearer = async (): Promise<void> => {
            if (input.authType !== "bearer" || input.bearerToken == null) {
                return;
            }
            if (input.bearerToken === "") {
                await secretStore.delete(McpSecretRefs.bearer(id));
            }
            else {
                await secretStore.set(McpSecretRefs.bearer(id), input.bearerToken);
            }
        };
        let oauthMigrated: boolean | undefined;
        if (input.create === true) {
            const created = await configStore.create(config);
            if (!created.ok) {
                return Result.err(created.error);
            }
            await writeBearer();
        } else if (previousId != null && previousId !== "" && previousId !== id) {
            // 换 ID：rename（SKSP 密钥迁新 ref、配置原位替换、清旧 ref）→ afterRename 写
            // 用户新填的 bearer，任一步失败按旧配置改回旧 ID，不留「密钥改了一半」的状态。
            const renamed = await McpServerRename.withAfterStep(previousId, config, writeBearer);
            if (!renamed.ok) {
                return Result.err(renamed.error);
            }
            oauthMigrated = renamed.value.oauthMigrated;
            CoreContainer.get("mcpRuntime").connectionManager.invalidate(previousId);
        } else {
            await writeBearer();
            const saved = await configStore.save(config);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
        }
        // 配置变了，旧连接与缓存作废；作废是保存的一致性动作。连接是另一个原子操作
        // （connectionManager.connect），存完要不要连由界面按场景决定——这里不连。
        CoreContainer.get("mcpRuntime").connectionManager.invalidate(id);
        return Result.ok({ serverId: id, ...(oauthMigrated === undefined ? {} : { oauthMigrated }) });
    },
} as const;
