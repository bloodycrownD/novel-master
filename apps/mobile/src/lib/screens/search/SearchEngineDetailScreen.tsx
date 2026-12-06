/**
 * 搜索引擎详情页（两级结构第二级）：按引擎类别三分支 + create 模式。
 * （v3 口径：DDG 无详情页，列表页点击已拦，本屏不设内置只读分支。）
 *
 * - 预置引擎：API Key（模板需 `{{apiKey}}` 时）/ baseUrl（模板需 `{{baseUrl}}`
 *   时）+ 模板表单。名称与方法为内置元数据、只读；端点 / 参数说明可改；
 * - 自定义实例：凭据 + baseUrl + 模板表单 + 删除；
 * - create 模式（无 route 参数）：凭据 + 全量模板表单。
 *
 * 模板表单照「连接 / 认证 / 参数说明」三组偏好行拼成（草稿模式：值写回页面草稿，
 * 校验与落库都在保存时做；v2 透传口径：响应侧零映射配置，
 * 字段止于 paramHint；请求头不出现在表单里，保存时按「认证方式 + 请求头名称」
 * 重建认证头、出厂非认证头原样保留），保存前统一走 core 的
 * `SearchEngine.validateTemplate`。保存/清除/恢复默认的回读
 * 走静默分支（不闪全屏 loading）。已知 id 判定查 `readConfig()` 动态清单
 * （预置 ∪ DDG ∪ 自定义实例）。凭证安全口径同列表页：只显配置状态标签，
 * 不回显 key 明文。
 */
import {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import type {ReactNode} from 'react';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {SearchEngine, type SearchConfigPublic, type SearchEngineTemplate} from '@novel-master/core';
import type {SettingsMessageKey} from '@novel-master/core/settings';
import {IconButton} from '@/ui/button/IconButton';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {AppConfirm} from '@/lib/app-confirm';
import type {LineIconName} from '@/ui/icons/line-icons';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceDangerRow} from '@/ui/preference-row/PreferenceDangerRow';
import {DraftFields} from '@/ui/preference-row/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {useStackOverrideSetter} from '@/lib/hooks/common/HeaderContext';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {settingsTranslator} from '@/i18n/settings';
import {Services} from '@/lib/service/services';
import {PRESET_TEMPLATES, SearchEngineMeta} from './search-engine-meta';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'SearchEngineDetail'>;

/** 模板表单草稿：提交前再解析/校验（headers 由认证方式 + 出厂非认证头底座重建）。 */
interface TemplateDraft {
    name: string;
    method: 'GET' | 'POST';
    url: string;
    /** 非认证头底座（Content-Type / Accept 等出厂头），UI 不直接编辑。 */
    headers: Record<string, string>;
    /** 认证方式（保存时重建认证头，非认证头原样保留）。 */
    authStyle: AuthStyle;
    /** 自定义请求头名称（authStyle === 'header' 时生效）。 */
    authHeaderName: string;
    paramHint: string;
}

/** 认证方式：Bearer / 自定义请求头 / 无认证。 */
type AuthStyle = 'bearer' | 'header' | 'none';

type AuthStyleOption = {value: AuthStyle; label: string; icon: LineIconName};

// FIX-25：create 模式预填基线与 desktop EMPTY_FORM 对齐（POST + JSON 内容头），
// 首次保存只需补显示名与请求 URL。
const PREFILL_HEADERS: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
};

const EMPTY_DRAFT: TemplateDraft = {
    name: '',
    method: 'POST',
    url: '',
    headers: {...PREFILL_HEADERS},
    authStyle: 'bearer',
    authHeaderName: '',
    paramHint: '',
};

const METHOD_OPTIONS: ReadonlyArray<{value: 'GET' | 'POST'; label: string}> = [
    {value: 'GET', label: 'GET'},
    {value: 'POST', label: 'POST'},
];

/** 预置覆盖按差异提交时比较的模板字段（v3 起 UI 无请求体字段，defaultBody 不参与判定）。 */
const TEMPLATE_FIELDS: readonly (keyof SearchEngineTemplate)[] = ['name', 'method', 'url', 'headers', 'paramHint'];

/** 在途写操作（互斥：同刻只允许一个；null = 空闲）。 */
type WriteOp = 'save' | 'clear' | 'reset' | 'delete';

export function SearchEngineDetailScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<DetailRoute>();
    // 屏级 override：自动带 ownerRouteKey，转场期间不泄漏到相邻屏 header。
    const setStackOverride = useStackOverrideSetter();

    /** undefined = create 模式（新建自定义引擎），区别于「参数缺失」的非法路径。 */
    const engineId = route.params?.engineId;

    const [config, setConfig] = useState<SearchConfigPublic | null>(null);
    const [loading, setLoading] = useState(true);
    /** 在途写操作（保存/清除/恢复默认/删除互斥；null = 空闲）。 */
    const [writeOp, setWriteOp] = useState<WriteOp | null>(null);
    const [draft, setDraft] = useState<TemplateDraft>(EMPTY_DRAFT);
    /** key 草稿（留空 = 不改已存密钥；回读后清空）。 */
    const [apiKeyDraft, setApiKeyDraft] = useState('');
    /** baseUrl 草稿（非密钥字段直接回显编辑；空串保存即清除）。 */
    const [baseUrlDraft, setBaseUrlDraft] = useState('');

    const entry = config?.engines.find(item => item.id === engineId);
    const isCreate = engineId == null;
    const isCustom = entry?.isCustom === true;
    let title = settingsTranslator({key: 'settings.search.list.create_custom'});
    if (engineId != null) {
        // FIX-23：读模型 name 优先（拍板 5），静态表仅未加载 / 未知 id 兜底。
        title = SearchEngineMeta.engineTitle(engineId, entry?.name);
    }
    // prettier-ignore
    const draftNeedsBaseUrl = draft.url.includes('{{baseUrl}}') || Object.values(draft.headers).some(value => value.includes('{{baseUrl}}'));
    const draftNeedsKey = draft.authStyle !== 'none';

    // 认证方式三档的译文在渲染期求值（ui-copy/i18n-1）；引用稳住，选择弹层不会反复重拉。
    const authStyleOptions = useMemo<AuthStyleOption[]>(
        () => [
            {value: 'bearer', label: settingsTranslator({key: 'settings.search.auth.style.bearer.mobile'}), icon: 'lock'},
            {value: 'header', label: settingsTranslator({key: 'settings.search.auth.style.custom_header.mobile'}), icon: 'code'},
            {value: 'none', label: settingsTranslator({key: 'settings.search.auth.style.none.mobile'}), icon: 'ban'},
        ],
        [],
    );

    /**
   * FIX-24：首屏加载置 loading（全屏骨架），写操作回读走 `silent`（不闪屏、
   * 不抢焦点；失败只静默放弃回读——写操作自身已 toast 过失败原因），照列表屏
   * `reload({silent})` 先例。
   */
    const load = useCallback(
        async (options?: {silent?: boolean}) => {
            const silent = options?.silent === true;
            if (!silent) {
                setLoading(true);
            }
            try {
                const nextConfig = await Services.get().search.readConfig();
                // nm-throw: keep — UI 回调解包边界：读失败进 catch 的 toast 通道（四期门⑦沿 Result 到这里转码）
                if (!nextConfig.ok) throw nextConfig.error;
                setConfig(nextConfig.value);
                const {engines, customEngines} = nextConfig.value;
                const engine = engines.find(item => item.id === engineId);
                if (engineId != null && engine == null) {
                    return;
                }
                const custom = customEngines.find(def => def.id === engineId);
                let template: SearchEngineTemplate | undefined;
                if (engine?.isCustom === true) {
                    template = custom?.template;
                } else if (engine != null && engineId != null) {
                    template = PRESET_TEMPLATES[engineId];
                }
                if (template == null) {
                    setDraft(EMPTY_DRAFT);
                } else {
                    // 从出厂 headers 反推认证方式（含 {{apiKey}} 的键视为认证头，供表单回显）。
                    let authStyle: AuthStyle = 'none';
                    let authHeaderName = '';
                    const headerEntries = Object.entries(template.headers);
                    for (const [headerName, headerValue] of headerEntries) {
                        if (!headerValue.includes('{{apiKey}}')) {
                            continue;
                        }
                        if (headerName.toLowerCase() === 'authorization') {
                            authStyle = 'bearer';
                        } else {
                            authStyle = 'header';
                            authHeaderName = headerName;
                        }
                        break;
                    }
                    setDraft({
                        name: template.name,
                        method: template.method,
                        url: template.url,
                        headers: {...template.headers},
                        authStyle,
                        authHeaderName,
                        paramHint: template.paramHint,
                    });
                }
                setBaseUrlDraft(engine?.baseUrl ?? '');
                setApiKeyDraft('');
            } catch (cause) {
                if (!silent) {
                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.load_failed.mobile'}), cause), {kind: 'error'});
                }
            } finally {
                setLoading(false);
            }
        },
        [engineId, showToast],
    );

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    // route 参数防御：动态清单里没有该 id（深链 / 已删除实例）→ 提示后退回列表。
    // 与 load 分开：navigation 对象在测试 mock 里每次渲染换引用，放进 load 依赖会自激重载。
    useEffect(() => {
        if (engineId != null && config != null && entry == null) {
            showToast(settingsTranslator({key: 'settings.search.toast.engine_not_found.mobile', params: {name: engineId}}));
            navigation.goBack();
        }
    }, [config, engineId, entry, navigation, showToast]);

    // nm-style: keep-local — 保存分流 create/自定义/预置三分支，共享 writeOp 互斥态、
    // key/baseUrl 草稿与失败回读；内联进 footer 按钮会拆散互斥与回读状态机
    const handleSave = async () => {
        if (writeOp != null) {
            return;
        }
        // 草稿 → 校验通过的模板：先取出厂非认证头底座，再按「认证方式 + 请求头名称」
        // 重建认证头（旧认证头一律清掉），校验失败时 toast 并中止。
        const baseHeaders: Record<string, string> = {...draft.headers};
        for (const name of Object.keys(baseHeaders)) {
            if (baseHeaders[name]!.includes('{{apiKey}}')) {
                delete baseHeaders[name];
            }
        }
        const authName = draft.authHeaderName.trim();
        if (draft.authStyle === 'bearer') {
            baseHeaders['Authorization'] = 'Bearer {{apiKey}}';
        } else if (draft.authStyle === 'header' && authName.length > 0) {
            baseHeaders[authName] = '{{apiKey}}';
        }
        const validated = SearchEngine.validateTemplate({
            name: draft.name,
            method: draft.method,
            url: draft.url,
            headers: baseHeaders,
            paramHint: draft.paramHint,
        });
        if (!validated.ok) {
            const err = validated.error;
            const invalidKey = err.messageKey == null;
            const params = invalidKey ? {reason: err.message} : err.messageParams;
            // prettier-ignore
            const key = invalidKey ? 'error.tool.search_template_invalid' : err.messageKey;
            showToast(coreT({key, params}), {kind: 'error'});
            return;
        }
        const template = validated.value;
        const keyDraft = apiKeyDraft.trim();
        const baseUrl = baseUrlDraft.trim();
        setWriteOp('save');
        try {
            if (engineId == null) {
                // 本地实例 id：8 位 base36 随机串（core 校验 `custom:{8}` 形态并拒绝重复）。
                const rand = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
                const id = `custom:${rand}`;
                await Services.get().search.createCustomEngine({
                    def: {
                        id,
                        name: template.name,
                        template,
                        createdAt: new Date().toISOString(),
                    },
                    ...(keyDraft.length > 0 ? {apiKey: keyDraft} : {}),
                    ...(draftNeedsBaseUrl && baseUrl.length > 0 ? {baseUrl} : {}),
                });
                showToast(settingsTranslator({key: 'settings.search.toast.custom_engine_created.mobile'}), {kind: 'success'});
                navigation.goBack();
                return;
            }
            if (entry?.isCustom === true) {
                await Services.get().search.updateCustomEngine(engineId, {
                    template,
                    ...(keyDraft.length > 0 ? {apiKey: keyDraft} : {}),
                    ...(draftNeedsBaseUrl ? {baseUrl} : {}),
                });
            } else {
                if (draftNeedsKey && keyDraft.length === 0 && entry?.hasKey !== true) {
                    showToast(settingsTranslator({key: 'settings.search.validation.api_key_required'}), {kind: 'error'});
                    return;
                }
                // 预置覆盖按差异提交：只写入与出厂模板不同的字段，未改字段保留既有覆盖
                // （高级编辑显示出厂模板，见卡片提示；与 desktop 同一语义）。
                const preset = PRESET_TEMPLATES[engineId];
                const patch: Partial<SearchEngineTemplate> = {};
                if (preset != null) {
                    // headers 重建会改键序：按键值对排序后序列化比较（乱序不算差异）。
                    const presetEntries = Object.entries(preset.headers).sort();
                    const draftEntries = Object.entries(template.headers).sort();
                    const presetHeaders = JSON.stringify(presetEntries);
                    const draftHeaders = JSON.stringify(draftEntries);
                    const headersSame = presetHeaders === draftHeaders;
                    for (const field of TEMPLATE_FIELDS) {
                        const a = JSON.stringify(preset[field]);
                        const b = JSON.stringify(template[field]);
                        const same = field === 'headers' ? headersSame : a === b;
                        if (!same) {
                            Object.assign(patch, {[field]: template[field]});
                        }
                    }
                }
                // ui/P2-8 对齐 desktop：baseUrl 仅在草稿与已存值不同时提交（空串 =
                // 清除，同值不写）；零写操作（patch 空 + key 草稿空 + baseUrl 同值）→
                // toast「无改动」早退，不发任何写调用也不回读（desktop 同款判定）。
                const storedBaseUrl = entry?.baseUrl ?? '';
                const baseUrlChanged = draftNeedsBaseUrl && baseUrl !== storedBaseUrl;
                if (Object.keys(patch).length === 0 && keyDraft.length === 0 && !baseUrlChanged) {
                    showToast(settingsTranslator({key: 'settings.search.toast.no_changes'}));
                    return;
                }
                if (Object.keys(patch).length > 0) {
                    await Services.get().search.updatePresetOverride(engineId, patch);
                }
                if (keyDraft.length > 0) {
                    await Services.get().search.saveEngineKey(engineId, keyDraft);
                }
                if (baseUrlChanged) {
                    await Services.get().search.setEngineBaseUrl(engineId, baseUrl);
                }
            }
            showToast(settingsTranslator({key: 'settings.search.toast.config_saved.mobile'}), {kind: 'success'});
            await load({silent: true});
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.save_failed.mobile'}), cause), {kind: 'error'});
            // 回读让状态标签立即反映已生效部分（与列表页同一兜底口径）；静默回读
            // 不闪全屏 loading（FIX-24），失败时保存失败的 toast 已在，不再叠加。
            await load({silent: true});
        } finally {
            setWriteOp(null);
        }
    };

    /** 短写操作互斥模板：任一写操作在途即忽略；失败 toast 按操作映射，复位交 finally。 */
    const runWrite = async (op: WriteOp, go: (id: string) => Promise<void>) => {
        if (engineId == null || writeOp != null) {
            return;
        }
        setWriteOp(op);
        try {
            await go(engineId);
        } catch (cause) {
            // 失败前缀按操作查 key（调用期求值，ui-copy/i18n-1：不在模块 import 期冻结译文）。
            const failKeys: Record<WriteOp, SettingsMessageKey> = {
                save: 'settings.search.toast.save_failed.mobile',
                clear: 'settings.search.toast.clear_failed.mobile',
                reset: 'settings.search.toast.reset_failed.mobile',
                delete: 'settings.search.toast.delete_failed.mobile',
            };
            showToast(ToastMessage.toast(settingsTranslator({key: failKeys[op]}), cause), {kind: 'error'});
        } finally {
            setWriteOp(null);
        }
    };

    /** 删除自定义实例（顶栏「删除」）：确认后删模板 / 密钥 / 排序项，成功回列表；失败留在本页并提示。 */
    const removeCustomEngine = useCallback(async () => {
        if (engineId == null || !isCustom || writeOp != null) {
            return;
        }
        // FIX-23：读模型 name 优先（拍板 5）。
        const label = SearchEngineMeta.engineTitle(engineId, entry?.name);
        const picked = await AppConfirm.confirm({
            title: settingsTranslator({key: 'settings.search.detail.delete_title'}),
            message: settingsTranslator({key: 'settings.search.detail.delete_notice.mobile', params: {name: label}}),
            cancel: {label: settingsTranslator({key: 'settings.search.list.cancel.mobile'})},
            confirm: {label: settingsTranslator({key: 'settings.search.detail.delete_action.mobile'}), danger: true},
        });
        if (picked !== 'confirm') {
            return;
        }
        setWriteOp('delete');
        try {
            await Services.get().search.deleteCustomEngine(engineId);
            showToast(settingsTranslator({key: 'settings.search.toast.custom_engine_deleted.mobile'}), {kind: 'success'});
            navigation.goBack();
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.delete_failed.mobile'}), cause), {kind: 'error'});
        } finally {
            setWriteOp(null);
        }
    }, [engineId, isCustom, writeOp, entry?.name, navigation, showToast]);

    // 详情页标题用引擎名（自定义实例回落到配置读模型 name）；编辑自定义实例时右侧给「删除」
    // （预置引擎不能删、新建模式没有可删的对象，都不给）。
    const syncHeader = useCallback(() => {
        setStackOverride({
            title,
            action: isCustom ? <IconButton line="trash" tone="danger" accessibilityLabel={settingsTranslator({key: 'settings.search.detail.delete_action.mobile'})} testID="search-engine-detail-delete" onPress={() => void removeCustomEngine()} /> : undefined,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, title, isCustom, removeCustomEngine]);
    useFocusEffect(syncHeader);

    if (loading) {
        return (
            <View style={[styles.centered, {backgroundColor: tokens.background}]}>
                <ActivityIndicator color={tokens.primary} />
            </View>
        );
    }

    // 已删除/脏参数退场中：不渲染表单（load 内已提示并 goBack）。
    if (engineId != null && entry == null) {
        return <View style={[styles.centered, {backgroundColor: tokens.background}]} />;
    }

    // DDG 无详情页（列表页点击已拦，ui-copy/C-1 删不可达只读分支），直达表单。
    // 内置元数据只读；SearXNG 实例地址例外可编辑。
    const nameLocked = !isCreate && !isCustom;
    const urlLocked = nameLocked && engineId !== 'searxng';
    const patchDraft = (next: Partial<TemplateDraft>) => setDraft(current => ({...current, ...next}));
    const hasSavedKey = !isCreate && entry?.hasKey === true;
    const t = (key: SettingsMessageKey, params?: Record<string, string>) => settingsTranslator({key, params});
    // 模板表单（连接 / 认证 / 参数说明；内置引擎名称与方法只读）：组名是卡内第一行并带状态，
    // 与服务商配置、MCP 详情同一套。
    const templateCard = (
        <>
            <PreferenceGroup testID="search-engine-connection">
                <PreferenceGroupHeader title={t('settings.search.detail.connection_section.mobile')} status={draft.method} testID="search-engine-connection-header" />
                <PreferenceTextRow testID="search-engine-name" accessibilityLabel={t('settings.search.detail.name_label.mobile')} title={t('settings.search.detail.name_label.mobile')} placeholder={t('settings.search.detail.name_placeholder.mobile')} autoCapitalize="none" autoCorrect={false} disabled={nameLocked} preference={DraftFields.of(draft, patchDraft, 'name')} />
                <PreferenceSegmentRow testID="search-engine-method" accessibilityLabel={t('settings.search.detail.method_label.mobile')} title={t('settings.search.detail.method_label.mobile')} options={METHOD_OPTIONS} disabled={nameLocked} preference={DraftFields.of(draft, patchDraft, 'method')} />
                <PreferenceTextRow testID="search-engine-url" accessibilityLabel={t('settings.search.detail.url_label.mobile')} title={t('settings.search.detail.url_label.mobile')} placeholder="https://api.example.com/search" autoCapitalize="none" autoCorrect={false} disabled={urlLocked} preference={DraftFields.of(draft, patchDraft, 'url')} dialogOptions={{monospace: true, paste: true}} />
                {draftNeedsBaseUrl ? <PreferenceTextRow testID="search-engine-base-url" accessibilityLabel={t('settings.search.auth.base_url_label.mobile')} title={t('settings.search.auth.base_url_label.mobile')} placeholder="https://search.example.com" autoCapitalize="none" autoCorrect={false} preference={{mode: 'draft', value: baseUrlDraft, onChange: setBaseUrlDraft}} dialogOptions={{monospace: true, paste: true}} /> : null}
            </PreferenceGroup>
            <PreferenceGroup testID="search-engine-auth">
                <PreferenceGroupHeader title={t('settings.search.auth.section_title.mobile')} trailingIcon={authStyleOptions.find(option => option.value === draft.authStyle)?.icon} testID="search-engine-auth-header" />
                <PreferencePickerRow testID="search-engine-auth-style" accessibilityLabel={t('settings.search.auth.style_label.mobile')} title={t('settings.search.auth.style_label.mobile')} items={authStyleOptions} sheetTitle={t('settings.search.auth.style_picker.mobile')} disabled={nameLocked} preference={DraftFields.of(draft, patchDraft, 'authStyle')} />
                {draft.authStyle === 'header' ? <PreferenceTextRow testID="search-engine-auth-header-name" accessibilityLabel={t('settings.search.auth.header_name_label.mobile')} title={t('settings.search.auth.header_name_label.mobile')} placeholder="X-API-Key" autoCapitalize="none" autoCorrect={false} disabled={nameLocked} preference={DraftFields.of(draft, patchDraft, 'authHeaderName')} /> : null}
                {isCreate || isCustom || draftNeedsKey ? (
                    <PreferenceTextRow testID="search-engine-api-key" accessibilityLabel="API Key" title="API Key" placeholder={hasSavedKey ? t('settings.search.auth.key_placeholder.mobile') : undefined} secure autoCapitalize="none" autoCorrect={false} preference={{mode: 'draft', value: apiKeyDraft, onChange: setApiKeyDraft}} />
                ) : null}
                {hasSavedKey ? (
                    <PreferenceDangerRow
                        testID="search-engine-clear-key"
                        accessibilityLabel={t(writeOp === 'clear' ? 'settings.search.auth.clearing' : 'settings.search.auth.clear_key.mobile')}
                        icon="key-off"
                        title={t(writeOp === 'clear' ? 'settings.search.auth.clearing' : 'settings.search.auth.clear_key.mobile')}
                        disabled={writeOp != null}
                        onPress={() => {
                            void runWrite('clear', async id => {
                                await Services.get().search.clearEngineKey(id);
                                showToast(t('settings.search.toast.key_cleared.mobile', {name: title}), {kind: 'success'});
                                await load({silent: true});
                            });
                        }}
                    />
                ) : null}
            </PreferenceGroup>
            <PreferenceGroup testID="search-engine-params">
                <PreferenceGroupHeader title={t('settings.search.params.title.mobile')} testID="search-engine-params-header" />
                <PreferenceTextRow testID="search-engine-param-hint" accessibilityLabel={t('settings.search.params.title.mobile')} title={t('settings.search.params.title.mobile')} placeholder={t('settings.search.params.placeholder.mobile')} autoCapitalize="none" autoCorrect={false} disabled={nameLocked} preference={DraftFields.of(draft, patchDraft, 'paramHint')} dialogOptions={{multiline: true}} />
            </PreferenceGroup>
        </>
    );
    // 预置引擎有覆盖时，恢复默认模板一组排在模板表单前面。
    let bodyNode: ReactNode = templateCard;
    if (!isCreate && !isCustom && config?.presetOverrides[engineId] === true) {
        bodyNode = (
            <>
                <PreferenceGroup testID="search-engine-override">
                    <PreferenceGroupHeader title={t('settings.search.detail.override_section.mobile')} testID="search-engine-override-header" />
                    <PreferenceRow
                        testID="search-engine-reset"
                        accessibilityLabel={t('settings.search.detail.reset_action.mobile')}
                        icon="restore"
                        title={t('settings.search.detail.reset_action.mobile')}
                        disabled={writeOp != null}
                        onPress={() => {
                            void runWrite('reset', async id => {
                                await Services.get().search.resetPresetOverride(id);
                                showToast(t('settings.search.toast.reset_done.mobile'), {kind: 'success'});
                                await load({silent: true});
                            });
                        }}
                    />
                </PreferenceGroup>
                {templateCard}
            </>
        );
    }
    return (
        <SettingsPage
            testID="search-engine-detail"
            footer={<SettingsFooter testID="search-engine-detail-footer" label={t(isCreate ? 'settings.search.detail.create_action.mobile' : 'settings.search.detail.save_action.mobile')} loading={writeOp === 'save'} disabled={writeOp != null} onPress={() => { handleSave().catch(() => undefined); }} />}
        >
            {bodyNode}
        </SettingsPage>
    );
}

const styles = StyleSheet.create({
    centered: {flex: 1, alignItems: 'center', justifyContent: 'center'},
});
