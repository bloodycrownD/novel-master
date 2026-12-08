/**
 * 聊天配置服务实现：core 的偏好 / 压缩条件以手机端窄句柄露出（成员名原样保留）。版本
 * 保留上限读 core 的 raw 偏好口（键常量与解析口径走 @novel-master/core/model/persistent-preferences，
 * 三端同一份）。方法面与随迁类型见 `../port/chat-config.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import {PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention} from '@novel-master/core/model/persistent-preferences';
import {APP_UI_KEY_CHAT_RICH_TEXT, APP_UI_KEY_MESSAGE_NOTIFICATION} from '@/lib/repository/app-ui-keys';
import {Repositories} from '@/lib/repository/repositories';
import type {ChatConfigService, ChatConfigServiceDeps, ChatPreferencesHandle, CompactionConditionsHandle} from '../port/chat-config.port';

// nm-style: keep-public — spec：service 是页面的唯一出口（接口+工厂形态）；ServiceFactory 是唯一调用方，内联会把域装配搬进工厂
// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
export function createChatConfigService(deps: ChatConfigServiceDeps): ChatConfigService {
    const {store} = deps;
    const readBool = (key: string): Promise<boolean> => Repositories.get().uiPref.readBoolPref(store, key, false);
    const writeBool = (key: string, next: boolean): Promise<Result<void, Error>> => Repositories.get().uiPref.writeBoolPref(store, key, next);
    const preferences: ChatPreferencesHandle = {
        getLlmStreamEnabled: () => deps.preferences.getLlmStreamEnabled(),
        setLlmStreamEnabled: enabled => deps.preferences.setLlmStreamEnabled(enabled),
        getSubagentStreamEnabled: () => deps.preferences.getSubagentStreamEnabled(),
        setSubagentStreamEnabled: enabled => deps.preferences.setSubagentStreamEnabled(enabled),
        getThinkingContextEnabled: () => deps.preferences.getThinkingContextEnabled(),
        setThinkingContextEnabled: enabled => deps.preferences.setThinkingContextEnabled(enabled),
    };
    const compaction: CompactionConditionsHandle = {
        getConditions: () => deps.compaction.getConditions(),
        setConditions: conditions => deps.compaction.setConditions(conditions),
    };
    return {
        preferences,
        compaction,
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
