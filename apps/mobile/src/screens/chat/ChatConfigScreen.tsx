/**
 * 聊天相关偏好：父会话流式、子会话流式、思考提示词，以及压缩配置。
 * 明暗模式 / 跟随系统 / 主题色 / 富文本消息 / 消息通知 / 通知权限在「我的」入口页。
 *
 * 页面用 ui/preference-row 的行拼成，全部立即生效（commit）：行的 preference 由 usePreferenceSource 供值，
 * 落盘失败由行自己回滚并 toast；压缩三行共用一份已保存的 conditions，每次只改自己的字段。
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import {DEFAULT_HIDE_START_DEPTH, type CompactionConditions} from '@novel-master/core/compaction';
import {Result} from '@novel-master/core/errors';
import {Services} from '@/lib/service/services';
import {coreT} from '@/i18n/core';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {usePreferenceSource} from '@/ui/preference-row/usePreferenceSource';

const DEFAULT_CONDITIONS: CompactionConditions = {
    schemaVersion: 4,
    enabled: false,
    tokenRatio: 0.8,
    hideStartDepth: DEFAULT_HIDE_START_DEPTH,
};

/** core 偏好的 setter 失败走 reject：这里收成 Result 交给偏好行。 */
async function settle(work: () => Promise<void>): Promise<Result<void, Error>> {
    try {
        await work();
        return Result.ok(undefined);
    } catch (error) {
        return Result.err(error instanceof Error ? error : new Error(String(error)));
    }
}

/** 弹窗内显示的数字校验：trim 后非空且是有限数。 */
function validateNumber(value: string, messageKey: 'ui.chat_config.token_ratio_number' | 'ui.chat_config.hidden_depth_number'): string | undefined {
    const text = value.trim();
    if (text === '' || !Number.isFinite(Number(text))) {
        return coreT({key: messageKey});
    }
    return undefined;
}

export function ChatConfigScreen() {
    const llmStream = usePreferenceSource(useCallback(() => Services.get().chatConfig.preferences.getLlmStreamEnabled(), []), useCallback((next: boolean) => settle(() => Services.get().chatConfig.preferences.setLlmStreamEnabled(next)), []));
    const subagentStream = usePreferenceSource(useCallback(() => Services.get().chatConfig.preferences.getSubagentStreamEnabled(), []), useCallback((next: boolean) => settle(() => Services.get().chatConfig.preferences.setSubagentStreamEnabled(next)), []));
    const thinkingContext = usePreferenceSource(useCallback(() => Services.get().chatConfig.preferences.getThinkingContextEnabled(), []), useCallback((next: boolean) => settle(() => Services.get().chatConfig.preferences.setThinkingContextEnabled(next)), []));

    // 压缩三行共用一份已保存的 conditions；ref 与 state 同步写。另有「目标值」ref 与写入链：
    // 某行写入未返回时另一行提交，以目标值为底合并，并排在前一次写入之后，不会用旧值把前一次改动覆盖掉。
    const [conditions, setConditions] = useState<CompactionConditions | undefined>(undefined);
    const conditionsRef = useRef<CompactionConditions | undefined>(undefined);
    const targetRef = useRef<CompactionConditions | undefined>(undefined);
    const writeChainRef = useRef<Promise<unknown>>(Promise.resolve());
    useEffect(() => {
        // 读取失败静默保持（错误通道迁移四期：旧 rejection 被焦点 .catch 吞掉，同款）。
        void Services.get().chatConfig.compaction.getConditions().then(stored => {
            if (stored.ok) {
                conditionsRef.current = stored.value ?? DEFAULT_CONDITIONS;
                targetRef.current = conditionsRef.current;
                setConditions(conditionsRef.current);
            }
        });
    }, []);

    const commitCompaction = useCallback((patch: {enabled?: boolean; tokenRatio?: number; hideStartDepth?: number}): Promise<Result<void, Error>> => {
        const write = async (): Promise<Result<void, Error>> => {
            const current = targetRef.current ?? DEFAULT_CONDITIONS;
            const tokenRatio = patch.tokenRatio ?? current.tokenRatio;
            const hideStartDepth = patch.hideStartDepth ?? current.hideStartDepth;
            const enabled = patch.enabled ?? current.enabled;
            if (enabled && tokenRatio == null) {
                return Result.err(new Error(coreT({key: 'ui.chat_config.token_ratio_required'})));
            }
            const next: CompactionConditions = {
                schemaVersion: 4,
                enabled,
                ...(tokenRatio != null ? {tokenRatio} : {}),
                ...(hideStartDepth != null ? {hideStartDepth} : {}),
            };
            targetRef.current = next;
            const saved = await settle(() => Services.get().chatConfig.compaction.setConditions(next));
            if (saved.ok) {
                conditionsRef.current = next;
                setConditions(next);
            } else {
                targetRef.current = conditionsRef.current;
            }
            return saved;
        };
        const queued = writeChainRef.current.then(write, write);
        writeChainRef.current = queued;
        return queued;
    }, []);

    const enabled = conditions?.enabled;
    const ratioText = conditions?.tokenRatio != null ? String(conditions.tokenRatio) : '';
    const depthText = conditions?.hideStartDepth != null ? String(conditions.hideStartDepth) : '';

    return (
        <SettingsPage testID="chat-config">
            <PreferenceGroup>
                <PreferenceSwitchRow testID="chat-config-stream-parent" accessibilityLabel={coreT({key: 'ui.chat_config.stream_parent'})} icon="zap" title={coreT({key: 'ui.chat_config.stream_parent'})} help={llmStream.value ? coreT({key: 'ui.chat_config.stream_parent_on'}) : coreT({key: 'ui.chat_config.stream_parent_off'})} preference={llmStream.preference} />
                <PreferenceSwitchRow testID="chat-config-stream-sub" accessibilityLabel={coreT({key: 'ui.chat_config.stream_sub'})} icon="branch" title={coreT({key: 'ui.chat_config.stream_sub'})} help={subagentStream.value ? coreT({key: 'ui.chat_config.stream_sub_on'}) : coreT({key: 'ui.chat_config.stream_sub_off'})} preference={subagentStream.preference} />
                <PreferenceSwitchRow testID="chat-config-thinking-prompt" accessibilityLabel={coreT({key: 'ui.chat_config.thinking_prompt'})} icon="thought" title={coreT({key: 'ui.chat_config.thinking_prompt'})} help={coreT({key: 'ui.chat_config.thinking_prompt_hint'})} preference={thinkingContext.preference} />
            </PreferenceGroup>

            <PreferenceGroup testID="chat-config-compaction" title={coreT({key: 'ui.chat_config.compact_section'})} hint={coreT({key: 'ui.chat_config.compact_hint'})}>
                <PreferenceTextRow
                    testID="chat-config-compaction-hidden-depth"
                    accessibilityLabel={coreT({key: 'ui.chat_config.hidden_start_depth'})}
                    icon="layers"
                    title={coreT({key: 'ui.chat_config.hidden_start_depth'})}
                    placeholder="6"
                    keyboardType="number-pad"
                    autoCorrect={false}
                    validate={value => validateNumber(value, 'ui.chat_config.hidden_depth_number')}
                    preference={conditions ? {mode: 'commit', value: depthText, onCommit: async value => commitCompaction({hideStartDepth: Number(value.trim())})} : undefined}
                />
                <PreferenceSwitchRow
                    testID="chat-config-compaction-enabled"
                    accessibilityLabel={coreT({key: 'ui.chat_config.auto_compact'})}
                    icon="shrink"
                    title={coreT({key: 'ui.chat_config.auto_compact'})}
                    preference={enabled === undefined ? undefined : {mode: 'commit', value: enabled, onCommit: next => commitCompaction({enabled: next})}}
                />
                {enabled ? (
                    <PreferenceTextRow
                        testID="chat-config-compaction-token-ratio"
                        accessibilityLabel={coreT({key: 'ui.chat_config.token_ratio'})}
                        icon="chart"
                        title={coreT({key: 'ui.chat_config.token_ratio'})}
                        placeholder="0.8"
                        keyboardType="decimal-pad"
                        autoCorrect={false}
                        validate={value => validateNumber(value, 'ui.chat_config.token_ratio_number')}
                        preference={{mode: 'commit', value: ratioText, onCommit: async value => commitCompaction({tokenRatio: Number(value.trim())})}}
                    />
                ) : null}
            </PreferenceGroup>
        </SettingsPage>
    );
}
