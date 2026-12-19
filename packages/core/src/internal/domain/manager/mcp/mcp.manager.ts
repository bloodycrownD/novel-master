/**
 * MCP 管理器（登记行 `mcpManager`）：服务器行的增删改查与工具状态、密钥读写、
 * 换编号事务编排与内存镜像（连接管理器 / OAuth 同读这一份）。事务经
 * BaseManager.transactional 收口：行写入只碰行；删行、换编号连同密钥写在同一事务里，
 * 任何一步失败整体回滚；bearer 密钥的覆盖 / 清除是 `setBearerKey` / `clearBearerKey`
 * 两个独立动作。镜像字段只在事务外实例上刷新：写方法在事务提交后回到本实例调
 * afterWrite，事务内实例不碰这份镜像（它只从事务外进入）。
 *
 * @module domain/manager/mcp/mcp.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { Guards } from "@/api/common/util/guards.js";
import { Json } from "@/api/common/util/json.js";
import type { McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import { McpSecretRefs } from "@/api/model/mcp/mcp-secret-refs.js";
import { McpServer, type McpChanges, type McpDeleteParams, type McpQueryParams, type McpRenameOutcome, type McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import { McpConfigValidator } from "@/internal/domain/component/mcp/mcp-config.validator.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";

const log = LogFactory.create("mcp.manager");

/** 密钥管理器里 oauth 单键 JSON 的授权判定：缺失 / 非对象 / 损坏 JSON 按未授权（`tokens` 键即已授权）。 */
const isOAuthAuthorized = (raw: string | null): boolean => {
    if (raw != null) {
        const parsed = Json.parseText(raw);
        return parsed.ok && Guards.isRecord(parsed.value) && parsed.value.tokens != null;
    }
    return false;
};

export class McpManager extends BaseManager {
    protected readonly row = "mcpManager";

    /** 服务器镜像：连接管理器 / OAuth / 同步读共用；只在事务外实例上刷新。 */
    private servers: readonly McpServer[] = [];

    private get mcpServerRepository() { return this.container.get("mcpServerRepository"); }
    private get secretManager() { return this.container.get("secretManager"); }
    // nm-style: keep-public — 3.11 要求依赖全部写成私有取值属性（getter-pickup-only 守卫只认一行取件，不内联进方法体）。
    private get mcpRuntime() { return this.container.get("mcpRuntime"); }

    /** 按条件读服务器行（读库，不读镜像）。 */
    queryByParams(params: McpQueryParams = {}): Promise<Result<McpServer[], AppError>> {
        return this.mcpServerRepository.queryByParams(params);
    }

    /** 按条件点查一行；没有返回 null。 */
    queryById(params: McpQueryParams): Promise<Result<McpServer | null, AppError>> {
        return this.mcpServerRepository.queryById(params);
    }

    // nm-style: keep-local — 写路径共用收尾：写成功重读镜像（失败 log.warn）并作废指定 server 的连接缓存。
    private async afterWrite(ids: readonly string[]): Promise<void> {
        const refreshed = await this.refreshMirror();
        if (!refreshed.ok) {
            log.warn(`MCP 配置读取失败，按空镜像降级: ${refreshed.error.message}`);
        }
        for (const id of ids) {
            this.mcpRuntime.connectionManager.invalidate(id);
        }
    }

    private async refreshMirror(): Promise<Result<readonly McpServer[], AppError>> {
        const listed = await this.mcpServerRepository.queryByParams({});
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        this.servers = listed.value;
        return Result.ok(listed.value);
    }

    /** 新建服务器行：校验 → 事务内查重并落库 → 刷镜像并作废连接缓存；不碰 bearer 密钥（由调用方单独写）。 */
    async insert(server: McpServer): Promise<Result<void, AppError>> {
        const validated = McpConfigValidator.validateServer(server);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const written = await this.transactional(async (self) => {
            const existing = await self.mcpServerRepository.queryById({ id: server.id });
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            if (existing.value != null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${server.id}` }));
            }
            return self.mcpServerRepository.insert(server);
        });
        if (!written.ok) {
            return Result.err(written.error);
        }
        await this.afterWrite([server.id]);
        return Result.ok(undefined);
    }

    /** 改一行：只改传了值的列；不碰 bearer 密钥（由调用方单独写 / 清）。 */
    async updateByParams(changes: McpChanges): Promise<Result<number, AppError>> {
        const validated = McpConfigValidator.validateChanges(changes);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const written = await this.transactional(async (self) => {
            return self.mcpServerRepository.updateByParams(changes);
        });
        if (!written.ok) {
            return Result.err(written.error);
        }
        await this.afterWrite([changes.id]);
        return Result.ok(written.value);
    }

    /** 按条件删行：同一事务清掉每台服务器的 bearer / headers / oauth 密钥；写成功刷镜像并作废缓存。 */
    async deleteByParams(params: McpDeleteParams): Promise<Result<number, AppError>> {
        const ids = params.id != null ? [params.id] : params.ids ?? [];
        const deleted = await this.transactional(async (self) => {
            const removed = await self.mcpServerRepository.deleteByParams(params);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (ids.length !== 0) {
                const cleared = await self.secretManager.deleteByRefs(ids.flatMap((id) => [McpSecretRefs.bearer(id), McpSecretRefs.headers(id), McpSecretRefs.oauth(id)]));
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
            return Result.ok(removed.value);
        });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        await this.afterWrite(ids);
        return Result.ok(deleted.value);
    }

    /** 改某台服务器某工具的状态：查行 → 合并 tools → 更新行 → 刷镜像（不作废连接）。 */
    async updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>> {
        const written = await this.transactional(async (self) => {
            const found = await self.mcpServerRepository.queryById({ id: serverId });
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器不存在: ${serverId}` }));
            }
            const tools = { ...found.value.tools, [toolName]: { status } };
            const updated = await self.mcpServerRepository.updateByParams({ id: serverId, tools, updatedAtMs: Date.now() });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
        if (!written.ok) {
            return Result.err(written.error);
        }
        await this.afterWrite([]);
        return Result.ok(undefined);
    }

    /**
     * 换编号：同一事务里校验新编号、迁移三类密钥引用（oauth 搬迁失败降级不阻断）、
     * 改主键行（插新行 + 删旧行）、清旧密钥引用；任何一步失败整体回滚。
     */
    async renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>> {
        const validated = McpConfigValidator.validateServer(server);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const renamed = await this.transactional(async (self) => {
            const previous = await self.mcpServerRepository.queryById({ id: oldId });
            if (!previous.ok) {
                return Result.err(previous.error);
            }
            if (oldId === server.id) {
                const existing = previous.value;
                if (existing == null) {
                    const inserted = await self.mcpServerRepository.insert(server);
                    return inserted.ok ? Result.ok({ oauthMigrated: true }) : Result.err(inserted.error);
                }
                const tools = Object.keys(server.tools).length === 0 ? existing.tools : server.tools;
                const updated = await self.mcpServerRepository.updateByParams({ id: server.id, description: server.description, enabled: server.enabled, transportType: server.transportType, url: server.url, authType: server.authType, secretRef: server.secretRef, settings: server.settings, tools, updatedAtMs: Date.now() });
                return updated.ok ? Result.ok({ oauthMigrated: true }) : Result.err(updated.error);
            }
            const target = await self.mcpServerRepository.queryById({ id: server.id });
            if (!target.ok) {
                return Result.err(target.error);
            }
            if (target.value != null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${server.id}` }));
            }
            const oldRefs = [McpSecretRefs.bearer(oldId), McpSecretRefs.headers(oldId), McpSecretRefs.oauth(oldId)];
            const oldKeys = await self.secretManager.queryByRefs(oldRefs);
            if (!oldKeys.ok) {
                return Result.err(oldKeys.error);
            }
            let oauthMigrated = true;
            const bearerPlain = oldKeys.value[McpSecretRefs.bearer(oldId)];
            if (bearerPlain != null) {
                const copied = await self.secretManager.insertByRef(McpSecretRefs.bearer(server.id), bearerPlain);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
            }
            const headersPlain = oldKeys.value[McpSecretRefs.headers(oldId)];
            if (headersPlain != null) {
                const copied = await self.secretManager.insertByRef(McpSecretRefs.headers(server.id), headersPlain);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
            }
            const oauthPlain = oldKeys.value[McpSecretRefs.oauth(oldId)];
            if (oauthPlain != null) {
                try {
                    const copied = await self.secretManager.insertByRef(McpSecretRefs.oauth(server.id), oauthPlain);
                    if (!copied.ok) {
                        oauthMigrated = false;
                    }
                } catch {
                    oauthMigrated = false;
                }
            }
            const existing = previous.value;
            const tools = existing != null && Object.keys(server.tools).length === 0 ? existing.tools : server.tools;
            const row = new McpServer(server.id, server.description, server.enabled, server.transportType, server.url, server.authType, server.secretRef, server.settings, tools, existing?.createdAtMs ?? server.createdAtMs, Date.now());
            const inserted = await self.mcpServerRepository.insert(row);
            if (!inserted.ok) {
                return Result.err(inserted.error);
            }
            const deleted = await self.mcpServerRepository.deleteByParams({ id: oldId });
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            const cleared = await self.secretManager.deleteByRefs(oldRefs);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
            return Result.ok({ oauthMigrated });
        });
        if (!renamed.ok) {
            return Result.err(renamed.error);
        }
        await this.afterWrite([oldId, server.id]);
        return renamed;
    }

    /** 写 bearer 明文（覆盖已有值）。 */
    async setBearerKey(serverId: string, key: string): Promise<Result<void, AppError>> {
        return this.secretManager.insertByRef(McpSecretRefs.bearer(serverId), key);
    }

    /** 删 bearer 明文（引用不存在也视为成功）。 */
    async clearBearerKey(serverId: string): Promise<Result<void, AppError>> {
        const deleted = await this.secretManager.deleteByRefs([McpSecretRefs.bearer(serverId)]);
        return deleted.ok ? Result.ok(undefined) : Result.err(deleted.error);
    }

    /** 单 server 是否已存 bearer 明文（密钥表 bearer ref 有值即真）。 */
    async hasBearerKey(serverId: string): Promise<Result<boolean, AppError>> {
        const found = await this.secretManager.queryByRef(McpSecretRefs.bearer(serverId));
        return found.ok ? Result.ok(found.value != null) : Result.err(found.error);
    }

    /** 单 server 授权态判定（缺失 / 损坏 JSON 按未授权）。 */
    async authorized(serverId: string): Promise<Result<boolean, AppError>> {
        const found = await this.secretManager.queryByRef(McpSecretRefs.oauth(serverId));
        return found.ok ? Result.ok(isOAuthAuthorized(found.value)) : Result.err(found.error);
    }

    /** 全部 oauth 鉴权 server 的授权态（密钥表 oauth 单键 JSON 的 `tokens` 键判定）。 */
    async oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        const configs = await this.mcpServerRepository.queryByParams({});
        if (!configs.ok) {
            return Result.err(configs.error);
        }
        const oauthServerIds = configs.value.filter((config) => config.authType === "oauth").map((config) => config.id);
        const found = await this.secretManager.queryByRefs(oauthServerIds.map((serverId) => McpSecretRefs.oauth(serverId)));
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(oauthServerIds.map((serverId) => ({ serverId, authorized: isOAuthAuthorized(found.value[McpSecretRefs.oauth(serverId)] ?? null) })));
    }

    /** 装配期首读镜像（首读失败空镜像继续 + log.warn，不阻断启动）。 */
    async prime(): Promise<void> {
        const read = await this.refreshMirror();
        if (!read.ok) {
            log.warn(`MCP 配置读取失败，按空镜像降级: ${read.error.message}`);
        }
    }

    /** 手动重读镜像。 */
    reload(): Promise<Result<readonly McpServer[], AppError>> {
        return this.refreshMirror();
    }

    /** 同步读 servers 镜像（连接管理器 / OAuth / 列表页共用一份）。 */
    listServersSync(): readonly McpServer[] {
        return this.servers;
    }
}
