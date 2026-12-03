/**
 * 外观服务：主题偏好的读、写与明暗仲裁。React 状态留在 shell 的 ThemeProvider，
 * 这里只做「归一化种子色 + 调仓储写 + 失败只 warn 不冒泡」。
 */
import {Result} from '@novel-master/core/errors';
import type {AppearancePrefPort, AppearancePref} from '@/lib/repository/port/appearance-pref.port';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {Repositories} from '@/lib/repository/repositories';
import {Scheme} from '@/ui/theme/scheme';
import type {ThemeMode} from '@/ui/theme/tokens';

export type AppearanceService = ReturnType<typeof createAppearanceService>;

export interface AppearanceServiceDeps {
    readonly store: UiPrefStore;
}

async function persist(write: (pref: AppearancePrefPort) => Promise<Result<void, Error>>): Promise<Result<void, Error>> {
    const saved = await write(Repositories.get().appearancePref);
    if (!saved.ok) {
        // fire-and-forget 场景（如 void setMode(...)）下不冒泡成 unhandled rejection。
        console.warn('[ThemeProvider] persist theme mode failed:', saved.error);
    }
    return saved;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createAppearanceService(deps: AppearanceServiceDeps) {
    const {store} = deps;
    return {
        /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
        read: (): Promise<AppearancePref> => Repositories.get().appearancePref.read(store),

// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        persistSeedColor: async (seedColor: string): Promise<Result<void, Error>> => {
            const next = Scheme.normalizeSeedColor(seedColor);
            if (next === undefined) {
                return Result.ok(undefined);
            }
            return persist(pref => pref.writeSeedColor(store, next));
        },

        clearSeedColor: (): Promise<Result<void, Error>> => persist(pref => pref.clearSeedColor(store)),

// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        setFollowSystem: (next: boolean): Promise<Result<void, Error>> => persist(pref => pref.writeFollowSystem(store, next)),

        /** 手选明暗落盘；调用方仍处于「跟随系统」时顺带把跟随关掉（先写 mode 再写 followSystem）。 */
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        setMode: async (next: ThemeMode, followSystem: boolean): Promise<Result<void, Error>> => {
            const saved = await persist(pref => pref.writeMode(store, next));
            if (followSystem) {
                await persist(pref => pref.writeFollowSystem(store, false));
            }
            return saved;
        },
    };
}
