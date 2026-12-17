/**
 * 更新检查编排实现（UpdatesService 类，登记行 updates）：偏好读取、snooze / 已忽略版本
 * 决策、结果持久化，外加「关于」页的更新偏好读写。更新偏好的键名与落盘形状是更新域
 * 业务，落在实现里（仓储只留通用键值原语）；弹 toast、开详情确认弹窗等表现由调用方
 * 注入。应用更新检查留手机端（规则边界②：平台能力）。方法面与随迁类型见
 * `../port/updates.port.ts`。
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import {type AppError, Result} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import {APP_UI_KEY_UPDATES_AUTO_CHECK, APP_UI_KEY_UPDATES_DISMISSED_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_AT, APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, APP_UI_KEY_UPDATES_SNOOZE_UNTIL} from '@/lib/repository/ui-pref/app-ui-keys';
import {AppMeta} from '@/lib/model/updates/app-meta';
import {CheckForUpdates} from '@/lib/logic/updates/check-for-updates';
import {Container} from '@/lib/container';
import type {UpdatesService as UpdatesServicePort, UpdateCheckSideEffects, UpdatesAboutState} from '../port/updates.port';

/** 24h snooze window after user taps「今日不再提醒」. */
const UPDATE_SNOOZE_MS = 24 * 60 * 60 * 1000;

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：更新检查编排经登记行 updates 触达的唯一通道
export class UpdatesService implements UpdatesServicePort {
    // 依赖构造参数改取值属性：偏好仓储每代经登记表现取，不存字段。
    private get uiPref() { return Container.get('uiPrefRepository'); }

    /** 本地应用元数据（版本号、GitHub 外链），「关于」页直露取用。 */
    readonly app: typeof AppMeta = AppMeta;
    /** 平台壳直露：拉取 / tag 解析 / 版本比较走 core UpdateCheck，本地版本默认取 app.version。 */
    readonly check: typeof CheckForUpdates = CheckForUpdates;

    /** 「今日不再提醒」：写入 24h 静音截止（ISO-8601），弹窗关闭交给调用方。 */
    snoozeToday(): Promise<Result<void, AppError>> {
        return this.uiPref.set(APP_UI_KEY_UPDATES_SNOOZE_UNTIL, new Date(Date.now() + UPDATE_SNOOZE_MS).toISOString());
    }

    /** 已忽略版本写盘：用户点「稍后」后不再自动提醒该版本。 */
    dismiss(version: string): Promise<Result<void, AppError>> {
        return this.uiPref.set(APP_UI_KEY_UPDATES_DISMISSED_VERSION, version);
    }

    /** 失败收口落盘（lastCheckAt 不动，「关于」页按 error 呈现）。 */
    persistFailed(): Promise<Result<void, AppError>> {
        return this.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, 'error');
    }

    /** 成功检查的元数据落盘（lastCheckAt 供「关于」页展示）。 */
    async persistResult(data: UpdateCheckData): Promise<Result<void, AppError>> {
        const checkedAt = await this.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_AT, new Date().toISOString());
        if (!checkedAt.ok) {
            return Result.err(checkedAt.error);
        }
        const remoteVersion = await this.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION, data.remoteVersion);
        if (!remoteVersion.ok) {
            return Result.err(remoteVersion.error);
        }
        return this.uiPref.set(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS, data.status === 'update-available' ? 'available' : 'up-to-date');
    }

    /**
     * 失败收口（错误通道迁移四期）：读偏好失败（Result.err）与写持久化异常
     * （reject）共用同一终端——标记检查失败 + 弹错误结果。snoozed 按调用时值
     * 传参（外层串行 await 无窗口竞态）。
     */
    private async failUpdateCheck(fx: UpdateCheckSideEffects, snoozed: boolean): Promise<void> {
        // 持久化失败标记自身可能因同一存储故障 reject，显式吃掉，不再冒泡。
        await this.persistFailed().catch(() => undefined);
        if (!snoozed) {
            fx.showResultModal('error');
        }
    }

    async run(fx: UpdateCheckSideEffects): Promise<void> {
        // snoozed 提到失败收口外：读偏好失败时未知静音状态，按未静音处理，
        // 保证用户能看到失败反馈而不是静默吞错。
        let snoozed = false;
        // 读偏好的两步各兑住 infra rejection：已知失败沿 Result.err（下方判 ok），
        // 未预期异常（store.get reject）与 Result 失败同终端——failUpdateCheck 收口，不冒泡
        // （uiPref 取值属性现取的 get / readBoolPref）。
        let autoCheck: boolean;
        try {
            // uiPref 取值属性方法体现取：runtime 重建后读到的是新代 store，不在构造期攥连接类条目。
            autoCheck = await this.uiPref.readBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, true);
        } catch {
            await this.failUpdateCheck(fx, snoozed);
            return;
        }
        if (!autoCheck) return;

        let snoozeResult: Result<string | undefined, AppError>;
        try {
            snoozeResult = await this.uiPref.get(APP_UI_KEY_UPDATES_SNOOZE_UNTIL);
        } catch {
            await this.failUpdateCheck(fx, snoozed);
            return;
        }
        if (!snoozeResult.ok) {
            await this.failUpdateCheck(fx, snoozed);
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
                await this.failUpdateCheck(fx, snoozed);
                return;
            }
            const data = checked.value;
            const persisted = await this.persistResult(data);
            if (!persisted.ok) {
                await this.failUpdateCheck(fx, snoozed);
                return;
            }

            if (data.status === 'up-to-date') {
                if (!snoozed) {
                    fx.showResultModal('up-to-date');
                }
                return;
            }

            if (data.status !== 'update-available') return;

            const dismissed = await this.uiPref.get(APP_UI_KEY_UPDATES_DISMISSED_VERSION);
            if (!dismissed.ok) {
                await this.failUpdateCheck(fx, snoozed);
                return;
            }
            if (dismissed.value === data.remoteVersion) return;

            fx.showToast(coreT({key: "ui.update.available_line", params: {version: data.remoteVersion}}), {
                actionLabel: coreT({key: "ui.common.view"}),
                onAction: () => {
                    fx.showUpdateDetail(data, () => {
                        void this.dismiss(data.remoteVersion);
                    });
                },
            });
        } catch {
            await this.failUpdateCheck(fx, snoozed);
        }
    }

    /** 「关于」页的三路并行读；读偏好失败按「无记录」呈现。 */
    async readAboutState(): Promise<UpdatesAboutState> {
        const [auto, status, remote] = await Promise.all([this.uiPref.readBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, true), this.uiPref.get(APP_UI_KEY_UPDATES_LAST_CHECK_STATUS), this.uiPref.get(APP_UI_KEY_UPDATES_LAST_CHECK_REMOTE_VERSION)]);
        return {autoCheck: auto, lastStatus: status.ok ? status.value : undefined, lastRemote: remote.ok ? remote.value : undefined};
    }

    setAutoCheck(next: boolean): Promise<Result<void, Error>> {
        return this.uiPref.writeBoolPref(APP_UI_KEY_UPDATES_AUTO_CHECK, next);
    }
}
