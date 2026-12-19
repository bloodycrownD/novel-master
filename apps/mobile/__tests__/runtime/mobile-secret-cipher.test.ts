/**
 * MobileSecretCipher：首次取件时登记安卓密钥加密零件并按当前平台创建，
 * 之后缓存同一实例；平台不支持/创建失败沿 Result.err 上行。
 */
import {AppError, Result} from '@novel-master/core/common';

let mockPlatformOs = 'android';
const mockRegister = jest.fn();
const mockCreate = jest.fn();

jest.mock('react-native', () => ({
    Platform: {
        get OS() {
            return mockPlatformOs;
        },
    },
}));
jest.mock('@novel-master/sksp-android', () => ({
    AndroidCipherRegister: {register: () => mockRegister()},
}));
jest.mock('@novel-master/core/registry', () => ({
    SecretCipherStartup: {create: (platform: string) => mockCreate(platform)},
}));

const CIPHER = {algo: 'android-keystore-aes-gcm-v2'};

function loadModule(): typeof import('@/lib/utils/mobile-secret-cipher') {
    let loaded!: typeof import('@/lib/utils/mobile-secret-cipher');
    jest.isolateModules(() => {
        loaded = require('@/lib/utils/mobile-secret-cipher');
    });
    return loaded;
}

describe('MobileSecretCipher', () => {
    beforeEach(() => {
        mockPlatformOs = 'android';
        mockRegister.mockReset();
        mockCreate.mockReset();
    });

    it('android 平台：登记零件、按平台创建并缓存同一实例', () => {
        mockCreate.mockReturnValue(Result.ok(CIPHER));
        const {MobileSecretCipher} = loadModule();

        const first = MobileSecretCipher.get();
        expect(first).toEqual({ok: true, value: CIPHER});
        expect(mockRegister).toHaveBeenCalledTimes(1);
        expect(mockCreate).toHaveBeenCalledWith('android');

        const second = MobileSecretCipher.get();
        expect(second).toEqual({ok: true, value: CIPHER});
        expect(mockRegister).toHaveBeenCalledTimes(1);
        expect(mockCreate).toHaveBeenCalledTimes(1);
    });

    it('平台不支持：创建失败沿 Result.err 上行（不缓存失败）', () => {
        mockPlatformOs = 'ios';
        const failure = new AppError('INFRA_UNSUPPORTED_PLATFORM', {detail: 'unsupported platform for secret cipher: ios'});
        mockCreate.mockReturnValue(Result.err(failure));
        const {MobileSecretCipher} = loadModule();

        const first = MobileSecretCipher.get();
        expect(first).toEqual({ok: false, error: failure});
        expect(mockCreate).toHaveBeenCalledWith('ios');
        // 失败不缓存：下次继续尝试创建。
        mockPlatformOs = 'android';
        mockCreate.mockReturnValue(Result.ok(CIPHER));
        expect(MobileSecretCipher.get()).toEqual({ok: true, value: CIPHER});
        expect(mockCreate).toHaveBeenCalledTimes(2);
    });
});
