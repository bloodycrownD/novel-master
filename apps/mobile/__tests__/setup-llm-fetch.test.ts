/**
 * T-N4 装配面（spec llm-stream-native §4 / 变更点 #4；driver-system 整改后对
 * 新装配形态断言）：
 *
 * - `ensureLlmFetchConfigured` 生产/开发统一装配 MobileTransport 并登记进
 *   `TransportRegistry`；native 底座可用时非流式流量走 native request
 * - `__DEV__` 下组合顺序写死 logging 最外层包 shim（`DebugFetch.createLoggingFetch(shim)`）；
 *   生产构建 logging 不参与
 * - runtime 初始化处注册 native transport：`NativeSse.registerWith(
 *   MobileTransport.register)`，native 缺位返回 false 不炸启动
 * - native 缺位（iOS / Jest）时 shim 工厂回落 `globalThis.fetch`，装配仍成立
 */

const mockRegistryRegister = jest.fn();
const mockCreateLoggingFetch = jest.fn();
const mockRegisterNativeSseTransportWith = jest.fn();

// mock 路径随被测装配的导入走（拦截不到真实导入就白 mock）：DebugFetch 住
// `@novel-master/core` 根出口；TransportRegistry 住 `@novel-master/core/driver/transport`
// 直映出口（MobileTransport 只引它的类型，mock 不影响被测类本体）。
jest.mock('@novel-master/core', () => ({
    DebugFetch: {createLoggingFetch: mockCreateLoggingFetch},
}));
jest.mock('@novel-master/core/driver/transport', () => ({
    TransportRegistry: {register: mockRegistryRegister},
}));

jest.mock('@novel-master/llm-sse-native/native', () => ({
    NativeSse: {registerWith: mockRegisterNativeSseTransportWith},
}));

// LlmSseNative 模块的可控占位：request 存在与否决定 shim 走 native 底座还是回落。
const nativeModuleState: {request?: unknown} = {};

jest.mock('react-native', () => ({
    NativeModules: {LlmSseNative: nativeModuleState},
}));

import type {MobileTransport as MobileTransportClass} from '@/lib/driver/transport/mobile-transport';

type SetupModule = typeof import('../src/lib/utils/setup-llm-fetch');

/** 按指定 __DEV__ 值隔离加载 setup-llm-fetch（模块级 configured 状态随之重置）。
 * 同一隔离注册表里一并取 MobileTransport——生产模块 import 到的就是这一份
 * （resetModules 后顶层 import 是旧注册表的类，instanceof / 静态引用比对会错位）。 */
function loadSetupModule(dev: boolean): {setup: SetupModule; MobileTransport: typeof MobileTransportClass} {
    (globalThis as {__DEV__?: boolean}).__DEV__ = dev;
    let mod: SetupModule | undefined;
    let transportClass: typeof MobileTransportClass | undefined;
    jest.resetModules();
    jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        mod = require('../src/lib/utils/setup-llm-fetch') as SetupModule;
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        transportClass = require('@/lib/driver/transport/mobile-transport').MobileTransport as typeof MobileTransportClass;
    });
    return {setup: mod!, MobileTransport: transportClass!};
}

/** 装一个能被 shim 调用的 native request mock（200 JSON 响应）。 */
function installNativeRequest(): jest.Mock {
    const request = jest.fn(async () => ({
        status: 200,
        contentType: 'application/json',
        body: '{"data":[]}',
    }));
    nativeModuleState.request = request;
    return request;
}

/** DebugFetch.createLoggingFetch 的最小替身：返回带标记的透传包装，便于断言组合顺序。 */
function installLoggingMock(): void {
    mockCreateLoggingFetch.mockImplementation(
        (base: (input: unknown, init?: unknown) => unknown) => {
            const wrapped = (input: unknown, init?: unknown) =>
                base(input, init);
            return Object.assign(wrapped, {__isLoggingWrap: true});
        },
    );
}

/** 取 TransportRegistry.register 收到的传输（首个调用参数，按 MobileTransport 视角）。 */
function registeredTransport(transportClass: typeof MobileTransportClass): MobileTransportClass {
    expect(mockRegistryRegister).toHaveBeenCalledTimes(1);
    const registered = mockRegistryRegister.mock.calls[0]![0] as MobileTransportClass;
    expect(registered).toBeInstanceOf(transportClass);
    return registered;
}

describe('setup-llm-fetch 装配 (T-N4)', () => {
    const originalDev = (globalThis as {__DEV__?: boolean}).__DEV__;
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
        jest.clearAllMocks();
        mockRegisterNativeSseTransportWith.mockReturnValue(true);
        installLoggingMock();
        installNativeRequest();
    });

    afterAll(() => {
        (globalThis as {__DEV__?: boolean}).__DEV__ = originalDev;
        globalThis.fetch = originalFetch;
        nativeModuleState.request = undefined;
    });

    it('__DEV__：logging 最外层包 shim——TransportRegistry 收到 MobileTransport，其 fetch 是 logging 包装，base 打到 native request', async () => {
        const {setup: {LlmFetchSetup}, MobileTransport} = loadSetupModule(true);
        LlmFetchSetup.ensureConfigured();

        expect(mockCreateLoggingFetch).toHaveBeenCalledTimes(1);
        const registered = registeredTransport(MobileTransport);
        expect((registered.fetch as {__isLoggingWrap?: boolean}).__isLoggingWrap).toBe(true);

        // 组合顺序：外层是 logging 包装；它包住的 base 是 native 底座 shim——
        // 调用注册进来的传输的 fetch，流量最终打到 native request（logging 覆盖全部非流式）。
        const request = nativeModuleState.request as jest.Mock;
        await registered.fetch('https://api.example.com/v1/models', {method: 'GET'});
        expect(request).toHaveBeenCalledWith(
            expect.stringMatching(/^llm-native-fetch-/),
            'GET',
            'https://api.example.com/v1/models',
            [],
            null,
            expect.any(Number),
        );
    });

    it('生产（__DEV__=false）：无条件直接注册 MobileTransport（fetch 即 shim），logging 不参与', async () => {
        const {setup: {LlmFetchSetup}, MobileTransport} = loadSetupModule(false);
        LlmFetchSetup.ensureConfigured();

        expect(mockCreateLoggingFetch).not.toHaveBeenCalled();
        const registered = registeredTransport(MobileTransport);

        const request = nativeModuleState.request as jest.Mock;
        await registered.fetch('https://api.example.com/v1/chat/completions', {
            method: 'POST',
            body: '{"m":1}',
        });
        expect(request).toHaveBeenCalledWith(
            expect.stringMatching(/^llm-native-fetch-/),
            'POST',
            'https://api.example.com/v1/chat/completions',
            [],
            '{"m":1}',
            expect.any(Number),
        );
    });

    it('runtime 注册 native transport：NativeSse.registerWith 收到 MobileTransport.register', () => {
        const {setup: {LlmFetchSetup}, MobileTransport} = loadSetupModule(true);
        LlmFetchSetup.ensureConfigured();

        expect(mockRegisterNativeSseTransportWith).toHaveBeenCalledTimes(1);
        expect(mockRegisterNativeSseTransportWith).toHaveBeenCalledWith(
            MobileTransport.register,
        );
    });

    it('native transport 缺位（返回 false）时装配不炸，传输侧照常登记', () => {
        mockRegisterNativeSseTransportWith.mockReturnValue(false);
        const {setup: {LlmFetchSetup}} = loadSetupModule(true);

        expect(() => LlmFetchSetup.ensureConfigured()).not.toThrow();
        expect(mockRegistryRegister).toHaveBeenCalledTimes(1);
    });

    it('native request 底座缺位（iOS/Jest 形态）：回落 globalThis.fetch，装配仍成立', () => {
        nativeModuleState.request = undefined;
        const fetchMock = jest.fn(async () => ({status: 200, ok: true}));
        globalThis.fetch = fetchMock as unknown as typeof fetch;

        const {setup: {LlmFetchSetup}, MobileTransport} = loadSetupModule(false);
        LlmFetchSetup.ensureConfigured();

        expect(mockRegistryRegister).toHaveBeenCalledTimes(1);
        expect(registeredTransport(MobileTransport).fetch).toBe(fetchMock);
    });

    it('进程内幂等：二次调用不重复注册', () => {
        const {setup: {LlmFetchSetup}} = loadSetupModule(true);
        LlmFetchSetup.ensureConfigured();
        LlmFetchSetup.ensureConfigured();

        expect(mockRegistryRegister).toHaveBeenCalledTimes(1);
        expect(mockRegisterNativeSseTransportWith).toHaveBeenCalledTimes(1);
    });
});
