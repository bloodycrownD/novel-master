/**
 * 外观服务端口：主题偏好的读、写与明暗仲裁的方法面。React 状态留在 shell 的
 * ThemeProvider，实现住 `impl/appearance.service.ts`（归一化种子色 + 调仓储写 +
 * 失败只 warn 不冒泡）。
 */
import type {AppearancePref} from '@/lib/repository/port/appearance-pref.port';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import type {Result} from '@novel-master/core/common';
import type {ThemeMode} from '@/ui/theme/tokens';

export interface AppearanceServiceDeps {
    readonly store: UiPrefStore;
}

export interface AppearanceService {
    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    read(): Promise<AppearancePref>;

    /** 非法种子色回 ok 不写盘；归一化与失败 warn 策略在实现里，页面拿干净 Result。 */
    persistSeedColor(seedColor: string): Promise<Result<void, Error>>;

    clearSeedColor(): Promise<Result<void, Error>>;

    setFollowSystem(next: boolean): Promise<Result<void, Error>>;

    /** 手选明暗落盘；调用方仍处于「跟随系统」时顺带把跟随关掉（先写 mode 再写 followSystem）。 */
    setMode(next: ThemeMode, followSystem: boolean): Promise<Result<void, Error>>;
}
