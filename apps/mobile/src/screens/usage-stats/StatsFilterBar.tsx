import React from 'react';
import {Pressable, ScrollView, Text, View} from 'react-native';
import {AppModal} from '@/ui/dialog/AppModal';
import {Tabs, type TabOption} from '@/ui/tabs/Tabs';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceLinkRow} from '@/ui/preference-row/PreferenceLinkRow';
import {MonthRangePickerSheet} from '@/ui/sheet/MonthRangePickerSheet';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {
    MODEL_OPTION_ALL,
    MODEL_OPTION_UNLOGGED,
    MODEL_OTHER_KEY,
    type ProviderModelFilterValue,
    type ProviderModelOption,
    type RangeKind,
} from '@/lib/model/usage-stats/usage-stats-view';
import {UsageStats} from '@/lib/logic/usage-stats/format';
import {ModelKey} from '@/lib/logic/providers/model-key';
import {coreT} from '@/lib/infra/i18n/core';
import {styles} from '@/styles/components/usage-stats/usage-stats.styles';
import {statsFilterBarStyles} from '@/styles/screens/usage-stats/StatsFilterBar.styles';

/** 弹层选项：id 为稳定键（testID/选中比对），value 为选中后回传的筛选值。 */
type ModelPickerOption = {
    readonly id: string;
    readonly label: string;
    readonly value: ProviderModelFilterValue;
};

const RANGE_OPTIONS: ReadonlyArray<TabOption<RangeKind>> = [
    {value: 'today', label: coreT({key: "ui.stats.range_today"})},
    {value: 'last7', label: coreT({key: "ui.stats.range_7d"})},
    {value: 'last30', label: coreT({key: "ui.stats.range_30d"})},
    {value: 'custom', label: coreT({key: "ui.stats.range_custom"})},
];

/**
 * 筛选栏（screens/C-4 拆分自主文件）：时间范围分段 + 模型筛选入口 +
 * 自定义区间 MonthRangePickerSheet + 模型选择弹层。
 * 筛选状态全部由父层持有传入——切页签不重查、筛选跨页签保留的
 * 语义由父层 state 保证，本组件只做展示与回调。
 */
export function StatsFilterBar({
    rangeKind,
    onRangeKindChange,
    modelFilterLabel,
    comboFilter,
    combos,
    providers,
    onSelectComboFilter,
    rangeSheetVisible,
    onCloseRangeSheet,
    onConfirmRange,
    modelPickerVisible,
    onOpenModelPicker,
    onCloseModelPicker,
    tokens,
}: {
    rangeKind: RangeKind;
    onRangeKindChange: (value: RangeKind) => void;
    modelFilterLabel: string;
    /** 当前筛选值：undefined = 全部、对象 = 配置组合 / 服务商其他模型 / 未记录服务商（三形态口径见 ProviderModelFilterValue）。 */
    comboFilter: ProviderModelFilterValue;
    combos: ProviderModelOption[];
    /** 全量服务商（含未配置模型者，按展示名排序）：生成每服务商「{服务商} · 其他模型」归并选项。 */
    providers: ReadonlyArray<{id: string; label: string}>;
    /** 选中筛选后回调（三态口径见 ProviderModelFilterValue）。 */
    onSelectComboFilter: (value: ProviderModelFilterValue) => void;
    rangeSheetVisible: boolean;
    onCloseRangeSheet: () => void;
    onConfirmRange: (from: Date, to: Date) => void;
    modelPickerVisible: boolean;
    onOpenModelPicker: () => void;
    onCloseModelPicker: () => void;
    tokens: ThemeTokens;
}) {
    // 选项集（CR-2 方案 A）：全部 / 配置组合「{服务商}/{模型}」/ 每服务商
    // 「{服务商}/其他模型」（该服务商下不在配置集的模型行，含零配置服务商）/
    // 「未记录服务商」（provider_id IS NULL 的合并行，模型在不在配置集均归此）
    // ——保证无筛选返回的每类 (providerId, modelName) 组合行都有选项可筛。
    // 斜杠格式与聊天侧模型选择下拉一致（2026-09-28 统一）。
    const pickerOptions: readonly ModelPickerOption[] = [
        {id: MODEL_OPTION_ALL, label: coreT({key: "ui.stats.model_all"}), value: undefined},
        ...combos.map(c => ({
            id: ModelKey.providerModel(c.providerId, c.model),
            label: `${c.providerLabel}/${c.model}`,
            value: {providerId: c.providerId, model: c.model},
        })),
        ...providers.map(p => ({
            id: ModelKey.providerModel(p.id, MODEL_OTHER_KEY),
            label: coreT({key: "ui.stats.provider_other_label", params: {provider: p.label}}),
            value: {providerId: p.id, model: null},
        })),
        {
            id: MODEL_OPTION_UNLOGGED,
            label: coreT({key: "ui.stats.provider_unlogged"}),
            value: {providerId: null, model: undefined},
        },
    ];
    return (
        <>
            <PreferenceGroup testID="stats-filter">
                <View style={styles.rangeRow}>
                    <Tabs options={RANGE_OPTIONS} value={rangeKind} onChange={onRangeKindChange} testIDPrefix="range" />
                </View>
                <PreferenceLinkRow testID="model-filter-entry" accessibilityLabel={coreT({key: "ui.stats.model_filter_aria"})} icon="search" title={coreT({key: "ui.stats.model_filter_aria"})} value={modelFilterLabel} onPress={onOpenModelPicker} />
            </PreferenceGroup>
            <MonthRangePickerSheet visible={rangeSheetVisible} onClose={onCloseRangeSheet} onConfirm={onConfirmRange} />
            <AppModal visible={modelPickerVisible} animationType="slide" transparent onRequestClose={onCloseModelPicker}>
                <Pressable style={styles.backdrop} onPress={onCloseModelPicker}>
                    <Pressable style={[styles.pickerSheet, statsFilterBarStyles.pickerSheet]} onPress={e => e.stopPropagation()}>
                        <Text style={[styles.pickerTitle, statsFilterBarStyles.pickerTitle]}>{coreT({key: "ui.chat_config.select_model"})}</Text>
                        {/* 模型列表可很长：必须包滚动容器，否则被 pickerSheet 的 maxHeight 裁剪、
                后面的模型滚不到也点不到。 */}
                        <ScrollView style={styles.pickerList} contentContainerStyle={styles.pickerListContent} keyboardShouldPersistTaps="handled">
                            {pickerOptions.map(option => {
                                const selected = comboFilter !== undefined && option.id === UsageStats.providerModelFilterOptionKey(comboFilter);
                                return (
                                    <Pressable
                                        key={option.id}
                                        testID={`model-option-${option.id}`}
                                        onPress={() => {
                                            onSelectComboFilter(option.value);
                                            onCloseModelPicker();
                                        }}
                                        style={[styles.pickerRow, statsFilterBarStyles.pickerRow(selected)]}
                                    >
                                        <Text style={statsFilterBarStyles.pickerRowLabel} numberOfLines={1}>
                                            {option.label}
                                        </Text>
                                        {selected ? <Text style={statsFilterBarStyles.pickerRowSelected}>{coreT({key: "ui.common.current"})}</Text> : null}
                                    </Pressable>
                                );
                            })}
                        </ScrollView>
                    </Pressable>
                </Pressable>
            </AppModal>
        </>
    );
}
