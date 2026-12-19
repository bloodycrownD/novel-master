/**
 * McpService 手机端 OAuth 流程单测（spec mcp-support Step 13 / §八，CR-10，service-rules §二 R13）：
 *
 * - 回调 URL 窄解析：`+` 号按空格还原、百分号解码、编码异常的键值跳过且不炸监听
 * - pending 登记路由：start 登记 → 后发起者覆盖先发起者；无 pending 时回调被拒收
 * - code / state / error 原样透传 core handleOAuthCallback（service 不自己拼 token 请求）
 * - 冷启动 getInitialURL 分支（进程被回收后的回跳）与运行中 addEventListener 分支
 * - start 的失败路径：core startOAuth 被拒 / openURL 失败都回收 pending 登记并转 Result.err
 *
 * react-native 整模块 mock 只留 Linking（service 链路里唯一 RN 依赖）；AppToast
 * 与 settingsTranslator 打桩后按调用断言，不依赖真实文案目录。
 */
import {AppError, Result} from '@novel-master/core/common';
import {Linking} from 'react-native';
import {AppToast} from '@/lib/app-toast';
import {Container} from '@/lib/container';
import {McpService} from '@/api/mcp/mcp.service';

jest.mock('react-native', () => ({
    Linking: {openURL: jest.fn(), getInitialURL: jest.fn(), addEventListener: jest.fn()},
    // 服务链路经登记表会带上 notifications 行（agent-finished-notification.manager），
    // 其模块级注册读 Platform.OS 并挂 AppState 监听——mock 需给足，OS 取 ios 跳过 Android 前台服务注册。
    Platform: {OS: 'ios'},
    AppState: {addEventListener: jest.fn()},
}));

jest.mock('@novel-master/core/registry', () => ({CoreServices: {get: jest.fn()}}));

jest.mock('@/lib/utils/i18n/settings', () => ({
    // 目录模板在 mock 里不可得：回显 key + params 键值对，断言按「key 与参数都在回显里」进行。
    settingsTranslator: jest.fn((input: {key: string; params?: Record<string, unknown>}) => {
        const rendered = Object.entries(input.params ?? {}).map(([name, value]) => `${name}=${String(value)}`).join(',');
        return rendered.length === 0 ? input.key : `${input.key}(${rendered})`;
    }),
}));

import {CoreServices} from '@novel-master/core/registry';

const openURLMock = Linking.openURL as unknown as jest.Mock;
const getInitialURLMock = Linking.getInitialURL as unknown as jest.Mock;
const addEventListenerMock = Linking.addEventListener as unknown as jest.Mock;
const mockCoreGet = CoreServices.get as unknown as jest.Mock<(name: string) => unknown>;

/** 回调形态字面量钉住 AndroidManifest intent-filter 与 core DCR 的 redirect_uris 契约（服务内常量变了这里必须红）。 */
const REDIRECT_URL = 'nm://oauth/callback';

interface OauthHarness {
    core: Record<string, jest.Mock>;
    oauthStart: jest.Mock;
    handleOAuthCallback: jest.Mock;
    connect: jest.Mock;
    authorized: jest.Mock;
    hasBearerKey: jest.Mock;
    setBearerKey: jest.Mock;
    clearBearerKey: jest.Mock;
    toasts: string[];
}

function makeHarness(): OauthHarness {
    const oauthStart = jest.fn(async () => Result.ok({authorizeUrl: 'https://auth.example.com/authorize'}));
    const handleOAuthCallback = jest.fn(async () => Result.ok(undefined));
    const connect = jest.fn(async (serverId: string) => ({serverId, state: 'ready' as const}));
    const authorized = jest.fn(async () => Result.ok(false));
    const hasBearerKey = jest.fn(async () => Result.ok(false));
    const setBearerKey = jest.fn(async () => Result.ok(undefined));
    const clearBearerKey = jest.fn(async () => Result.ok(undefined));
    const toasts: string[] = [];
    jest.spyOn(AppToast, 'show').mockImplementation(message => {
        toasts.push(message);
    });
    const core = {oauthStart, handleOAuthCallback, connect, authorized, hasBearerKey, setBearerKey, clearBearerKey};
    mockCoreGet.mockReset().mockImplementation((name: string) => {
        if (name === 'mcpService') {
            return {
                startOAuth: oauthStart,
                handleOAuthCallback,
                connect,
                authorized,
                hasBearerKey,
                setBearerKey,
                clearBearerKey,
            };
        }
        throw new Error(`unexpected CoreServices.get: ${name}`);
    });
    return {core, oauthStart, handleOAuthCallback, connect, authorized, hasBearerKey, setBearerKey, clearBearerKey, toasts};
}

/** 发起授权（服务无状态成员闭包，pending 登记在模块级共享）。 */
function start(h: OauthHarness, serverId: string): Promise<Result<void, AppError>> {
    return Container.get('mcpService').startOAuthInBrowser(serverId);
}

/** 挂上 deep link 监听（分发回调用；getInitialURL 由 beforeEach 钉在 null）。 */
function listen(_h?: OauthHarness): void {
    Container.get('mcpService').listenOAuthCallback();
}

/** 取最近一次注册的 url 监听回调（测试分派 deep link 用）。 */
function lastUrlHandler(): (event: {url: string}) => void {
    const calls = addEventListenerMock.mock.calls as Array<[string, (event: {url: string}) => void]>;
    const call = calls[calls.length - 1];
    if (call == null) {
        throw new Error('未注册 url 监听');
    }
    return call[1];
}

/** 排空 listen 的浮空 getInitialURL promise（冷启动分支异步落地）。 */
async function flushInitialUrl(): Promise<void> {
    await new Promise<void>(resolve => {
        setImmediate(resolve);
    });
}

describe('mcp-oauth-service（CR-10）', () => {
    let toastSpy: jest.SpyInstance;

    beforeEach(() => {
        openURLMock.mockReset();
        getInitialURLMock.mockReset();
        addEventListenerMock.mockReset();
        openURLMock.mockResolvedValue(true);
        getInitialURLMock.mockResolvedValue(null);
        addEventListenerMock.mockImplementation(() => ({remove: jest.fn()}));
        toastSpy = jest.spyOn(AppToast, 'show').mockImplementation(() => undefined);
    });

    afterEach(() => {
        toastSpy.mockRestore();
    });

    it('回调窄解析：+ 号还原空格、百分号解码、编码异常的键值跳过；code / state 原样透传并触发重连（core connect 自带旧缓存作废）', async () => {
        const h = makeHarness();
        listen(h);
        const started = await start(h, 'a');
        expect(started.ok).toBe(true);
        expect(openURLMock).toHaveBeenCalledWith('https://auth.example.com/authorize');
        expect(h.oauthStart).toHaveBeenCalledWith('a', REDIRECT_URL);

        await lastUrlHandler()({url: `${REDIRECT_URL}?code=abc+def&state=st%2Fate&bad=%zz`});

        expect(h.handleOAuthCallback).toHaveBeenCalledTimes(1);
        expect(h.handleOAuthCallback).toHaveBeenCalledWith('a', {code: 'abc def', state: 'st/ate', error: undefined});
        expect(h.connect).toHaveBeenCalledWith('a');
        expect(h.toasts).toContain('settings.mcp.toast.oauth_callback_ok');
    });

    it('授权成功 → 触发重连（作废随 core connect 内部完成），不等连接结果（connect 挂起时成功 toast 已出，T-MO3）', async () => {
        const h = makeHarness();
        listen(h);
        let releaseConnect: ((value: unknown) => void) | undefined;
        h.connect.mockImplementation(() => {
            return new Promise(resolve => {
                releaseConnect = resolve;
            });
        });
        await start(h, 'a');

        await lastUrlHandler()({url: `${REDIRECT_URL}?code=ok`});

        expect(h.connect).toHaveBeenCalledWith('a');
        // connect 仍挂起而成功 toast 已出：回调处理没有等连接结果。
        expect(releaseConnect).toBeDefined();
        expect(h.toasts).toContain('settings.mcp.toast.oauth_callback_ok');
    });

    it('pending 登记路由：后发起者覆盖先发起者；error 参数原样透传', async () => {
        const h = makeHarness();
        listen(h);
        h.oauthStart.mockImplementation(async (serverId: string) => Result.ok({authorizeUrl: `https://auth.example.com/authorize?client=${serverId}`}));
        await start(h, 'a');
        await start(h, 'b');

        await lastUrlHandler()({url: `${REDIRECT_URL}?error=access_denied&state=x`});

        expect(h.handleOAuthCallback).toHaveBeenCalledTimes(1);
        expect(h.handleOAuthCallback).toHaveBeenCalledWith('b', {code: undefined, state: 'x', error: 'access_denied'});
        expect(h.connect).toHaveBeenCalledWith('b');
    });

    it('无 pending 登记时回调被拒收：不透传 handleOAuthCallback、提示待授权', async () => {
        const h = makeHarness();
        listen(h);

        await lastUrlHandler()({url: `${REDIRECT_URL}?code=orphan`});

        expect(h.handleOAuthCallback).not.toHaveBeenCalled();
        expect(h.toasts).toContain('settings.mcp.toast.oauth_no_pending.mobile');
    });

    it('非回调 deep link 一律忽略', async () => {
        const h = makeHarness();
        listen(h);
        await start(h, 'a');

        await lastUrlHandler()({url: 'nm://other/path?code=x'});

        expect(h.handleOAuthCallback).not.toHaveBeenCalled();
        // pending 保留：真正的回调仍能路由到 a
        await lastUrlHandler()({url: `${REDIRECT_URL}?code=late`});
        expect(h.handleOAuthCallback).toHaveBeenCalledWith('a', {code: 'late', state: undefined, error: undefined});
    });

    it('冷启动 getInitialURL 分支：进程被回收后凭 pending 路由', async () => {
        const h = makeHarness();
        await start(h, 'a');
        getInitialURLMock.mockResolvedValue(`${REDIRECT_URL}?code=cold&state=s`);

        listen(h);
        await flushInitialUrl();

        expect(h.handleOAuthCallback).toHaveBeenCalledWith('a', {code: 'cold', state: 's', error: undefined});
        expect(h.connect).toHaveBeenCalledWith('a');
    });

    it('冷启动 getInitialURL 为 null 或失败：不透传、监听照常挂上且不冒异常', async () => {
        const h = makeHarness();
        getInitialURLMock.mockResolvedValue(null);
        const unbind = Container.get('mcpService').listenOAuthCallback();
        await flushInitialUrl();
        expect(h.handleOAuthCallback).not.toHaveBeenCalled();
        unbind();

        const h2 = makeHarness();
        getInitialURLMock.mockRejectedValue(new Error('bridge 不可用'));
        const unbind2 = Container.get('mcpService').listenOAuthCallback();
        await flushInitialUrl();
        expect(h2.handleOAuthCallback).not.toHaveBeenCalled();
        unbind2();
    });

    it('listen 返回解绑函数：移除 url 订阅', () => {
        const remove = jest.fn();
        addEventListenerMock.mockImplementation(() => ({remove}));

        const unbind = Container.get('mcpService').listenOAuthCallback();
        unbind();

        expect(remove).toHaveBeenCalledTimes(1);
    });

    it('startOAuth 被拒：Result.err 上行、不打开浏览器、pending 不登记', async () => {
        const h = makeHarness();
        listen(h);
        h.oauthStart.mockResolvedValue(Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: 'DCR 被拒'})));

        const started = await start(h, 'a');

        expect(started.ok).toBe(false);
        if (started.ok) throw new Error('start 应失败');
        expect(started.error.message).toContain('DCR 被拒');
        expect(openURLMock).not.toHaveBeenCalled();
        await lastUrlHandler()({url: `${REDIRECT_URL}?code=x`});
        expect(h.handleOAuthCallback).not.toHaveBeenCalled();
    });

    it('openURL 失败：回收 pending 登记并以 Result.err 上行', async () => {
        const h = makeHarness();
        listen(h);
        openURLMock.mockRejectedValue(new Error('无浏览器'));

        const started = await start(h, 'a');

        expect(started.ok).toBe(false);
        if (started.ok) throw new Error('start 应失败');
        expect(started.error.message).toContain('无法打开系统浏览器');
        await lastUrlHandler()({url: `${REDIRECT_URL}?code=x`});
        expect(h.handleOAuthCallback).not.toHaveBeenCalled();
        expect(h.toasts).toContain('settings.mcp.toast.oauth_no_pending.mobile');
    });

    it('handleOAuthCallback 失败：提示失败原因且不触发重连', async () => {
        const h = makeHarness();
        listen(h);
        h.handleOAuthCallback.mockResolvedValue(Result.err(new AppError('INFRA_UNEXPECTED_ERROR', {detail: 'state 不匹配'})));
        await start(h, 'a');

        await lastUrlHandler()({url: `${REDIRECT_URL}?code=x&state=bad`});

        expect(h.connect).not.toHaveBeenCalled();
        const failureToast = h.toasts.find(message => message.includes('settings.mcp.toast.oauth_callback_failed.mobile'));
        expect(failureToast).toBeDefined();
        expect(failureToast).toContain('state 不匹配');
    });

    it('McpService 实现核心端口：authorized 与 bearer 密钥三成员经核心 mcpService 行转调', async () => {
        const h = makeHarness();
        const service = Container.get('mcpService');
        expect(service).toBeInstanceOf(McpService);
        // 窄口委托透传：核心端口成员转发到核心行。
        expect(await service.authorized('a')).toEqual(Result.ok(false));
        h.authorized.mockResolvedValueOnce(Result.ok(true));
        expect(await service.authorized('a')).toEqual(Result.ok(true));
        expect(h.authorized).toHaveBeenCalledTimes(2);
        expect(h.authorized).toHaveBeenNthCalledWith(1, 'a');
        expect(h.authorized).toHaveBeenNthCalledWith(2, 'a');
        // bearer 密钥三成员经核心行转调（ref 构造内置在核心服务）。
        await service.hasBearerKey('a');
        await service.setBearerKey('a', 'k');
        await service.clearBearerKey('a');
        expect(h.hasBearerKey).toHaveBeenCalledWith('a');
        expect(h.setBearerKey).toHaveBeenCalledWith('a', 'k');
        expect(h.clearBearerKey).toHaveBeenCalledWith('a');
    });
});
