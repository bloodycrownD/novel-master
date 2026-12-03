/**
 * 更新检查编排：偏好读取、snooze / 已忽略版本决策、结果持久化，外加「关于」页的
 * 更新偏好读写。纯逻辑零 React / 组件依赖，弹 toast、开详情 Alert 等表现由调用方注入。
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import {Result} from '@novel-master/core/errors';
import {coreT} from '@/i18n/core';
import {APP_UI_KEY_UPDATES_AUTO_CHECK} from '@/lib/repository/app-ui-keys';
import {Repositories} from '@/lib/repository/repositories';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {CheckForUpdates} from './check-for-updates';

export type UpdateCheckResultKind = 'up-to-date' | 'error';

export type UpdateCheckSideEffects = {
    /** toast 通道（带「查看」动作按钮的场景）。 */
    readonly showToast: (message: string, options?: {actionLabel: string; onAction: () => void}) => void;
    /** 展示版本详情（Alert + 外跳下载页），onLater 为「稍后」回调。 */
    readonly showUpdateDetail: (data: UpdateCheckData, onLater: () => void) => void;
    /** 首屏结果弹窗（已最新 / 检查失败）。 */
    readonly showResultModal: (kind: UpdateCheckResultKind) => void;
};

export interface UpdatesAboutState {
    autoCheck: boolean;
    lastStatus: string | undefined;
    lastRemote: string | undefined;
}

export type UpdatesService = ReturnType<typeof createUpdatesService>;

export interface UpdatesServiceDeps {
    readonly store: UiPrefStore;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createUpdatesService(deps: UpdatesServiceDeps) {
    const {store} = deps;
    const uiPref = Repositories.get().uiPref;

    /** 「今日不再提醒」：写入今日静音截止，弹窗关闭交给调用方。 */
    const snoozeToday = (): Promise<void> => uiPref.writeSnoozeUntil(store);

    /**
     * 失败收口（错误通道迁移四期）：读偏好失败（Result.err）与写持久化异常
     * （reject）共用同一终端——标记检查失败 + 弹错误结果。snoozed 按调用时值
     * 传参（外层串行 await 无窗口竞态）。
     */
    async function failUpdateCheck(fx: UpdateCheckSideEffects, snoozed: boolean): Promise<void> {
        // 持久化失败标记自身可能因同一存储故障 reject，显式吃掉，不再冒泡。
        await uiPref.persistFailedUpdateCheck(store).catch(() => undefined);
        if (!snoozed) {
            fx.showResultModal('error');
        }
    }

    async function run(fx: UpdateCheckSideEffects): Promise<void> {
        // snoozed 提到失败收口外：读偏好失败时未知静音状态，按未静音处理，
        // 保证用户能看到失败反馈而不是静默吞错。
        let snoozed = false;
        // 读偏好的两步各兑住 infra rejection：已知失败沿 Result.err（下方判 ok），
        // 未预期异常（store.get reject）与 Result 失败同终端——failUpdateCheck 收口，不冒泡。
        let autoCheck: boolean;
        try {
            autoCheck = await uiPref.readBoolPref(store, APP_UI_KEY_UPDATES_AUTO_CHECK, true);
        } catch {
            await failUpdateCheck(fx, snoozed);
            return;
        }
        if (!autoCheck) return;

        let snoozeResult: Awaited<ReturnType<typeof uiPref.readSnoozeUntil>>;
        try {
            snoozeResult = await uiPref.readSnoozeUntil(store);
        } catch {
            await failUpdateCheck(fx, snoozed);
            return;
        }
        if (!snoozeResult.ok) {
            await failUpdateCheck(fx, snoozed);
            return;
        }
        // 静音截止时刻仍在未来才静音；空值 / 非法时间串一律不静音。
        const snoozeUntil = Date.parse(snoozeResult.value ?? '');
        snoozed = Number.isFinite(snoozeUntil) && Date.now() < snoozeUntil;

        try {
            const checked = await CheckForUpdates.check();
            // 已知失败（版本比较非法）沿 Result.err 与未预期异常同终端——failUpdateCheck 收口
            // （错误通道迁移六期）；网络等未知异常仍走下方 catch。
            if (!checked.ok) {
                await failUpdateCheck(fx, snoozed);
                return;
            }
            const data = checked.value;
            await uiPref.persistUpdateCheckResult(store, data);

            if (data.status === 'up-to-date') {
                if (!snoozed) {
                    fx.showResultModal('up-to-date');
                }
                return;
            }

            if (data.status !== 'update-available') return;

            const dismissed = await uiPref.readDismissedVersion(store);
            if (!dismissed.ok) {
                await failUpdateCheck(fx, snoozed);
                return;
            }
            if (dismissed.value === data.remoteVersion) return;

            fx.showToast(coreT({key: "ui.update.available_line", params: {version: data.remoteVersion}}), {
                actionLabel: coreT({key: "ui.common.view"}),
                onAction: () => {
                    fx.showUpdateDetail(data, () => {
                        void uiPref.writeDismissedVersion(store, data.remoteVersion);
                    });
                },
            });
        } catch {
            await failUpdateCheck(fx, snoozed);
        }
    }

    /** 「关于」页的三路并行读；读偏好失败按「无记录」呈现。 */
    async function readAboutState(): Promise<UpdatesAboutState> {
        const [auto, status, remote] = await Promise.all([uiPref.readBoolPref(store, APP_UI_KEY_UPDATES_AUTO_CHECK, true), uiPref.readLastCheckStatus(store), uiPref.readLastCheckRemoteVersion(store)]);
        return {autoCheck: auto, lastStatus: status.ok ? status.value : undefined, lastRemote: remote.ok ? remote.value : undefined};
    }

    return {
        run,
        snoozeToday,
        readAboutState,
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        setAutoCheck: (next: boolean): Promise<Result<void, Error>> => uiPref.writeBoolPref(store, APP_UI_KEY_UPDATES_AUTO_CHECK, next),
        dismiss: (version: string): Promise<void> => uiPref.writeDismissedVersion(store, version),
        persistFailed: (): Promise<void> => uiPref.persistFailedUpdateCheck(store),
// nm-style: keep-public — 服务契约成员：页面经 Services.get().<域> 调用，键名 / 默认值 / 失败形态住在服务里不进页面，内联即破层
        persistResult: (data: UpdateCheckData): Promise<void> => uiPref.persistUpdateCheckResult(store, data),
        check: CheckForUpdates.check,
    };
}
