/**
 * 聊天配置服务端口：core 的偏好 / 压缩条件以手机端窄句柄露出（成员名原样保留，界面拿到的
 * 只是实际调用过的六个偏好口与压缩两口，不再是 core 服务对象）。富文本、消息通知两个
 * 开关是绑定「store + 键 + 默认值」的读写，键名不出服务与仓储；版本保留上限读 core 的
 * raw 偏好口。实现住 `impl/chat-config.service.ts`。
 */
import type {CompactionConditions} from '@novel-master/core/model/compaction-conditions';
import type {CompactionConditionsService} from '@novel-master/core/service/compaction-conditions';
import type {PersistentPreferences} from '@novel-master/core/service/persistent-preferences';
import type {AppError, Result} from '@novel-master/core/common';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';

export interface ChatConfigServiceDeps {
    readonly preferences: PersistentPreferences;
    /** core 压缩条件服务（登记行 compactionConditionsRepo 通道，spec §3.2 #17）；存储类型不交应用（G-E）。 */
    readonly compactionConditionsRepo: CompactionConditionsService;
    readonly uiPref: UiPrefStore;
}

/**
 * 行为偏好的手机端窄句柄：ChatConfigScreen 实际调用过的六个流式/思考开关读写口，
 * 逐调用点镜像 core PersistentPreferences（core 完整服务值结构上可赋给本接口）。
 */
export interface ChatPreferencesHandle {
    getLlmStreamEnabled(): Promise<Result<boolean, AppError>>;
    setLlmStreamEnabled(enabled: boolean): Promise<void>;
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>>;
    setSubagentStreamEnabled(enabled: boolean): Promise<void>;
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
    setThinkingContextEnabled(enabled: boolean): Promise<void>;
}

/** 压缩条件的手机端窄句柄：ChatConfigScreen 的读/写两口（getConditions/setConditions）。 */
export interface CompactionConditionsHandle {
    getConditions(): Promise<Result<CompactionConditions | null, AppError>>;
    setConditions(conditions: CompactionConditions): Promise<void>;
}

export interface ChatConfigService {
    readonly preferences: ChatPreferencesHandle;
    readonly compaction: CompactionConditionsHandle;
    readonly richText: {read(): Promise<boolean>; write(next: boolean): Promise<Result<void, Error>>};
    readonly notifications: {read(): Promise<boolean>; write(next: boolean): Promise<Result<void, Error>>};
    // vfs.versionRetentionLimit（变更点 41 / Step 17）：读侧 parse 缺省/非法回落 20，与 version-cleanup 同口径。
    readonly versionRetentionLimit: {read(): Promise<number>; write(next: number): Promise<Result<void, Error>>};
}
