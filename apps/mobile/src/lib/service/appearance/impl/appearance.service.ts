/**
 * 外观服务实现：主题偏好的读、写与明暗仲裁。React 状态留在 shell 的 ThemeProvider，
 * 这里只做「归一化种子色 + 调仓储写 + 失败只 warn 不冒泡」。方法面见 `../port/appearance.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import type {AppearancePrefPort, AppearancePref} from '@/lib/repository/appearance-pref/port/appearance-pref.port';
import {AppLog} from '@/lib/utils/app-log';
import {Scheme} from '@/ui/theme/scheme';
import type {ThemeMode} from '@/ui/theme/tokens';
import type {AppearanceService, AppearanceServiceDeps} from '../port/appearance.port';

const log = AppLog.create('appearance');

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createAppearanceService(deps: AppearanceServiceDeps): AppearanceService {
    // fire-and-forget 场景（如 void setMode(...)）下不冒泡成 unhandled rejection；
    // 仓储实例在调用时经 deps 现取（runtime 重建后读到的是新代 store，不在构造期攥）。
    const persist = async (write: (pref: AppearancePrefPort) => Promise<Result<void, Error>>): Promise<Result<void, Error>> => {
        const saved = await write(deps.appearancePref);
        if (!saved.ok) {
            log.warn('persist theme pref failed', {error: saved.error});
        }
        return saved;
    };
    return {
        /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
        read: (): Promise<AppearancePref> => deps.appearancePref.read(),

        /** 非法种子色回 ok 不写盘；归一化与失败 warn 策略在这里，页面拿干净 Result。 */
        persistSeedColor: async (seedColor: string): Promise<Result<void, Error>> => {
            const next = Scheme.normalizeSeedColor(seedColor);
            if (next === undefined) {
                return Result.ok(undefined);
            }
            return persist(pref => pref.writeSeedColor(next));
        },

        clearSeedColor: (): Promise<Result<void, Error>> => persist(pref => pref.clearSeedColor()),

        setFollowSystem: (next: boolean): Promise<Result<void, Error>> => persist(pref => pref.writeFollowSystem(next)),

        /** 手选明暗落盘；调用方仍处于「跟随系统」时顺带把跟随关掉（先写 mode 再写 followSystem）。 */
        setMode: async (next: ThemeMode, followSystem: boolean): Promise<Result<void, Error>> => {
            const saved = await persist(pref => pref.writeMode(next));
            if (followSystem) {
                await persist(pref => pref.writeFollowSystem(false));
            }
            return saved;
        },
    };
}
