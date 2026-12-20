/**
 * 网站站点详情页：分组卡片「站点信息 / 请求模板 / 鉴权 / 从 curl 导入 / 出厂恢复」+
 * create 模式（无 route 参数）。
 *
 * - 站点信息：编号（英文字母、数字和下划线，编辑时可改——换编号走 `renameById` 并迁移密钥）/
 *   显示名 / 说明 / 启用开关；
 * - 请求模板：方法 GET|POST / 地址 / 请求头 JSON 对象 / 默认请求体（仅 POST）/ 参数说明；
 * - 鉴权：方式（none / apiKey / oauth）。apiKey 的密钥写入密钥表（ref `website/{id}/apiKey`），
 *   不回显明文；OAuth 显示授权状态与发起授权（`websiteService.startOAuthInBrowser` → 系统浏览器，
 *   回调由 deep link 监听接住）；
 * - 从 curl 导入：解析命令回填方法、地址、请求头、请求体与识别到的密钥；
 * - 出厂编号显示「恢复出厂内容」；编辑态顶栏给「删除」。
 *
 * 编辑态行组件用 commit 模式（改了就存），每行确认即构建整份站点落库；换编号走
 * `renameById` 并回列表。create 模式保留底部「创建站点」一次性提交，支持从出厂模板填入。
 */
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Result} from '@novel-master/core/common';
import {WEBSITE_ID_PATTERN, WEBSITE_PRESET_SITES, WebsiteSite, type WebsiteAuthType, type WebsiteConfig, type WebsiteRequest, type WebsiteSiteDto} from '@novel-master/core/model/website';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {IconButton} from '@/ui/button/IconButton';
import {WebsiteDeleteConfirmDialog} from '@/components/website/WebsiteDeleteConfirmDialog';
import {PreferenceDangerRow} from '@/ui/preference-row/PreferenceDangerRow';
import {DraftFields} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {Container} from '@/lib/container';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {FormatError} from '@/lib/errors/format-error';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {AppLog} from '@/lib/utils/app-log';
import {websiteSiteDetailStyles as styles} from '@/styles/screens/website/WebsiteSiteDetailScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'WebsiteSiteDetail'>;

/** 表单草稿：请求头与请求体以文本承载，提交时再解析成请求模板。 */
interface WebsiteSiteDraft {
    id: string;
    displayName: string;
    description: string;
    enabled: boolean;
    authType: WebsiteAuthType;
    /** API Key 放哪个请求头；空 = 缺省 Authorization: Bearer。 */
    apiKeyHeader: string;
    method: 'GET' | 'POST';
    url: string;
    headersText: string;
    defaultBody: string;
    paramHint: string;
}

/** 表单值归一后的站点字段（保存口共享；新建 / 改名从这里造 WebsiteSite，原地改交 WebsiteChanges）。 */
interface WebsiteSiteInput {
    readonly id: string;
    readonly displayName: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly authType: WebsiteAuthType;
    readonly apiKeyHeader: string;
    readonly request: WebsiteRequest;
}

/** 在途写操作（互斥：同刻只允许一个；undefined = 空闲）。 */
type WriteOp = 'clear_key' | 'restore';

const DEFAULT_HEADERS: Readonly<Record<string, string>> = {'Content-Type': 'application/json', Accept: 'application/json'};
const EMPTY_DRAFT: WebsiteSiteDraft = {
    id: '',
    displayName: '',
    description: '',
    enabled: true,
    authType: 'none',
    apiKeyHeader: '',
    method: 'POST',
    url: '',
    headersText: JSON.stringify(DEFAULT_HEADERS, null, 2),
    defaultBody: '',
    paramHint: '',
};

const METHOD_OPTIONS: ReadonlyArray<{value: 'GET' | 'POST'; label: string}> = [
    {value: 'GET', label: 'GET'},
    {value: 'POST', label: 'POST'},
];

const PRESET_OPTIONS: ReadonlyArray<PreferencePickerItem<string>> = WEBSITE_PRESET_SITES.map(preset => ({value: preset.id, label: preset.displayName}));
const log = AppLog.create('website.siteDetail');

interface DeleteHooks {
    readonly setDeleteConfirmOpen: (open: boolean) => void;
    readonly setDeleting: (deleting: boolean) => void;
    readonly showToast: ToastContextValue['showToast'];
}

function draftFromSite(site: WebsiteSiteDto): WebsiteSiteDraft {
    return {
        id: site.id,
        displayName: site.displayName,
        description: site.description,
        enabled: site.enabled,
        authType: site.authType,
        apiKeyHeader: site.config.apiKeyHeader ?? '',
        method: site.request.method,
        url: site.request.url,
        headersText: JSON.stringify(site.request.headers, null, 2),
        defaultBody: site.request.defaultBody ?? '',
        paramHint: site.request.paramHint,
    };
}

/** 表单输入 → 站点行（新建 / 换编号用）：携带 API Key 请求头配置，时间取当前。 */
function siteFromInput(input: WebsiteSiteInput): WebsiteSite {
    const now = Date.now();
    const config: WebsiteConfig = input.apiKeyHeader.length > 0 ? {apiKeyHeader: input.apiKeyHeader} : {};
    return new WebsiteSite(input.id, input.displayName, input.description, input.enabled, input.authType, config, input.request, now, now);
}

/** 发起 OAuth 授权：失败 toast 原因，成功 toast 已发起。 */
async function startOauthAuthorize(siteId: string, showToast: ToastContextValue['showToast']): Promise<void> {
    const started = await Container.get('websiteService').startOAuthInBrowser(siteId);
    if (!started.ok) {
        showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.oauth_start_failed.mobile'}), started.error), {kind: 'error'});
        return;
    }
    showToast(settingsTranslator({key: 'settings.website.toast.oauth_started'}));
}

/** 确认后删除站点：成功 toast 并回列表，失败 toast 原因，finally 复位 deleting。 */
async function removeWebsiteSiteConfirmed(siteId: string, navigation: Nav, hooks: DeleteHooks): Promise<void> {
    try {
        const removed = await Container.get('websiteService').deleteByParams({id: siteId});
        if (!removed.ok) {
            hooks.showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.delete_failed.mobile'}), removed.error), {kind: 'error'});
            return;
        }
        hooks.showToast(settingsTranslator({key: 'settings.website.toast.deleted'}), {kind: 'success'});
        hooks.setDeleteConfirmOpen(false);
        navigation.goBack();
    } catch (cause) {
        hooks.showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.delete_failed.mobile'}), cause), {kind: 'error'});
    } finally {
        hooks.setDeleting(false);
    }
}

export function WebsiteSiteDetailScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const websiteService = Container.get('websiteService');
    const navigation = useNavigation<Nav>();
    const route = useRoute<DetailRoute>();
    const setStackOverride = useStackOverrideSetter();

    /** undefined = create 模式（新建站点）。 */
    const siteId = route.params?.siteId;

    const [draft, setDraft] = useState<WebsiteSiteDraft>(EMPTY_DRAFT);
    const [loading, setLoading] = useState(true);
    /** 在途写操作（清除密钥 / 恢复出厂互斥；undefined = 空闲）。 */
    const [writeOp, setWriteOp] = useState<WriteOp | undefined>();
    /** API Key 草稿（留空 = 不改已存密钥；提交后清空）。 */
    const [apiKeyDraft, setApiKeyDraft] = useState('');
    /** 已存 API Key（只读状态位，不回显明文）。 */
    const [hasApiKey, setHasApiKey] = useState(false);
    /** OAuth 授权状态（oauth 键的 tokens 判定）。 */
    const [authorized, setAuthorized] = useState(false);
    /** 从 curl 导入是否识别到密钥（决定命令行下方提示）。 */
    const [importedKey, setImportedKey] = useState(false);
    /** curl 命令草稿（解析回填后清空）。 */
    const [curlText, setCurlText] = useState('');
    /** 出厂模板选择（create 模式）。 */
    const [presetId, setPresetId] = useState('');
    /** 删除确认弹窗是否打开；删除写库进行中。 */
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    const isCreate = siteId == null;
    const savedConfig = useRef<WebsiteSiteDto | null>(null);
    // 异步提交回调读当拍草稿的镜像：排队中的第二次提交必须看到第一次已并入的字段。
    const draftRef = useRef(draft);
    draftRef.current = draft;
    let title = settingsTranslator({key: 'settings.website.list.create'});
    if (!isCreate) {
        title = draft.displayName.trim() || draft.id || siteId;
    }

    const authOptions = useMemo<ReadonlyArray<PreferencePickerItem<WebsiteAuthType>>>(() => [
        {value: 'none', label: settingsTranslator({key: 'settings.website.detail.auth_none'}), icon: 'ban'},
        {value: 'apiKey', label: settingsTranslator({key: 'settings.website.detail.auth_api_key'}), icon: 'lock'},
        {value: 'oauth', label: settingsTranslator({key: 'settings.website.detail.auth_oauth'}), icon: 'shield'},
    ], []);

    // 顶栏：标题用显示名（回落编号）；编辑已保存的站点时右侧给「删除」（新建模式不给）。
    const syncHeader = useCallback(() => {
        setStackOverride({
            title,
            action: isCreate ? undefined : (
                <IconButton line="trash" tone="danger" accessibilityLabel={settingsTranslator({key: 'settings.website.detail.delete_title'})} testID="website-site-detail-delete" onPress={() => setDeleteConfirmOpen(true)} />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, title, isCreate]);
    useFocusEffect(syncHeader);

    /** 首屏加载：站点行回填表单，密钥 / 授权状态同步；silent 时不闪全屏 loading。 */
    const load = useCallback(
        async (options?: {silent?: boolean}) => {
            const silent = options?.silent === true;
            if (!silent) {
                setLoading(true);
            }
            try {
                let site: WebsiteSiteDto | null = null;
                if (siteId != null) {
                    const loaded = await websiteService.queryById(siteId);
                    if (loaded.ok) {
                        site = loaded.value;
                    } else {
                        // nm-throw: keep — 本项目约定：UI 回调解包边界，读失败转 throw 交调用方 catch / effect 收口
                        throw loaded.error;
                    }
                }
                savedConfig.current = site;
                if (site == null) {
                    setDraft(EMPTY_DRAFT);
                    setHasApiKey(false);
                    setAuthorized(false);
                } else {
                    setDraft(draftFromSite(site));
                    setHasApiKey(site.hasApiKey);
                    setAuthorized(site.authorized);
                }
                setApiKeyDraft('');
            } finally {
                setLoading(false);
            }
        },
        [websiteService, siteId],
    );

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    // route 参数防御：站点清单里没有该 id（深链 / 已删除）→ 提示后退回列表。
    useEffect(() => {
        if (siteId != null && !loading && savedConfig.current == null) {
            showToast(settingsTranslator({key: 'settings.website.toast.site_not_found.mobile', params: {name: siteId}}));
            navigation.goBack();
        }
    }, [loading, navigation, siteId, showToast]);

    /** 草稿 → 归一站点输入（编号 / 显示名 / 撞名 / 请求头 JSON / 请求模板校验）；失败沿 Result 交付。 */
    const buildSiteInput = async (source: WebsiteSiteDraft): Promise<Result<WebsiteSiteInput, Error>> => {
        const id = source.id.trim();
        const displayName = source.displayName.trim();
        let message = '';
        let headers: Record<string, string> = {};
        if (id === '') {
            message = settingsTranslator({key: 'settings.website.validation.id_required'});
        } else if (!WEBSITE_ID_PATTERN.test(id)) {
            message = settingsTranslator({key: 'settings.website.validation.id_invalid'});
        } else if (displayName === '') {
            message = settingsTranslator({key: 'settings.website.validation.name_required'});
        } else {
            try {
                const parsed: unknown = JSON.parse(source.headersText.trim() === '' ? '{}' : source.headersText);
                if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    message = settingsTranslator({key: 'settings.website.validation.headers_not_object'});
                } else {
                    const entries = Object.entries(parsed as Record<string, unknown>);
                    if (entries.some(([, value]) => typeof value !== 'string')) {
                        message = settingsTranslator({key: 'settings.website.validation.headers_values_string'});
                    } else {
                        for (const [headerName, value] of entries) {
                            headers[headerName] = value as string;
                        }
                    }
                }
            } catch {
                message = settingsTranslator({key: 'settings.website.validation.headers_invalid_json'});
            }
        }
        if (message.length === 0) {
            if (id !== siteId) {
                const existing = await websiteService.queryById(id);
                if (!existing.ok) {
                    message = FormatError.format(existing.error);
                } else if (existing.value != null) {
                    message = settingsTranslator({key: 'settings.website.validation.id_exists'});
                }
            }
            if (message.length === 0) {
                const requestDraft: WebsiteRequest = {
                    method: source.method,
                    url: source.url.trim(),
                    headers,
                    ...(source.method === 'POST' && source.defaultBody.trim() !== '' ? {defaultBody: source.defaultBody.trim()} : {}),
                    paramHint: source.paramHint,
                };
                const validated = websiteService.validateRequest(requestDraft);
                if (!validated.ok) {
                    message = FormatError.format(validated.error);
                } else {
                    return Result.ok({id, displayName, description: source.description.trim(), enabled: source.enabled, authType: source.authType, apiKeyHeader: source.apiKeyHeader.trim(), request: validated.value});
                }
            }
        }
        return Result.err(new Error(message));
    };

    /** 编辑态写库：构建校验 → 换编号走 renameById 并回列表，同编号走 updateByParams 并回写草稿。 */
    const saveDraft = async (merged: WebsiteSiteDraft): Promise<Result<void, Error>> => {
        if (siteId != null) {
            const built = await buildSiteInput(merged);
            if (!built.ok) {
                return Result.err(built.error);
            }
            const input = built.value;
            if (input.id !== siteId) {
                const renamed = await websiteService.renameById(siteId, siteFromInput(input));
                if (!renamed.ok) {
                    return Result.err(renamed.error);
                }
                setDraft(merged);
                showToast(settingsTranslator({key: 'settings.website.toast.saved'}), {kind: 'success'});
                navigation.goBack();
                return Result.ok(undefined);
            }
            const config: WebsiteConfig = input.apiKeyHeader.length > 0 ? {apiKeyHeader: input.apiKeyHeader} : {};
            const updated = await websiteService.updateByParams({id: input.id, displayName: input.displayName, description: input.description, enabled: input.enabled, authType: input.authType, config, request: input.request, updatedAtMs: Date.now()});
            if (!updated.ok) {
                return Result.err(updated.error);
            }
            setDraft(merged);
            return Result.ok(undefined);
        }
        return Result.err(new Error('create mode submits via the create button'));
    };

    /** 编辑态字段逐字段提交（行组件 commit 模式）：合并当拍草稿后写库。 */
    const commitField = <K extends keyof WebsiteSiteDraft>(key: K, next: WebsiteSiteDraft[K]): Promise<Result<void, Error>> => saveDraft({...draftRef.current, [key]: next});

    /** 编辑态 API Key 提交：非空即写密钥表；留空 = 不改。 */
    const commitApiKey = async (next: string): Promise<Result<void, Error>> => {
        const keyDraft = next.trim();
        if (siteId != null && keyDraft.length > 0) {
            const saved = await websiteService.setApiKey(siteId, keyDraft);
            if (!saved.ok) {
                return Result.err(saved.error);
            }
            setApiKeyDraft('');
            setHasApiKey(true);
            return Result.ok(undefined);
        }
        return Result.ok(undefined);
    };

    /** 清除站点 API Key：成功后置未设状态并 toast。 */
    const clearKey = async () => {
        if (siteId != null && writeOp == null) {
            setWriteOp('clear_key');
            try {
                const cleared = await websiteService.clearApiKey(siteId);
                if (!cleared.ok) {
                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.clear_failed.mobile'}), cleared.error), {kind: 'error'});
                    return;
                }
                setHasApiKey(false);
                showToast(settingsTranslator({key: 'settings.website.toast.key_cleared'}), {kind: 'success'});
            } catch (cause) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.clear_failed.mobile'}), cause), {kind: 'error'});
            } finally {
                setWriteOp(undefined);
            }
        }
    };

    /** 恢复出厂内容：按出厂定义覆盖站点字段后静默重读。 */
    const restorePreset = async () => {
        if (siteId != null && writeOp == null) {
            setWriteOp('restore');
            try {
                const restored = await websiteService.restorePreset(siteId);
                if (!restored.ok) {
                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.restore_failed.mobile'}), restored.error), {kind: 'error'});
                    return;
                }
                showToast(settingsTranslator({key: 'settings.website.toast.restore_done'}), {kind: 'success'});
                await load({silent: true});
            } catch (cause) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.restore_failed.mobile'}), cause), {kind: 'error'});
            } finally {
                setWriteOp(undefined);
            }
        }
    };

    /** 发起 OAuth 授权（已保存站点；编辑态）。 */
    const startAuthorization = () => {
        if (siteId != null && writeOp == null) {
            void startOauthAuthorize(siteId, showToast);
        }
    };

    /** 从出厂模板填入表单（create 模式）：编号、显示名与请求模板一并回填。 */
    const applyPreset = (nextPresetId: string) => {
        const preset = WEBSITE_PRESET_SITES.find(item => item.id === nextPresetId);
        if (preset != null) {
            setPresetId(nextPresetId);
            setDraft(current => ({
                ...current,
                id: preset.id,
                displayName: preset.displayName,
                description: preset.description,
                enabled: true,
                authType: preset.authType,
                apiKeyHeader: preset.config?.apiKeyHeader ?? '',
                method: preset.request.method,
                url: preset.request.url,
                headersText: JSON.stringify(preset.request.headers, null, 2),
                defaultBody: preset.request.defaultBody ?? '',
                paramHint: preset.request.paramHint,
            }));
        }
    };

    /** 解析 curl 命令并回填：create 只填草稿，编辑态顺带把方法 / 地址 / 请求头 / 请求体写库。 */
    const importCurl = async () => {
        const parsed = websiteService.parseCurlImport(curlText);
        if (!parsed.ok) {
            showToast(FormatError.format(parsed.error), {kind: 'error'});
            return;
        }
        const curlDraft = parsed.value;
        const keyDetected = curlDraft.apiKey != null;
        const nextDraft: WebsiteSiteDraft = {
            ...draftRef.current,
            authType: keyDetected ? 'apiKey' : draftRef.current.authType,
            method: curlDraft.method,
            url: curlDraft.url,
            headersText: JSON.stringify(curlDraft.headers, null, 2),
            ...(keyDetected ? {apiKeyHeader: curlDraft.apiKeyHeader ?? ''} : {}),
            defaultBody: curlDraft.method === 'GET' ? '' : curlDraft.defaultBody ?? '',
        };
        if (siteId == null) {
            setDraft(nextDraft);
            if (curlDraft.apiKey != null) {
                setApiKeyDraft(curlDraft.apiKey);
            }
            setImportedKey(keyDetected);
            setCurlText('');
            showToast(settingsTranslator({key: 'settings.website.toast.curl_imported'}), {kind: 'success'});
            return;
        }
        const saved = await saveDraft(nextDraft);
        if (!saved.ok) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.save_failed.mobile'}), saved.error), {kind: 'error'});
            return;
        }
        if (curlDraft.apiKey != null) {
            const keySaved = await websiteService.setApiKey(siteId, curlDraft.apiKey);
            if (!keySaved.ok) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.save_failed.mobile'}), keySaved.error), {kind: 'error'});
                return;
            }
            setHasApiKey(true);
        }
        setImportedKey(keyDetected);
        setCurlText('');
        showToast(settingsTranslator({key: 'settings.website.toast.curl_imported'}), {kind: 'success'});
    };

    /** create 模式「创建站点」：一次性提交整份草稿（含可选 API Key），成功回列表。 */
    const handleCreate = async () => {
        const built = await buildSiteInput(draft);
        if (!built.ok) {
            showToast(built.error.message, {kind: 'error'});
            return;
        }
        const input = built.value;
        try {
            const inserted = await websiteService.insert(siteFromInput(input));
            if (!inserted.ok) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.save_failed.mobile'}), inserted.error), {kind: 'error'});
                return;
            }
            const keyDraft = apiKeyDraft.trim();
            if (input.authType === 'apiKey' && keyDraft.length > 0) {
                const saved = await websiteService.setApiKey(input.id, keyDraft);
                if (!saved.ok) {
                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.save_failed.mobile'}), saved.error), {kind: 'error'});
                    return;
                }
            }
            showToast(settingsTranslator({key: 'settings.website.toast.created'}), {kind: 'success'});
            navigation.goBack();
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.save_failed.mobile'}), cause), {kind: 'error'});
        }
    };

    if (loading) {
        return (
            <View style={styles.centered}>
                <ActivityIndicator color={tokens.primary} />
            </View>
        );
    }

    // 已删除 / 脏参数退场中：不渲染表单（load 内已提示并 goBack）。
    if (siteId != null && savedConfig.current == null) {
        return <View style={styles.centered} />;
    }

    const patchDraft = (patch: Partial<WebsiteSiteDraft>) => setDraft(current => ({...current, ...patch}));
    const isApiKey = draft.authType === 'apiKey';
    const isOauth = draft.authType === 'oauth';
    const isPresetSite = siteId != null && WEBSITE_PRESET_SITES.some(preset => preset.id === siteId);
    const authOption = authOptions.find(option => option.value === draft.authType);

    return (
        <SettingsPage
            testID="website-site-detail"
            footer={isCreate ? (
                <SettingsFooter
                    testID="website-site-detail-save"
                    label={settingsTranslator({key: 'settings.website.detail.create_action.mobile'})}
                    onPress={() => {
                        handleCreate().catch((error: unknown) => {
                            log.warn(`网站站点创建意外中止: ${String(error)}`);
                        });
                    }}
                />
            ) : undefined}
        >
            {isCreate ? (
                <PreferenceGroup testID="website-site-preset">
                    <PreferencePickerRow
                        testID="website-site-preset-picker"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.detail.from_preset'})}
                        title={settingsTranslator({key: 'settings.website.detail.from_preset'})}
                        help={settingsTranslator({key: 'settings.website.detail.from_preset_hint'})}
                        items={PRESET_OPTIONS}
                        sheetTitle={settingsTranslator({key: 'settings.website.detail.from_preset_sheet'})}
                        emptyLabel={settingsTranslator({key: 'settings.website.detail.from_preset_sheet'})}
                        preference={{mode: 'draft', value: presetId, onChange: applyPreset}}
                    />
                </PreferenceGroup>
            ) : null}
            <PreferenceGroup testID="website-site-info">
                <PreferenceGroupHeader title={settingsTranslator({key: 'settings.website.detail.site_section'})} testID="website-site-info-header" />
                <PreferenceTextRow
                    testID="website-site-id"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.id_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.id_label'})}
                    help={settingsTranslator({key: 'settings.website.detail.id_hint'})}
                    placeholder={settingsTranslator({key: 'settings.website.detail.id_placeholder'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'id') : {mode: 'commit', value: draft.id, onCommit: next => commitField('id', next)}}
                />
                <PreferenceTextRow
                    testID="website-site-name"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.name_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.name_label'})}
                    placeholder={settingsTranslator({key: 'settings.website.detail.name_placeholder'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'displayName') : {mode: 'commit', value: draft.displayName, onCommit: next => commitField('displayName', next)}}
                />
                <PreferenceLongTextBoxRow
                    testID="website-site-description"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.description_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.description_label'})}
                    placeholder={settingsTranslator({key: 'settings.website.detail.description_placeholder'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'description') : {mode: 'commit', value: draft.description, onCommit: next => commitField('description', next)}}
                />
                <PreferenceSwitchRow
                    testID="website-site-enabled"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.enabled_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.enabled_label'})}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'enabled') : {mode: 'commit', value: draft.enabled, onCommit: next => commitField('enabled', next)}}
                />
            </PreferenceGroup>
            <PreferenceGroup testID="website-site-template">
                <PreferenceGroupHeader title={settingsTranslator({key: 'settings.website.detail.template_section'})} status={draft.method} testID="website-site-template-header" />
                <PreferenceSegmentRow
                    testID="website-site-method"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.method_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.method_label'})}
                    options={METHOD_OPTIONS}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'method') : {mode: 'commit', value: draft.method, onCommit: next => commitField('method', next)}}
                />
                <PreferenceTextRow
                    testID="website-site-url"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.url_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.url_label'})}
                    placeholder={settingsTranslator({key: 'settings.website.detail.url_placeholder'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    dialogOptions={{monospace: true, paste: true}}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'url') : {mode: 'commit', value: draft.url, onCommit: next => commitField('url', next)}}
                />
                <PreferenceLongTextBoxRow
                    testID="website-site-headers"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.headers_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.headers_label'})}
                    help={settingsTranslator({key: 'settings.website.detail.headers_hint'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'headersText') : {mode: 'commit', value: draft.headersText, onCommit: next => commitField('headersText', next)}}
                />
                {draft.method === 'POST' ? (
                    <PreferenceLongTextBoxRow
                        testID="website-site-body"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.detail.body_label'})}
                        title={settingsTranslator({key: 'settings.website.detail.body_label'})}
                        help={settingsTranslator({key: 'settings.website.detail.body_hint'})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        preference={isCreate ? DraftFields.of(draft, patchDraft, 'defaultBody') : {mode: 'commit', value: draft.defaultBody, onCommit: next => commitField('defaultBody', next)}}
                    />
                ) : null}
                <PreferenceLongTextBoxRow
                    testID="website-site-param-hint"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.param_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.param_label'})}
                    placeholder={settingsTranslator({key: 'settings.website.detail.param_placeholder'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'paramHint') : {mode: 'commit', value: draft.paramHint, onCommit: next => commitField('paramHint', next)}}
                />
            </PreferenceGroup>
            <PreferenceGroup testID="website-site-auth">
                <PreferenceGroupHeader title={settingsTranslator({key: 'settings.website.detail.auth_section'})} trailingIcon={authOption?.icon} testID="website-site-auth-header" />
                <PreferencePickerRow
                    testID="website-site-auth-type"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.detail.auth_label'})}
                    title={settingsTranslator({key: 'settings.website.detail.auth_label'})}
                    items={authOptions}
                    sheetTitle={settingsTranslator({key: 'settings.website.detail.auth_label'})}
                    preference={isCreate ? DraftFields.of(draft, patchDraft, 'authType') : {mode: 'commit', value: draft.authType, onCommit: next => commitField('authType', next)}}
                />
                {isApiKey ? (
                    <PreferenceTextRow
                        testID="website-site-api-key-header"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.detail.api_key_header_label'})}
                        title={settingsTranslator({key: 'settings.website.detail.api_key_header_label'})}
                        help={settingsTranslator({key: 'settings.website.detail.api_key_header_hint'})}
                        placeholder="Authorization"
                        autoCapitalize="none"
                        autoCorrect={false}
                        preference={isCreate ? DraftFields.of(draft, patchDraft, 'apiKeyHeader') : {mode: 'commit', value: draft.apiKeyHeader, onCommit: next => commitField('apiKeyHeader', next)}}
                    />
                ) : null}
                {isApiKey && !isCreate ? (
                    <PreferenceRow
                        testID="website-site-key-status"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.auth.key_status_label'})}
                        title={settingsTranslator({key: 'settings.website.auth.key_status_label'})}
                        value={settingsTranslator({key: hasApiKey ? 'settings.website.auth.key_set' : 'settings.website.auth.key_not_set'})}
                    />
                ) : null}
                {isApiKey ? (
                    <PreferenceTextRow
                        key={hasApiKey ? 'key-set' : 'key-empty'}
                        testID="website-site-api-key"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.auth.api_key_label'})}
                        title={settingsTranslator({key: 'settings.website.auth.api_key_label'})}
                        placeholder={hasApiKey ? settingsTranslator({key: 'settings.website.auth.key_placeholder.mobile'}) : undefined}
                        secure
                        autoCapitalize="none"
                        autoCorrect={false}
                        preference={isCreate ? {mode: 'draft', value: apiKeyDraft, onChange: setApiKeyDraft} : {mode: 'commit', value: apiKeyDraft, onCommit: commitApiKey}}
                    />
                ) : null}
                {isApiKey && !isCreate && hasApiKey ? (
                    <PreferenceDangerRow
                        testID="website-site-clear-key"
                        accessibilityLabel={settingsTranslator({key: writeOp === 'clear_key' ? 'settings.website.auth.clearing' : 'settings.website.auth.clear_key'})}
                        icon="key-off"
                        title={settingsTranslator({key: writeOp === 'clear_key' ? 'settings.website.auth.clearing' : 'settings.website.auth.clear_key'})}
                        disabled={writeOp != null}
                        onPress={() => {
                            void clearKey();
                        }}
                    />
                ) : null}
                {isOauth && isCreate ? (
                    <PreferenceRow testID="website-site-oauth-hint" accessibilityLabel={settingsTranslator({key: 'settings.website.detail.oauth_save_first.mobile'})} title={settingsTranslator({key: 'settings.website.detail.oauth_save_first.mobile'})} />
                ) : null}
                {isOauth && !isCreate ? (
                    <PreferenceRow
                        testID="website-site-oauth-status"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.detail.oauth_status_label'})}
                        title={settingsTranslator({key: 'settings.website.detail.oauth_status_label'})}
                        value={settingsTranslator({key: authorized ? 'settings.website.detail.authorized' : 'settings.website.detail.not_authorized'})}
                    />
                ) : null}
                {isOauth && !isCreate ? (
                    <PreferenceRow
                        testID="website-site-authorize"
                        accessibilityLabel={settingsTranslator({key: authorized ? 'settings.website.detail.reauthorize.mobile' : 'settings.website.detail.authorize'})}
                        icon="refresh"
                        title={settingsTranslator({key: authorized ? 'settings.website.detail.reauthorize.mobile' : 'settings.website.detail.authorize'})}
                        disabled={writeOp != null}
                        onPress={startAuthorization}
                    />
                ) : null}
            </PreferenceGroup>
            <PreferenceGroup testID="website-site-curl">
                <PreferenceGroupHeader title={settingsTranslator({key: 'settings.website.curl.section_title'})} testID="website-site-curl-header" />
                <PreferenceLongTextBoxRow
                    testID="website-site-curl-command"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.curl.command_label'})}
                    title={settingsTranslator({key: 'settings.website.curl.command_label'})}
                    help={settingsTranslator({key: importedKey ? 'settings.website.curl.key_detected' : 'settings.website.curl.section_desc.mobile'})}
                    autoCapitalize="none"
                    autoCorrect={false}
                    preference={{mode: 'draft', value: curlText, onChange: setCurlText}}
                />
                <PreferenceRow
                    testID="website-site-curl-parse"
                    accessibilityLabel={settingsTranslator({key: 'settings.website.curl.parse_action'})}
                    icon="import"
                    title={settingsTranslator({key: 'settings.website.curl.parse_action'})}
                    disabled={writeOp != null || curlText.trim().length === 0}
                    onPress={() => {
                        void importCurl();
                    }}
                />
            </PreferenceGroup>
            {isPresetSite ? (
                <PreferenceGroup testID="website-site-restore">
                    <PreferenceGroupHeader title={settingsTranslator({key: 'settings.website.detail.restore_preset'})} testID="website-site-restore-header" />
                    <PreferenceRow
                        testID="website-site-restore-preset"
                        accessibilityLabel={settingsTranslator({key: 'settings.website.detail.restore_preset'})}
                        icon="restore"
                        title={settingsTranslator({key: 'settings.website.detail.restore_preset'})}
                        disabled={writeOp != null}
                        onPress={() => {
                            void restorePreset();
                        }}
                    />
                </PreferenceGroup>
            ) : null}
            <WebsiteDeleteConfirmDialog
                items={deleteConfirmOpen && siteId != null ? [{id: siteId, name: draft.displayName.trim() || draft.id || siteId}] : []}
                deleting={deleting}
                onCancel={() => setDeleteConfirmOpen(false)}
                testIDPrefix="website-site-detail-delete-confirm"
                onConfirm={() => {
                    if (siteId != null && !deleting) {
                        setDeleting(true);
                        void removeWebsiteSiteConfirmed(siteId, navigation, {setDeleteConfirmOpen, setDeleting, showToast});
                    }
                }}
            />
        </SettingsPage>
    );
}
