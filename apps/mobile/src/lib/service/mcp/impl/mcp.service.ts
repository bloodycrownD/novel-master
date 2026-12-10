/**
 * MCP 设置域服务实现：core MCP 组合工厂接缝经手机端服务薄壳重组（R13 mobile
 * 切片映射：CRUD、镜像读口与连接面五成员（connect / connectUnconnected /
 * serverStatuses / serverTools / closeAll）逐方法转调 mcpConfigRepo 的 core
 * McpConfigService——有状态连接管理器不交应用（升级裁决 2026-12-11）），写路径
 * Result 业务失败转 throw 由设置页 try/catch 收口），bearer 密钥三成员经
 * mcpConfigRepo 落 core 密钥面。OAuth（发起 / 授权状态 / deep link 监听）的依赖
 * 绑定住实现里不进页面。方法面与随迁类型见 `../port/mcp.port.ts`。
 *
 * MCP OAuth deep link 回调（spec mcp-support Step 13 / §八）。
 *
 * 发起：`start` 调 core `McpOAuth.start(serverId, REDIRECT_URL)` 拿授权跳转 URL，
 * 经 `Linking.openURL` 交系统浏览器（Custom Tabs）；成功后登记 pending server——
 * 回调 URL 只带 code / state 不带 serverId，凭登记路由到对应 server（配错时
 * core 的 state CSRF 校验会拒收，多 server 并发授权的后发起者覆盖先发起者）。
 *
 * 回调：`listen` 挂全局 `url` 监听（含冷启动 getInitialURL——授权期间进程可能
 * 被系统回收，浏览器回跳会重新拉起 app），只接受 `nm://oauth/callback` 形态，
 * 解析出的 code / state / error **原样透传**给 core `McpOAuth.handleCallback`，
 * 不自己拼 token 请求；结果经 AppToast 反馈，成功后作废该 server 的连接缓存
 * 并立即重连（显式动作，不等连接结果）。
 *
 * @module lib/service/mcp/impl/mcp.service
 */
import {Linking} from 'react-native';
import {AppError, Result} from '@novel-master/core/common';
import {AppToast} from '@/lib/app-toast';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {coreT} from '@/lib/utils/i18n/core';
import type {McpService, McpServiceDeps, McpRuntimeHandle} from '../port/mcp.port';

/** 移动端固定 redirectUrl（spec §八；AndroidManifest intent-filter 与 core DCR 的 redirect_uris 同值）。 */
const MCP_OAUTH_REDIRECT_URL = 'nm://oauth/callback';

/** 待回调的 serverId（进程内单例；undefined = 无进行中的授权）。 */
const pendingAuthorization = {serverId: undefined as string | undefined};

export class McpServiceImpl implements McpService {
    private readonly deps: McpServiceDeps;
    readonly mcp: McpRuntimeHandle;
    readonly config: McpService['config'];
    readonly oauth: McpService['oauth'];

    constructor(deps: McpServiceDeps) {
        this.deps = deps;
        this.mcp = {
            reload: () => this.deps.mcpConfigRepo.reload(),
            servers: () => this.deps.mcpConfigRepo.listServersSync(),
            save: async config => {
                const written = await this.deps.mcpConfigRepo.save(config);
                // nm-throw: keep — 本项目约定（写路径口径，见文件头）：core 服务的 Result 业务失败转 throw，
                // 依赖方是 src/screens/mcp 两个设置页写路径的 try/catch 收口（MCP SDK 不感知）
                if (!written.ok) throw written.error;
            },
            create: async config => {
                const written = await this.deps.mcpConfigRepo.create(config);
                // nm-throw: keep — 同上
                if (!written.ok) throw written.error;
            },
            rename: async (serverId, config, afterRename) => {
                const renamed = await this.deps.mcpConfigRepo.renameServer(serverId, config, afterRename);
                // nm-throw: keep — 同上
                if (!renamed.ok) throw renamed.error;
            },
            setEnabled: async (serverId, enabled) => {
                const config = this.deps.mcpConfigRepo.listServersSync().find(candidate => candidate.id === serverId);
                if (config == null) {
                    return;
                }
                const written = await this.deps.mcpConfigRepo.save({...config, enabled});
                // nm-throw: keep — 同上
                if (!written.ok) throw written.error;
            },
            connect: serverId => this.deps.mcpConfigRepo.connect(serverId),
            remove: async serverId => {
                const removed = await this.deps.mcpConfigRepo.remove(serverId);
                // nm-throw: keep — 同上
                if (!removed.ok) throw removed.error;
            },
            disabledTools: serverId => this.deps.mcpConfigRepo.disabledToolsSync(serverId),
            setToolDisabled: async (serverId, toolName, disabled) => {
                const written = await this.deps.mcpConfigRepo.setToolDisabled(serverId, toolName, disabled);
                // nm-throw: keep — 同上
                if (!written.ok) throw written.error;
            },
            connectionManager: {
                serverTools: serverId => this.deps.mcpConfigRepo.serverTools(serverId),
                serverStatuses: () => this.deps.mcpConfigRepo.serverStatuses(),
                connectUnconnected: () => this.deps.mcpConfigRepo.connectUnconnected(),
            },
        };
        this.config = {
            isValidId: id => this.deps.mcpConfigRepo.isValidId(id),
            normalizeServerConfig: input => this.deps.mcpConfigRepo.normalizeServerConfig(input),
            buildSecretRef: (kind, serverId) => this.deps.mcpConfigRepo.buildSecretRef(kind, serverId),
        };
        this.oauth = {
            /**
         * 发起授权：core start → 系统浏览器；openURL 失败（无浏览器 / scheme 被拦）
         * 回收 pending 登记并以 Result.err 上行，UI 边界收口 toast。
         */
            start: async (serverId: string): Promise<Result<void, AppError>> => {
                const started = await this.deps.mcpConfig.oauth.start(serverId, MCP_OAUTH_REDIRECT_URL);
                if (!started.ok) {
                    return Result.err(started.error);
                }
                pendingAuthorization.serverId = serverId;
                try {
                    await Linking.openURL(started.value.authorizeUrl);
                } catch (cause) {
                    pendingAuthorization.serverId = undefined;
                    const reason = cause instanceof Error ? cause.message : String(cause);
                    return Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {descriptor: {key: 'error.infra.open_browser_failed', params: {reason}}, detail: coreT({key: 'error.infra.open_browser_failed', params: {reason}})}));
                }
                return Result.ok(undefined);
            },

            /**
         * 挂全局 deep link 监听（runtime 就绪后调用一次；返回解绑函数）。冷启动
         * getInitialURL 兜进程被回收后的回跳；运行中回调走 addEventListener。
         */
            listen: (): (() => void) => {
                void Linking.getInitialURL()
                    .then(url => {
                        if (url != null) {
                            return this.handleCallbackUrl(url);
                        }
                        return undefined;
                    })
                    .catch(() => undefined);
                const subscription = Linking.addEventListener('url', event => {
                    void this.handleCallbackUrl(event.url);
                });
                return () => subscription.remove();
            },

            /** OAuth 授权状态：SKSP `mcp/{id}/oauth` 单键 JSON 的 `tokens` 键判定（持久化契约字段 T-M22），经 mcpConfigRepo 一行转调 core。 */
            authorized: (serverId: string): Promise<boolean> => this.deps.mcpConfigRepo.authorized(serverId),
        };
    }

    hasBearerKey(serverId: string): Promise<boolean> {
        return this.deps.mcpConfigRepo.hasBearerKey(serverId);
    }

    setBearerKey(serverId: string, key: string): Promise<void> {
        return this.deps.mcpConfigRepo.setBearerKey(serverId, key);
    }

    clearBearerKey(serverId: string): Promise<void> {
        return this.deps.mcpConfigRepo.clearBearerKey(serverId);
    }

    /** 处理一条回调 URL：解析 → 透传 handleCallback → toast + 失效连接缓存。 */
    private async handleCallbackUrl(url: string): Promise<void> {
        // 精确 scheme + host + path（AndroidManifest 注册面同口径），其它 deep link 一律忽略。
        if (url !== MCP_OAUTH_REDIRECT_URL && !url.startsWith(`${MCP_OAUTH_REDIRECT_URL}?`)) {
            return;
        }
        const serverId = pendingAuthorization.serverId;
        pendingAuthorization.serverId = undefined;
        if (serverId == null) {
            AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_no_pending.mobile'}));
            return;
        }
        // 回调查询串最窄解析：手写拆键值（+ 号按空格还原），编码异常的键值跳过——解析永不炸监听。
        const queryStart = url.indexOf('?');
        const table: Record<string, string> = {};
        for (const pair of (queryStart < 0 ? '' : url.slice(queryStart + 1)).split('&')) {
            if (pair === '') {
                continue;
            }
            const eq = pair.indexOf('=');
            const key = (eq < 0 ? pair : pair.slice(0, eq)).replace(/\+/g, ' ');
            const value = (eq < 0 ? '' : pair.slice(eq + 1)).replace(/\+/g, ' ');
            try {
                table[decodeURIComponent(key)] = decodeURIComponent(value);
            } catch {
                // 编码异常的键值跳过（回调形态不受控）
            }
        }
        const result = await this.deps.mcpConfig.oauth.handleCallback(serverId, {code: table.code, state: table.state, error: table.error});
        if (!result.ok) {
            AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_failed.mobile', params: {reason: result.error.message}}), 'error');
            return;
        }
        // 授权成功后旧连接可能还挂着过期令牌：显式动作重连（不等连接结果，连接
        // 失败经配置页状态呈现）——core connect 自带旧连接关闭与代际递增（在途
        // 旧结果丢弃），净效果与原「显式 invalidate + connect」逐字一致。
        void this.deps.mcpConfigRepo.connect(serverId).catch(() => undefined);
        AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_ok'}), 'success');
    }
}
