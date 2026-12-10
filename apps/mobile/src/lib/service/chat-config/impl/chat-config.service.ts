/**
 * 聊天配置服务实现（ChatConfigService 类，登记行 chatConfig）：core 的偏好 / 压缩条件以
 * 手机端窄句柄露出（成员名原样保留）。版本保留上限读 core 的 raw 偏好口（键常量与解析
 * 口径走 @novel-master/core/model/persistent-preferences，三端同一份）。压缩条件读写改经
 * 登记行 compactionConditionsRepo 的 core CompactionConditionsService（spec service-rules
 * §3.2 #17），runtime compactionConditions 的直消费随之归零。方法面与随迁类型见
 * `../port/chat-config.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import {PREF_KEY_VFS_VERSION_RETENTION_LIMIT, VfsVersionRetention} from '@novel-master/core/model/persistent-preferences';
import {APP_UI_KEY_CHAT_RICH_TEXT, APP_UI_KEY_MESSAGE_NOTIFICATION} from '@/lib/repository/ui-pref/app-ui-keys';
import type {ChatConfigService as ChatConfigServicePort, ChatConfigServiceDeps, ChatPreferencesHandle, CompactionConditionsHandle} from '../port/chat-config.port';

// nm-style: keep-public — 跨层唯一入口薄门面（§4.1）：ChatConfigScreen 经登记行 chatConfig 触达的唯一通道
export class ChatConfigService implements ChatConfigServicePort {
    constructor(private readonly deps: ChatConfigServiceDeps) {}

    readonly preferences: ChatPreferencesHandle = {
        getLlmStreamEnabled: () => this.deps.preferences.getLlmStreamEnabled(),
        setLlmStreamEnabled: enabled => this.deps.preferences.setLlmStreamEnabled(enabled),
        getSubagentStreamEnabled: () => this.deps.preferences.getSubagentStreamEnabled(),
        setSubagentStreamEnabled: enabled => this.deps.preferences.setSubagentStreamEnabled(enabled),
        getThinkingContextEnabled: () => this.deps.preferences.getThinkingContextEnabled(),
        setThinkingContextEnabled: enabled => this.deps.preferences.setThinkingContextEnabled(enabled),
    };
    /** 压缩条件读写：薄转调改经 compactionConditionsRepo（§3.2 #17），成员名原样保留。 */
    readonly compaction: CompactionConditionsHandle = {
        getConditions: () => this.deps.compactionConditionsRepo.getConditions(),
        setConditions: conditions => this.deps.compactionConditionsRepo.setConditions(conditions),
    };
    // 方法体现取 deps.uiPref：runtime 重建后读到的是新代 store，不在构造期攥连接类条目。
    readonly richText: ChatConfigServicePort['richText'] = {
        read: (): Promise<boolean> => this.deps.uiPref.readBoolPref(APP_UI_KEY_CHAT_RICH_TEXT, false),
        write: (next: boolean): Promise<Result<void, Error>> => this.deps.uiPref.writeBoolPref(APP_UI_KEY_CHAT_RICH_TEXT, next),
    };
    readonly notifications: ChatConfigServicePort['notifications'] = {
        read: (): Promise<boolean> => this.deps.uiPref.readBoolPref(APP_UI_KEY_MESSAGE_NOTIFICATION, false),
        write: (next: boolean): Promise<Result<void, Error>> => this.deps.uiPref.writeBoolPref(APP_UI_KEY_MESSAGE_NOTIFICATION, next),
    };
    // vfs.versionRetentionLimit（变更点 41 / Step 17）：读侧 parse 缺省/非法回落 20，与 version-cleanup 同口径。
    readonly versionRetentionLimit: ChatConfigServicePort['versionRetentionLimit'] = {
        read: async (): Promise<number> => {
            const raw = await this.deps.preferences.getPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT);
            return VfsVersionRetention.parse(raw.ok ? raw.value : undefined);
        },
        write: async (next: number): Promise<Result<void, Error>> => {
            try {
                await this.deps.preferences.setPreference(PREF_KEY_VFS_VERSION_RETENTION_LIMIT, String(next));
                return Result.ok(undefined);
            } catch (error) {
                return Result.err(error instanceof Error ? error : new Error(String(error)));
            }
        },
    };
}
