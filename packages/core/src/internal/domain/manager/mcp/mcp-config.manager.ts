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

import { CoreContainer } from "@/api/registry/core-container.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { McpConfigStoreFactory } from "@/internal/domain/repository/mcp/impl/mcp-config-store.repository.js";
import type { McpRuntimeSeams } from "@/api/model/mcp/mcp-runtime.js";
import { McpServerConfigOps } from "@/api/model/mcp/mcp-server-config.js";
import type { McpServerConfig, McpServerConfigInput } from "@/api/model/mcp/mcp-server-config.js";
import type { McpSaveServerInput, McpUpsertOutcome } from "@/api/model/mcp/mcp-server-upsert.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import { McpServerWriter } from "@/internal/domain/manager/mcp/save-mcp-server.manager.js";
import { McpServerRename } from "@/internal/domain/manager/mcp/rename-mcp-server.manager.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { McpSecretRefs } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { McpConfigStore, McpDisabledTools, McpRenameOutcome } from "@/internal/domain/manager/mcp/mcp-runtime.manager.js";
import type { McpOAuthState, McpSecretRefKind } from "@/api/model/mcp/mcp-config.js";

const log = LogFactory.create("mcp.config");

/** 密钥管理器里 oauth 单键 JSON 的授权判定：缺失 / 非对象 / 损坏 JSON 按未授权（`tokens` 键即已授权，跨实例读回行为 T-M22 锁定）。 */
const isOAuthAuthorized = (raw: string | null): boolean => {
    if (raw == null) {
        return false;
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed == null || typeof parsed !== "object") {
            return false;
        }
        return (parsed as Record<string, unknown>).tokens != null;
    } catch {
        return false;
    }
};

export class DefaultMcpConfigService {
    // 构造参数整改（登记内部行 mcpConfigServiceFactory，行体拍平成
    // () => new DefaultMcpConfigService()，构造函数清空）：原构造 deps 四件全部改
    // 类内自取——secretManager 经取值属性取 secretManager 行；configStore 按原行体装配式
    // （McpConfigStoreFactory 按 kkvService 行现造）收进私有方法（取值属性只许
    // 取件守卫：非取件的装配不留 getter）；连接作废回调与连接通道经取值属性取 mcp 行
    // （McpRuntime 宿主，当代连接管理器）——与原「晚绑定闭包引用宿主 connectionManager」
    // 同语义，只把「构造期闭包绑定」换成「调用时行间取当代」。
    private readonly servers: { current: readonly McpServerConfig[] } = { current: [] };
    private readonly disabledTools: { current: McpDisabledTools } = { current: {} };

    /** 密钥管理器（secretManager 行）：MCP 令牌 / 请求头 / OAuth 状态的唯一读写口。 */
    private get secretManager() { return CoreContainer.get("secretManager"); }

    /** mcp 行宿主（McpRuntime）：连接作废与连接面五成员经它取当代连接管理器。 */
    private get runtime(): McpRuntimeSeams { return CoreContainer.get("mcpRuntime"); }

    /** 配置存储（原构造 deps.configStore 的装配：McpConfigStoreFactory 按 kkvService 行现造，只碰配置与禁用表；存储无内存状态，逐调用现造与原一代一份同语义）。 */
    private configStore(): McpConfigStore {
        return McpConfigStoreFactory.create({ kkv: CoreContainer.get("kkvService") });
    }

    // nm-style: keep-local — 镜像刷新通道：prime/reload 与全部写路径复用，共享本类的两份镜像状态（同名计数看不到 this 引用）。
    private async refreshMirror(): Promise<Result<readonly McpServerConfig[], AppError>> {
        const [listed, disabled] = await Promise.all([this.configStore().list(), this.configStore().listDisabledTools()]);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        if (!disabled.ok) {
            return Result.err(disabled.error);
        }
        this.servers.current = listed.value;
        this.disabledTools.current = disabled.value;
        return Result.ok(listed.value);
    }

    // nm-style: keep-local — 写路径共用收尾（写成功 → 刷镜像；刷新失败按 prime 同款降级，不污染写结果；ids 为要作废连接缓存的 server）。
    private async flushAfterWrite<T>(write: () => Promise<Result<T, AppError>>, ids: readonly string[]): Promise<Result<T, AppError>> {
        const written = await write();
        if (!written.ok) {
            return written;
        }
        const refreshed = await this.refreshMirror();
        if (!refreshed.ok) {
            log.warn(`MCP 配置读取失败，按空镜像降级: ${refreshed.error.message}`);
        }
        for (const id of ids) {
            this.runtime.connectionManager.invalidate(id);
        }
        return written;
    }

    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig {
        return McpServerWriter.normalize(input);
    }

    isValidId(id: string): boolean {
        return McpServerConfigOps.isValidId(id);
    }

    buildSecretRef(kind: McpSecretRefKind, serverId: string): string {
        if (kind === "bearer") {
            return McpSecretRefs.bearer(serverId);
        }
        if (kind === "headers") {
            return McpSecretRefs.headers(serverId);
        }
        return McpSecretRefs.oauth(serverId);
    }

    list(): Promise<Result<readonly McpServerConfig[], AppError>> {
        return this.configStore().list();
    }

    save(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.configStore().save(config), [config.id]);
    }

    create(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.configStore().create(config), [config.id]);
    }

    rename(oldId: string, config: McpServerConfig): Promise<Result<McpRenameOutcome, AppError>> {
        return this.flushAfterWrite(() => McpServerRename.withAfterStep(oldId, config), [oldId, config.id]);
    }

    remove(serverId: string): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(async () => {
            const removed = await this.configStore().remove(serverId);
            if (!removed.ok) {
                return Result.err(removed.error);
            }
            // 先删配置再清三个密钥：密钥清理失败时配置已删，可能留下没人引用的密钥（配置与密钥不同事务）。
            const cleared = await this.secretManager.deleteByRefs([McpSecretRefs.bearer(serverId), McpSecretRefs.headers(serverId), McpSecretRefs.oauth(serverId)]);
            if (!cleared.ok) {
                return Result.err(cleared.error);
            }
            return Result.ok(undefined);
        }, [serverId]);
    }

    listDisabledTools(): Promise<Result<McpDisabledTools, AppError>> {
        return this.configStore().listDisabledTools();
    }

    setToolDisabled(serverId: string, toolName: string, disabled: boolean): Promise<Result<void, AppError>> {
        return this.flushAfterWrite(() => this.configStore().setToolDisabled(serverId, toolName, disabled), []);
    }

    // nm-style: keep-public — 唯一生产调用方在 desktop IPC（handlers/mcp.ts 经服务消费），三分支编排与镜像刷新都在 core 服务内，物理上无法内联。
    upsertServer(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>> {
        // 三分支编排（含 bearer 时机与连接作废）在管理器内完成；这里只补镜像刷新。
        return this.flushAfterWrite(() => McpServerWriter.upsert(input), []);
    }

    renameServer(oldId: string, config: McpServerConfig, afterRename?: () => Promise<void>): Promise<Result<McpRenameOutcome, AppError>> {
        return this.flushAfterWrite(() => McpServerRename.withAfterStep(oldId, config, afterRename), [oldId, config.id]);
    }

    async setBearerKey(serverId: string, key: string): Promise<void> {
        const written = await this.secretManager.insertByRef(McpSecretRefs.bearer(serverId), key);
        if (!written.ok) {
            return Promise.reject(written.error);
        }
    }

    async clearBearerKey(serverId: string): Promise<void> {
        const deleted = await this.secretManager.deleteByRefs([McpSecretRefs.bearer(serverId)]);
        if (!deleted.ok) {
            return Promise.reject(deleted.error);
        }
    }

    async hasBearerKey(serverId: string): Promise<boolean> {
        const found = await this.secretManager.queryByRef(McpSecretRefs.bearer(serverId));
        return found.ok ? found.value != null : Promise.reject(found.error);
    }

    // —— 连接面五成员（逐字转调内部连接管理器；签名与 McpConnectionManager 同名成员一致）——

    connect(serverId: string): Promise<McpServerStatus> {
        return this.runtime.connectionManager.connect(serverId);
    }

    connectUnconnected(): Promise<void> {
        return this.runtime.connectionManager.connectUnconnected();
    }

    serverStatuses(): readonly McpServerStatus[] {
        return this.runtime.connectionManager.serverStatuses();
    }

    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.runtime.connectionManager.serverTools(serverId);
    }

    // nm-style: keep-public — 服务对连接管理器的跨层薄门面（升级裁决 2026-12-11：有状态连接对象不交应用，两端一律经本服务触达）；desktop main 退出清场与 mobile app-entry 经 configService.closeAll 消费，检测器隔着两端 wrapper 计数不到。
    closeAll(): Promise<void> {
        return this.runtime.connectionManager.closeAll();
    }

    // nm-style: keep-public — 唯一生产调用方在 desktop IPC（handlers/mcp.ts 经服务消费），密钥 OAuth 状态的容错解析与镜像读口都在 core 服务内，物理上无法内联。
    async oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        const configs = await this.configStore().list();
        if (!configs.ok) {
            return Result.err(configs.error);
        }
        // 密钥管理器里 oauth 键的容错解析（缺失 / 损坏 JSON 按未授权）只对 oauth 鉴权的 server 展开；一批 ref 一次取回。
        const oauthServerIds = configs.value.filter((config) => config.auth.type === "oauth").map((config) => config.id);
        const found = await this.secretManager.queryByRefs(oauthServerIds.map((serverId) => McpSecretRefs.oauth(serverId)));
        if (!found.ok) {
            return Result.err(found.error);
        }
        return Result.ok(oauthServerIds.map((serverId) => ({ serverId, authorized: isOAuthAuthorized(found.value[McpSecretRefs.oauth(serverId)] ?? null) })));
    }

    async authorized(serverId: string): Promise<boolean> {
        const found = await this.secretManager.queryByRef(McpSecretRefs.oauth(serverId));
        return found.ok ? isOAuthAuthorized(found.value) : Promise.reject(found.error);
    }

    async prime(): Promise<void> {
        const read = await this.refreshMirror();
        if (!read.ok) {
            log.warn(`MCP 配置读取失败，按空镜像降级: ${read.error.message}`);
        }
    }

    // nm-style: keep-public — 手动重读镜像的端口成员：生产调用方在 mobile（mcpConfigRepo 经服务消费），refreshMirror 共享本类两份镜像状态（同名计数看不到 this 引用），跨层薄门面保留。
    reload(): Promise<Result<readonly McpServerConfig[], AppError>> {
        const result = this.refreshMirror();
        return result;
    }

    listServersSync(): readonly McpServerConfig[] {
        return this.servers.current;
    }

    disabledToolsSync(serverId: string): readonly string[] {
        return this.disabledTools.current[serverId] ?? [];
    }
}
