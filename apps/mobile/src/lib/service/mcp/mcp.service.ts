/**
 * MCP 设置域服务：core 的 MCP 切片与 SKSP 经手机端窄口露出（成员名保留、类型换
 * McpRuntimeHandle / BearerSecretHandle，工厂体内闭包薄委托），OAuth（发起 / 授权
 * 状态 / deep link 监听）的依赖绑定住在服务里不进页面。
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
 * @module lib/service/mcp/mcp.service
 */
import {Linking} from 'react-native';
import {AppError, Result} from '@novel-master/core/errors';
import {McpSecretRefs} from '@novel-master/core/mcp';
import type {McpServerStatus, McpToolSnapshot} from '@novel-master/core/mcp';
import type {SecretStore} from '@novel-master/core/sksp';
import {AppToast} from '@/lib/app-toast';
import {settingsTranslator} from '@/i18n/settings';
import {coreT} from '@/i18n/core';
import type {McpRuntimeSlice} from '@/lib/manager/mcp-runtime.port';

/** 移动端固定 redirectUrl（spec §八；AndroidManifest intent-filter 与 core DCR 的 redirect_uris 同值）。 */
const MCP_OAUTH_REDIRECT_URL = 'nm://oauth/callback';

/** 待回调的 serverId（进程内单例；undefined = 无进行中的授权）。 */
const pendingAuthorization = {serverId: undefined as string | undefined};

/** 连接管理器的手机端窄口：界面三口（工具缓存 / 状态面 / 自动补连）；invalidate / connect 等内部口不外漏。 */
export interface McpConnectionHandle {
    /** 详情页工具卡读取面：不过滤开关、不看连接状态的原样缓存；从没连过或已作废返回空数组。 */
    serverTools(serverId: string): readonly McpToolSnapshot[];
    /** server 级状态唯一读取面。 */
    serverStatuses(): readonly McpServerStatus[];
    /** 对 pending / disconnected 的服务器自动补一轮连接（发起后不等结果）。 */
    connectUnconnected(): Promise<void>;
}

/** MCP 切片的手机端窄口：切片自有成员保留，connectionManager 收窄到界面三口；oauth 不经此成员外漏（走服务的 oauth 成员）。 */
export type McpRuntimeHandle = Omit<McpRuntimeSlice, 'connectionManager' | 'oauth'> & {readonly connectionManager: McpConnectionHandle};

/** SKSP bearer 密钥的手机端窄口：has / set / delete（ref 一律 McpSecretRefs.bearer(id)；get 不外漏，oauth 判定走服务的 oauth.authorized）。 */
export interface BearerSecretHandle {
    has(ref: string): Promise<boolean>;
    set(ref: string, plain: string): Promise<void>;
    delete(ref: string): Promise<boolean>;
}

export interface McpServiceDeps {
    readonly mcp: McpRuntimeSlice;
    readonly secretStore: SecretStore;
}

export type McpService = ReturnType<typeof createMcpService>;

// nm-style: keep-public — 域私有 OAuth 编排的唯一出口（域服务构造成员消费，单生产调用点不是内联候选：内联会把整条 deep link 链路并进域装配文件）
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createMcpService(deps: McpServiceDeps) {
    /** 处理一条回调 URL：解析 → 透传 handleCallback → toast + 失效连接缓存。 */
    const handleCallbackUrl = async (url: string): Promise<void> => {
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
        const result = await deps.mcp.oauth.handleCallback(serverId, {code: table.code, state: table.state, error: table.error});
        if (!result.ok) {
            AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_failed.mobile', params: {reason: result.error.message}}), 'error');
            return;
        }
        // 授权成功后旧连接可能还挂着过期令牌：显式动作作废缓存并立即重连（不等连接
        // 结果，连接失败经配置页状态呈现），与桌面端同口径。
        deps.mcp.connectionManager.invalidate(serverId);
        void deps.mcp.connectionManager.connect(serverId).catch(() => undefined);
        AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_ok'}), 'success');
    };

    const mcp: McpRuntimeHandle = {
        reload: () => deps.mcp.reload(),
        servers: () => deps.mcp.servers(),
        save: config => deps.mcp.save(config),
        create: config => deps.mcp.create(config),
        rename: (serverId, config, afterRename) => deps.mcp.rename(serverId, config, afterRename),
        setEnabled: (serverId, enabled) => deps.mcp.setEnabled(serverId, enabled),
        connect: serverId => deps.mcp.connect(serverId),
        remove: serverId => deps.mcp.remove(serverId),
        disabledTools: serverId => deps.mcp.disabledTools(serverId),
        setToolDisabled: (serverId, toolName, disabled) => deps.mcp.setToolDisabled(serverId, toolName, disabled),
        connectionManager: {
            serverTools: serverId => deps.mcp.connectionManager.serverTools(serverId),
            serverStatuses: () => deps.mcp.connectionManager.serverStatuses(),
            connectUnconnected: () => deps.mcp.connectionManager.connectUnconnected(),
        },
    };
    const secretStore: BearerSecretHandle = {
        has: ref => deps.secretStore.has(ref),
        set: (ref, plain) => deps.secretStore.set(ref, plain),
        delete: ref => deps.secretStore.delete(ref),
    };

    return {
        mcp,
        secretStore,
        oauth: {
        /**
     * 发起授权：core start → 系统浏览器；openURL 失败（无浏览器 / scheme 被拦）
     * 回收 pending 登记并以 Result.err 上行，UI 边界收口 toast。
     */
        start: async (serverId: string): Promise<Result<void, AppError>> => {
            const started = await deps.mcp.oauth.start(serverId, MCP_OAUTH_REDIRECT_URL);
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
                        return handleCallbackUrl(url);
                    }
                    return undefined;
                })
                .catch(() => undefined);
            const subscription = Linking.addEventListener('url', event => {
                void handleCallbackUrl(event.url);
            });
            return () => subscription.remove();
        },

        /**
     * OAuth 授权状态：SKSP `mcp/{id}/oauth` 单键 JSON 里存在 `tokens` 键即视为
     * 已授权（core McpOAuthProvider 的持久化契约字段，跨实例读回行为 T-M22 锁定）。
     */
        // nm-style: keep-public — 判定要解 SKSP 单键 JSON 的持久化形状，唯一调用方是详情页；内联等于让页面自己解存储格式
        authorized: async (serverId: string): Promise<boolean> => {
            const raw = await deps.secretStore.get(McpSecretRefs.oauth(serverId));
            if (raw == null) {
                return false;
            }
            try {
                const parsed: unknown = JSON.parse(raw);
                if (parsed == null || typeof parsed !== 'object') {
                    return false;
                }
                const record = parsed as Record<string, unknown>;
                return record.tokens != null;
            } catch {
                return false;
            }
        },
        },
    };
}
