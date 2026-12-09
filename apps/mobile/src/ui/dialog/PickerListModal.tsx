/**
 * 列表单选弹窗骨架（cr-fix-spec comp-rest/C-5）：底部 sheet + visible 触发
 * load 拉行数据 + loading / 错误重试 / 空态 + 行选择回抛。
 *
 * 错误态保留 b2/B-1 拍板的语义：load 失败渲染错误文案与「重试」，不吞错
 * 伪装成空列表。AgentPickerModal / ModelPickerModal / SkillPicker 只做数据适配。
 * 行选中态色面对 styles.row / styles.rowSelected 两键；TextInput 的
 * placeholderTextColor 是 props（非样式），经 useUnistyles 取主题值。
 */
import React, {useCallback, useEffect, useState, type ReactNode} from 'react';
import {coreT} from '@/lib/utils/i18n/core';
import {
    ActivityIndicator,
    FlatList,
    Pressable,
    Text,
    TextInput,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import {useUnistyles} from 'react-native-unistyles';
import type {Result} from '@novel-master/core/common';
import {AppError} from '@novel-master/core/common';
import {FormatError} from '@/lib/errors/format-error';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {pickerListModalStyles as styles} from '@/styles/ui/dialog/PickerListModal.styles';
import {ModalShell} from './ModalShell';

export type PickerListLoadResult<T> = {
    rows: T[];
    selectedId?: string;
};

type PickerRowProps = {
    testID?: string;
    accessibilityLabel?: string;
    /** 行常态透明度（如已关闭技能 0.55）；按压淡化优先于它。 */
    opacity?: number;
};

type Props<T> = {
    visible: boolean;
    title: string;
    subtitle?: string;
    /** 每次打开时拉取行数据与当前选中 id（已知失败走 Result.err，渲染错误文案与重试）。 */
    load: () => Promise<Result<PickerListLoadResult<T>, AppError>>;
    keyExtractor: (item: T) => string;
    /** 选中判定，默认 keyExtractor(item) === selectedId。 */
    isSelected?: (
        item: T,
        index: number,
        selectedId: string | undefined,
    ) => boolean;
    /** 行内容（不含行容器与按压反馈）。 */
    renderRow: (item: T, selected: boolean) => ReactNode;
    onPick: (item: T) => void;
    emptyText: string;
    onClose: () => void;
    /** 行级 testID / accessibilityLabel / 透明度。 */
    getRowProps?: (item: T) => PickerRowProps;
    /** 叠加在默认 sheet 样式后的覆盖（如 maxHeight / 圆角还原旧观感）。 */
    sheetStyle?: StyleProp<ViewStyle>;
    /** 取消按钮文字色，默认 textSecondary。 */
    cancelColor?: string;
    /** 底部「取消」按钮，默认显示。 */
    showCancel?: boolean;
    /** 顶部搜索框（按 keyExtractor 文本或 filterRow 过滤 rows）。 */
    searchable?: boolean;
    /** 搜索框占位文案（searchable 时必填；仓里没有通用「搜索」键，由调用方给）。 */
    searchPlaceholder?: string;
    /** 自定义过滤：query 已 trim 并转小写；不传按 keyExtractor(item) 包含 query。 */
    filterRow?: (item: T, query: string) => boolean;
};

export function PickerListModal<T>({
    visible,
    title,
    subtitle,
    load,
    keyExtractor,
    isSelected,
    renderRow,
    onPick,
    emptyText,
    onClose,
    getRowProps,
    sheetStyle,
    cancelColor,
    showCancel = true,
    searchable = false,
    searchPlaceholder,
    filterRow,
}: Props<T>) {
    const {theme} = useUnistyles();
    const [rows, setRows] = useState<T[]>([]);
    const [query, setQuery] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [selectedId, setSelectedId] = useState<string | undefined>();

    const reload = useCallback(async () => {
        setLoading(true);
        setError(undefined);
        try {
            const result = await load();
            if (result.ok) {
                setRows(result.value.rows);
                setSelectedId(result.value.selectedId);
            } else {
                setRows([]);
                setError(FormatError.format(result.error));
            }
        } catch (cause) {
            // 未知异常仍走异常通道：渲染错误文案与「重试」，不吞错伪装成空列表。
            setRows([]);
            setError(FormatError.format(cause));
        } finally {
            setLoading(false);
        }
    }, [load]);

    useEffect(() => {
        if (visible) {
            reload().catch(() => undefined);
        }
    }, [visible, reload]);

    // 每次打开都从空的搜索词开始。
    useEffect(() => {
        if (visible) {
            setQuery('');
        }
    }, [visible]);

    const isRowSelected = useCallback(
        (item: T, index: number) =>
            isSelected != null
                ? isSelected(item, index, selectedId)
                : keyExtractor(item) === selectedId,
        [isSelected, keyExtractor, selectedId],
    );

    // 加载中转圈；失败态给出错误与重试；就绪渲染列表
    let bodyNode: React.ReactNode;
    if (loading) {
        bodyNode = <ActivityIndicator style={styles.loader} />;
    } else if (error) {
        bodyNode = (
            <View style={styles.center}>
                <Text style={styles.error}>{error}</Text>
                <Pressable onPress={() => reload().catch(() => undefined)}>
                    <Text style={styles.retryText}>{coreT({key: "ui.common.retry"})}</Text>
                </Pressable>
            </View>
        );
    } else {
        const q = query.trim().toLowerCase();
        const shown = q === '' ? rows : rows.filter(item => (filterRow ? filterRow(item, q) : keyExtractor(item).toLowerCase().includes(q)));
        bodyNode = (
            <FlatList
                data={shown}
                keyExtractor={keyExtractor}
                style={styles.list}
                ListEmptyComponent={
                    <Text style={styles.empty}>
                        {emptyText}
                    </Text>
                }
                renderItem={({item, index}) => {
                    const selected = isRowSelected(item, index);
                    const rowProps = getRowProps?.(item);
                    return (
                        <Pressable
                            style={({pressed}) => [styles.row, selected && styles.rowSelected, {opacity: pressed ? 0.85 : rowProps?.opacity ?? 1}]}
                            onPress={() => onPick(item)}
                            testID={rowProps?.testID}
                            accessibilityLabel={rowProps?.accessibilityLabel}
                        >
                            {renderRow(item, selected)}
                        </Pressable>
                    );
                }}
            />
        );
    }

    return (
        <ModalShell
            visible={visible}
            onClose={onClose}
            variant="bottom"
            animationType="slide"
            panelStyle={[styles.sheet, sheetStyle]}
            keyboardAvoid={searchable ? {kind: 'translate', fraction: 1} : {kind: 'none'}}
        >
            <Text style={styles.title}>{title}</Text>
            {subtitle != null ? (
                <Text style={styles.subtitle}>
                    {subtitle}
                </Text>
            ) : null}
            {searchable ? (
                <View style={styles.search}>
                    <IconTile bare line="search" />
                    <TextInput
                        value={query}
                        onChangeText={setQuery}
                        placeholder={searchPlaceholder}
                        placeholderTextColor={theme.textTertiary}
                        style={styles.searchInput}
                        returnKeyType="search"
                        accessibilityLabel={searchPlaceholder}
                        testID="picker-search"
                    />
                </View>
            ) : null}
            {bodyNode}
            {showCancel ? (
                <Pressable onPress={onClose} style={styles.cancelBtn}>
                    <Text style={cancelColor != null ? [styles.cancelText, {color: cancelColor}] : styles.cancelText}>{coreT({key: "ui.common.cancel"})}</Text>
                </Pressable>
            ) : null}
        </ModalShell>
    );
}
