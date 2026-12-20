/**
 * 网站站点在手机端的服务：直接实现核心包的 WebsiteService 端口并逐个方法薄转发。
 * 手机端多出来的只有 OAuth 的浏览器跳转、deep link 回调监听与待授权登记。
 *
 * @module api/website/website.service
 */
import {Linking} from 'react-native';
import {AppError, Result} from '@novel-master/core/common';
import type {CurlCommandDraft, WebsiteChanges, WebsiteDeleteParams, WebsiteQueryParams, WebsiteRequest, WebsiteSite, WebsiteSiteDto} from '@novel-master/core/model/website';
import type {WebsiteService as CoreWebsitePort} from '@novel-master/core/service/website';
import {CoreServices} from '@novel-master/core/registry';
import {AppToast} from '@/lib/app-toast';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {coreT} from '@/lib/utils/i18n/core';

/** 移动端固定 redirectUrl（AndroidManifest intent-filter 与 core OAuth 注册面同值）。 */
const WEBSITE_OAUTH_REDIRECT_URL = 'nm://website/oauth/callback';

/** 待回调的站点 id（进程内单例；undefined = 无进行中的授权）。 */
const pendingAuthorization = {siteId: undefined as string | undefined};

type WebsiteOAuthCallback = Parameters<CoreWebsitePort['handleOAuthCallback']>[1];

export class WebsiteService implements CoreWebsitePort {
    private get websiteCoreService(): CoreWebsitePort { return CoreServices.get('websiteService'); }

    queryByParams(params: WebsiteQueryParams): Promise<Result<readonly WebsiteSiteDto[], AppError>> {
        return this.websiteCoreService.queryByParams(params);
    }

    queryById(id: string): Promise<Result<WebsiteSiteDto | null, AppError>> {
        return this.websiteCoreService.queryById(id);
    }

    insert(site: WebsiteSite): Promise<Result<void, AppError>> {
        return this.websiteCoreService.insert(site);
    }

    updateByParams(changes: WebsiteChanges): Promise<Result<number, AppError>> {
        return this.websiteCoreService.updateByParams(changes);
    }

    deleteByParams(params: WebsiteDeleteParams): Promise<Result<number, AppError>> {
        return this.websiteCoreService.deleteByParams(params);
    }

    renameById(oldId: string, site: WebsiteSite): Promise<Result<void, AppError>> {
        return this.websiteCoreService.renameById(oldId, site);
    }

    setApiKey(id: string, key: string): Promise<Result<void, AppError>> {
        return this.websiteCoreService.setApiKey(id, key);
    }

    clearApiKey(id: string): Promise<Result<void, AppError>> {
        return this.websiteCoreService.clearApiKey(id);
    }

    restorePreset(id: string): Promise<Result<void, AppError>> {
        return this.websiteCoreService.restorePreset(id);
    }

    validateRequest(raw: unknown): Result<WebsiteRequest, AppError> {
        return this.websiteCoreService.validateRequest(raw);
    }

    parseCurlImport(text: string): Result<CurlCommandDraft, AppError> {
        return this.websiteCoreService.parseCurlImport(text);
    }

    startOAuth(id: string, redirectUrl: string): Promise<Result<{readonly authorizeUrl: string}, AppError>> {
        return this.websiteCoreService.startOAuth(id, redirectUrl);
    }

    handleOAuthCallback(id: string, callback: WebsiteOAuthCallback): Promise<Result<void, AppError>> {
        return this.websiteCoreService.handleOAuthCallback(id, callback);
    }

    /** 手机端发起授权：核心包 startOAuth → 系统浏览器；openURL 失败回收 pending 登记并以 Result.err 上行。 */
    async startOAuthInBrowser(siteId: string): Promise<Result<void, AppError>> {
        const started = await this.websiteCoreService.startOAuth(siteId, WEBSITE_OAUTH_REDIRECT_URL);
        if (!started.ok) {
            return Result.err(started.error);
        }
        pendingAuthorization.siteId = siteId;
        try {
            await Linking.openURL(started.value.authorizeUrl);
        } catch (cause) {
            pendingAuthorization.siteId = undefined;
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

    /** 处理一条回调 URL：解析 → 透传 handleOAuthCallback → toast。 */
    private async handleCallbackUrl(url: string): Promise<void> {
        // nm-style: keep-branch — 其它 deep link 前置过滤：直接忽略，回调主体保持一级缩进。
        if (url !== WEBSITE_OAUTH_REDIRECT_URL && !url.startsWith(`${WEBSITE_OAUTH_REDIRECT_URL}?`)) {
            return;
        }
        const siteId = pendingAuthorization.siteId;
        pendingAuthorization.siteId = undefined;
        if (siteId == null) {
            AppToast.show(settingsTranslator({key: 'settings.website.toast.oauth_no_pending.mobile'}));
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
        const result = await this.websiteCoreService.handleOAuthCallback(siteId, {code: table.code, state: table.state, error: table.error});
        if (!result.ok) {
            AppToast.show(settingsTranslator({key: 'settings.website.toast.oauth_callback_failed.mobile', params: {reason: result.error.message}}), 'error');
            return;
        }
        AppToast.show(settingsTranslator({key: 'settings.website.toast.oauth_callback_ok'}), 'success');
    }
}
