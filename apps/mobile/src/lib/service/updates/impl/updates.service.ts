/**
 * 更新检查编排实现：偏好读取、snooze / 已忽略版本决策、结果持久化，外加「关于」页的
 * 更新偏好读写。更新偏好的键名与落盘形状是更新域业务，落在实现里（仓储只留通用
 * 键值原语）；弹 toast、开详情确认弹窗等表现由调用方注入。方法面与随迁类型见
 * `../port/updates.port.ts`。
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import {type AppError, Result} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import {APP_UI_KEY_UPDATES_AUTO_CHECK, APP_UI_KEY_UPDATES_DISMISSED_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_AT, APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, APP_UI_KEY_UPDATES_SNOOZE_UNTIL} from '@/lib/repository/ui-pref/app-ui-keys';
import {AppMeta} from '@/lib/model/updates/app-meta';
import {CheckForUpdates} from '@/lib/logic/updates/check-for-updates';
import type {UpdateCheckSideEffects, UpdatesAboutState, UpdatesService, UpdatesServiceDeps} from '../port/updates.port';

/** 24h snooze window after user taps「今日不再提醒」. */
const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createUpdatesService(deps: UpdatesServiceDeps): UpdatesService {
    /** 「今日不再提醒」：写入 24h 静音截止（ISO-8601），弹窗关闭交给调用方。 */
    const snoozeToday = (): Promise<void> => deps.uiPref.set(APP_UI_KEY_UPDATES_SNOOZE_UNTIL, new Date(Date.now() + UPDATE_SNOOZE_MS).toISOString());

    /** 已忽略版本写盘：用户点「稍后」后不再自动提醒该版本。 */
    const dismiss = (version: string): Promise<void> => deps.uiPref.set(APP_UI_KEY_UPDATES_DISMISSED_VERSION, version);

    /** 失败收口落盘（lastCheckAt 不动，「关于」页按 error 呈现）。 */
    const persistFailed = (): Promise<void> => deps.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');

    /** 成功检查的元数据落盘（lastCheckAt 供「关于」页展示）。 */
    const persistResult = async (data: UpdateCheckData): Promise<void> => {
        await deps.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_AT, new Date().toISOString());
        await deps.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, data.remoteVersion);
        await deps.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, data.status === 'update-available' ? 'available' : 'up-to-date');
    };

    /**
     * 失败收口（错误通道迁移四期）：读偏好失败（Result.err）与写持久化异常
     * （reject）共用同一终端——标记检查失败 + 弹错误结果。snoozed 按调用时值
     * 传参（外层串行 await 无窗口竞态）。
     */
    async function failUpdateCheck(fx: UpdateCheckSideEffects, snoozed: boolean): Promise<void> {
        // 持久化失败标记自身可能因同一存储故障 reject，显式吃掉，不再冒泡。
        await persistFailed().catch(() => undefined);
        if (!snoozed) {
            fx.showResultModal('error');
        }
    }

    async function run(fx: UpdateCheckSideEffects): Promise<void> {
        // snoozed 提到失败收口外：读偏好失败时未知静音状态，按未静音处理，
        // 保证用户能看到失败反馈而不是静默吞错。
        let snoozed = false;
        // 读偏好的两步各兑住 infra rejection：已知失败沿 Result.err（下方判 ok），
        // 未预期异常（store.get reject）与 Result 失败同终端——failUpdateCheck 收口，不冒泡
        // （deps.uiPref 现取的 get / readBoolPref）。
        let autoCheck: boolean;
        try {
            // deps.uiPref 方法体现取：runtime 重建后读到的是新代 store，不在构造期攥连接类条目。
            autoCheck = await deps.uiPref.readBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, true);
        } catch {
            await failUpdateCheck(fx, snoozed);
            return;
        }
        if (!autoCheck) return;

        let snoozeResult: Result<string | undefined, AppError>;
        try {
            snoozeResult = await deps.uiPref.get(APP_UI_KEY_UPDATES_SNOOZE_UNTIL);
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
            await persistResult(data);

            if (data.status === 'up-to-date') {
                if (!snoozed) {
                    fx.showResultModal('up-to-date');
                }
                return;
            }

            if (data.status !== 'update-available') return;

            const dismissed = await deps.uiPref.get(APP_UI_KEY_UPDATES_DISMISSED_VERSION);
            if (!dismissed.ok) {
                await failUpdateCheck(fx, snoozed);
                return;
            }
            if (dismissed.value === data.remoteVersion) return;

            fx.showToast(coreT({key: "ui.update.available_line", params: {version: data.remoteVersion}}), {
                actionLabel: coreT({key: "ui.common.view"}),
                onAction: () => {
                    fx.showUpdateDetail(data, () => {
                        void dismiss(data.remoteVersion);
                    });
                },
            });
        } catch {
            await failUpdateCheck(fx, snoozed);
        }
    }

    /** 「关于」页的三路并行读；读偏好失败按「无记录」呈现。 */
    async function readAboutState(): Promise<UpdatesAboutState> {
        const [auto, status, remote] = await Promise.all([deps.uiPref.readBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, true), deps.uiPref.get(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS), deps.uiPref.get(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION)]);
        return {autoCheck: auto, lastStatus: status.ok ? status.value : undefined, lastRemote: remote.ok ? remote.value : undefined};
    }

    return {
        /** 本地应用元数据（版本号、GitHub 外链），「关于」页直露取用。 */
        app: AppMeta,
        /** 平台壳直露：拉取 / tag 解析 / 版本比较走 core UpdateCheck，本地版本默认取 app.version。 */
        check: CheckForUpdates,
        run,
        snoozeToday,
        readAboutState,
        setAutoCheck: (next: boolean): Promise<Result<void, Error>> => deps.uiPref.writeBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, next),
        dismiss,
        persistFailed,
        persistResult,
    };
}
