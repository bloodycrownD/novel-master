/**
 * 外观服务实现（AppearanceService 类，登记行 appearance）：主题偏好的读、写与明暗
 * 仲裁。React 状态留在 shell 的 ThemeProvider，这里只做「归一化种子色 + 调仓储写 +
 * 失败只 warn 不冒泡」。方法面见 `../port/appearance.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import type {AppearancePrefPort, AppearancePref} from '@/lib/repository/appearance-pref/port/appearance-pref.port';
import {Container} from '@/lib/container';
import {AppLog} from '@/lib/utils/app-log';
import {Scheme} from '@/ui/theme/scheme';
import type {ThemeMode} from '@/ui/theme/tokens';
import type {AppearanceService as AppearanceServicePort} from '../port/appearance.port';

const log = AppLog.create('appearance');

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：外观偏好经登记行 appearance 触达的唯一通道
export class AppearanceService implements AppearanceServicePort {
    // 外观偏好仓储（登记行 appearancePrefRepository）：取值属性，调用时才查登记表（runtime 重建后读到的是新代 store，不在构造期攥）。
    private get appearancePref() {
        return Container.get('appearancePrefRepository');
    }

    // fire-and-forget 场景（如 void setMode(...)）下不冒泡成 unhandled rejection；
    // 仓储实例在调用时经取值属性现取（runtime 重建后读到的是新代 store，不在构造期攥）。
    private async persist(write: (pref: AppearancePrefPort) => Promise<Result<void, Error>>): Promise<Result<void, Error>> {
        const saved = await write(this.appearancePref);
        if (!saved.ok) {
            log.warn('persist theme pref failed', {error: saved.error});
        }
        return saved;
    }

    /** 读失败或非法值一律回退默认（浅色、不跟随、默认种子色），不 reject。 */
    read: AppearanceServicePort['read'] = () => this.appearancePref.read();

    /** 非法种子色回 ok 不写盘；归一化与失败 warn 策略在这里，页面拿干净 Result。 */
    persistSeedColor: AppearanceServicePort['persistSeedColor'] = async seedColor => {
        const next = Scheme.normalizeSeedColor(seedColor);
        if (next === undefined) {
            return Result.ok(undefined);
        }
        return this.persist(pref => pref.writeSeedColor(next));
    };

    clearSeedColor: AppearanceServicePort['clearSeedColor'] = () => this.persist(pref => pref.clearSeedColor());

    setFollowSystem: AppearanceServicePort['setFollowSystem'] = next => this.persist(pref => pref.writeFollowSystem(next));

    /** 手选明暗落盘；调用方仍处于「跟随系统」时顺带把跟随关掉（先写 mode 再写 followSystem）。 */
    setMode: AppearanceServicePort['setMode'] = async (next: ThemeMode, followSystem: boolean): Promise<Result<void, Error>> => {
        const saved = await this.persist(pref => pref.writeMode(next));
        if (followSystem) {
            await this.persist(pref => pref.writeFollowSystem(false));
        }
        return saved;
    };
}
