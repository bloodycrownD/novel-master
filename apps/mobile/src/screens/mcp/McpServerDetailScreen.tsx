/**
 * MCP 服务器详情页（spec mcp-support Step 14）：分组卡片「连接 / 认证 / 工具」+
 * create 模式（无 route 参数）。
 *
 * - 连接：ID（`mcp__<ID>__<tool>` 的服务器段，只允许英文字母、数字和下划线，
 *   编辑时可改——换 ID 走 `renameById` 并迁移密钥）/ 描述（选填）/ 传输类型
 *   （HTTP | SSE，SSE 归一保留但连接管理器报 unsupported）/ 地址 / 超时时间
 *   （秒；提交时 ×1000 归一，下限 1000ms）；
 * - 认证：方式（选择行：无 / API Key / OAuth）。bearer 的密钥经密钥管理器
 *   写入（ref `mcp/{id}/bearer`），不回显明文；OAuth 显示授权状态与「重新授权」
 *   （`Container.get('mcpService').startOAuthInBrowser` → 系统浏览器，回调由 deep link 监听接住）；
 * - 工具：测试连接（显式连接：作废缓存与在途尝试后连接并等结果）+ server 状态行
 *   （不可用时直显 `failure.detail` 原文，可选中复制）+ 每个工具的启停开关
 *   （工具状态存 `server.tools`，没记录按启用处理；过滤发生在连接管理器缓存出口）。
 *
 * 界面说明文字按 Step 14 五条：一组只出现一次（工具组脚注），字段级 hint 只留
 * 单位与「已保存」事实。页面用 ui/preference-row 的行拼成；编辑态行组件
 * commit 模式（改了就存，不设「保存」按钮）：每行弹窗/点选确认即
 * 构建整份配置落库（`updateByParams`；换 ID 走 `renameById` 并迁移密钥，成功回列表），
 * 成功后对同 id 重连一次（保持旧「保存即连」口径）；校验失败 toast 原因、乐观值回滚。
 * create 模式保留底部「创建」一次性提交。超时时间是步进器（5 秒一档，上限
 * 3600 秒；连点经 usePreferenceCommit 排队，最后一次为准）。
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Text, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {MCP_DEFAULT_TIMEOUT_MS, MCP_MIN_TIMEOUT_MS, McpSecretRefs, McpServer, McpServerRules, type McpChanges, type McpServerStatus, type McpToolSnapshot} from '@novel-master/core/model/mcp';
import {Result} from '@novel-master/core/common';
import type {SettingsMessageKey} from '@novel-master/core/model/settings';
import {SettingsFooter} from '@/ui/preference-row/SettingsFooter';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {IconButton} from '@/ui/button/IconButton';
import {McpDeleteConfirmDialog} from '@/components/mcp/McpDeleteConfirmDialog';
import {McpStatusLabel} from '@/lib/logic/mcp/mcp-status-label';
import {PreferenceDangerRow} from '@/ui/preference-row/PreferenceDangerRow';
import {DraftFields} from '@/lib/logic/preference/preference-value';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceStepperRow} from '@/ui/preference-row/PreferenceStepperRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {Container} from '@/lib/container';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {AppLog} from '@/lib/utils/app-log';
import {mcpServerDetailStyles as styles, type McpStatusTone} from '@/styles/screens/mcp/McpServerDetailScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type DetailRoute = RouteProp<RootStackParamList, 'McpServerDetail'>;

/** 表单草稿：提交前解析/归一（超时秒 → 毫秒，传输类型 → transport 联合）。 */
interface McpServerDraft {
    /** 用户填的服务器 ID（`mcp__<ID>__<tool>` 的服务器段）；编辑时可改（换 ID 走 rename）。 */
    id: string;
    description: string;
    transport: 'http' | 'sse';
    url: string;
    /** 输入框原始文本（秒）；保存时解析，非法 / 缺失回缺省预算。 */
    timeoutSeconds: string;
    authType: 'none' | 'bearer' | 'oauth';
}

/** 表单值归一后的服务器字段（保存口共享；新建 / 改名从这里造 McpServer，原地改交 McpChanges）。 */
interface McpServerInput {
    readonly id: string;
    readonly description: string;
    readonly enabled: boolean;
    readonly transportType: 'http' | 'sse';
    readonly url: string;
    readonly authType: 'none' | 'bearer' | 'oauth';
    readonly secretRef: string | null;
    readonly timeoutMs: number;
}

/** 认证方式三态（与 McpAuthType 对齐，none/bearer/oauth）。 */
type AuthTypeOption = 'none' | 'bearer' | 'oauth';

const TRANSPORT_OPTIONS: ReadonlyArray<{value: 'http' | 'sse'; label: string}> = [
    {value: 'http', label: settingsTranslator({key: 'settings.mcp.detail.transport_http'})},
    {value: 'sse', label: 'SSE'},
];

/** 认证方式三档（选择行的选项，顺序与文案不变）。 */
const AUTH_OPTIONS: ReadonlyArray<PreferencePickerItem<AuthTypeOption>> = [
    {value: 'none', label: settingsTranslator({key: 'settings.mcp.detail.auth_none'}), icon: 'ban'},
    {value: 'bearer', label: settingsTranslator({key: 'settings.mcp.detail.auth_bearer.mobile'}), icon: 'lock'},
    {value: 'oauth', label: settingsTranslator({key: 'settings.mcp.detail.auth_oauth'}), icon: 'shield'},
];

/** 超时步进器：秒，下限取 core 的最小超时，上限与步长是界面口径。 */
const TIMEOUT_MIN_SECONDS = MCP_MIN_TIMEOUT_MS / 1000;
const TIMEOUT_MAX_SECONDS = 3600;
const TIMEOUT_STEP_SECONDS = 5;

const EMPTY_DRAFT: McpServerDraft = {id: '', description: '', transport: 'http', url: '', timeoutSeconds: '120', authType: 'none'};
const log = AppLog.create('mcp.serverDetail');

/** 在途写操作（互斥：同刻只允许一个；null = 空闲）。 */
type WriteOp = 'clear_key';

/** 详情页状态行：ready 带工具计数，connecting/pending/disabled 各有档位文案；不可用直显 core 事实提示。 */
function statusLineFor(status: McpServerStatus | null, toolsCount: number): {text: string; tone: McpStatusTone} | null {
    if (status == null) {
        return null;
    }
    if (status.state === 'ready') {
        return {text: `${settingsTranslator({key: 'settings.mcp.detail.status_ready'})} · ${settingsTranslator({key: 'settings.mcp.list.tool_count', params: {count: status.toolCount ?? toolsCount}})}`, tone: 'success' as McpStatusTone};
    }
    if (status.state === 'connecting') {
        return {text: settingsTranslator({key: 'settings.mcp.detail.status_connecting'}), tone: 'secondary' as McpStatusTone};
    }
    if (status.state === 'pending') {
        return {text: settingsTranslator({key: 'settings.mcp.detail.status_pending'}), tone: 'secondary' as McpStatusTone};
    }
    if (status.state === 'disabled') {
        return {text: settingsTranslator({key: 'settings.mcp.detail.status_disabled'}), tone: 'secondary' as McpStatusTone};
    }
    // 状态不可用：状态位置直显 core 事实提示（failure.detail），不自写文案。
    // 已断开有原因显示原因，否则显示「已断开」。
    if (status.state === 'disconnected') {
        return {text: status.failure?.detail ?? settingsTranslator({key: 'settings.mcp.detail.status_disconnected'}), tone: 'danger' as McpStatusTone};
    }
    return {text: status.failure?.detail ?? settingsTranslator({key: 'settings.mcp.detail.status_pending'}), tone: 'danger' as McpStatusTone};
}

/** 发起 OAuth 重授权：失败 toast 原因，成功 toast 已发起。 */
async function startOauthAuthorize(serverId: string, showToast: ToastContextValue['showToast']): Promise<void> {
    const started = await Container.get('mcpService').startOAuthInBrowser(serverId);
    if (!started.ok) {
        showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.oauth_start_failed.mobile'}), started.error), {kind: 'error'});
        return;
    }
    showToast(settingsTranslator({key: 'settings.mcp.toast.oauth_started'}));
}

/** 确认后删除 MCP 服务器：成功 toast 并回列表，失败 toast 原因，finally 复位 deleting。 */
async function removeMcpServerConfirmed(serverId: string, navigation: Nav, ui: {setDeleteConfirmOpen: (open: boolean) => void; setDeleting: (deleting: boolean) => void}, showToast: ToastContextValue['showToast']): Promise<void> {
    try {
        const removed = await Container.get('mcpService').deleteById(serverId);
        if (!removed.ok) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.delete_failed.mobile'}), removed.error), {kind: 'error'});
            return;
        }
        showToast(settingsTranslator({key: 'settings.mcp.toast.deleted'}), {kind: 'success'});
        ui.setDeleteConfirmOpen(false);
        navigation.goBack();
    } catch (cause) {
        showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.delete_failed.mobile'}), cause), {kind: 'error'});
    } finally {
        ui.setDeleting(false);
    }
}

export function McpServerDetailScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const mcpService = Container.get('mcpService');
    const navigation = useNavigation<Nav>();
    const route = useRoute<DetailRoute>();
    const setStackOverride = useStackOverrideSetter();

    /** undefined = create 模式（新建服务器）。 */
    const serverId = route.params?.serverId;

    const [draft, setDraft] = useState<McpServerDraft>(EMPTY_DRAFT);
    const [loading, setLoading] = useState(true);
    /** 在途写操作（保存 / 清除密钥互斥；null = 空闲）。 */
    const [writeOp, setWriteOp] = useState<WriteOp | null>(null);
    /** API Key 草稿（留空 = 不改已存密钥；回读后清空）。 */
    const [apiKeyDraft, setApiKeyDraft] = useState('');
    /** 已存 bearer 密钥（只读状态位，不回显明文）。 */
    const [hasBearerKey, setHasBearerKey] = useState(false);
    /** OAuth 授权状态（oauth 键的 tokens 判定）。 */
    const [oauthAuthorized, setOauthAuthorized] = useState(false);
    /** 该 server 的工具缓存（连接管理器只读缓存，无过期时间）。 */
    const [tools, setTools] = useState<readonly McpToolSnapshot[]>([]);
    /** 该 server 的禁用工具名清单（镜像读 + 本地乐观更新）。 */
    const [disabledTools, setDisabledTools] = useState<readonly string[]>([]);
    /** 该 server 的连接状态（测试连接 / 加载后刷新）。 */
    const [status, setStatus] = useState<McpServerStatus | null>(null);
    /** 测试连接进行中（互斥连点）。 */
    const [testing, setTesting] = useState(false);

    const isCreate = serverId == null;
    const savedConfig = useRef<McpServer | null>(null);
    // 异步提交回调读当拍草稿的镜像：排队中的第二次提交必须看到第一次已并入的字段。
    const draftRef = useRef(draft);
    draftRef.current = draft;
    let title = settingsTranslator({key: 'settings.mcp.detail.create_action'});
    if (savedConfig.current != null) {
        title = savedConfig.current.id;
    }

    // 顶栏：标题用服务器 ID；编辑已保存的服务器时右侧给「删除」（新建模式不给）。
    const syncHeader = useCallback(() => {
        setStackOverride({
            title,
            action: isCreate ? undefined : (
                <IconButton line="trash" tone="danger" accessibilityLabel={settingsTranslator({key: 'settings.mcp.list.menu.delete'})} testID="mcp-server-detail-delete" onPress={() => setDeleteConfirmOpen(true)} />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, title, isCreate]);
    useFocusEffect(syncHeader);

    /** 删除确认弹窗是否打开；删除写库进行中。 */
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);

    /** 从该 server 的工具缓存与状态面刷新工具卡数据（同步读，不置全屏 loading）；走不过滤的 serverTools，被关掉的工具留在卡上，开关才打得回来。 */
    const refreshTools = useCallback(() => {
        setTools(serverId === undefined ? [] : mcpService.serverTools(serverId));
        setStatus(mcpService.serverStatuses().find(candidate => candidate.serverId === serverId) ?? null);
    }, [mcpService, serverId]);

    /** 首屏加载：表单回填立即出（先 setLoading(false)），工具 / 授权状态渐次填充。 */
    const load = useCallback(
        async (options?: {silent?: boolean}) => {
            const silent = options?.silent === true;
            if (!silent) {
                setLoading(true);
            }
            try {
                const servers = mcpService.listServersSync().find(candidate => candidate.id === serverId);
                savedConfig.current = servers ?? null;
                if (servers == null) {
                    setDraft(EMPTY_DRAFT);
                    setDisabledTools([]);
                } else {
                    setDraft({
                        id: servers.id,
                        description: servers.description,
                        transport: servers.transportType,
                        url: servers.url,
                        timeoutSeconds: String(Math.round(servers.settings.timeoutMs / 1000)),
                        authType: servers.authType,
                    });
                    setDisabledTools(Object.entries(servers.tools).filter(([, tool]) => tool.status === 'disabled').map(([name]) => name));
                }
                setApiKeyDraft('');
            } finally {
                setLoading(false);
            }
            if (serverId == null) {
                return;
            }
            try {
                const [bearerKey, authorized] = await Promise.all([mcpService.hasBearerKey(serverId), mcpService.authorized(serverId)]);
                setHasBearerKey(bearerKey.ok ? bearerKey.value : false);
                setOauthAuthorized(authorized.ok ? authorized.value : false);
            } catch {
                setHasBearerKey(false);
                setOauthAuthorized(false);
            }
            // 工具卡读缓存与状态（同步读，不联网）：failed 无缓存所以工具为空、原因由状态行直显；disconnected 缓存保留，工具照常显示。
            refreshTools();
        },
        [mcpService, refreshTools, serverId],
    );

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    // route 参数防御：配置清单里没有该 id（深链 / 已删除）→ 提示后退回列表。
    useEffect(() => {
        if (serverId != null && !loading && savedConfig.current == null) {
            showToast(settingsTranslator({key: 'settings.mcp.toast.server_not_found.mobile', params: {id: serverId}}));
            navigation.goBack();
        }
    }, [loading, navigation, serverId, showToast]);

    // nm-style: keep-local — 写操作互斥模板：清除密钥共用 writeOp 互斥态、失败 toast 映射与失败后重读。
    const runWrite = async (op: WriteOp, go: () => Promise<Result<void, Error>>): Promise<boolean> => {
        if (writeOp != null) {
            return false;
        }
        setWriteOp(op);
        try {
            const result = await go();
            if (!result.ok) {
                const failKeys: Record<WriteOp, SettingsMessageKey> = {clear_key: 'settings.mcp.toast.clear_key_failed.mobile'};
                showToast(ToastMessage.toast(settingsTranslator({key: failKeys[op]}), result.error), {kind: 'error'});
                await load({silent: true});
                return false;
            }
            return true;
        } catch (cause) {
            const failKeys: Record<WriteOp, SettingsMessageKey> = {clear_key: 'settings.mcp.toast.clear_key_failed.mobile'};
            showToast(ToastMessage.toast(settingsTranslator({key: failKeys[op]}), cause), {kind: 'error'});
            await load({silent: true});
            return false;
        } finally {
            setWriteOp(null);
        }
    };

    /** 草稿 → 归一服务器输入（id 必填/合法/不撞名、url 必填、超时归一、auth 组装）。 */
    const buildServerInput = (source: McpServerDraft): {ok: true; input: McpServerInput} | {ok: false; message: string} => {
        const id = source.id.trim();
        const description = source.description.trim();
        const url = source.url.trim();
        if (id === '') {
            return {ok: false, message: settingsTranslator({key: 'settings.mcp.validation.id_required'})};
        }
        if (!McpServerRules.isValidId(id)) {
            return {ok: false, message: settingsTranslator({key: 'settings.mcp.validation.id_invalid'})};
        }
        // 换 ID / 新建撞已有 ID 拦在 UI（镜像同步读）；核心包的 insert / renameById 再兜底
        if (id !== serverId && mcpService.listServersSync().some(candidate => candidate.id === id)) {
            return {ok: false, message: settingsTranslator({key: 'settings.mcp.validation.id_exists'})};
        }
        if (url === '') {
            return {ok: false, message: settingsTranslator({key: 'settings.mcp.validation.url_required'})};
        }
        const timeoutSeconds = Number.parseInt(source.timeoutSeconds.trim(), 10);
        const parsed = Number.isFinite(timeoutSeconds) && timeoutSeconds > 0 ? timeoutSeconds * 1000 : undefined;
        const timeoutMs = parsed != null && Number.isFinite(parsed) && parsed > 0 ? Math.max(MCP_MIN_TIMEOUT_MS, Math.trunc(parsed)) : MCP_DEFAULT_TIMEOUT_MS;
        const authType = source.authType;
        const secretRef = authType === 'bearer' ? McpSecretRefs.bearer(id) : null;
        return {ok: true, input: {id, description, enabled: savedConfig.current?.enabled ?? true, transportType: source.transport, url, authType, secretRef, timeoutMs}};
    };

    /** 行写成功后的令牌步骤：bearer 填了令牌就写，非 bearer 清掉旧 bearer 引用；失败原样交还。 */
    const commitTokenStep = async (targetId: string, authType: AuthTypeOption, keyDraft: string): Promise<Result<void, Error>> => {
        const key = keyDraft.trim();
        if (authType === 'bearer' && key.length > 0) {
            const saved = await mcpService.setBearerKey(targetId, key);
            return saved.ok ? Result.ok(undefined) : Result.err(saved.error);
        }
        if (authType !== 'bearer') {
            const cleared = await mcpService.clearBearerKey(targetId);
            return cleared.ok ? Result.ok(undefined) : Result.err(cleared.error);
        }
        return Result.ok(undefined);
    };

    /** 连接某台服务器并回读页面；业务失败不走 reject，原因由状态行直显，编程错误留给调用方记日志。 */
    const connectQuietly = async (id: string): Promise<void> => {
        try {
            await mcpService.connect(id);
            await load({silent: true});
        } catch (error: unknown) {
            log.warn(`MCP 连接意外中止: ${id} ${String(error)}`);
        }
    };

    /**
     * 编辑态字段逐字段提交（行组件 commit 模式）：合并当拍草稿 → 构建校验 →
     * 同 id 走 updateByParams 并重连一次（保持旧「保存即连」口径）；换 ID 走 renameById
     * （密钥迁移在核心回滚链内）并回列表；行写成功后按用户填没填令牌调
     * setBearerKey / clearBearerKey。失败沿 Result 交 usePreferenceCommit toast 原因并回滚。
     * 行组件在确认时已弹「已保存」，这里不再叠通用 toast。
     */
    const commitField = async <K extends keyof McpServerDraft>(key: K, next: McpServerDraft[K]): Promise<Result<void, Error>> => {
        if (serverId == null) {
            return Result.err(new Error('create mode submits via the create button'));
        }
        const merged = {...draftRef.current, [key]: next};
        const built = buildServerInput(merged);
        if (!built.ok) {
            return Result.err(new Error(built.message));
        }
        const input = built.input;
        const renamed = input.id !== serverId;
        if (renamed) {
            // 换 ID 经 renameById 编排（密钥迁移在 core 回滚链内）。
            const renamedResult = await mcpService.renameById(serverId, new McpServer(input.id, input.description, input.enabled, input.transportType, input.url, input.authType, input.secretRef, {timeoutMs: input.timeoutMs}));
            if (!renamedResult.ok) {
                return Result.err(renamedResult.error);
            }
        } else {
            const changes: McpChanges = {id: input.id, description: input.description, enabled: input.enabled, transportType: input.transportType, url: input.url, authType: input.authType, secretRef: input.secretRef, settings: {timeoutMs: input.timeoutMs}, updatedAtMs: Date.now()};
            const updated = await mcpService.updateByParams(changes);
            if (!updated.ok) {
                return Result.err(updated.error);
            }
        }
        const tokenStep = await commitTokenStep(input.id, input.authType, apiKeyDraft);
        if (!tokenStep.ok) {
            await load({silent: true});
            return Result.err(tokenStep.error);
        }
        setDraft(merged);
        if (renamed) {
            showToast(settingsTranslator({key: 'settings.mcp.toast.saved'}), {kind: 'success'});
            navigation.goBack();
            return Result.ok(undefined);
        }
        await connectQuietly(input.id);
        return Result.ok(undefined);
    };

    /** 编辑态 bearer 密钥提交：非空即写密钥管理器（ref 按当前 id）并重连应用；留空 = 不改。 */
    const commitApiKey = async (next: string): Promise<Result<void, Error>> => {
        const keyDraft = next.trim();
        if (serverId == null || keyDraft.length === 0) {
            return Result.ok(undefined);
        }
        const saved = await mcpService.setBearerKey(serverId, keyDraft);
        if (!saved.ok) {
            return Result.err(saved.error);
        }
        setApiKeyDraft('');
        await connectQuietly(serverId);
        return Result.ok(undefined);
    };

    /** 新建模式「创建」：一次性提交整份草稿，撞名被拒时不留孤儿密钥；成功回列表。 */
    // nm-style: keep-local — create 分支（校验 + insert + 令牌收尾 + toast + 导航）逾 15 行，内联进 footer 的 onPress prop 会把生命周期塞进 prop
    const handleCreate = async () => {
        const built = buildServerInput(draft);
        if (!built.ok) {
            showToast(built.message, {kind: 'error'});
            return;
        }
        const input = built.input;
        const server = new McpServer(input.id, input.description, input.enabled, input.transportType, input.url, input.authType, input.secretRef, {timeoutMs: input.timeoutMs});
        try {
            const inserted = await mcpService.insert(server);
            if (!inserted.ok) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.save_failed.mobile'}), inserted.error), {kind: 'error'});
                return;
            }
            const tokenStep = await commitTokenStep(input.id, input.authType, apiKeyDraft);
            if (!tokenStep.ok) {
                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.save_failed.mobile'}), tokenStep.error), {kind: 'error'});
                return;
            }
            showToast(settingsTranslator({key: 'settings.mcp.toast.saved'}), {kind: 'success'});
            navigation.goBack();
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.mcp.toast.save_failed.mobile'}), cause), {kind: 'error'});
        }
    };


    if (loading) {
        return (
            <View style={styles.centered}>
                <ActivityIndicator color={tokens.primary} />
            </View>
        );
    }

    // 已删除/脏参数退场中：不渲染表单（load 内已提示并 goBack）。
    if (serverId != null && savedConfig.current == null) {
        return <View style={styles.centered} />;
    }

    const patchDraft = (patch: Partial<McpServerDraft>) => setDraft(current => ({...current, ...patch}));
    const isBearer = draft.authType === 'bearer';
    const isOauth = draft.authType === 'oauth';
    // 测试连接 / 工具卡只在编辑模式出现（create 模式配置未落库，连接管理器查不到）。
    const statusLine = statusLineFor(status, tools.length);


    return (
        <SettingsPage
            testID="mcp-server-detail"
            footer={isCreate ? (
                <SettingsFooter
                    testID="mcp-server-detail-save"
                    label={settingsTranslator({key: 'settings.mcp.detail.create_action'})}
                    onPress={() => {
                        handleCreate().catch((error: unknown) => {
                            log.warn(`MCP 创建意外中止: ${String(error)}`);
                        });
                    }}
                />
            ) : undefined}
        >
            <PreferenceGroup testID="mcp-server-connection">
                <PreferenceGroupHeader
                    title={settingsTranslator({key: 'settings.mcp.detail.connection_section'})}
                    status={isCreate || status == null ? undefined : settingsTranslator({key: McpStatusLabel.key(status)})}
                    statusTone={status?.state === 'ready' ? 'success' : 'tertiary'}
                    testID="mcp-server-connection-header"
                />
                <PreferenceTextRow testID="mcp-server-id" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.id_label'})} title={settingsTranslator({key: 'settings.mcp.detail.id_label'})} placeholder={settingsTranslator({key: 'settings.mcp.detail.id_placeholder'})} autoCapitalize="none" autoCorrect={false} preference={isCreate ? DraftFields.of(draft, patchDraft, 'id') : {mode: 'commit', value: draft.id, onCommit: next => commitField('id', next)}} />
                <PreferenceLongTextBoxRow testID="mcp-server-description" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.description_label'})} title={settingsTranslator({key: 'settings.mcp.detail.description_label'})} placeholder={settingsTranslator({key: 'settings.mcp.detail.description_placeholder'})} autoCapitalize="none" autoCorrect={false} preference={isCreate ? DraftFields.of(draft, patchDraft, 'description') : {mode: 'commit', value: draft.description, onCommit: next => commitField('description', next)}} />
                <PreferenceSegmentRow testID="mcp-server-transport" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.transport_label'})} title={settingsTranslator({key: 'settings.mcp.detail.transport_label'})} options={TRANSPORT_OPTIONS} preference={isCreate ? DraftFields.of(draft, patchDraft, 'transport') : {mode: 'commit', value: draft.transport, onCommit: next => commitField('transport', next)}} />
                <PreferenceTextRow testID="mcp-server-url" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.url_label'})} title={settingsTranslator({key: 'settings.mcp.detail.url_label'})} placeholder={settingsTranslator({key: 'settings.mcp.detail.url_placeholder'})} autoCapitalize="none" autoCorrect={false} preference={isCreate ? DraftFields.of(draft, patchDraft, 'url') : {mode: 'commit', value: draft.url, onCommit: next => commitField('url', next)}} dialogOptions={{monospace: true, paste: true}} />
                <PreferenceStepperRow testID="mcp-server-timeout" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.timeout_label'})} title={settingsTranslator({key: 'settings.mcp.detail.timeout_label'})} min={TIMEOUT_MIN_SECONDS} max={TIMEOUT_MAX_SECONDS} step={TIMEOUT_STEP_SECONDS} preference={isCreate ? {mode: 'draft', value: Number.parseInt(draft.timeoutSeconds, 10) || MCP_DEFAULT_TIMEOUT_MS / 1000, onChange: next => patchDraft({timeoutSeconds: String(next)})} : {mode: 'commit', value: Number.parseInt(draft.timeoutSeconds, 10) || MCP_DEFAULT_TIMEOUT_MS / 1000, onCommit: next => commitField('timeoutSeconds', String(next))}} />
            </PreferenceGroup>
            <PreferenceGroup testID="mcp-server-auth">
                <PreferenceGroupHeader title={settingsTranslator({key: 'settings.mcp.detail.auth_section'})} trailingIcon={AUTH_OPTIONS.find(option => option.value === draft.authType)?.icon} testID="mcp-server-auth-header" />
                <PreferencePickerRow testID="mcp-server-auth-type" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.auth_label'})} title={settingsTranslator({key: 'settings.mcp.detail.auth_label'})} items={AUTH_OPTIONS} sheetTitle={settingsTranslator({key: 'settings.mcp.detail.auth_label'})} preference={isCreate ? DraftFields.of(draft, patchDraft, 'authType') : {mode: 'commit', value: draft.authType, onCommit: next => commitField('authType', next)}} />
                {isBearer ? (
                    <>
                        <PreferenceTextRow testID="mcp-server-api-key" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.api_key_label'})} title={settingsTranslator({key: 'settings.mcp.detail.api_key_label'})} placeholder={hasBearerKey ? settingsTranslator({key: 'settings.mcp.detail.api_key_placeholder.mobile'}) : undefined} secure autoCapitalize="none" autoCorrect={false} preference={isCreate ? {mode: 'draft', value: apiKeyDraft, onChange: setApiKeyDraft} : {mode: 'commit', value: apiKeyDraft, onCommit: commitApiKey}} />
                        {!isCreate && hasBearerKey ? (
                            <PreferenceDangerRow
                                testID="mcp-server-clear-key"
                                accessibilityLabel={settingsTranslator({key: writeOp === 'clear_key' ? 'settings.mcp.detail.clearing_key' : 'settings.mcp.detail.clear_key.mobile'})}
                                icon="key-off"
                                title={settingsTranslator({key: writeOp === 'clear_key' ? 'settings.mcp.detail.clearing_key' : 'settings.mcp.detail.clear_key.mobile'})}
                                disabled={writeOp != null}
                                onPress={() => {
                                    void runWrite('clear_key', async () => {
                                        if (serverId == null) {
                                            return Result.ok(undefined);
                                        }
                                        const cleared = await mcpService.clearBearerKey(serverId);
                                        if (!cleared.ok) {
                                            return Result.err(cleared.error);
                                        }
                                        setHasBearerKey(false);
                                        showToast(settingsTranslator({key: 'settings.mcp.toast.key_cleared'}), {kind: 'success'});
                                        return Result.ok(undefined);
                                    });
                                }}
                            />
                        ) : null}
                    </>
                ) : null}
                {isOauth && !isCreate ? (
                    <>
                        <PreferenceRow testID="mcp-server-oauth-status" accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.oauth_status_label'})} title={settingsTranslator({key: 'settings.mcp.detail.oauth_status_label'})} value={settingsTranslator({key: oauthAuthorized ? 'settings.mcp.detail.authorized' : 'settings.mcp.detail.not_authorized'})} />
                        <PreferenceRow
                            testID="mcp-server-reauthorize"
                            accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.reauthorize.mobile'})}
                            icon="refresh"
                            title={settingsTranslator({key: 'settings.mcp.detail.reauthorize.mobile'})}
                            disabled={writeOp != null}
                            onPress={() => {
                                if (serverId == null) {
                                    return;
                                }
                                void startOauthAuthorize(serverId, showToast);
                            }}
                        />
                    </>
                ) : null}
            </PreferenceGroup>
            {!isCreate ? (
                <PreferenceGroup testID="mcp-server-tools">
                    <PreferenceGroupHeader title={settingsTranslator({key: 'settings.mcp.detail.tools_section'})} testID="mcp-server-tools-header" />
                    <PreferenceRow
                        testID="mcp-server-test-connection"
                        accessibilityLabel={settingsTranslator({key: 'settings.mcp.detail.test_connection'})}
                            icon="plug"
                        title={settingsTranslator({key: testing ? 'settings.mcp.detail.testing' : 'settings.mcp.detail.test_connection'})}
                        disabled={testing}
                        onPress={() => {
                            // 测试连接 = 连一次并显示结果（编辑态表单已逐字段落库，无需先保存；失败由状态行直显）。
                            if (serverId == null || testing) {
                                return;
                            }
                            setTesting(true);
                            void connectQuietly(serverId).then(() => refreshTools()).catch((error: unknown) => {
                                // 业务失败不走 reject（由状态行直显）；这里只会接到「服务器不在配置里」这类编程错误，留一条日志，不静默吞掉。
                                log.warn(`MCP 测试连接意外中止: ${serverId} ${String(error)}`);
                            }).finally(() => setTesting(false));
                        }}
                    />
                    {statusLine != null ? <Text selectable testID="mcp-server-status" style={styles.statusLine(statusLine.tone)}>{statusLine.text}</Text> : null}
                    {tools.map(tool => (
                        <PreferenceSwitchRow
                            key={`${tool.serverId}:${tool.toolName}`}
                            testID={`mcp-server-tool-${tool.toolName}`}
                            accessibilityLabel={tool.toolName}
                            icon="sliders"
                            title={tool.toolName}
                            help={tool.toolDescription}
                            preference={{mode: 'draft', value: !disabledTools.includes(tool.toolName), onChange: next => {
                                // 工具启停乐观更新：本地翻转 + 行写（连接管理器快照出口即时生效）+ 失败回滚；!isCreate 分支内 serverId 必有值。
                                const previous = disabledTools;
                                setDisabledTools(next ? previous.filter(name => name !== tool.toolName) : [...previous, tool.toolName]);
                                const rollback = () => {
                                    setDisabledTools(previous);
                                    showToast(settingsTranslator({key: 'settings.mcp.toast.toggle_failed.mobile'}), {kind: 'error'});
                                };
                                void mcpService.updateToolStatus(serverId!, tool.toolName, next ? 'enabled' : 'disabled').then(result => {
                                    if (!result.ok) {
                                        rollback();
                                    }
                                }, () => rollback());
                            }}}
                        />
                    ))}
                </PreferenceGroup>
            ) : null}
            {/* 删除确认：配置与密钥一并清除，成功后回列表；失败留在本页并提示。 */}
            <McpDeleteConfirmDialog
                ids={deleteConfirmOpen && serverId != null ? [serverId] : []}
                deleting={deleting}
                onCancel={() => setDeleteConfirmOpen(false)}
                testIDPrefix="mcp-server-detail-delete-confirm"
                onConfirm={() => {
                    if (serverId == null || deleting) {
                        return;
                    }
                    setDeleting(true);
                    void removeMcpServerConfirmed(serverId, navigation, {setDeleteConfirmOpen, setDeleting}, showToast);
                }}
            />
        </SettingsPage>
    );
}
