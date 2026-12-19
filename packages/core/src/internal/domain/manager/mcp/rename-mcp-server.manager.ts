/**
 * MCP 服务器换 ID 编排：先把旧 id 的 bearer / headers / oauth 密钥复制到新 id，
 * 再改配置行，执行调用方的 afterRename（写用户新填的 bearer 等收尾），最后清旧
 * 密钥 ref。afterRename 失败就按旧配置改回旧 ID 并清掉新 id 的密钥，不留「配置
 * 已改名、密钥写了一半」的状态。
 *
 * @module domain/manager/mcp/rename-mcp-server
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { McpServerConfig } from "@/api/model/mcp/mcp-server-config.js";
import { McpConfigStoreFactory } from "../../repository/mcp/impl/mcp-config-store.repository.js";
import { McpSecretRefs, type McpRenameOutcome } from "../../repository/mcp/port/mcp-config-store.port.js";

export const McpServerRename = {
    /** 密钥管理器（secretManager 行）：换 ID 时读写密钥。 */
    get secretManager() { return CoreContainer.get("secretManager"); },

    /** 密钥库 KKV 行：配置存储按它现造。 */
    get kkvService() { return CoreContainer.get("kkvService"); },

    // nm-style: keep-public — 双端经配置服务转调的换 ID 编排入口。
    /**
     * 换 ID 的编排：复制旧密钥到新 ref → 配置行改名 → `afterRename` → 清旧 ref。
     * 每一步失败沿 `Result.err` 交还；afterRename 失败按旧配置改回旧 ID 并清掉新
     * id 的密钥（回滚尽力而为，自身失败不吞 afterRename 的错因）。
     * `oldId === config.id` 时只是普通保存。
     */
    async withAfterStep(oldId: string, config: McpServerConfig, afterRename?: () => Promise<Result<void, AppError> | void>): Promise<Result<McpRenameOutcome, AppError>> {
        const configStore = McpConfigStoreFactory.create({ kkv: this.kkvService });
        const secretManager = this.secretManager;
        if (oldId === config.id) {
            const saved = await configStore.save(config);
            return saved.ok ? Result.ok({oauthMigrated: true}) : Result.err(saved.error);
        }
        const listed = await configStore.list();
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        if (listed.value.some((server) => server.id === config.id)) {
            return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${config.id}` }));
        }
        const previous = listed.value.find((server) => server.id === oldId);
        const oldRefs = [McpSecretRefs.bearer(oldId), McpSecretRefs.headers(oldId), McpSecretRefs.oauth(oldId)];
        const oldKeys = await secretManager.queryByRefs(oldRefs);
        if (!oldKeys.ok) {
            return Result.err(oldKeys.error);
        }
        const copiedRefs: string[] = [];
        let oauthMigrated = true;
        const bearerPlain = oldKeys.value[McpSecretRefs.bearer(oldId)];
        if (bearerPlain != null) {
            const copied = await secretManager.insertByRef(McpSecretRefs.bearer(config.id), bearerPlain);
            if (!copied.ok) {
                return Result.err(copied.error);
            }
            copiedRefs.push(McpSecretRefs.bearer(config.id));
        }
        const headersPlain = oldKeys.value[McpSecretRefs.headers(oldId)];
        if (headersPlain != null) {
            const copied = await secretManager.insertByRef(McpSecretRefs.headers(config.id), headersPlain);
            if (!copied.ok) {
                await secretManager.deleteByRefs(copiedRefs);
                return Result.err(copied.error);
            }
            copiedRefs.push(McpSecretRefs.headers(config.id));
        }
        const oauthPlain = oldKeys.value[McpSecretRefs.oauth(oldId)];
        if (oauthPlain != null) {
            try {
                const copied = await secretManager.insertByRef(McpSecretRefs.oauth(config.id), oauthPlain);
                if (copied.ok) {
                    copiedRefs.push(McpSecretRefs.oauth(config.id));
                } else {
                    // oauth 键搬失败不阻断换 ID：授权态回落未授权，经 oauthMigrated=false 说明。
                    oauthMigrated = false;
                }
            } catch {
                // 密钥管理器的底层异常同样按搬迁失败处理，不阻断换 ID。
                oauthMigrated = false;
            }
        }
        const outcome = await configStore.rename(oldId, config);
        if (!outcome.ok) {
            await secretManager.deleteByRefs(copiedRefs);
            return Result.err(outcome.error);
        }
        const rollbackRename = async (): Promise<void> => {
            if (previous == null) {
                return;
            }
            const rolledBack = await configStore.rename(config.id, previous).catch(() => undefined);
            // 配置改回旧 ID 成功才清新 ref；回滚本身失败时配置仍是新 ID，保留新 ref 让它可用。
            if (rolledBack != null && rolledBack.ok) {
                await secretManager.deleteByRefs([McpSecretRefs.bearer(config.id), McpSecretRefs.headers(config.id), McpSecretRefs.oauth(config.id)]);
            }
        };
        try {
            if (afterRename != null) {
                const after = await afterRename();
                if (after != null && !after.ok) {
                    await rollbackRename();
                    return Result.err(after.error);
                }
            }
        } catch (cause: unknown) {
            // 改名已成功而收尾失败：按旧配置改回旧 ID 并清掉新 id 的密钥（旧 ref 还没删）；
            // previous == null 说明旧 ID 本就不在配置里，无从回滚，只交回错因。
            await rollbackRename();
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }));
        }
        const cleared = await secretManager.deleteByRefs(oldRefs);
        return cleared.ok ? Result.ok({oauthMigrated}) : Result.err(cleared.error);
    },
} as const;
