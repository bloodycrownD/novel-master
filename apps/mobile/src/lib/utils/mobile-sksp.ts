/**
 * 移动端 SKSP 驱动平台选择（当前仅 Android 提供原生加密存储驱动）。
 */
import {Platform} from 'react-native';

export const MobileSksp = {
    driverName: (platform: string = Platform.OS): 'android' => {
        if (platform === 'android') {
            return 'android';
        }
        // nm-throw: keep — 本项目约定：mobile 只带 Android 原生加密存储驱动（SkspRegistry 按
        // driverName 解析），其它平台无驱动可建 store、装配必须中止；调用方是
        // create-mobile-runtime 的 runtime 装配（编程期诊断，无 Result 通道）。
        throw new Error(`当前平台（${platform}）暂不支持加密存储驱动`);
    },
} as const;
