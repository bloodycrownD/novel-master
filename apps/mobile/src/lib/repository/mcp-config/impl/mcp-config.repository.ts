/**
 * mcpConfigRepository 仓储实现（同层依赖整改：原「条目 mcpConfig 的 configService 面
 * 直通」落成真仓储类，行名不变）：core MCP 配置接缝条目经取值属性现取（条目行
 * mcpConfig，与原行体取件链同源），逐成员一行转调（configService 面在调用点现取）。
 *
 * @module lib/repository/mcp-config/impl/mcp-config.repository
 */
import type {AppError, Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {McpConfigService, McpOAuthState, McpSecretRefKind} from '@novel-master/core/service/mcp';
import type {McpSaveServerInput, McpServerConfig, McpServerConfigInput, McpServerStatus, McpToolSnapshot, McpUpsertOutcome} from '@novel-master/core/model/mcp';
import type {McpConfigRepositoryPort} from '../port/mcp-config.port';

/** mcpConfigRepository 行的仓储类：依赖经取值属性现取（条目行 mcpConfig，configService 面在调用点现取）。 */
export class McpConfigRepository implements McpConfigRepository {
    /** core MCP 配置接缝条目（configService 面逐成员转调）。 */
    private get core() {
        return Container.get('mcpConfig');
    }

    /** 表单值 → 归一 {@link McpServerConfig}（transport 联合 / auth 联合 / timeout 钳制）。 */
    normalizeServerConfig(input: McpServerConfigInput): McpServerConfig {
        return this.core.configService.normalizeServerConfig(input);
    }

    /** ID 规则（`mcp__<ID>__<tool>` 的服务器段）。 */
    isValidId(id: string): boolean {
        return this.core.configService.isValidId(id);
    }

    /** 密钥管理器 ref 构造（密文格式不变）。 */
    buildSecretRef(kind: McpSecretRefKind, serverId: string): string {
        return this.core.configService.buildSecretRef(kind, serverId);
    }

    /** 读取全部归一配置（含 disabled；读路径容错，损坏值回空列表缺省）。 */
    list(): Promise<Result<readonly McpServerConfig[], AppError>> {
        return this.core.configService.list();
    }

    /** 保存（按 id upsert）：写成功刷镜像 + 作废该 server 连接缓存。 */
    save(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.core.configService.save(config);
    }

    /** 新建：id 已存在时拒绝（Result.err），不覆盖既有配置；写成功刷镜像。 */
    create(config: McpServerConfig): Promise<Result<void, AppError>> {
        return this.core.configService.create(config);
    }

    /** 换 ID 保存：新 id 与其它 server 撞名时拒绝；写成功刷镜像。（返回的 outcome 类型不进公开出口，签名经索引透传。） */
    rename(...args: Parameters<McpConfigService['rename']>): ReturnType<McpConfigService['rename']> {
        return this.core.configService.rename(...args);
    }

    /** 删除 server（连带清保存的 bearer / headers / oauth 密钥与工具禁用清单）；写成功刷镜像 + 作废连接。 */
    remove(serverId: string): Promise<Result<void, AppError>> {
        return this.core.configService.remove(serverId);
    }

    /** 读每工具启停表：`{ [serverId]: 被关掉的工具名[] }`（读路径容错，损坏值回空表）。（返回的表类型不进公开出口，签名经索引透传。） */
    listDisabledTools(...args: Parameters<McpConfigService['listDisabledTools']>): ReturnType<McpConfigService['listDisabledTools']> {
        return this.core.configService.listDisabledTools(...args);
    }

    /** 关闭 / 恢复某 server 的某个工具（清空时移除该 server 的条目）；写成功刷镜像。 */
    setToolDisabled(serverId: string, toolName: string, disabled: boolean): Promise<Result<void, AppError>> {
        return this.core.configService.setToolDisabled(serverId, toolName, disabled);
    }

    /** saveServer 全编排（校验 + 三分支 + bearer 时机 + 连接作废）。 */
    upsertServer(input: McpSaveServerInput): Promise<Result<McpUpsertOutcome, AppError>> {
        return this.core.configService.upsertServer(input);
    }

    /** 换 ID 编排：rename → afterRename，收尾失败按旧配置改回旧 ID。（返回的 outcome 类型不进公开出口，签名经索引透传。） */
    renameServer(...args: Parameters<McpConfigService['renameServer']>): ReturnType<McpConfigService['renameServer']> {
        return this.core.configService.renameServer(...args);
    }

    /** 写 bearer 明文（密钥管理器；无 Result 通道，infra 失败 throw 冒边界）。 */
    setBearerKey(serverId: string, key: string): Promise<void> {
        return this.core.configService.setBearerKey(serverId, key);
    }

    /** 删 bearer 明文（密钥管理器）。 */
    clearBearerKey(serverId: string): Promise<void> {
        return this.core.configService.clearBearerKey(serverId);
    }

    /** 单 server 是否已存 bearer 明文（bearer ref 有值即真）。 */
    hasBearerKey(serverId: string): Promise<boolean> {
        return this.core.configService.hasBearerKey(serverId);
    }

    /** 全部 oauth 鉴权 server 的授权态（oauth 单键 JSON 的 `tokens` 键判定）。 */
    oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        return this.core.configService.oauthStates();
    }

    /** 单 server 授权态判定（缺失 / 损坏 JSON 按未授权）。 */
    authorized(serverId: string): Promise<boolean> {
        return this.core.configService.authorized(serverId);
    }

    /** 装配期首读两份镜像（首读失败空镜像继续 + log.warn，不阻断启动）。 */
    prime(): Promise<void> {
        return this.core.configService.prime();
    }

    /** 手动重读两份镜像（红线 R2：reload 手动重读）。 */
    reload(): Promise<Result<readonly McpServerConfig[], AppError>> {
        return this.core.configService.reload();
    }

    /** 同步读 servers 镜像（连接管理器 / OAuth / 列表页共用一份）。 */
    listServersSync(): readonly McpServerConfig[] {
        return this.core.configService.listServersSync();
    }

    /** 同步读某 server 的禁用工具清单（镜像）。 */
    disabledToolsSync(serverId: string): readonly string[] {
        return this.core.configService.disabledToolsSync(serverId);
    }

    /** 显式连接一台服务器并等结果（作废旧缓存；停用的服务器不联网直接回当前状态）。 */
    connect(serverId: string): Promise<McpServerStatus> {
        return this.core.configService.connect(serverId);
    }

    /** 进页面触发：对从未尝试 / 已断开的服务器后台发起一轮连接，本轮结束后返回（永不 reject）。 */
    connectUnconnected(): Promise<void> {
        return this.core.configService.connectUnconnected();
    }

    /** 全部服务器当前连接状态快照。 */
    serverStatuses(): readonly McpServerStatus[] {
        return this.core.configService.serverStatuses();
    }

    /** 详情页工具卡行清单：原样读该 server 缓存全部工具。 */
    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.core.configService.serverTools(serverId);
    }

    /** 退出清场：关闭全部活动连接。 */
    closeAll(): Promise<void> {
        return this.core.configService.closeAll();
    }
}
