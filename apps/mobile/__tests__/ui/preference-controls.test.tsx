/**
 * ui/preference-row 的四个控件行：开关、分段、步进器、选择。
 * 主题取真实浅色 token；toast 与 coreT 用回显桩；Tabs / Reanimated / keyboard-controller 走 jest.config.js 的全局替身。
 */
import React from 'react';
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {StyleSheet, Text} from 'react-native';
import {AppError, Result} from '@novel-master/core/common';
import {Badge} from '@/ui/badge/Badge';
import {PickerListModal} from '@/ui/dialog/PickerListModal';
import {Tabs} from '@/ui/tabs/Tabs';
import {PreferencePickerRow} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceStepperRow} from '@/ui/preference-row/PreferenceStepperRow';
import {PreferenceSwitchRow} from '@/ui/preference-row/PreferenceSwitchRow';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';
import {ChoiceDialog} from '@/ui/dialog/ChoiceDialog';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('@/lib/utils/i18n/core', () => ({coreT: ({key}: {key: string}) => key}));
// PickerListModal 经 AppModal 走 useIsFocused（没有导航容器会直接报错）。
jest.mock('@react-navigation/native', () => ({useIsFocused: () => true}));
// 只换 insets：paper 的 Provider 还要用这个包的 SafeAreaContext，整个替掉会缺 Consumer。
jest.mock('react-native-safe-area-context', () => ({
    ...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'),
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

type Renderer = TestRenderer.ReactTestRenderer;

function styleOf(node: TestRenderer.ReactTestInstance) {
    const s = node.props.style;
    return StyleSheet.flatten(typeof s === 'function' ? s({pressed: false}) : s) ?? {};
}

function mount(node: React.ReactElement): Renderer {
    let renderer!: Renderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{node}</UiHost>);
    });
    return renderer;
}

/** 行的宿主 View（同一个 testID 会先命中外层组件实例，宿主节点是最后一个）。 */
function rowOf(renderer: Renderer, testID: string): TestRenderer.ReactTestInstance {
    return renderer.root.findAll(n => n.props.testID === testID).at(-1)!;
}

/** 带按压回调的 Pressable 组件实例（宿主 View 不带回调）。 */
function tappable(renderer: Renderer, testID: string): TestRenderer.ReactTestInstance {
    return renderer.root.find(n => n.props.testID === testID && (typeof n.props.onPress === 'function' || typeof n.props.onPressIn === 'function'));
}

async function flush() {
    await act(async () => {
        await Promise.resolve();
    });
}

const texts = (renderer: Renderer) => renderer.root.findAllByType(Text).map(n => treeText(n));

type Theme = 'auto' | 'light' | 'dark';
const THEME_OPTIONS = [
    {value: 'auto', label: '自动'},
    {value: 'light', label: '浅色'},
    {value: 'dark', label: '深色'},
] as const satisfies ReadonlyArray<{value: Theme; label: string}>;

type Provider = {value: 'zhipu' | 'deepseek'; label: string; keywords: string[]};
const PROVIDERS: ReadonlyArray<Provider> = [
    {value: 'zhipu', label: '智普', keywords: ['glm']},
    {value: 'deepseek', label: 'DeepSeek', keywords: ['ds']},
];

// AppError 的 key 必须是登记过的，否则构造时就抛；这里借用一个现成的键，只用它的 err 通道。
const err = (): Result<void, AppError> => Result.err(new AppError('CLOUD_SYNC_ALREADY_UP_TO_DATE', {detail: 'x'}));
const ok = (): Result<void, AppError> => Result.ok(undefined);

/** 每次调用给一个手动 resolve 的 Promise。 */
function manualCommits() {
    const resolvers: Array<(r: Result<void, AppError>) => void> = [];
    const onCommit = jest.fn<(next: unknown) => Promise<Result<void, AppError>>>(() => new Promise<Result<void, AppError>>(res => {
        resolvers.push(res);
    }));
    return {resolvers, onCommit};
}

afterEach(async () => {
    jest.useRealTimers();
    mockShowToast.mockClear();
    // FlatList 铺行与异步写入的收尾排在宏任务 / 微任务里：统一在 act 里放空，免得漏到下一个用例。
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
    });
});

describe('PreferenceSwitchRow', () => {
    const id = 'sw';
    const swRow = (preference: Preference<boolean> | undefined) => (
        <PreferenceSwitchRow testID={id} accessibilityLabel="开关" title="流式输出" preference={preference} />
    );
    const switchNode = (renderer: Renderer) => renderer.root.find(n => n.props.role === 'switch' && n.props.accessibilityState != null);

    it('37 草稿 false：拨开关与点行本体都 onChange(true)', () => {
        const onChange = jest.fn();
        const renderer = mount(swRow({mode: 'draft', value: false, onChange}));
        act(() => {
            tappable(renderer, `${id}-switch`).props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith(true);
        act(() => {
            renderer.update(<UiHost>{swRow({mode: 'draft', value: false, onChange})}</UiHost>);
        });
        act(() => {
            tappable(renderer, id).props.onPress();
        });
        expect(onChange).toHaveBeenCalledTimes(2);
        expect(onChange).toHaveBeenLastCalledWith(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('38 立即生效成功：乐观显示 checked=true，写入期间行不变淡', async () => {
        let resolve!: (r: Result<void, AppError>) => void;
        const onCommit = jest.fn(() => new Promise<Result<void, AppError>>(res => {
            resolve = res;
        }));
        const renderer = mount(swRow({mode: 'commit', value: false, onCommit}));
        act(() => {
            tappable(renderer, `${id}-switch`).props.onPress();
        });
        expect(switchNode(renderer).props.accessibilityState.checked).toBe(true);
        expect(styleOf(rowOf(renderer, id)).opacity).not.toBe(0.45);
        await act(async () => {
            resolve(ok());
        });
        expect(onCommit).toHaveBeenCalledWith(true);
        expect(switchNode(renderer).props.accessibilityState.checked).toBe(true);
    });

    it('39 连点不丢：第一次写入未完成时拨回去，第二次写等第一次完成后发出', async () => {
        const {resolvers, onCommit} = manualCommits();
        const renderer = mount(swRow({mode: 'commit', value: false, onCommit}));
        act(() => {
            tappable(renderer, `${id}-switch`).props.onPress();
        });
        // 拨第二下：重渲染后显示值已是 true，这一次上抛 false。
        act(() => {
            tappable(renderer, `${id}-switch`).props.onPress();
        });
        expect(onCommit.mock.calls.map(c => c[0])).toEqual([true]);
        expect(switchNode(renderer).props.accessibilityState.checked).toBe(false);
        await act(async () => {
            resolvers[0](ok());
            await Promise.resolve();
        });
        expect(onCommit.mock.calls.map(c => c[0])).toEqual([true, false]);
        await act(async () => {
            resolvers[1](ok());
        });
        expect(switchNode(renderer).props.accessibilityState.checked).toBe(false);
    });

    it('40 失败：回到 false 并提示设置失败', async () => {
        const onFailed = jest.fn();
        const renderer = mount(swRow({mode: 'commit', value: false, onCommit: async () => err(), onFailed}));
        act(() => {
            tappable(renderer, `${id}-switch`).props.onPress();
        });
        await flush();
        expect(switchNode(renderer).props.accessibilityState.checked).toBe(false);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('ui.common.set_failed：'), {kind: 'error'});
        expect(onFailed).toHaveBeenCalledTimes(1);
    });

    it('41 preference 为 undefined：没有开关、行禁用不可点', () => {
        const renderer = mount(swRow(undefined));
        expect(renderer.root.findAll(n => n.props.testID === `${id}-switch`).length).toBe(0);
        expect(styleOf(rowOf(renderer, id)).opacity).toBe(0.45);
        expect(rowOf(renderer, id).props.onPress).toBeUndefined();
        expect(renderer.root.findAll(n => n.props.testID === id && n.props.onPress != null).length).toBe(0);
    });

    it('42 轨道与滑块：关 borderLight、开 primary、滑块 alwaysWhite、46×28 圆角 radiusFull，角色用 role', () => {
        const renderer = mount(swRow({mode: 'draft', value: false, onChange: jest.fn()}));
        const track = switchNode(renderer);
        expect(track.props.role).toBe('switch');
        expect(track.props.accessibilityRole).toBeUndefined();
        const trackStyle = StyleSheet.flatten(track.props.style);
        expect(trackStyle.backgroundColor).toBe(UI_TOKENS.borderLight);
        expect(trackStyle.width).toBe(46);
        expect(trackStyle.height).toBe(28);
        expect(trackStyle.borderRadius).toBe(UI_TOKENS.radiusFull);
        const thumb = (r: Renderer) => r.root.findAll(n => typeof n.props.style !== 'function' && StyleSheet.flatten(n.props.style)?.backgroundColor === UI_TOKENS.alwaysWhite).at(-1)!;
        expect(thumb(renderer)).toBeDefined();
        expect(StyleSheet.flatten(thumb(renderer).props.style).width).toBe(22);
        expect(StyleSheet.flatten(thumb(renderer).props.style).borderRadius).toBe(UI_TOKENS.radiusFull);
        act(() => {
            renderer.update(<UiHost>{swRow({mode: 'draft', value: true, onChange: jest.fn()})}</UiHost>);
        });
        expect(StyleSheet.flatten(switchNode(renderer).props.style).backgroundColor).toBe(UI_TOKENS.primary);
    });
});

describe('PreferenceSegmentRow', () => {
    const id = 'seg';
    const segRow = (preference: Preference<Theme> | undefined) => (
        <PreferenceSegmentRow<Theme> testID={id} accessibilityLabel="主题" title="外观" options={THEME_OPTIONS} preference={preference} />
    );
    const tabs = (renderer: Renderer) => [...new Set(renderer.root.findAll(n => n.props.accessibilityRole === 'tab' && typeof n.props.testID === 'string' && n.props.testID.startsWith(`${id}-segment-`)).map(n => n.props.testID))];
    const selected = (renderer: Renderer) => [...new Set(renderer.root.findAll(n => n.props.accessibilityState?.selected === true && typeof n.props.testID === 'string').map(n => n.props.testID))];

    it('43 草稿三个选项：点 dark → onChange("dark")', () => {
        const onChange = jest.fn();
        const renderer = mount(segRow({mode: 'draft', value: 'auto', onChange}));
        expect(tabs(renderer)).toEqual(['seg-segment-auto', 'seg-segment-light', 'seg-segment-dark']);
        act(() => {
            tappable(renderer, `${id}-segment-dark`).props.onPress();
        });
        expect(onChange).toHaveBeenCalledWith('dark');
    });

    it('44 立即生效失败：选中项仍是原值；写入期间行不变淡', async () => {
        let resolve!: (r: Result<void, AppError>) => void;
        const onCommit = jest.fn(() => new Promise<Result<void, AppError>>(res => {
            resolve = res;
        }));
        const renderer = mount(segRow({mode: 'commit', value: 'auto', onCommit}));
        act(() => {
            tappable(renderer, `${id}-segment-dark`).props.onPress();
        });
        expect(styleOf(rowOf(renderer, id)).opacity).not.toBe(0.45);
        await act(async () => {
            resolve(err());
        });
        expect(selected(renderer)).toEqual([`${id}-segment-auto`]);
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('ui.common.set_failed：'), {kind: 'error'});
    });

    it('45 连点不吞：未 resolve 时点第二、第三项，onCommit 依次收到两项，最终显示第三项', async () => {
        const {resolvers, onCommit} = manualCommits();
        const renderer = mount(segRow({mode: 'commit', value: 'auto', onCommit}));
        act(() => {
            tappable(renderer, `${id}-segment-light`).props.onPress();
            tappable(renderer, `${id}-segment-dark`).props.onPress();
        });
        expect(selected(renderer)).toEqual([`${id}-segment-dark`]);
        await act(async () => {
            resolvers[0](ok());
            await Promise.resolve();
        });
        expect(onCommit.mock.calls.map(c => c[0])).toEqual(['light', 'dark']);
        await act(async () => {
            resolvers[1](ok());
        });
        expect(selected(renderer)).toEqual([`${id}-segment-dark`]);
    });

    it('46 两项与四项都能渲染；行本体不是按钮', () => {
        const two = [
            {value: 'a', label: '甲'},
            {value: 'b', label: '乙'},
        ];
        const renderer = mount(<PreferenceSegmentRow testID={id} accessibilityLabel="x" title="t" options={two} preference={{mode: 'draft', value: 'a', onChange: jest.fn()}} />);
        expect(tabs(renderer)).toHaveLength(2);
        expect(rowOf(renderer, id).props.role).toBeUndefined();
        expect(renderer.root.findAll(n => n.props.testID === id && n.props.onPress != null).length).toBe(0);
        act(() => {
            renderer.update(
                <UiHost>
                    <PreferenceSegmentRow testID={id} accessibilityLabel="x" title="t" options={[...two, {value: 'c', label: '丙'}, {value: 'd', label: '丁'}]} preference={{mode: 'draft', value: 'a', onChange: jest.fn()}} />
                </UiHost>,
            );
        });
        expect(tabs(renderer)).toHaveLength(4);
    });

    it('47 preference 为 undefined：没有 Tabs，行 opacity 0.45', () => {
        const renderer = mount(segRow(undefined));
        expect(renderer.root.findAllByType(Tabs).length).toBe(0);
        expect(styleOf(rowOf(renderer, id)).opacity).toBe(0.45);
    });
});

describe('PreferenceStepperRow', () => {
    const id = 'st';

    it('48 草稿 step 0.1：点加号 onChange(0.9) 显示 0.9；按住 600ms 连发多步', () => {
        jest.useFakeTimers();
        const onChange = jest.fn();
        let value = 0.8;
        const render = () => (
            <UiHost>
                <PreferenceStepperRow
                    testID={id}
                    accessibilityLabel="温度"
                    title="温度"
                    min={0}
                    max={2}
                    step={0.1}
                    decimals={1}
                    preference={{
                        mode: 'draft',
                        value,
                        onChange: next => {
                            value = next;
                            onChange(next);
                        },
                    }}
                />
            </UiHost>
        );
        let renderer!: Renderer;
        act(() => {
            renderer = TestRenderer.create(render());
        });
        act(() => {
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
            tappable(renderer, `${id}-stepper-inc`).props.onPressOut();
        });
        expect(onChange).toHaveBeenCalledWith(0.9);
        act(() => {
            renderer.update(render());
        });
        expect(texts(renderer)).toContain('0.9');
        act(() => {
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
            jest.advanceTimersByTime(600);
            tappable(renderer, `${id}-stepper-inc`).props.onPressOut();
        });
        expect(onChange.mock.calls.length).toBeGreaterThan(2);
    });

    it('49 立即生效：点一次写一次，推进 1000ms 仍只一次（连发关闭）', async () => {
        jest.useFakeTimers();
        const onCommit = jest.fn(async (_next: number) => ok());
        const renderer = mount(<PreferenceStepperRow testID={id} accessibilityLabel="温度" title="温度" min={0} max={10} preference={{mode: 'commit', value: 1, onCommit}} />);
        act(() => {
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
            jest.advanceTimersByTime(1000);
            tappable(renderer, `${id}-stepper-inc`).props.onPressOut();
        });
        await flush();
        expect(onCommit.mock.calls.map(c => c[0])).toEqual([2]);
    });

    it('50 连点不跳值：未 resolve 时连点两次，onCommit 依次收到 2、3，最终显示 3', async () => {
        const {resolvers, onCommit} = manualCommits();
        const renderer = mount(<PreferenceStepperRow testID={id} accessibilityLabel="温度" title="温度" min={0} max={10} preference={{mode: 'commit', value: 1, onCommit}} />);
        act(() => {
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
        });
        expect(onCommit.mock.calls.map(c => c[0])).toEqual([2]);
        expect(texts(renderer)).toContain('3');
        await act(async () => {
            resolvers[0](ok());
            await Promise.resolve();
        });
        expect(onCommit.mock.calls.map(c => c[0])).toEqual([2, 3]);
        await act(async () => {
            resolvers[1](ok());
        });
        expect(texts(renderer)).toContain('3');
    });

    it('51 立即生效失败：显示回到原值', async () => {
        const renderer = mount(<PreferenceStepperRow testID={id} accessibilityLabel="温度" title="温度" min={0} max={10} preference={{mode: 'commit', value: 1, onCommit: async () => err()}} />);
        act(() => {
            tappable(renderer, `${id}-stepper-inc`).props.onPressIn();
        });
        expect(texts(renderer)).toContain('2');
        await flush();
        expect(texts(renderer)).toContain('1');
        expect(texts(renderer)).not.toContain('2');
    });
});

describe('PreferencePickerRow', () => {
    const id = 'pk';
    const pickRow = (preference: Preference<Provider['value']> | undefined, searchable = false) => (
        <PreferencePickerRow testID={id} accessibilityLabel="服务商" title="服务商" sheetTitle="选择服务商" items={PROVIDERS} searchable={searchable} searchPlaceholder={searchable ? '搜索' : undefined} preference={preference} />
    );
    const openSheet = async (renderer: Renderer) => {
        act(() => {
            tappable(renderer, id).props.onPress();
        });
        // load 是异步的：等它落到 rows，再等 FlatList 把行铺开。
        await flush();
        await flush();
    };
    const options = (renderer: Renderer) => [...new Set(renderer.root.findAll(n => typeof n.props.testID === 'string' && n.props.testID.startsWith(`${id}-option-`)).map(n => n.props.testID))];
    const search = (renderer: Renderer) => renderer.root.find(n => n.props.testID === 'picker-search' && typeof n.props.onChangeText === 'function');

    it('52 草稿：选项少不带搜索时弹居中选项弹窗（不弹底部列表），选 deepseek → onChange 并关闭', async () => {
        const onChange = jest.fn();
        const renderer = mount(pickRow({mode: 'draft', value: 'zhipu', onChange}));
        expect(renderer.root.findAllByType(PickerListModal)).toHaveLength(0);
        // 关闭时组件整个不渲染内容，只剩 visible=false 的壳。
        expect(renderer.root.findByType(ChoiceDialog).props.visible).toBe(false);
        await openSheet(renderer);
        const dialog = renderer.root.findByType(ChoiceDialog);
        expect(dialog.props.visible).toBe(true);
        expect(dialog.props.title).toBe('选择服务商');
        expect(dialog.props.items.map((item: {label: string; testID: string; selected: boolean}) => [item.testID, item.label, item.selected])).toEqual([
            [`${id}-option-zhipu`, '智普', true],
            [`${id}-option-deepseek`, 'DeepSeek', false],
        ]);
        act(() => {
            dialog.props.items[1].onPress();
        });
        expect(onChange).toHaveBeenCalledWith('deepseek');
        expect(renderer.root.findByType(ChoiceDialog).props.visible).toBe(false);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('52b 选项多、带说明或要搜索时仍弹底部列表', () => {
        const many = Array.from({length: 7}, (_, index) => ({value: `p${index}`, label: `P${index}`}));
        const base = {testID: id, accessibilityLabel: '服务商', title: '服务商', sheetTitle: '选择服务商', preference: {mode: 'draft', value: 'zhipu', onChange: jest.fn()} as Preference<string>};
        expect(mount(<UiHost><PreferencePickerRow {...base} items={many} /></UiHost>).root.findAllByType(PickerListModal)).toHaveLength(1);
        expect(mount(<UiHost><PreferencePickerRow {...base} items={[{value: 'zhipu', label: '智普', help: '说明'}]} /></UiHost>).root.findAllByType(PickerListModal)).toHaveLength(1);
        expect(mount(<UiHost><PreferencePickerRow {...base} items={PROVIDERS} searchable /></UiHost>).root.findAllByType(PickerListModal)).toHaveLength(1);
    });

    it('53 searchable：按 label 与 keywords 过滤；关闭再打开后搜索框清空', async () => {
        const renderer = mount(pickRow({mode: 'draft', value: 'zhipu', onChange: jest.fn()}, true));
        await openSheet(renderer);
        expect(options(renderer)).toEqual([`${id}-option-zhipu`, `${id}-option-deepseek`]);
        act(() => {
            search(renderer).props.onChangeText('SEEK');
        });
        expect(options(renderer)).toEqual([`${id}-option-deepseek`]);
        act(() => {
            search(renderer).props.onChangeText(' glm ');
        });
        expect(options(renderer)).toEqual([`${id}-option-zhipu`]);
        act(() => {
            tappable(renderer, `${id}-option-zhipu`).props.onPress();
        });
        await openSheet(renderer);
        expect(search(renderer).props.value).toBe('');
        expect(options(renderer)).toHaveLength(2);
    });

    it('54 搜索无命中：出现空态文案', async () => {
        const renderer = mount(pickRow({mode: 'draft', value: 'zhipu', onChange: jest.fn()}, true));
        await openSheet(renderer);
        act(() => {
            search(renderer).props.onChangeText('zzz');
        });
        expect(texts(renderer)).toContain('ui.common.no_options');
    });

    it('55 选中项带「当前」徽标（底部列表）', async () => {
        const renderer = mount(pickRow({mode: 'draft', value: 'deepseek', onChange: jest.fn()}, true));
        await openSheet(renderer);
        expect(renderer.root.findAllByType(Badge).map(n => treeText(n))).toEqual(['ui.common.current']);
    });

    it('56 立即生效失败：行上值文字回到原 label 并提示', async () => {
        const renderer = mount(pickRow({mode: 'commit', value: 'zhipu', onCommit: async () => err()}, true));
        await openSheet(renderer);
        act(() => {
            tappable(renderer, `${id}-option-deepseek`).props.onPress();
        });
        expect(texts(renderer)).toContain('DeepSeek');
        await flush();
        expect(texts(renderer)).toContain('智普');
        expect(texts(renderer)).not.toContain('DeepSeek');
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('ui.common.set_failed：'), {kind: 'error'});
    });

    it('57 值文字：有值 textSecondary；没值显示占位、textTertiary', () => {
        const renderer = mount(pickRow({mode: 'draft', value: 'zhipu', onChange: jest.fn()}));
        const withText = (text: string) => renderer.root.findAllByType(Text).filter(n => treeText(n) === text).at(-1)!;
        expect(styleOf(withText('智普')).color).toBe(UI_TOKENS.textSecondary);
        act(() => {
            renderer.update(
                <UiHost>
                    <PreferencePickerRow testID={id} accessibilityLabel="服务商" title="服务商" sheetTitle="选择服务商" items={PROVIDERS} preference={{mode: 'draft', value: 'none' as Provider['value'], onChange: jest.fn()}} />
                </UiHost>,
            );
        });
        expect(styleOf(withText('ui.common.select_placeholder')).color).toBe(UI_TOKENS.textTertiary);
    });

    it('58 弹层里没有「取消」', async () => {
        const renderer = mount(pickRow({mode: 'draft', value: 'zhipu', onChange: jest.fn()}));
        await openSheet(renderer);
        expect(texts(renderer)).not.toContain('ui.common.cancel');
    });

    it('59 load 引用稳定：行重渲染三次，传给 PickerListModal 的 load 不变', async () => {
        const render = (title: string) => (
            <UiHost>
                <PreferencePickerRow testID={id} accessibilityLabel="服务商" title={title} sheetTitle="选择服务商" items={PROVIDERS} searchable preference={{mode: 'draft', value: 'zhipu', onChange: jest.fn()}} />
            </UiHost>
        );
        let renderer!: Renderer;
        act(() => {
            renderer = TestRenderer.create(render('a'));
        });
        await openSheet(renderer);
        const first = renderer.root.findByType(PickerListModal).props.load;
        for (const title of ['b', 'c', 'd']) {
            act(() => {
                renderer.update(render(title));
            });
            expect(renderer.root.findByType(PickerListModal).props.load).toBe(first);
        }
    });
});

describe('静态断言', () => {
    const dir = join(__dirname, '../../src/ui');
    const files = [
        'preference-row/PreferenceSwitch.tsx',
        'preference-row/PreferenceSwitchRow.tsx',
        'preference-row/PreferenceSegmentRow.tsx',
        'preference-row/PreferenceStepperRow.tsx',
        'preference-row/PreferencePickerRow.tsx',
        'stepper/Stepper.tsx',
    ];
    const COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(/;
    const FORBIDDEN = [/Container\.get/, /@\/lib\/(screens|components|hooks|service|manager|repository)\//];

    it.each(files)('%s 不含颜色字面量与越界依赖', file => {
        const content = readFileSync(join(dir, file), 'utf8');
        expect(content).not.toMatch(COLOR);
        for (const pattern of FORBIDDEN) {
            expect(content).not.toMatch(pattern);
        }
    });

    it('PickerListModal 不含越界依赖', () => {
        const content = readFileSync(join(dir, 'dialog/PickerListModal.tsx'), 'utf8');
        for (const pattern of FORBIDDEN) {
            expect(content).not.toMatch(pattern);
        }
    });
});
