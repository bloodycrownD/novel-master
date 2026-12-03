/**
 * 聊天配置服务：core 的偏好 / 压缩条件直接露出；富文本、消息通知两个开关是绑定
 * 「store + 键 + 默认值」的读写，键名不出服务与仓储。
 */
import type {Result} from '@novel-master/core/errors';
import type {CompactionConditionsStore} from '@novel-master/core/compaction';
import type {PersistentPreferences} from '@novel-master/core';
import {APP_UI_KEY_CHAT_RICH_TEXT, APP_UI_KEY_MESSAGE_NOTIFICATION} from '@/lib/repository/app-ui-keys';
import {Repositories} from '@/lib/repository/repositories';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';

export type ChatConfigService = ReturnType<typeof createChatConfigService>;

export interface ChatConfigServiceDeps {
    readonly preferences: PersistentPreferences;
    readonly compaction: CompactionConditionsStore;
    readonly store: UiPrefStore;
}

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createChatConfigService(deps: ChatConfigServiceDeps) {
    const {store} = deps;
    const readBool = (key: string): Promise<boolean> => Repositories.get().uiPref.readBoolPref(store, key, false);
    const writeBool = (key: string, next: boolean): Promise<Result<void, Error>> => Repositories.get().uiPref.writeBoolPref(store, key, next);
    return {
        preferences: deps.preferences,
        compaction: deps.compaction,
        richText: {read: (): Promise<boolean> => readBool(APP_UI_KEY_CHAT_RICH_TEXT), write: (next: boolean): Promise<Result<void, Error>> => writeBool(APP_UI_KEY_CHAT_RICH_TEXT, next)},
        notifications: {read: (): Promise<boolean> => readBool(APP_UI_KEY_MESSAGE_NOTIFICATION), write: (next: boolean): Promise<Result<void, Error>> => writeBool(APP_UI_KEY_MESSAGE_NOTIFICATION, next)},
    };
}
