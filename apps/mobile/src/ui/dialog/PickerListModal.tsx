/**
 * 列表单选弹窗骨架（cr-fix-spec comp-rest/C-5）：底部 sheet + visible 触发
 * load 拉行数据 + loading / 错误重试 / 空态 + 行选择回抛。
 *
 * 错误态保留 b2/B-1 拍板的语义：load 失败渲染错误文案与「重试」，不吞错
 * 伪装成空列表。AgentPickerModal / ModelPickerModal / SkillPicker 只做数据适配。
 */
import React, {useCallback, useEffect, useState, type ReactNode} from 'react';
import {coreT} from '@/i18n/core';
import {
    ActivityIndicator,
    FlatList,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import type {Result} from '@novel-master/core/errors';
import {AppError} from '@novel-master/core/errors';
import {FormatError} from '@/lib/errors/format-error';
import {useTheme} from '@/ui/theme/ThemeContext';
import {IconTile} from '@/ui/icon-tile/IconTile';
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
    const {tokens} = useTheme();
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
                <Text style={[styles.error, {color: tokens.danger}]}>{error}</Text>
                <Pressable onPress={() => reload().catch(() => undefined)}>
                    <Text style={[styles.retryText, {color: tokens.primary}]}>{coreT({key: "ui.common.retry"})}</Text>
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
                    <Text style={[styles.empty, {color: tokens.textSecondary}]}>
                        {emptyText}
                    </Text>
                }
                renderItem={({item, index}) => {
                    const selected = isRowSelected(item, index);
                    const rowProps = getRowProps?.(item);
                    return (
                        <Pressable
                            style={({pressed}) => [
                                styles.row,
                                {borderBottomColor: tokens.border},
                                selected && {backgroundColor: tokens.background},
                                {opacity: pressed ? 0.85 : rowProps?.opacity ?? 1},
                            ]}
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
            <Text style={[styles.title, {color: tokens.text}]}>{title}</Text>
            {subtitle != null ? (
                <Text style={[styles.subtitle, {color: tokens.textSecondary}]}>
                    {subtitle}
                </Text>
            ) : null}
            {searchable ? (
                <View style={[styles.search, {backgroundColor: tokens.surfaceVariant}]}>
                    <IconTile bare icon="magnify" />
                    <TextInput
                        value={query}
                        onChangeText={setQuery}
                        placeholder={searchPlaceholder}
                        placeholderTextColor={tokens.textTertiary}
                        style={[styles.searchInput, {color: tokens.text}]}
                        returnKeyType="search"
                        accessibilityLabel={searchPlaceholder}
                        testID="picker-search"
                    />
                </View>
            ) : null}
            {bodyNode}
            {showCancel ? (
                <Pressable onPress={onClose} style={styles.cancelBtn}>
                    <Text style={{color: cancelColor ?? tokens.textSecondary}}>{coreT({key: "ui.common.cancel"})}</Text>
                </Pressable>
            ) : null}
        </ModalShell>
    );
}

const styles = StyleSheet.create({
    sheet: {
        maxHeight: '70%',
        borderTopLeftRadius: 12,
        borderTopRightRadius: 12,
        paddingTop: 16,
        paddingBottom: 24,
    },
    title: {
        fontSize: 18,
        fontWeight: '600',
        textAlign: 'center',
        marginBottom: 8,
    },
    subtitle: {
        fontSize: 13,
        textAlign: 'center',
        marginBottom: 8,
        paddingHorizontal: 16,
    },
    loader: {marginVertical: 24},
    center: {alignItems: 'center', gap: 12, padding: 24},
    error: {textAlign: 'center', lineHeight: 20},
    retryText: {fontWeight: '600'},
    empty: {textAlign: 'center', padding: 24},
    search: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: 40,
        marginVertical: 2,
        borderRadius: 20,
        paddingHorizontal: 14,
    },
    searchInput: {flex: 1, fontSize: 14, padding: 0, height: 40},
    list: {flexShrink: 1},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 8,
    },
    cancelBtn: {alignItems: 'center', paddingTop: 12},
});
