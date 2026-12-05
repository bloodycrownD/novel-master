/**
 * 聊天配置服务：core 的偏好 / 压缩条件直接露出；富文本、消息通知两个开关是绑定
 * 「store + 键 + 默认值」的读写，键名不出服务与仓储。版本保留上限读 core 的
 * raw 偏好口（键常量与解析口径走 @novel-master/core/preferences，三端同一份）。
 */
import {Result} from '@novel-master/core/errors';
import type {CompactionConditionsStore} from '@novel-master/core/compaction';
import type {PersistentPreferences} from '@novel-master/core';
import {PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention} from '@novel-master/core/preferences';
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
        // vfs.versionRetentionLimit（变更点 41 / Step 17）：读侧 parse 缺省/非法回落 20，与 version-cleanup 同口径。
        versionRetentionLimit: {
            read: async (): Promise<number> => {
                const raw = await deps.preferences.getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
                return VfsVersionRetention.parse(raw.ok ? raw.value : undefined);
            },
            write: async (next: number): Promise<Result<void, Error>> => {
                try {
                    await deps.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(next));
                    return Result.ok(undefined);
                } catch (error) {
                    return Result.err(error instanceof Error ? error : new Error(String(error)));
                }
            },
        },
    };
}
