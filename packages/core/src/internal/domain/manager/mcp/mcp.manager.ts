/**
 * MCP 管理器（登记行 `mcpManager`）：服务器行读取并组装 DTO（行字段 + 已解析的
 * bearer 令牌与会话编号）、服务器行的增删改与工具状态、密钥读写、会话编号写入与
 * 清除、工具调用（带着会话编号发、404 重发一次、成功后写回编号）、启用工具读取与清单落库、换编号事务编排。事务经 BaseManager.transactional
 * 收口：行写入只碰行；删行、换编号连同密钥写在同一事务里，改 URL / 鉴权时同事务
 * 清旧会话；任何一步失败整体回滚；bearer 密钥的覆盖 / 清除是 `setBearerKey` /
 * `clearBearerKey` 两个独立动作。
 *
 * @module domain/manager/mcp/mcp.manager
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import type { McpOAuthState } from "@/api/model/mcp/mcp-config.js";
import { McpSecretRefs } from "@/api/model/mcp/mcp-secret-refs.js";
import type { OAuthHost } from "@/internal/domain/manager/oauth/oauth.manager.js";
import { McpServer, type McpChanges, type McpDeleteParams, type McpQueryParams, type McpRenameOutcome, type McpStoredTool, type McpToolStatus } from "@/api/model/mcp/mcp-server.js";
import { McpServerDto } from "@/api/model/mcp/mcp-server.dto.js";
import type { McpEnabledTool, McpToolDefinition, Sessioned } from "@/api/model/mcp/mcp-tool-definition.js";
import { McpConfigValidator } from "@/internal/domain/component/mcp/mcp-config.validator.js";
import { McpToolSlug } from "@/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { Cancelled, Completed, type Outcome } from "@/api/common/errors/outcome.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";

export class McpManager extends BaseManager {
    protected readonly row = "mcpManager";

    private get mcpServerRepository() { return this.container.get("mcpServerRepository"); }
    private get secretManager() { return this.container.get("secretManager"); }
    private get mcpProtocolRepository() { return this.container.get("mcpProtocolRepository"); }

    /** 按条件读服务器行并组装成 DTO：一批读出各行的 bearer 令牌（仅 bearer 鉴权且带 secretRef 的行）与会话编号；密钥读取失败（查询失败或底层异常）按没有令牌 / 没有会话处理，不中断读行。 */
    async queryByParams(params: McpQueryParams = {}): Promise<Result<McpServerDto[], AppError>> {
        const listed = await this.mcpServerRepository.queryByParams(params);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const refs = new Set<string>();
        for (const row of listed.value) {
            if (row.authType === "bearer" && row.secretRef != null) {
                refs.add(row.secretRef);
            }
            refs.add(McpSecretRefs.session(row.id));
        }
        let secrets: Readonly<Record<string, string>> = {};
        if (refs.size !== 0) {
            try {
                const found = await this.secretManager.queryByRefs([...refs]);
                if (found.ok) {
                    secrets = found.value;
                }
            } catch {
                // 密钥读取异常按没有令牌 / 没有会话处理。
            }
        }
        return Result.ok(listed.value.map((row) => new McpServerDto(row, row.authType === "bearer" && row.secretRef != null ? secrets[row.secretRef] ?? null : null, secrets[McpSecretRefs.session(row.id)] ?? null)));
    }

    /** 按编号点查一行 DTO；没有返回 null。 */
    async queryById(id: string): Promise<Result<McpServerDto | null, AppError>> {
        const found = await this.queryByParams({ ids: [id] });
        return found.ok ? Result.ok(found.value[0] ?? null) : Result.err(found.error);
    }

    /** 新建服务器行：校验 → 落库（主键拦重复）；不碰 bearer 密钥（由调用方单独写）。 */
    async insert(server: McpServer): Promise<Result<void, AppError>> {
        const validated = McpConfigValidator.validateServer(server);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const written = await this.mcpServerRepository.insert(server);
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok(undefined);
    }

    /** 改一行：只改传了值的列；若改了 URL 或鉴权，同事务清掉旧会话；不碰 bearer 密钥（由调用方单独写 / 清）。 */
    async updateByParams(changes: McpChanges): Promise<Result<number, AppError>> {
        const validated = McpConfigValidator.validateChanges(changes);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        // OAuth 状态只由授权流程写：改配置时带上行上已有的，不让表单发来的配置把它冲掉。
        let settings = changes.settings;
        if (settings !== undefined) {
            const existing = await this.mcpServerRepository.queryById(changes.id);
            if (!existing.ok) {
                return Result.err(existing.error);
            }
            settings = { ...settings, oauth: existing.value?.settings.oauth };
        }
        const request = settings === undefined ? changes : { ...changes, settings };
        const clearsSession = changes.url !== undefined || changes.authType !== undefined || changes.secretRef !== undefined;
        let written: Result<number, AppError>;
        if (clearsSession) {
            written = await this.transactional(async (self) => {
                const updated = await self.mcpServerRepository.updateByParams(request);
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                const cleared = await self.secretManager.deleteByRefs([McpSecretRefs.session(changes.id)]);
                return cleared.ok ? Result.ok(updated.value) : Result.err(cleared.error);
            });
        } else {
            written = await this.mcpServerRepository.updateByParams(request);
        }
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok(written.value);
    }

    /** 按条件删行：同一事务清掉每台服务器的 bearer / headers / session 密钥。 */
    async deleteByParams(params: McpDeleteParams): Promise<Result<number, AppError>> {
        const ids = params.id != null ? [params.id] : params.ids ?? [];
        const deleted = await this.transactional(async (self) => {
            const removed = await self.mcpServerRepository.deleteByParams(params);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            if (ids.length !== 0) {
                const cleared = await self.secretManager.deleteByRefs(ids.flatMap((id) => [McpSecretRefs.bearer(id), McpSecretRefs.headers(id), McpSecretRefs.session(id)]));
                if (!cleared.ok) {
                    return Result.err(cleared.error);
                }
            }
            return Result.ok(removed.value);
        });
        if (!deleted.ok) {
            return Result.err(deleted.error);
        }
        return Result.ok(deleted.value);
    }

    /** 改某台服务器某工具的状态：查行 → 合并 tools → 更新行（不作废连接）。 */
    async updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>> {
        const written = await this.transactional(async (self) => {
            const found = await self.mcpServerRepository.queryById(serverId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器不存在: ${serverId}` }));
            }
            const tools = { ...found.value.tools, [toolName]: { ...found.value.tools[toolName], status } };
            const updated = await self.mcpServerRepository.updateByParams({ id: serverId, tools, updatedAtMs: Date.now() });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
        if (!written.ok) {
            return Result.err(written.error);
        }
        return Result.ok(undefined);
    }

    /** 把拉回来的工具清单覆盖落库：同名的保留原启停状态（没记录按启用），清单外的旧工具丢弃。 */
    async replaceTools(serverId: string, definitions: readonly McpToolDefinition[]): Promise<Result<void, AppError>> {
        const written = await this.transactional(async (self) => {
            const found = await self.mcpServerRepository.queryById(serverId);
            if (!found.ok) {
                return Result.err(found.error);
            }
            if (found.value == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器不存在: ${serverId}` }));
            }
            const existing = found.value.tools;
            const tools: Record<string, McpStoredTool> = {};
            for (const definition of definitions) {
                tools[definition.name] = {
                    status: existing[definition.name]?.status ?? "enabled",
                    ...(definition.description === undefined ? {} : { description: definition.description }),
                    ...(definition.inputSchema === undefined ? {} : { inputSchema: definition.inputSchema }),
                };
            }
            const updated = await self.mcpServerRepository.updateByParams({ id: serverId, tools, updatedAtMs: Date.now() });
            return updated.ok ? Result.ok(undefined) : Result.err(updated.error);
        });
        return written.ok ? Result.ok(undefined) : Result.err(written.error);
    }

    /** 装配读取面：一条查询取启用服务器的未关闭工具，注册名重复的条目全部剔除；服务器随条目带 DTO。 */
    async listEnabledTools(): Promise<Result<readonly McpEnabledTool[], AppError>> {
        const listed = await this.queryByParams({ enabled: true });
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        const tools: McpEnabledTool[] = [];
        for (const server of listed.value) {
            for (const [name, stored] of Object.entries(server.tools)) {
                if (stored.status === "disabled") {
                    continue;
                }
                tools.push({
                    server,
                    toolName: McpToolSlug.toolName(server.id, name),
                    name,
                    ...(stored.description === undefined ? {} : { description: stored.description }),
                    ...(stored.inputSchema === undefined ? {} : { inputSchema: stored.inputSchema }),
                });
            }
        }
        const counts = new Map<string, number>();
        for (const tool of tools) {
            counts.set(tool.toolName, (counts.get(tool.toolName) ?? 0) + 1);
        }
        return Result.ok(tools.filter((tool) => counts.get(tool.toolName) === 1));
    }

    /** 写入该服务器的 MCP 会话编号（覆盖已有值）。 */
    saveSession(serverId: string, sessionId: string): Promise<Result<void, AppError>> {
        return this.secretManager.insertByRef(McpSecretRefs.session(serverId), sessionId);
    }

    /** 清掉该服务器落库的 MCP 会话编号（引用不存在也视为成功）。 */
    async clearSession(serverId: string): Promise<Result<void, AppError>> {
        const deleted = await this.secretManager.deleteByRefs([McpSecretRefs.session(serverId)]);
        return deleted.ok ? Result.ok(undefined) : Result.err(deleted.error);
    }

    /**
     * 调一个工具，顺手维护该服务器的会话编号：带着已存的编号发，服务端回 404 就清掉编号重发一次，
     * 成功后把这次拿到的编号写回。按下 abort() 停掉当前这一次协议请求，结果落「已取消」；协议失败仍包在结果的错误侧交还。
     */
    callTool(serverId: string, toolName: string, args: unknown): InFlightRequest<Result<unknown, McpFailure>> {
        let current: InFlightRequest<Sessioned<unknown>> | null = null;
        let aborted = false;
        return {
            result: (async (): Promise<Outcome<Result<unknown, McpFailure>>> => {
                const found = await this.queryById(serverId);
                if (!found.ok) {
                    return new Completed(Result.err({ kind: "unknown", action: "report", detail: found.error.message }));
                }
                if (found.value == null) {
                    return new Completed(Result.err({ kind: "unknown", action: "report", detail: `MCP 服务器不存在: ${serverId}` }));
                }
                const server = found.value;
                current = this.mcpProtocolRepository.callTool(server, toolName, args);
                if (aborted) {
                    current.abort();
                }
                let outcome = await current.result;
                if (outcome.kind === "failed" && server.sessionId != null && (outcome.error.cause as McpFailure | undefined)?.status === 404) {
                    await this.clearSession(serverId);
                    current = this.mcpProtocolRepository.callTool({ ...server, sessionId: null }, toolName, args);
                    if (aborted) {
                        current.abort();
                    }
                    outcome = await current.result;
                }
                if (outcome.kind === "completed") {
                    if (outcome.value.sessionId != null) {
                        await this.saveSession(serverId, outcome.value.sessionId);
                    }
                    return new Completed(Result.ok(outcome.value.value));
                }
                if (outcome.kind === "failed") {
                    return new Completed(Result.err((outcome.error.cause as McpFailure | undefined) ?? { kind: "unknown", action: "report", detail: outcome.error.message }));
                }
                return new Cancelled("user-stop");
            })(),
            abort: () => {
                aborted = true;
                current?.abort();
            },
        };
    }

    /**
     * 换编号：同一事务里校验新编号、迁移三类密钥引用、
     * 改主键行（插新行 + 删旧行）、清旧密钥引用；任何一步失败整体回滚。
     */
    async renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>> {
        const validated = McpConfigValidator.validateServer(server);
        if (!validated.ok) {
            return Result.err(validated.error);
        }
        const renamed = await this.transactional(async (self) => {
            const previous = await self.mcpServerRepository.queryById(oldId);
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
                const updated = await self.mcpServerRepository.updateByParams({ id: server.id, description: server.description, enabled: server.enabled, transportType: server.transportType, url: server.url, authType: server.authType, secretRef: server.secretRef, settings: { ...server.settings, oauth: existing.settings.oauth }, tools, updatedAtMs: Date.now() });
                return updated.ok ? Result.ok({ oauthMigrated: true }) : Result.err(updated.error);
            }
            const target = await self.mcpServerRepository.queryById(server.id);
            if (!target.ok) {
                return Result.err(target.error);
            }
            if (target.value != null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP ID 已存在: ${server.id}` }));
            }
            const oldRefs = [McpSecretRefs.bearer(oldId), McpSecretRefs.headers(oldId), McpSecretRefs.session(oldId)];
            const oldKeys = await self.secretManager.queryByRefs(oldRefs);
            if (!oldKeys.ok) {
                return Result.err(oldKeys.error);
            }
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
            const sessionPlain = oldKeys.value[McpSecretRefs.session(oldId)];
            if (sessionPlain != null) {
                const copied = await self.secretManager.insertByRef(McpSecretRefs.session(server.id), sessionPlain);
                if (!copied.ok) {
                    return Result.err(copied.error);
                }
            }
            const existing = previous.value;
            const tools = existing != null && Object.keys(server.tools).length === 0 ? existing.tools : server.tools;
            const row = server.with({ tools, createdAtMs: existing?.createdAtMs });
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
            return Result.ok({ oauthMigrated: true });
        });
        if (!renamed.ok) {
            return Result.err(renamed.error);
        }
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

    /** 把一台 OAuth 鉴权的服务器包成 OAuth 流程的宿主：给出地址、当前授权状态与写回状态的办法。 */
    async oauthHost(serverId: string): Promise<Result<OAuthHost, AppError>> {
        const found = await this.mcpServerRepository.queryById(serverId);
        if (found.ok) {
            const server = found.value;
            // nm-style: keep-branch — 宿主组装的前置校验，错误提前返回。
            if (server == null) {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器未配置: ${serverId}` }));
            }
            // nm-style: keep-branch — 宿主组装的前置校验，错误提前返回。
            if (server.authType !== "oauth") {
                return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器 ${serverId} 未配置 OAuth 鉴权` }));
            }
            return Result.ok({
                url: server.url,
                state: server.settings.oauth ?? {},
                // 每次写回都重读行：宿主可能在多次回调间被别的操作改过。
                save: async (fields) => {
                    const current = await this.mcpServerRepository.queryById(serverId);
                    // nm-style: keep-branch — 授权状态读改写：前置校验错误提前返回，主体放后面。
                    if (!current.ok) {
                        return Result.err(current.error);
                    }
                    // nm-style: keep-branch — 授权状态读改写：前置校验错误提前返回，主体放后面。
                    if (current.value == null) {
                        return Result.err(new AppError("INFRA_VALIDATION_FAILED", { detail: `MCP 服务器不存在: ${serverId}` }));
                    }
                    const oauth = { ...current.value.settings.oauth, ...fields };
                    const updated = await this.mcpServerRepository.updateByParams({ id: serverId, settings: { ...current.value.settings, oauth } });
                    return updated.ok ? Result.ok(oauth) : Result.err(updated.error);
                },
            });
        }
        return Result.err(found.error);
    }

    /** 单 server 授权态判定（行上的 OAuth 状态里有令牌即已授权）。 */
    async authorized(serverId: string): Promise<Result<boolean, AppError>> {
        const found = await this.mcpServerRepository.queryById(serverId);
        return found.ok ? Result.ok(found.value?.settings.oauth?.tokens != null) : Result.err(found.error);
    }

    /** 全部 oauth 鉴权 server 的授权态（行上的 OAuth 状态里有令牌即已授权）。 */
    async oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        const configs = await this.mcpServerRepository.queryByParams({});
        if (configs.ok) {
            return Result.ok(configs.value.filter((config) => config.authType === "oauth").map((config) => ({ serverId: config.id, authorized: config.settings.oauth?.tokens != null })));
        }
        return Result.err(configs.error);
    }
}
