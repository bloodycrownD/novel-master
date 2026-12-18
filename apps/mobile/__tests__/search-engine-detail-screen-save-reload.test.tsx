/**
 * SearchEngineDetailScreen 提交语义（web-search-curl T-U3/T-U4，动态清单版；
 * 2026-12-04 去「保存」按钮改「改了就存」后的形态）：
 * 详情页经服务注册表的 search 成员直接消费 core store 方法，本套件锁：
 *
 * - 标题 override 用配置读模型里的引擎名（FIX-23：读模型 name 优先）；
 * - 编辑态行组件 commit 模式：模板字段弹窗确认即落盘（自定义整体更新 / 预置按
 *   差异覆盖），key 行确认即 saveEngineKey、baseUrl 行确认即 setEngineBaseUrl，
 *   失败 toast 原因；同值确认被行组件相等早退拦下，不发写调用；
 * - create 模式保留底部「创建」一次性提交（key / baseUrl 按草稿拆分传参，FIX-25
 *   预填基线 + 差异提交语义）；
 * - 有覆盖预置的「恢复默认模板」与已配 key 的「清除密钥」写路径（含失败 toast
 *   前缀，ui-copy/G-1）；
 * - 自定义实例的删除行先弹确认，确认后发 deleteCustomEngine 并返回。
 *
 * （v3 口径：mobile 测试搜索按钮已退役——testEngine 不在本套件覆盖面；create
 * 模式 curl 导入亦已随本迭代删除，本套件不再覆盖该路径。旧「零改动/留空保存」
 * 的整份保存语义随保存按钮退役：同值确认的早退语义由行组件相等检查承担。）
 *
 * 页面迁到 ui/preference-row 后行组件不 mock：编辑态断言走行的弹窗提交入口
 * （点行弹输入框、确认即逐字段落库），create 模式断言走行的 preference.onChange
 * 草稿回写；create 保存走 SettingsFooter 的按钮 testID。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
import type {SearchConfigPublic} from '@novel-master/core/model/search';
import {coreT} from '@/lib/utils/i18n/core';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {UiHost} from './helpers/ui-test-utils';

const TOKENS = {background: '#fff', bgSecondary: '#eee', surface: '#f8f8f8', surfaceElevated: '#fff', surfaceVariant: '#eee', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ccc', borderLight: '#ddd', primary: '#007aff', primaryContainer: '#dcecff', danger: '#f00', success: '#0a0', alwaysWhite: '#fff', radiusFull: 999};
jest.mock('@/ui/theme/ThemeContext', () => ({useTheme: () => ({tokens: TOKENS})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context') as typeof import('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

const mockShowToast = jest.fn();
const mockGoBack = jest.fn();
const mockSetStackOverride = jest.fn();
/** 交给顶栏的配置序列（标题、动作位）；顶栏本体不在本树里，从这里取动作位。 */
const mockHeaderOverrides: {action?: React.ReactNode}[] = [];
const mockConfirm = jest.fn<(...args: unknown[]) => Promise<unknown>>();
// 删除确认走命令式入口：只记录请求，由各用例决定用户选了什么。
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockConfirm(...args)}}));
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

// 路由参数可变：默认 bocha（需 key 的预置引擎），create 用例置 undefined。
let mockRouteParams: {engineId?: string} | undefined = {engineId: 'bocha'};

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        // 依赖数组跟随回调身份：标题变化后重设 override，对齐 focus 语义。
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, [cb]);
        },
        useIsFocused: () => true,
        useRoute: () => ({params: mockRouteParams}),
        useNavigation: () => ({goBack: mockGoBack, push: jest.fn()}),
    };
});

jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => (override?: {action?: React.ReactNode}) => {
        mockSetStackOverride(override);
        mockHeaderOverrides.push(override ?? {});
    },
}));

// searchConfig store（core `SearchConfigStore` 形状）：readConfig 的 bocha
// hasKey 随 saveEngineKey 调用次数动态变化，模拟「key 已落库生效」状态；
// 预置/自定义写方法提具名 mock，供零改动保存「不发任何写调用」断言。
const mockReadConfig = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSaveEngineKey = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockClearEngineKey = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCreateCustomEngine = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSetEngineBaseUrl = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdateCustomEngine = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockUpdatePresetOverride = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockResetPresetOverride = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockDeleteCustomEngine = jest.fn<(...args: unknown[]) => Promise<unknown>>();

const mockSearchStore = {
    readConfig: (...args: unknown[]) => mockReadConfig(...args),
    saveEngineKey: (...args: unknown[]) => mockSaveEngineKey(...args),
    clearEngineKey: (...args: unknown[]) => mockClearEngineKey(...args),
    setEnabled: jest.fn(),
    setEngineOrder: jest.fn(),
    setEngineBaseUrl: (...args: unknown[]) => mockSetEngineBaseUrl(...args),
    // 模板校验走 core 真身（生产 DefaultSearchPartsService.validateTemplate 转调
    // SearchEngineValidator 零件；对象装配后出口单例退役，测试直调同一零件——校验规则不桩化复刻）。
    validateTemplate: (raw: unknown) => require('../../../packages/core/dist/internal/domain/component/tool/search/search-engine.validator.js').SearchEngineValidator.validateTemplate(raw),
    createCustomEngine: (...args: unknown[]) => mockCreateCustomEngine(...args),
    updateCustomEngine: (...args: unknown[]) => mockUpdateCustomEngine(...args),
    deleteCustomEngine: (...args: unknown[]) => mockDeleteCustomEngine(...args),
    updatePresetOverride: (...args: unknown[]) => mockUpdatePresetOverride(...args),
    resetPresetOverride: (...args: unknown[]) => mockResetPresetOverride(...args),
};

// 屏幕已切 registry 取件（Container.get('search')）：测试按槽给替身（spec §10.1），读未填槽即抛。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('search', mockSearchStore);

import {SearchEngineDetailScreen} from '@/screens/search/SearchEngineDetailScreen';
import {fakeServices} from '../test-utils/fake-services';

/** 动态读模型 fixture：bocha 的 hasKey 跟随 saveEngineKey 调用次数；patch 可覆写 presetOverrides 等顶层字段。 */
function makeConfig(patch: Partial<SearchConfigPublic> = {}): SearchConfigPublic {
    return {
        engines: [
            {
                id: 'bocha',
                name: '博查搜索',
                enabled: true,
                needsKey: true,
                hasKey: mockSaveEngineKey.mock.calls.length > 0,
                needsBaseUrl: false,
                isCustom: false,
                paramHint: '博查参数',
            },
        ],
        customEngines: [],
        presetOverrides: {},
        canRun: [],
        ...patch,
    };
}

/** 自定义实例 fixture（create 模式保存后的形态）。 */
function makeCustomConfig(): SearchConfigPublic {
    return makeConfig({
        engines: [{id: 'custom:abc12345', name: '我的搜索', enabled: true, needsKey: true, hasKey: true, needsBaseUrl: false, isCustom: true, paramHint: '自定义参数'}],
        customEngines: [{id: 'custom:abc12345', name: '我的搜索', createdAt: '2026-11-01T00:00:00.000Z', template: {name: '我的搜索', method: 'POST', url: 'https://api.example.com/search', headers: {Authorization: 'Bearer {{apiKey}}'}, defaultBody: '{"query":"{{query}}"}', paramHint: '自定义参数'}}],
    });
}

/** 递归收集渲染树里全部展示文本（避开 toJSON 的循环引用）。 */
function treeText(node: TestRenderer.ReactTestInstance | string | number): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    let out = '';
    for (const child of node.children) {
        out += treeText(child);
    }
    return out;
}

/** 最外层带该 testID 的节点（行组件实例，props 里有 preference / title / help / disabled / icon）。 */
function rowOf(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** 带该 testID 且挂了按压回调的最外层节点（可点行 / 底部按钮）。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

/** create 模式草稿行的输入等价物：行是 draft 模式，onChange 即写回草稿。 */
async function typeIntoRow(root: TestRenderer.ReactTestInstance, testID: string, text: string): Promise<void> {
    await act(async () => {
        rowOf(root, testID).props.preference.onChange(text);
    });
}

/** 编辑态 commit 行的输入等价物：点行弹输入框、确定即逐字段落库。 */
async function submitRowInput(root: TestRenderer.ReactTestInstance, testID: string, value: string): Promise<void> {
    await act(async () => {
        tappable(root, testID).props.onPress();
    });
    const dialog = root.findAll(n => n.props && n.props.testID === `${testID}-dialog` && typeof n.props.onSubmit === 'function');
    expect(dialog.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
        dialog[0]!.props.onSubmit(value);
        await flush();
    });
}

/** 参数说明行（长文本盒行；在「连接」卡片里，只读态由行不可点表达）。 */
function paramHintCard(root: TestRenderer.ReactTestInstance): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === 'search-engine-param-hint');
    expect(nodes.length).toBeGreaterThan(0);
    return nodes[0];
}

/** 参数说明的两个编辑入口（铅笔 / 只读文本区）里可点的节点数；只读时为 0。 */
const paramHintEditable = (root: TestRenderer.ReactTestInstance): number => root.findAll(n => n.props && typeof n.props.onPress === 'function' && (n.props.testID === 'search-engine-param-hint-edit' || n.props.testID === 'search-engine-param-hint-box')).length;


async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(
            <UiHost>
                <SearchEngineDetailScreen />
            </UiHost>,
        );
        // 首轮 load（readConfig → setConfig/setDraft）的 promise 链落定。
        for (let i = 0; i < 10; i++) {
            await Promise.resolve();
        }
    });
    return {renderer};
}

/** flush 整条 async 链（写操作 → toast/回读/导航的多级 await）。 */
async function flush() {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

/** 点保存并 flush 整条 async 链（含 catch 内回读的 load）。 */
async function tapSave(root: TestRenderer.ReactTestInstance) {
    await act(async () => {
        tappable(root, 'search-engine-detail-footer-primary').props.onPress();
        await flush();
    });
}

async function press(root: TestRenderer.ReactTestInstance, testID: string) {
    await act(async () => {
        tappable(root, testID).props.onPress();
        await flush();
    });
}

describe('SearchEngineDetailScreen 保存语义（web-search-curl 动态清单）', () => {
    beforeEach(() => {
        mockRouteParams = {engineId: 'bocha'};
        mockShowToast.mockReset();
        mockGoBack.mockReset();
        mockSetStackOverride.mockReset();
        mockHeaderOverrides.length = 0;
        mockConfirm.mockReset();
        mockSaveEngineKey.mockReset().mockResolvedValue(undefined);
        mockClearEngineKey.mockReset().mockResolvedValue(undefined);
        mockCreateCustomEngine.mockReset().mockResolvedValue(undefined);
        mockSetEngineBaseUrl.mockReset().mockResolvedValue(undefined);
        mockUpdateCustomEngine.mockReset().mockResolvedValue(undefined);
        mockUpdatePresetOverride.mockReset().mockResolvedValue(undefined);
        mockResetPresetOverride.mockReset().mockResolvedValue(undefined);
        mockDeleteCustomEngine.mockReset().mockResolvedValue(undefined);
        mockReadConfig.mockReset().mockImplementation(async () => ({
            ok: true,
            value: makeConfig(),
        }));
    });

    it('详情页标题 override 用配置读模型里的引擎名（FIX-23：name 优先）', async () => {
        await renderScreen();
        expect(mockSetStackOverride).toHaveBeenCalledWith({title: '博查搜索'});
    });

    it('参数说明（内置引擎）：并进「连接」卡片、不再单独成卡；只读全文展示在文本区（含末尾示例）、铅笔不可点，页面里没有内嵌输入框', async () => {
        const {renderer} = await renderScreen();
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-params')).toHaveLength(0);
        // 参数说明行是连接卡片的最后一个子行。
        const connectionCard = renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-connection-card')[0];
        expect(connectionCard.findAll(n => n.props && n.props.testID === 'search-engine-param-hint').length).toBeGreaterThan(0);
        // 全文展示：开头与末尾示例都在（塞一行截断的时代看不到尾部）。
        const hint = treeText(paramHintCard(renderer.root));
        expect(hint).toContain('博查（POST）');
        expect(hint).toContain('示例 {"query":"国产大模型","count":10');
        expect(paramHintEditable(renderer.root)).toBe(0);
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-param-hint-input').length).toBe(0);
    });

    it('参数说明（自定义实例）：铅笔或文本区可点进多行输入弹窗，确认即写回草稿', async () => {
        mockRouteParams = {engineId: 'custom:abc12345'};
        mockReadConfig.mockImplementation(async () => ({ok: true, value: makeCustomConfig()}));
        const {renderer} = await renderScreen();
        expect(paramHintEditable(renderer.root)).toBeGreaterThanOrEqual(1);
        // 点铅笔弹多行输入弹窗，回填当前值。
        const editButton = renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-param-hint-edit' && typeof n.props.onPress === 'function')[0];
        await act(async () => {
            editButton.props.onPress();
        });
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-param-hint-dialog').length).toBeGreaterThan(0);
        const dialogInput = renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-param-hint-dialog-input')[0];
        expect(dialogInput.props.value).toBe('自定义参数');
        await act(async () => {
            dialogInput.props.onChangeText('自定义参数说明\n第二行');
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === '确定')?.props.onPress?.();
            for (let i = 0; i < 4; i++) {
                await Promise.resolve();
            }
        });
        // 确认即写草稿：文本区立刻显示新值（保存时的统一校验不变，另在保存链路覆盖）。
        expect(treeText(paramHintCard(renderer.root))).toContain('自定义参数说明');
    });

    it('key 行提交失败：toast 设置失败原因，不回读（无状态变化）', async () => {
        mockSaveEngineKey.mockRejectedValueOnce(new Error('盘炸了'));
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;

        await submitRowInput(renderer.root, 'search-engine-api-key', 'sk-bocha-1');

        expect(mockSaveEngineKey).toHaveBeenCalledWith('bocha', 'sk-bocha-1');
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
        // 失败无状态变化：不回读（静默 reload 只随成功提交走）。
        expect(mockReadConfig.mock.calls.length).toBe(readsBefore);
    });

    it('key 行提交成功：saveEngineKey 落库、行 toast 已保存并静默回读', async () => {
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;
        await submitRowInput(renderer.root, 'search-engine-api-key', 'sk-bocha-1');

        expect(mockSaveEngineKey).toHaveBeenCalledTimes(1);
        // 行组件发起时弹「已保存」（字段名来自行标题）。
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('已保存'), {kind: 'success'});
        // 成功提交后的静默回读刷新状态标签（hasKey → 清除密钥行出现）。
        expect(mockReadConfig.mock.calls.length).toBeGreaterThan(readsBefore);
    });

    it('需 key 的预置引擎：key 行确认即落库（旧「留空保存」拦截随整份保存退役）', async () => {
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;
        await submitRowInput(renderer.root, 'search-engine-api-key', 'sk-bocha-1');

        expect(mockSaveEngineKey).toHaveBeenCalledWith('bocha', 'sk-bocha-1');
        expect(mockReadConfig.mock.calls.length).toBeGreaterThan(readsBefore);
    });

    it('同值确认不发写调用（行组件相等早退）：空 key 弹窗原样提交不触碰密钥库', async () => {
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;
        await submitRowInput(renderer.root, 'search-engine-api-key', '');

        expect(mockSaveEngineKey).not.toHaveBeenCalled();
        expect(mockUpdatePresetOverride).not.toHaveBeenCalled();
        expect(mockSaveEngineKey).not.toHaveBeenCalled();
        expect(mockSetEngineBaseUrl).not.toHaveBeenCalled();
        expect(mockUpdateCustomEngine).not.toHaveBeenCalled();
        expect(mockReadConfig.mock.calls.length).toBe(readsBefore);
    });

    it('searxng url 行同值确认：不发 updatePresetOverride（ui/P2-8 同值不写，改由行组件相等早退承担）', async () => {
        // searxng 出厂 URL 无宏、可直接编辑：原值确认 → 相等早退，零写调用零回读。
        mockRouteParams = {engineId: 'searxng'};
        mockReadConfig.mockImplementation(async () => ({
            ok: true,
            value: makeConfig({
                engines: [
                    {
                        id: 'searxng',
                        name: 'SearXNG',
                        enabled: true,
                        needsKey: false,
                        hasKey: false,
                        needsBaseUrl: false,
                        isCustom: false,
                        paramHint: '',
                    },
                ],
            }),
        }));
        const {renderer} = await renderScreen();
        const readsBefore = mockReadConfig.mock.calls.length;
        await submitRowInput(renderer.root, 'search-engine-url', 'https://searx.example.com/search?format=json');

        expect(mockSetEngineBaseUrl).not.toHaveBeenCalled();
        expect(mockUpdatePresetOverride).not.toHaveBeenCalled();
        expect(mockSaveEngineKey).not.toHaveBeenCalled();
        expect(mockReadConfig.mock.calls.length).toBe(readsBefore);
    });

    describe('预置写路径：恢复默认模板 / 清除密钥（ui-copy/G-1）', () => {
        it('有覆盖预置点恢复默认：发 resetPresetOverride、toast 完成并静默回读', async () => {
            mockReadConfig.mockImplementation(async () => ({
                ok: true,
                value: makeConfig({
                    engines: [
                        {
                            id: 'bocha',
                            name: '博查搜索',
                            enabled: true,
                            needsKey: true,
                            hasKey: false,
                            needsBaseUrl: false,
                            isCustom: false,
                            paramHint: '博查参数',
                        },
                    ],
                    presetOverrides: {bocha: true},
                }),
            }));
            const {renderer} = await renderScreen();
            const readsBefore = mockReadConfig.mock.calls.length;
            expect(rowOf(renderer.root, 'search-engine-reset').props.title).toBe('恢复默认模板');

            await press(renderer.root, 'search-engine-reset');

            expect(mockResetPresetOverride).toHaveBeenCalledTimes(1);
            expect(mockResetPresetOverride).toHaveBeenCalledWith('bocha');
            expect(mockShowToast).toHaveBeenCalledWith('已恢复默认模板', {kind: 'success'});
            // 回读让覆盖区按钮随 presetOverrides 复位消失（写成功后的静默 reload）。
            expect(mockReadConfig.mock.calls.length).toBeGreaterThan(readsBefore);
        });

        it('恢复默认失败：toast 失败前缀 + 原因，不回读', async () => {
            mockReadConfig.mockImplementation(async () => ({
                ok: true,
                value: makeConfig({presetOverrides: {bocha: true}}),
            }));
            mockResetPresetOverride.mockRejectedValueOnce(new Error('盘炸了'));
            const {renderer} = await renderScreen();
            const readsBefore = mockReadConfig.mock.calls.length;

            await press(renderer.root, 'search-engine-reset');

            expect(mockShowToast).toHaveBeenCalledWith('恢复默认失败：盘炸了', {kind: 'error'});
            // 失败路径无回读（runWrite catch 只 toast）。
            expect(mockReadConfig.mock.calls.length).toBe(readsBefore);
        });

        it('已配 key 点清除密钥：发 clearEngineKey、toast 带引擎名并静默回读', async () => {
            mockReadConfig.mockImplementation(async () => ({
                ok: true,
                value: makeConfig({
                    engines: [
                        {
                            id: 'bocha',
                            name: '博查搜索',
                            enabled: true,
                            needsKey: true,
                            hasKey: true,
                            needsBaseUrl: false,
                            isCustom: false,
                            paramHint: '博查参数',
                        },
                    ],
                }),
            }));
            const {renderer} = await renderScreen();
            const readsBefore = mockReadConfig.mock.calls.length;
            const clearRow = rowOf(renderer.root, 'search-engine-clear-key');
            expect(clearRow.props.title).toBe('清除已存密钥');
            expect(clearRow.props.icon).toBe('key-off');

            await press(renderer.root, 'search-engine-clear-key');

            expect(mockClearEngineKey).toHaveBeenCalledTimes(1);
            expect(mockClearEngineKey).toHaveBeenCalledWith('bocha');
            expect(mockShowToast).toHaveBeenCalledWith('已清除 博查搜索 API Key', {kind: 'success'});
            expect(mockReadConfig.mock.calls.length).toBeGreaterThan(readsBefore);
        });

        it('清除密钥失败：toast 失败前缀 + 原因，不回读', async () => {
            mockReadConfig.mockImplementation(async () => ({
                ok: true,
                value: makeConfig({
                    engines: [
                        {
                            id: 'bocha',
                            name: '博查搜索',
                            enabled: true,
                            needsKey: true,
                            hasKey: true,
                            needsBaseUrl: false,
                            isCustom: false,
                            paramHint: '博查参数',
                        },
                    ],
                }),
            }));
            mockClearEngineKey.mockRejectedValueOnce(new Error('盘炸了'));
            const {renderer} = await renderScreen();
            const readsBefore = mockReadConfig.mock.calls.length;

            await press(renderer.root, 'search-engine-clear-key');

            expect(mockShowToast).toHaveBeenCalledWith('清除失败：盘炸了', {kind: 'error'});
            expect(mockReadConfig.mock.calls.length).toBe(readsBefore);
        });
    });

    describe('create 模式（FIX-25 预填 + 差异拆分提交）', () => {
        beforeEach(() => {
            mockRouteParams = undefined;
        });

        it('create 保存发 createCustomEngine：key 单独拆分、无 baseUrl 时该键缺省', async () => {
            const {renderer} = await renderScreen();

            // FIX-25：预填基线（POST + headers/defaultBody 出厂示例），只补显示名/URL/key。
            expect(rowOf(renderer.root, 'search-engine-name').props.placeholder).toBe('如 我的搜索');
            expect(rowOf(renderer.root, 'search-engine-url').props.placeholder).toBe('https://api.example.com/search');
            await typeIntoRow(renderer.root, 'search-engine-name', '我的搜索');
            await typeIntoRow(renderer.root, 'search-engine-url', 'https://api.example.com/search');
            await typeIntoRow(renderer.root, 'search-engine-api-key', 'sk-create-1');
            await tapSave(renderer.root);

            expect(mockCreateCustomEngine).toHaveBeenCalledTimes(1);
            const payload = mockCreateCustomEngine.mock.calls[0]![0] as {
                def: {id: string; name: string; template: Record<string, unknown>};
                apiKey?: string;
                baseUrl?: string;
            };
            expect(payload.def.id).toMatch(/^custom:[0-9a-z]{8}$/);
            expect(payload.def.name).toBe('我的搜索');
            // 预填基线进了模板（POST + JSON 内容头；v3 起无请求体字段、无映射字段）。
            expect(payload.def.template).toMatchObject({
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                    Authorization: 'Bearer {{apiKey}}',
                },
            });
            expect('defaultBody' in payload.def.template).toBe(false);
            // key / baseUrl 拆分：key 草稿进 apiKey；模板未引用 {{baseUrl}} 时无 baseUrl 键。
            expect(payload.apiKey).toBe('sk-create-1');
            expect('baseUrl' in payload).toBe(false);
            expect(mockShowToast).toHaveBeenCalledWith('已创建自定义引擎', {kind: 'success'});
            expect(mockGoBack).toHaveBeenCalledTimes(1);
        });

        it('create 保存 baseUrl 拆分：模板引用 {{baseUrl}} 时实例地址单独传参', async () => {
            const {renderer} = await renderScreen();
            await typeIntoRow(renderer.root, 'search-engine-name', '我的搜索');
            await typeIntoRow(renderer.root, 'search-engine-url', '{{baseUrl}}/search?q={{query}}');
            // 模板引用 {{baseUrl}} 后才出现实例地址行。
            expect(rowOf(renderer.root, 'search-engine-base-url').props.placeholder).toBe('https://search.example.com');
            await typeIntoRow(renderer.root, 'search-engine-base-url', 'https://search.example.com');
            await tapSave(renderer.root);

            expect(mockCreateCustomEngine).toHaveBeenCalledTimes(1);
            const payload = mockCreateCustomEngine.mock.calls[0]![0] as {
                def: {template: {url: string}};
                apiKey?: string;
                baseUrl?: string;
            };
            expect(payload.def.template.url).toBe('{{baseUrl}}/search?q={{query}}');
            expect(payload.baseUrl).toBe('https://search.example.com');
            expect('apiKey' in payload).toBe(false);
        });

        it('认证方式选择：切到「自定义」并填头名，保存的 headers 带该头且无 Bearer', async () => {
            const {renderer} = await renderScreen();
            const styleRow = rowOf(renderer.root, 'search-engine-auth-style');
            // 叫法与 MCP / 服务商统一：API Key（= Authorization: Bearer）/ 自定义 / 无认证。
            expect(styleRow.props.items.map((item: {value: string; label: string}) => item.label)).toEqual([settingsTranslator({key: 'settings.search.auth.style.bearer.mobile'}), settingsTranslator({key: 'settings.search.auth.style.custom_header.mobile'}), settingsTranslator({key: 'settings.search.auth.style.none.mobile'})]);
            expect(settingsTranslator({key: 'settings.search.auth.style.bearer.mobile'})).toBe('API Key');
            expect(settingsTranslator({key: 'settings.search.auth.style.custom_header.mobile'})).toBe('自定义');
            await typeIntoRow(renderer.root, 'search-engine-name', '我的搜索');
            await typeIntoRow(renderer.root, 'search-engine-url', 'https://api.example.com/search');
            await typeIntoRow(renderer.root, 'search-engine-auth-style', 'header');
            expect(rowOf(renderer.root, 'search-engine-auth-header-name').props.placeholder).toBe('X-API-Key');
            await typeIntoRow(renderer.root, 'search-engine-auth-header-name', 'X-API-Key');
            await tapSave(renderer.root);

            expect(mockCreateCustomEngine).toHaveBeenCalledTimes(1);
            const payload = mockCreateCustomEngine.mock.calls[0]![0] as {
                def: {template: {headers: Record<string, string>}};
            };
            expect(payload.def.template.headers['X-API-Key']).toBe('{{apiKey}}');
            expect(payload.def.template.headers.Authorization).toBeUndefined();
        });

        it('create 模式底部按钮是「新建自定义引擎」', async () => {
            const {renderer} = await renderScreen();
            expect(treeText(tappable(renderer.root, 'search-engine-detail-footer-primary'))).toContain(settingsTranslator({key: 'settings.search.detail.create_action.mobile'}));
            expect(renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-delete').length).toBe(0);
        });
    });

    it('内置引擎（bocha）名称与方法只读：名称行 / 方法分段 / 认证方式选择禁用（v3 锁内置元数据）', async () => {
        const {renderer} = await renderScreen();
        expect(rowOf(renderer.root, 'search-engine-name').props.disabled).toBe(true);
        expect(rowOf(renderer.root, 'search-engine-method').props.disabled).toBe(true);
        expect(rowOf(renderer.root, 'search-engine-method').props.options.map((option: {value: string; label: string}) => option.value)).toEqual(['GET', 'POST']);
        // 认证方式同样锁死（内置认证头出厂固定）。
        expect(rowOf(renderer.root, 'search-engine-auth-style').props.disabled).toBe(true);
        expect(rowOf(renderer.root, 'search-engine-auth-style').props.preference.value).toBe('bearer');
    });

    it('自定义实例删除：顶栏有「删除」，点它先弹确认（命令式入口），确认后发 deleteCustomEngine、toast 并返回；取消则什么都不做', async () => {
        mockRouteParams = {engineId: 'custom:abc12345'};
        mockReadConfig.mockImplementation(async () => ({ok: true, value: makeCustomConfig()}));
        const {renderer} = await renderScreen();
        // 页面里不再有删除行：删除入口在顶栏动作位（顶栏本体不在本树里，从交给顶栏的配置上取）。
        expect(renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-delete').length).toBe(0);
        const action = mockHeaderOverrides.at(-1)?.action as React.ReactElement<{testID?: string; onPress: () => void}> | undefined;
        expect(action?.props.testID).toBe('search-engine-detail-delete');

        mockConfirm.mockResolvedValueOnce('cancel');
        await act(async () => {
            action!.props.onPress();
            await flush();
        });
        expect(mockConfirm).toHaveBeenCalledWith({
            title: '删除自定义引擎',
            message: settingsTranslator({key: 'settings.search.detail.delete_notice.mobile', params: {name: '我的搜索'}}),
            cancel: {label: settingsTranslator({key: 'settings.search.list.cancel.mobile'})},
            confirm: {label: coreT({key: 'ui.common.delete'}), danger: true},
        });
        expect(mockDeleteCustomEngine).not.toHaveBeenCalled();

        mockConfirm.mockResolvedValueOnce('confirm');
        await act(async () => {
            action!.props.onPress();
            await flush();
        });
        expect(mockDeleteCustomEngine).toHaveBeenCalledWith('custom:abc12345');
        expect(mockShowToast).toHaveBeenCalledWith('已删除自定义引擎', {kind: 'success'});
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('预置引擎与新建模式的顶栏没有「删除」', async () => {
        mockRouteParams = {engineId: 'bocha'};
        const preset = await renderScreen();
        expect(preset.renderer.root.findAll(n => n.props && n.props.testID === 'search-engine-detail-delete').length).toBe(0);
        expect(mockHeaderOverrides.at(-1)?.action).toBeUndefined();
        mockRouteParams = undefined;
        await renderScreen();
        expect(mockHeaderOverrides.at(-1)?.action).toBeUndefined();
    });
});
