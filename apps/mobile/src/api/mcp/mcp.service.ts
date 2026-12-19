/**
 * MCP 在手机端的服务：直接实现核心包的 MCP 端口并逐个方法薄转发。
 * 手机端多出来的只有 OAuth 的浏览器跳转、deep link 回调监听与待授权登记。
 *
 * @module api/mcp/mcp.service
 */
import {Linking} from 'react-native';
import {AppError, Result} from '@novel-master/core/common';
import type {McpChanges, McpOAuthState, McpQueryParams, McpRenameOutcome, McpServer, McpServerStatus, McpToolSnapshot, McpToolStatus} from '@novel-master/core/model/mcp';
import type {McpService as CoreMcpPort} from '@novel-master/core/service/mcp';
import {CoreServices} from '@novel-master/core/registry';
import {AppToast} from '@/lib/app-toast';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {coreT} from '@/lib/utils/i18n/core';

/** 移动端固定 redirectUrl（AndroidManifest intent-filter 与 core DCR 的 redirect_uris 同值）。 */
const MCP_OAUTH_REDIRECT_URL = 'nm://oauth/callback';

/** 待回调的 serverId（进程内单例；undefined = 无进行中的授权）。 */
const pendingAuthorization = {serverId: undefined as string | undefined};

type McpOAuthCallback = Parameters<CoreMcpPort['handleOAuthCallback']>[1];

export class McpService implements CoreMcpPort {
    private get mcpCoreService(): CoreMcpPort {
        return CoreServices.get('mcpService');
    }

    queryByParams(params: McpQueryParams): Promise<Result<readonly McpServer[], AppError>> {
        return this.mcpCoreService.queryByParams(params);
    }

    queryById(params: McpQueryParams): Promise<Result<McpServer | null, AppError>> {
        return this.mcpCoreService.queryById(params);
    }

    insert(server: McpServer): Promise<Result<void, AppError>> {
        return this.mcpCoreService.insert(server);
    }

    updateByParams(changes: McpChanges): Promise<Result<number, AppError>> {
        return this.mcpCoreService.updateByParams(changes);
    }

    deleteById(serverId: string): Promise<Result<void, AppError>> {
        return this.mcpCoreService.deleteById(serverId);
    }

    updateToolStatus(serverId: string, toolName: string, status: McpToolStatus): Promise<Result<void, AppError>> {
        return this.mcpCoreService.updateToolStatus(serverId, toolName, status);
    }

    renameById(oldId: string, server: McpServer): Promise<Result<McpRenameOutcome, AppError>> {
        return this.mcpCoreService.renameById(oldId, server);
    }

    prime(): Promise<void> {
        return this.mcpCoreService.prime();
    }

    reload(): Promise<Result<readonly McpServer[], AppError>> {
        return this.mcpCoreService.reload();
    }

    listServersSync(): readonly McpServer[] {
        return this.mcpCoreService.listServersSync();
    }

    setBearerKey(serverId: string, key: string): Promise<Result<void, AppError>> {
        return this.mcpCoreService.setBearerKey(serverId, key);
    }

    clearBearerKey(serverId: string): Promise<Result<void, AppError>> {
        return this.mcpCoreService.clearBearerKey(serverId);
    }

    hasBearerKey(serverId: string): Promise<Result<boolean, AppError>> {
        return this.mcpCoreService.hasBearerKey(serverId);
    }

    oauthStates(): Promise<Result<readonly McpOAuthState[], AppError>> {
        return this.mcpCoreService.oauthStates();
    }

    authorized(serverId: string): Promise<Result<boolean, AppError>> {
        return this.mcpCoreService.authorized(serverId);
    }

    connect(serverId: string): Promise<McpServerStatus> {
        return this.mcpCoreService.connect(serverId);
    }

    connectUnconnected(): Promise<void> {
        return this.mcpCoreService.connectUnconnected();
    }

    serverStatuses(): readonly McpServerStatus[] {
        return this.mcpCoreService.serverStatuses();
    }

    serverTools(serverId: string): readonly McpToolSnapshot[] {
        return this.mcpCoreService.serverTools(serverId);
    }

    closeAll(): Promise<void> {
        return this.mcpCoreService.closeAll();
    }

    startOAuth(serverId: string, redirectUrl: string): Promise<Result<{readonly authorizeUrl: string}, AppError>> {
        return this.mcpCoreService.startOAuth(serverId, redirectUrl);
    }

    handleOAuthCallback(serverId: string, callback: McpOAuthCallback): Promise<Result<void, AppError>> {
        return this.mcpCoreService.handleOAuthCallback(serverId, callback);
    }

    /** 手机端发起授权：核心包 startOAuth → 系统浏览器；openURL 失败回收 pending 登记并以 Result.err 上行。 */
    async startOAuthInBrowser(serverId: string): Promise<Result<void, AppError>> {
        const started = await this.mcpCoreService.startOAuth(serverId, MCP_OAUTH_REDIRECT_URL);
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
    }

    /**
     * 挂全局 deep link 监听（runtime 就绪后调用一次；返回解绑函数）。冷启动
     * getInitialURL 兜进程被回收后的回跳；运行中回调走 addEventListener。
     */
    listenOAuthCallback(): () => void {
        void Linking.getInitialURL()
            .then(url => (url == null ? undefined : this.handleCallbackUrl(url)))
            .catch(() => undefined);
        const subscription = Linking.addEventListener('url', event => {
            void this.handleCallbackUrl(event.url);
        });
        return () => subscription.remove();
    }

    /** 处理一条回调 URL：解析 → 透传 handleOAuthCallback → toast + 触发重连。 */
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
        const result = await this.mcpCoreService.handleOAuthCallback(serverId, {code: table.code, state: table.state, error: table.error});
        if (!result.ok) {
            AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_failed.mobile', params: {reason: result.error.message}}), 'error');
            return;
        }
        // 授权成功后旧连接可能还挂着过期令牌：显式重连（不等结果，连接失败经配置页状态呈现）。
        void this.mcpCoreService.connect(serverId).catch(() => undefined);
        AppToast.show(settingsTranslator({key: 'settings.mcp.toast.oauth_callback_ok'}), 'success');
    }
}
