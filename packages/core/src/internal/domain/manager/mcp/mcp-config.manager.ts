/**
 * MCP 配置操作管理器（mcp 行类 McpRuntime 构造器装配的 configService 本体；
 * `@novel-master/core/service/mcp` 消费面经 api/service/mcp/index 再导出，
 * service-rules §二 R13 / §五）：类持配置存储 + 密钥库 + 连接作废回调，成员逐方法
 * 转调零件 / 管理器 / 存储（layer-exports-plan §4-60~62）。服务内养两份同步读镜像
 * （servers + disabledTools，红线 R2：首读失败空镜像继续、写成功镜像必新、装配与
 * 运行同读一份、reload 手动重读）——desktop 装配的 44 行缓存包装与 mobile 切片
 * 镜像合并为核心这一份；写路径成功后刷新镜像并作废对应 server 的连接缓存。
 *
 * 归位记录（服务层边界守卫②清偿，2026-12-12）：原住 api/service/mcp/impl/
 * mcp-config.service.ts；登记表 mcpConfigServiceFactory 行对 api/service 声明面的
 * 装配边随本类归位 manager/mcp 树消失（ASSEMBLY_FACES_ALLOWED 账本注释「mcp 行的
 * McpRuntime 归位管理器后 mcp-config 边随行消失」的目标态）。类名与成员面逐字不变。
 *
 * @module domain/manager/mcp/mcp-config
 */

import { LogFactory } from "@/api/common/log/logger.js";
import { McpServerConfigOps } from "@/api/model/mcp/mcp-server-config.js";
import type { McpServerConfig, McpServerConfigInput } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import { McpServerWriter } from "@/internal/domain/manager/mcp/save-mcp-server.manager.js";
import { McpServerRename } from "@/internal/domain/manager/mcp/rename-mcp-server.manager.js";
import { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { McpSecretRefs } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { McpConfigStore, McpDisabledTools, McpRenameOutcome } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { McpConnectionManager } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { SecretStore } from "@/internal/domain/model/sksp/secret-store.js";
import type { McpOAuthState, McpSecretRefKind } from "@/api/model/mcp/mcp-config.js";

const log = LogFactory.create("mcp.config");

/** SKSP oauth 单键 JSON 的授权判定：缺失 / 非对象 / 损坏 JSON 按未授权（`tokens` 键即已授权，跨实例读回行为 T-M22 锁定）。 */
const readAuthorized = async (secretStore: SecretStore, serverId: string): Promise<boolean> => {
    const raw = await secretStore.get(McpSecretRefs.oauth(serverId));
    if (raw == null) return false;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed == null || typeof parsed !== "object") return false;
        return (parsed as Record<string, unknown>).tokens != null;
    } catch {
        return false;
    }
};

/** 服务构造依赖：存储两件 + 连接作废回调与连接管理器惰性通道（组合工厂接线：
 * 连接管理器在服务之后装配、依赖服务的镜像读口，两件都经间接层回填）。 */
export interface DefaultMcpConfigServiceDeps {
    readonly configStore: McpConfigStore;
    readonly secretStore: SecretStore;
    readonly invalidate: (serverId: string) => void;
    /** 连接管理器惰性通道（装配后回填；连接面五成员逐字转调它）。 */
    readonly connection: () => McpConnectionManager;
}

export class DefaultMcpConfigService {
    private readonly servers: { current: readonly McpServerConfig[] } = { current: [] };
    private readonly disabledTools: { current: McpDisabledTools } = { current: {} };

    constructor(private readonly deps: DefaultMcpConfigServiceDeps) {}

    // nm-style: keep-local — 镜像刷新通道：prime/reload 与全部写路径复用，共享本类的两份镜像状态（同名计数看不到 this 引用）。
    private async refreshMirror(): Promise<Result<readonly McpServerConfig[], AppError>> {
        const [listed, disabled] = await Promise.all([this.deps.configStore.list(), this.deps.configStore.listDisabledTools()]);
        if (!listed.ok) return Result.err(listed.error);
        if (!disabled.ok) return Result.err(disabled.error);
        this.servers.current = listed.value;
        this.disabledTools.current = disabled.value;
        return Result.ok(listed.value);
    }

    // nm-style: keep-local — 写路径共用收尾（写成功 → 刷镜像；刷新失败按 prime 同款降级，不污染写结果；ids 为要作废连接缓存的 server）。
    private async flushAfterWrite<T>(write: () => Promise<Result<T, AppError>>, ids: readonly string[]): Promise<Result<T, AppError>> {
        const written = await write();
        if (!written.ok) return written;
        const refreshed = await this.refreshMirror();
        if (!refreshed.ok) log.warn(`MCP 配置读取失败，按空镜像降级: ${refreshed.error.message}`);
        for (const id of ids) this.deps.invalidate(id);
        return written;
    }

    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig {
        return McpServerWriter.normalize(input);
    }

    isValidId(id: string): boolean {
        return McpServerConfigOps.isValidId(id);
    }

    buildSecretRef(kind: McpSecretRefKind, serverId: string): string {
        if (kind === "bearer") return McpSecretRefs.bearer(serverId);
        if (kind === "headers") return McpSecretRefs.headers(serverId);
        return McpSecretRefs.oauth(serverId);
    }

    list(): Promise<Result<readonly McpServerConfig[], AppError>> {
        return this.deps.configStore.list();
    }

    save(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.deps.configStore.save(config), [config.id]);
    }

    create(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.deps.configStore.create(config), [config.id]);
    }

    rename(oldId: string, config: McpServerConfig): Promise<Result<McpRenameOutcome, AppError>> {
        return this.flushAfterWrite(() => this.deps.configStore.rename(oldId, config), [oldId, config.id]);
    }

    remove(serverId: string): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.deps.configStore.remove(serverId), [serverId]);
    }

    listDisabledTools(): Promise<Result<McpDisabledTools, AppError>> {
        return this.deps.configStore.listDisabledTools();
    }

    setToolDisabled(serverId: string, toolName: string, disabled: boolean): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.deps.configStore.setToolDisabled(serverId, toolName, disabled), []);
    }

    // nm-style: keep-public — 唯一生产调用方在 desktop IPC（handlers/mcp.ts 经服务消费），三分支编排与镜像刷新都在 core 服务内，物理上无法内联。
    upsertServer(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>> {
        // 三分支编排（含 bearer 时机与连接作废）在管理器内完成；这里只补镜像刷新。
        return this.flushAfterWrite(() => McpServerWriter.upsert(input), []);
    }

    renameServer(oldId: string, config: McpServerConfig, afterRename?: () => Promise<void>): Promise<Result<McpRenameOutcome, AppError>> {
        return this.flushAfterWrite(() => McpServerRename.withAfterStep(oldId, config, afterRename), [oldId, config.id]);
    }

    setBearerKey(serverId: string, key: string): Promise<void> {
        return this.deps.secretStore.set(McpSecretRefs.bearer(serverId), key);
    }

    clearBearerKey(serverId: string): Promise<void> {
        return this.deps.secretStore.delete(McpSecretRefs.bearer(serverId)).then(() => undefined);
    }

    async hasBearerKey(serverId: string): Promise<boolean> {
        return (await this.deps.secretStore.get(McpSecretRefs.bearer(serverId))) != null;
    }

    // —— 连接面五成员（逐字转调内部连接管理器；签名与 McpConnectionManager 同名成员一致）——

    connect(serverId: string): Promise<McpServerStatus> {
        return this.deps.connection().connect(serverId);
    }

    connectUnconnected(): Promise<void> {
        return this.deps.connection().connectUnconnected();
    }

    serverStatuses(): readonly McpServerStatus[] {
        return this.deps.connection().serverStatuses();
    }

    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.deps.connection().serverTools(serverId);
    }

    // nm-style: keep-public — 服务对连接管理器的跨层薄门面（升级裁决 2026-12-11：有状态连接对象不交应用，两端一律经本服务触达）；desktop main 退出清场与 mobile app-entry 经 configService.closeAll 消费，检测器隔着两端 wrapper 计数不到。
    closeAll(): Promise<void> {
        return this.deps.connection().closeAll();
    }

    // nm-style: keep-public — 唯一生产调用方在 desktop IPC（handlers/mcp.ts 经服务消费），SKSP 容错解析与镜像读口都在 core 服务内，物理上无法内联。
    async oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        const configs = await this.deps.configStore.list();
        if (!configs.ok) return Result.err(configs.error);
        // SKSP oauth 键的容错解析（缺失 / 损坏 JSON 按未授权）只对 oauth 鉴权的 server 展开。
        const states = await Promise.all(configs.value.filter((config) => config.auth.type === "oauth").map(async (config) => ({ serverId: config.id, authorized: await readAuthorized(this.deps.secretStore, config.id) })));
        return Result.ok(states);
    }

    authorized(serverId: string): Promise<boolean> {
        return readAuthorized(this.deps.secretStore, serverId);
    }

    async prime(): Promise<void> {
        const read = await this.refreshMirror();
        if (!read.ok) log.warn(`MCP 配置读取失败，按空镜像降级: ${read.error.message}`);
    }

    // nm-style: keep-public — 手动重读镜像的端口成员：生产调用方在 mobile（mcpConfigRepo 经服务消费），refreshMirror 共享本类两份镜像状态（同名计数看不到 this 引用），跨层薄门面保留。
    reload(): Promise<Result<readonly McpServerConfig[], AppError>> {
        return this.refreshMirror();
    }

    listServersSync(): readonly McpServerConfig[] {
        return this.servers.current;
    }

    disabledToolsSync(serverId: string): readonly string[] {
        return this.disabledTools.current[serverId] ?? [];
    }
}
