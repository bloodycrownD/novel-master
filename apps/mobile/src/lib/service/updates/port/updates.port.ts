/**
 * 更新检查编排端口：偏好读取、snooze / 已忽略版本决策、结果持久化，外加「关于」页的
 * 更新偏好读写的方法面。更新偏好的键名与落盘形状是更新域业务，落在实现里（仓储只留
 * 通用键值原语）；弹 toast、开详情确认弹窗等表现由调用方注入。实现住 `impl/updates.service.ts`。
 */
import type {UpdateCheckData} from '@novel-master/core/common';
import type {AppError, Result} from '@novel-master/core/common';
import type {AppMeta} from '@/lib/model/updates/app-meta';
import type {CheckForUpdates} from '@/lib/logic/updates/check-for-updates';
import type {ToastOptions} from '@/ui/toast/toast-context';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';

export type UpdateCheckResultKind = 'up-to-date' | 'error';

export type UpdateCheckSideEffects = {
    /** toast 通道（带「查看」动作按钮的场景）。 */
    readonly showToast: (message: string, options?: ToastOptions) => void;
    /** 展示版本详情（确认弹窗 + 外跳下载页），onLater 为「稍后」回调。 */
    readonly showUpdateDetail: (data: UpdateCheckData, onLater: () => void) => void;
    /** 首屏结果弹窗（已最新 / 检查失败）。 */
    readonly showResultModal: (kind: UpdateCheckResultKind) => void;
};

export interface UpdatesAboutState {
    autoCheck: boolean;
    lastStatus: string | undefined;
    lastRemote: string | undefined;
}

export interface UpdatesServiceDeps {
    readonly uiPref: UiPrefStore;
}

export interface UpdatesService {
    /** 本地应用元数据（版本号、GitHub 外链），「关于」页直露取用。 */
    readonly app: typeof AppMeta;
    /** 平台壳直露：拉取 / tag 解析 / 版本比较走 core UpdateCheck，本地版本默认取 app.version。 */
    readonly check: typeof CheckForUpdates;
    run(fx: UpdateCheckSideEffects): Promise<void>;
    /** 「今日不再提醒」：写入 24h 静音截止（ISO-8601），弹窗关闭交给调用方。 */
    snoozeToday(): Promise<void>;
    /** 已忽略版本写盘：用户点「稍后」后不再自动提醒该版本。 */
    dismiss(version: string): Promise<void>;
    /** 失败收口落盘（lastCheckAt 不动，「关于」页按 error 呈现）。 */
    persistFailed(): Promise<void>;
    /** 成功检查的元数据落盘（lastCheckAt 供「关于」页展示）。 */
    persistResult(data: UpdateCheckData): Promise<void>;
    /** 「关于」页的三路并行读；读偏好失败按「无记录」呈现。 */
    readAboutState(): Promise<UpdatesAboutState>;
    setAutoCheck(next: boolean): Promise<Result<void, Error>>;
}
