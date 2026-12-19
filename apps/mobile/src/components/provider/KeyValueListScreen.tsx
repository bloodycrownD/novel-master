/**
 * 键值列表页（服务商「请求头」「自定义参数」两个独立页面的共用本体）。
 *
 * 风格稿 provider-editors 屏 2-5：每条记录一张卡（ListCard 基座 + 双行 body），卡里
 * 「名称 · 当前值 · 箭头」「值 · 当前值 · 箭头」两行，点哪行弹居中小卡片、点确定才保存；
 * 行尾没有菜单，删除走长按多选（BatchMode，选中 = 主题色描边、未选中文字变灰箭头收起，
 * 不用勾选框）。「新建」直接加一张未命名的空卡（名称/值显示「未设置」），命名确认后才写盘。
 *
 * 两个页面只差：页面标题、底部说明文字、值的存取与判断规则（codec）与字段读写（readEntries /
 * toPatch）。存储结构与 core 完全一致：headers 是 Record<string, string>、bodyParams 是
 * Record<string, unknown>，每次保存整表替换（EditProviderPatch 同语义），core 类型不动。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import type {EditProviderPatch} from '@novel-master/core/service/provider';
import type {LlmProvider} from '@novel-master/core/model/provider';
import {Result} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {LineIcon} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {keyValueListScreenStyles} from '@/styles/components/provider/key-value-list-screen.styles';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';

/** 「值」的判断规则（由页面入参给）：弹窗原文 ↔ 记录值的双向规则与标红判定。 */
export type KeyValueCodec = {
    /** 弹窗确认的原文 → 存进记录的值（解析失败的按原字符串存，交给 invalid 标红）。 */
    parse: (raw: string) => unknown;
    /** 记录值 → 行上与弹窗里显示的文本。 */
    format: (value: unknown) => string;
    /** 该值是否标红（如 JSON 写坏的字符串），只影响这一行的颜色。 */
    invalid: (value: unknown) => boolean;
};

/** 请求头：值永远是文本，不判型、不标红。 */
export const HEADERS_TEXT_CODEC: KeyValueCodec = {parse: raw => raw, format: value => String(value), invalid: () => false};

const NUMBER_LIKE = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/** 自定义参数：数字 → number，true/false → boolean，{ 或 [ 开头按 JSON 解析（失败按原字符串存并标红），其余文本。 */
export const BODY_PARAMS_CODEC: KeyValueCodec = {
    parse: raw => {
        const trimmed = raw.trim();
        if (NUMBER_LIKE.test(trimmed)) return Number(trimmed);
        if (trimmed === 'true') return true;
        if (trimmed === 'false') return false;
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
                return JSON.parse(trimmed);
            } catch {
                return raw;
            }
        }
        return raw;
    },
    format: value => (typeof value === 'string' ? value : JSON.stringify(value)),
    invalid: value => {
        if (typeof value !== 'string') return false;
        const trimmed = value.trim();
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
        try {
            JSON.parse(trimmed);
            return false;
        } catch {
            return true;
        }
    },
};

export type KeyValueListScreenProps = {
    providerId: string;
    /** 顶栏标题（= 表单页「请求头 / 自定义参数」两行的落点页名）。 */
    title: string;
    /** 从服务商记录取本页字段（headers / bodyParams）。 */
    readEntries: (provider: LlmProvider) => Readonly<Record<string, unknown>>;
    /** 字段写回服务商：整表替换的 patch（与 core EditProviderPatch 同语义）。 */
    toPatch: (next: Record<string, unknown>) => Omit<EditProviderPatch, 'id'>;
    codec: KeyValueCodec;
    testIDPrefix: string;
};

type EntryEditing = {field: 'name' | 'value'; id: string | null};

/** 未命名的新卡（本地草稿，命名确认后才写进服务商记录；一次只允许一张）。 */
const DRAFT_ID = '@draft';

export function KeyValueListScreen({providerId, title, readEntries, toPatch, codec, testIDPrefix}: KeyValueListScreenProps) {
    const {showToast} = useToast();
    const [provider, setProvider] = useState<LlmProvider | undefined>();
    const [loadError, setLoadError] = useState<string | undefined>();
    const [draft, setDraft] = useState<string | undefined>();
    const [editing, setEditing] = useState<EntryEditing | undefined>();
    const batch = useBatchSelection();

    const dismissAllOverlays = useCallback(() => {
        setEditing(undefined);
    }, []);
    useDismissOverlaysOnBlur(dismissAllOverlays);

    const load = useCallback(async () => {
        setLoadError(undefined);
        try {
            const got = await Container.get('providerService').queryById(providerId);
            // nm-throw: keep — UI 加载回调：失败转 throw 交本地 catch 设错误态（React 回调，调用方改不动）
            if (!got.ok) throw got.error;
            setProvider(got.value);
        } catch (error) {
            setLoadError(ToastMessage.toast(coreT({key: 'ui.common.load_failed'}), error));
        }
    }, [providerId]);

    useEffect(() => {
        void load();
    }, [load]);

    const entries = provider ? Object.entries(readEntries(provider)) : [];

    /** 整表替换写回；成功更新本地记录，失败弹错误（保存通道：providers.edit）。 */
    const writeMap = useCallback(
        async (next: Record<string, unknown>): Promise<boolean> => {
            const edited = await Container.get('providerService').update({ ...toPatch(next), id: providerId });
            if (!edited.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), edited.error), {kind: 'error'});
                return false;
            }
            const saved = await Container.get('providerService').queryById(providerId);
            if (!saved.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), saved.error), {kind: 'error'});
                return false;
            }
            setProvider(saved.value);
            return true;
        },
        [providerId, toPatch, showToast],
    );

    const hasNamed = useCallback((name: string) => entries.some(([key]) => key === name), [entries]);

    /** 名称校验：同名拒绝（改名与新建共用；空名由弹窗默认拦截）。 */
    const validateName = useCallback((id: string | null) => (raw: string) => (raw !== id && hasNamed(raw) ? coreT({key: 'ui.provider.entry_name_duplicate'}) : undefined), [hasNamed]);

    /** 点「新建」：加一张未命名空卡（只在普通态、且没有未命名卡时）。 */
    const addDraft = useCallback(() => {
        if (!batch.active) {
            setDraft(prev => prev ?? '');
        }
    }, [batch.active]);

    /** 命名确认：草稿卡落盘（带草稿里已填的值），已命名卡的改名原位换键。 */
    const saveName = useCallback(
        async (id: string | null, name: string) => {
            if (!provider) {
                return;
            }
            if (id === null) {
                if (name === '') return;
                const next = {...readEntries(provider), [name]: codec.parse(draft ?? '')};
                if (await writeMap(next)) setDraft(undefined);
                return;
            }
            if (name === id) return;
            const next: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(readEntries(provider))) {
                next[key === id ? name : key] = value;
            }
            await writeMap(next);
        },
        [provider, draft, readEntries, codec, writeMap],
    );

    /** 值确认：弹窗原文按 codec 存（headers 原文、bodyParams 判型）；草稿卡只改本地草稿。 */
    const saveValue = useCallback(
        async (id: string | null, raw: string) => {
            if (id === null) {
                setDraft(raw);
                return;
            }
            if (!provider) return;
            const current = readEntries(provider);
            if (codec.format(current[id]) === raw) return;
            await writeMap({...current, [id]: codec.parse(raw)});
        },
        [provider, readEntries, codec, writeMap],
    );

    const confirmBatchDelete = useBatchDeleteConfirm<string>({
        title: coreT({key: 'ui.common.delete'}),
        message: ids => coreT({key: 'ui.provider.entries_delete_confirm', params: {count: ids.length}}),
        deleteOne: useCallback(
            async (name: string) => {
                const got = await Container.get('providerService').queryById(providerId);
                if (!got.ok) return Result.err(got.error);
                const next = {...readEntries(got.value)};
                delete next[name];
                const edited = await Container.get('providerService').update({ ...toPatch(next), id: providerId });
                if (!edited.ok) return Result.err(edited.error);
                const saved = await Container.get('providerService').queryById(providerId);
                if (!saved.ok) return Result.err(saved.error);
                setProvider(saved.value);
                return Result.ok(undefined);
            },
            [providerId, readEntries, toPatch],
        ),
        onDone: useCallback(
            async () => {
                showToast(coreT({key: 'ui.provider.entries_deleted_done', params: {count: String(batch.selectedIds.size)}}), {kind: 'success'});
                batch.exit();
            },
            [batch, showToast],
        ),
    });

    const batchMode = (
        <BatchMode
            selection={batch}
            header={{title, action: <IconButton line="plus-square" tone="primary" onPress={addDraft} accessibilityLabel={coreT({key: 'ui.common.add'})} testID={`${testIDPrefix}-add`} />}}
            allIds={entries.map(([name]) => name)}
            actions={[{key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmBatchDelete(Array.from(batch.selectedIds))}]}
            testIDPrefix={testIDPrefix}
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    const editingName = editing?.field === 'name' ? editing.id : undefined;
    const editingValue = editing?.field === 'value' ? editing.id : undefined;
    const editingInitial = (id: string | null, field: 'name' | 'value') => {
        if (field === 'name') return id ?? '';
        if (id === null) return draft ?? '';
        const found = entries.find(([key]) => key === id);
        return found ? codec.format(found[1]) : '';
    };

    let body: React.ReactNode;
    if (provider === undefined && loadError === undefined) {
        body = <ListStateView kind="loading" testID={`${testIDPrefix}-state`} />;
    } else if (loadError !== undefined) {
        body = <ListStateView kind="error" message={loadError} actionLabel={coreT({key: 'ui.common.retry'})} onAction={() => void load()} testID={`${testIDPrefix}-state`} />;
    } else if (entries.length === 0 && draft === undefined) {
        body = <ListStateView kind="empty" message={coreT({key: 'ui.common.empty_with_create'})} testID={`${testIDPrefix}-state`} />;
    } else {
        body = (
            <View testID={`${testIDPrefix}-list`}>
                {entries.map(([name, value]) => (
                    <EntryCard
                        key={name}
                        testID={`${testIDPrefix}-row-${name}`}
                        accessibilityLabel={name}
                        codec={codec}
                        name={name}
                        value={value}
                        batchActive={batch.active}
                        selected={batch.active && batch.isSelected(name)}
                        onCardPress={() => batch.toggle(name)}
                        onLongPress={() => batch.longPress(name)}
                        onEditName={() => setEditing({field: 'name', id: name})}
                        onEditValue={() => setEditing({field: 'value', id: name})}
                    />
                ))}
                {draft !== undefined ? (
                    <EntryCard
                        testID={`${testIDPrefix}-row-draft`}
                        accessibilityLabel={coreT({key: 'ui.provider.not_set'})}
                        codec={codec}
                        name={undefined}
                        value={draft}
                        batchActive={batch.active}
                        selected={false}
                        onCardPress={() => undefined}
                        onEditName={() => setEditing({field: 'name', id: null})}
                        onEditValue={() => setEditing({field: 'value', id: null})}
                    />
                ) : null}
            </View>
        );
    }

    return (
        <>
        <SettingsPage testID={testIDPrefix} bottomInset={batchInset}>
            {body}
        </SettingsPage>
        {batchMode}
        {editing != null ? (
            <>
            <TextInputDialog
                visible={editingName !== undefined}
                title={editingName ?? title}
                label={coreT({key: 'ui.common.name'})}
                autoCapitalize="none"
                autoCorrect={false}
                initialValue={editingInitial(editingName ?? null, 'name')}
                validate={validateName(editingName ?? null)}
                testID={`${testIDPrefix}-name-dialog`}
                onCancel={() => setEditing(undefined)}
                onSubmit={name => {
                    setEditing(undefined);
                    void saveName(editingName ?? null, name);
                }}
            />
            <TextInputDialog
                visible={editingValue !== undefined}
                title={editingValue === null || editingValue === undefined ? title : coreT({key: 'ui.provider.entry_value_title', params: {name: editingValue}})}
                label={coreT({key: 'ui.provider.entry_value_label'})}
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                monospace
                paste
                initialValue={editingInitial(editingValue ?? null, 'value')}
                testID={`${testIDPrefix}-value-dialog`}
                onCancel={() => setEditing(undefined)}
                onSubmit={raw => {
                    setEditing(undefined);
                    void saveValue(editingValue ?? null, raw);
                }}
            />
            </>
        ) : null}
        </>
    );
}

type EntryCardProps = {
    testID: string;
    accessibilityLabel: string;
    codec: KeyValueCodec;
    /** undefined = 未命名的草稿卡（名称/值显示「未设置」）。 */
    name: string | undefined;
    value: unknown;
    batchActive: boolean;
    selected: boolean;
    /** 卡片级点击只在多选态用（勾选/取消）；普通态点哪行改哪行，卡片本体不吃点。 */
    onCardPress: () => void;
    /** 长按进多选；草稿卡不传（未命名记录不可删）。 */
    onLongPress?: () => void;
    onEditName: () => void;
    onEditValue: () => void;
};

/** 一条记录一张卡：ListCard 基座 + 双行 body。多选态没有勾选框——选中描主题色边框，未选中文字变灰、箭头收起。 */
function EntryCard({testID, accessibilityLabel, codec, name, value, batchActive, selected, onCardPress, onLongPress, onEditName, onEditValue}: EntryCardProps) {
    const formatted = name === undefined ? String(value || '') : codec.format(value);
    const unset = formatted === '';
    const valueText = unset ? coreT({key: 'ui.provider.not_set'}) : formatted;
    const valueInvalid = name !== undefined && codec.invalid(value);

    return (
        <ListCard
            testID={testID}
            accessibilityLabel={accessibilityLabel}
            selected={selected}
            onPress={onCardPress}
            onLongPress={onLongPress}
            body={
                <View style={keyValueListScreenStyles.rows}>
                    <EntryRow
                        testID={`${testID}-name`}
                        label={coreT({key: 'ui.common.name'})}
                        valueText={name || coreT({key: 'ui.provider.not_set'})}
                        unset={name === undefined}
                        batchActive={batchActive}
                        selected={selected}
                        onLongPress={onLongPress}
                        onPress={onEditName}
                    />
                    <EntryRow
                        testID={`${testID}-value`}
                        label={coreT({key: 'ui.provider.entry_value_label'})}
                        valueText={valueText}
                        danger={name !== undefined ? valueInvalid : value !== '' && codec.invalid(codec.parse(String(value)))}
                        unset={unset}
                        batchActive={batchActive}
                        selected={selected}
                        onLongPress={onLongPress}
                        onPress={onEditValue}
                    />
                </View>
            }
        />
    );
}

type EntryRowProps = {
    testID: string;
    label: string;
    valueText: string;
    /** 值是「未设置」占位：灰字（多选态未选中也是灰字）。 */
    unset?: boolean;
    danger?: boolean;
    batchActive: boolean;
    selected: boolean;
    onLongPress?: () => void;
    onPress: () => void;
};

/** 卡里的一行「标签 · 当前值 · 箭头」；多选态降级成只读展示（不可点、箭头收起、未选中变灰）。 */
function EntryRow({testID, label, valueText, unset = false, danger = false, batchActive, selected, onLongPress, onPress}: EntryRowProps) {
    // LineIcon 的 color 是 prop 不是 style，unistyles 管不到；主题经 useTheme 进来。
    const {tokens} = useTheme();
    const dimmed = batchActive && !selected;
    let tone: 'normal' | 'danger' | 'muted' = 'normal';
    if (danger) {
        tone = 'danger';
    } else if (dimmed || unset) {
        tone = 'muted';
    }
    const content = (
        <>
            <Text style={keyValueListScreenStyles.rowLabel(dimmed)} accessible={false}>
                {label}
            </Text>
            <Text numberOfLines={1} style={keyValueListScreenStyles.rowValue(tone)} accessible={false}>
                {valueText}
            </Text>
            {batchActive ? null : <LineIcon name="chevron" size={18} color={tokens.textTertiary} />}
        </>
    );
    if (batchActive) {
        return (
            <View testID={testID} style={keyValueListScreenStyles.row}>
                {content}
            </View>
        );
    }
    return (
        <Pressable
            testID={testID}
            role="button"
            accessibilityLabel={`${label} ${valueText}`}
            onPress={onPress}
            onLongPress={onLongPress}
            style={({pressed}) => [keyValueListScreenStyles.row, pressed ? keyValueListScreenStyles.rowPressed : null]}
        >
            {content}
        </Pressable>
    );
}
