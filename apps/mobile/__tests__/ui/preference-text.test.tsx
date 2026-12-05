/**
 * ui/preference-row 文本行：单行文本行（弹窗编辑 / 校验 / 密码遮挡 / 未填）与长文本行
 * （全屏编辑页：右上返回、底部「完成」）的渲染、交互、提交状态。
 * coreT 在 jest 下回显 key（带参数写成 `key|name`），样式取真实浅色 token。
 */
import React, {useState} from 'react';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError, Result} from '@novel-master/core/errors';
import {Modal, Platform, StyleSheet, Text as RNText, TextInput as RNTextInput} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import {AppDialog} from '@/ui/dialog/AppDialog';
import {LineIcon} from '@/ui/icons/line-icons';
import {BackIcon} from '@/ui/icons/TabIcons';
import {PreferenceLongTextRow} from '@/ui/preference-row/PreferenceLongTextRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {UiHost, UI_TOKENS, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('@/i18n/core', () => ({coreT: ({key, params}: {key: string; params?: Record<string, string>}) => (params ? `${key}|${params.name ?? ''}` : key)}));
const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

function styleOf(node: TestRenderer.ReactTestInstance) {
    const s = node.props.style;
    return StyleSheet.flatten(typeof s === 'function' ? s({pressed: false}) : s);
}

/** 行根节点（宿主 View）：findByProps 会先撞上同 testID 的复合组件自身，所以只取宿主节点。 */
function rowOf(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(n => typeof n.type === 'string' && n.props.testID === 'row')[0];
}

/** 行的可点外壳（Pressable 复合实例）：onPress 从这里取；宿主 View 不带 onPress。 */
function rowPressable(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(n => n.props.testID === 'row' && typeof n.type === 'function' && 'onPress' in n.props && n.type !== PreferenceTextRow && n.type !== PreferenceLongTextRow)[0];
}

function textNode(renderer: TestRenderer.ReactTestRenderer, text: string) {
    return renderer.root.findAllByType(RNText).find(n => treeText(n) === text);
}

function textColor(renderer: TestRenderer.ReactTestRenderer, text: string) {
    const node = textNode(renderer, text);
    expect(node).toBeDefined();
    return StyleSheet.flatten(node?.props.style).color;
}

function mount(element: React.ReactElement) {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<UiHost>{element}</UiHost>);
    });
    const update = (next: React.ReactElement) => {
        act(() => {
            renderer.update(<UiHost>{next}</UiHost>);
        });
    };
    return {renderer, update};
}

const draft = <T,>(value: T, onChange: (next: T) => void) => ({mode: 'draft', value, onChange}) as const;

/** 立即生效宿主：模拟页面「落盘成功后父级追上」。 */
function CommitHost({initial, onCommit, children}: {initial: string; onCommit: (next: string) => Promise<Result<void, AppError>>; children: (preference: {mode: 'commit'; value: string; onCommit: (next: string) => Promise<Result<void, AppError>>}) => React.ReactNode}) {
    const [value, setValue] = useState(initial);
    return <>{children({mode: 'commit', value, onCommit: async next => { const result = await onCommit(next); if (result.ok) setValue(next); return result; }})}</>;
}

function commitSetup(row: 'text' | 'long', title: string, onCommit: (next: string) => Promise<Result<void, AppError>>, initial: string) {
    let renderer!: TestRenderer.ReactTestRenderer;
    const element = (
        <CommitHost initial={initial} onCommit={onCommit}>
            {preference => (row === 'text' ? <PreferenceTextRow testID="row" accessibilityLabel="名称" title={title} preference={preference} /> : <PreferenceLongTextRow testID="row" accessibilityLabel="说明" title={title} preference={preference} />)}
        </CommitHost>
    );
    act(() => {
        renderer = TestRenderer.create(<UiHost>{element}</UiHost>);
    });
    return {renderer};
}

const flush = () => act(async () => {
    await Promise.resolve();
});

beforeEach(() => {
    mockShowToast.mockClear();
});

describe('PreferenceTextRow · 渲染', () => {
    it('空值显示「未填」并用 textTertiary', () => {
        const {renderer} = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" preference={draft('', jest.fn())} />);
        expect(textColor(renderer, 'ui.common.unfilled')).toBe(UI_TOKENS.textTertiary);
    });

    it('有值显示原值并用 textSecondary', () => {
        const {renderer} = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" preference={draft('智普', jest.fn())} />);
        expect(textColor(renderer, '智普')).toBe(UI_TOKENS.textSecondary);
    });

    it('secure：行上只显示 8 个圆点，不出现明文', () => {
        const {renderer} = mount(<PreferenceTextRow testID="row" accessibilityLabel="密钥" title="密钥" secure preference={draft('sk-secret-123', jest.fn())} />);
        const mask = treeText(renderer.root.findAllByType(RNText).find(n => /^[•]+$/.test(treeText(n)))!);
        expect(mask).toHaveLength(8);
        expect(treeText(renderer.root)).not.toContain('sk-secret-123');
    });

    it('helpWhenSet：有值时显示它，空值时显示 help', () => {
        const set = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" help="空时的说明" helpWhenSet="有值的说明" preference={draft('a', jest.fn())} />).renderer;
        expect(textNode(set, '有值的说明')).toBeDefined();
        expect(textNode(set, '空时的说明')).toBeUndefined();
        const empty = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" help="空时的说明" helpWhenSet="有值的说明" preference={draft('', jest.fn())} />).renderer;
        expect(textNode(empty, '空时的说明')).toBeDefined();
        expect(textNode(empty, '有值的说明')).toBeUndefined();
    });

    it('preference 为 undefined：显示「未填」、行置灰、不可点', () => {
        const {renderer} = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" preference={undefined} />);
        expect(textNode(renderer, 'ui.common.unfilled')).toBeDefined();
        expect(styleOf(rowOf(renderer)).opacity).toBe(0.45);
        expect(rowPressable(renderer).props.onPress).toBeUndefined();
    });
});

describe('PreferenceTextRow · 交互', () => {
    const setup = (props: Partial<React.ComponentProps<typeof PreferenceTextRow>> = {}, value = '') => {
        const onChange = jest.fn();
        const view = mount(<PreferenceTextRow testID="row" accessibilityLabel="名称" title="名称" dialogTitle="名称" preference={draft(value, onChange)} {...props} />);
        const open = () => {
            act(() => {
                rowPressable(view.renderer).props.onPress();
            });
        };
        const input = (text: string) => {
            act(() => {
                view.renderer.root.findAllByType(RNTextInput)[0].props.onChangeText(text);
            });
        };
        const confirm = () => {
            act(() => {
                view.renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.onPress?.();
            });
        };
        return {...view, onChange, open, input, confirm};
    };

    it('点行弹出居中弹窗卡片；输入后点确定 → onChange，弹窗消失；草稿模式不 toast', () => {
        const {renderer, onChange, open, input, confirm} = setup();
        open();
        expect(renderer.root.findAllByType(AppDialog).map(n => n.props.testID)).toContain('row-dialog');
        input('open.bigmodel.cn');
        confirm();
        expect(onChange).toHaveBeenCalledWith('open.bigmodel.cn');
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('validate 返回错误文案：确定按钮置灰，点它不调 onChange', () => {
        const {renderer, onChange, open, input, confirm} = setup({validate: value => (value.length < 3 ? '太短了' : undefined)});
        open();
        input('ab');
        expect(renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.disabled).toBe(true);
        confirm();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('取消：不调 onChange，Dialog 消失', () => {
        const {renderer, onChange, open, input} = setup();
        open();
        input('临时');
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.cancel')?.props.onPress?.();
        });
        expect(onChange).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
    });

    it('secure：弹窗里的 TextInput 遮挡输入', () => {
        const {renderer, open} = setup({secure: true}, 'sk-1');
        open();
        expect(renderer.root.findAllByType(RNTextInput)[0].props.secureTextEntry).toBe(true);
    });

    it('keyboardType：透传给弹窗输入框；不传是 default', () => {
        const numeric = setup({keyboardType: 'number-pad'}, '6');
        numeric.open();
        expect(numeric.renderer.root.findAllByType(RNTextInput)[0].props.keyboardType).toBe('number-pad');
        const plain = setup({}, '文本');
        plain.open();
        expect(plain.renderer.root.findAllByType(RNTextInput)[0].props.keyboardType).toBe('default');
    });

    it('autoCapitalize / autoCorrect：透传给弹窗输入框（ID、地址类字段关掉自动大写与更正）；不传是 undefined（用 paper 默认）', () => {
        const raw = setup({autoCapitalize: 'none', autoCorrect: false}, 'my_server');
        raw.open();
        const input = raw.renderer.root.findAllByType(RNTextInput)[0].props;
        expect(input.autoCapitalize).toBe('none');
        expect(input.autoCorrect).toBe(false);
        const plain = setup();
        plain.open();
        const defaults = plain.renderer.root.findAllByType(RNTextInput)[0].props;
        expect(defaults.autoCapitalize).toBeUndefined();
        expect(defaults.autoCorrect).toBeUndefined();
    });

    it('输入与现值相同：不调 onChange、不 toast', () => {
        const {onChange, open, input, confirm} = setup({}, '同值');
        open();
        input('同值');
        confirm();
        expect(onChange).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});

describe('PreferenceTextRow · 立即生效', () => {
    it('发起时 toast「已保存」；成功后父级追上，值保持新值', async () => {
        let resolve!: (r: Result<void, AppError>) => void;
        const onCommit = jest.fn().mockImplementationOnce(() => new Promise<Result<void, AppError>>(res => { resolve = res; }));
        const {renderer} = commitSetup('text', '名称', onCommit, '旧');
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        act(() => {
            renderer.root.findAllByType(RNTextInput)[0].props.onChangeText('新');
        });
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.onPress?.();
        });
        expect(onCommit).toHaveBeenCalledWith('新');
        expect(mockShowToast).toHaveBeenLastCalledWith('ui.common.field_saved|名称', {kind: 'success'});
        expect(styleOf(rowOf(renderer)).opacity).not.toBe(0.45);
        await act(async () => {
            resolve(Result.ok(undefined));
        });
        expect(textNode(renderer, '新')).toBeDefined();
        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });

    it('失败：值回到旧值，再 toast「设置失败」', async () => {
        const error = new AppError('KKV_NOT_FOUND', {detail: 'x'});
        const onCommit = jest.fn().mockResolvedValue(Result.err(error));
        const {renderer} = commitSetup('text', '名称', onCommit, '旧');
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        act(() => {
            renderer.root.findAllByType(RNTextInput)[0].props.onChangeText('新');
        });
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.onPress?.();
        });
        expect(textNode(renderer, '新')).toBeDefined();
        await flush();
        expect(textNode(renderer, '旧')).toBeDefined();
        expect(textNode(renderer, '新')).toBeUndefined();
        expect(mockShowToast).toHaveBeenNthCalledWith(1, 'ui.common.field_saved|名称', {kind: 'success'});
        expect(mockShowToast).toHaveBeenNthCalledWith(2, expect.stringContaining('ui.common.set_failed'), {kind: 'error'});
    });
});

describe('PreferenceLongTextRow · 渲染与交互', () => {
    const setup = (props: Partial<React.ComponentProps<typeof PreferenceLongTextRow>> = {}, value = '') => {
        const onChange = jest.fn();
        const view = mount(<PreferenceLongTextRow testID="row" accessibilityLabel="说明" title="说明" preference={draft(value, onChange)} {...props} />);
        const open = () => {
            act(() => {
                rowPressable(view.renderer).props.onPress();
            });
        };
        const input = (text: string) => {
            act(() => {
                view.renderer.root.findByProps({testID: 'row-editor-input'}).props.onChangeText(text);
            });
        };
        const done = () => {
            act(() => {
                view.renderer.root.findAllByType(PaperButton).find(n => n.props.testID === 'row-editor-done')?.props.onPress?.();
            });
        };
        return {...view, onChange, open, input, done};
    };

    it('空值显示「未填」；短值原样；含换行的值折成单行', () => {
        expect(textNode(setup().renderer, 'ui.common.unfilled')).toBeDefined();
        expect(textNode(setup({}, '国内直连，速度稳定。').renderer, '国内直连，速度稳定。')).toBeDefined();
        expect(textNode(setup({}, '第一行\n第二行').renderer, '第一行 第二行')).toBeDefined();
    });

    it('点行进编辑页：回填当前值，改后点完成 → onChange 并关闭', () => {
        const {renderer, onChange, open, input, done} = setup({}, '旧说明');
        open();
        expect(renderer.root.findByProps({testID: 'row-editor-input'}).props.value).toBe('旧说明');
        input('新说明');
        done();
        expect(onChange).toHaveBeenCalledWith('新说明');
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
    });

    it('placeholder：透传给编辑页输入区；不传是 undefined', () => {
        const withHint = setup({placeholder: 'https://example.com/mcp'});
        withHint.open();
        expect(withHint.renderer.root.findByProps({testID: 'row-editor-input'}).props.placeholder).toBe('https://example.com/mcp');
        const plain = setup();
        plain.open();
        expect(plain.renderer.root.findByProps({testID: 'row-editor-input'}).props.placeholder).toBeUndefined();
    });

    it('autoCapitalize / autoCorrect：透传给编辑页输入区', () => {
        const raw = setup({autoCapitalize: 'none', autoCorrect: false}, 'https://example.com');
        raw.open();
        const input = raw.renderer.root.findByProps({testID: 'row-editor-input'}).props;
        expect(input.autoCapitalize).toBe('none');
        expect(input.autoCorrect).toBe(false);
    });

    it('点右上返回键：不调 onChange，页面关闭，值不变', () => {
        const {renderer, onChange, open, input} = setup({}, '旧说明');
        open();
        input('临时');
        act(() => {
            renderer.root.findByProps({testID: 'row-editor-back'}).props.onPress();
        });
        expect(onChange).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType(Modal)).toHaveLength(0);
        expect(textNode(renderer, '旧说明')).toBeDefined();
    });

    it('草稿模式不 toast；有值时不显示 help', () => {
        const {onChange, open, done} = setup({help: '说明的说明'}, '旧说明');
        open();
        done();
        expect(onChange).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(textNode(mount(<PreferenceLongTextRow testID="row" accessibilityLabel="说明" title="说明" help="说明的说明" preference={draft('x', jest.fn())} />).renderer, '说明的说明')).toBeUndefined();
    });

    it('validate 返回错误：toast 该文案，不调 onChange，编辑页不关', () => {
        const {renderer, onChange, open, done} = setup({validate: value => (value.length < 3 ? '至少三个字' : undefined)}, '旧');
        open();
        act(() => {
            renderer.root.findByProps({testID: 'row-editor-input'}).props.onChangeText('ab');
        });
        done();
        expect(mockShowToast).toHaveBeenCalledWith('至少三个字', {kind: 'error'});
        expect(onChange).not.toHaveBeenCalled();
        expect(renderer.root.findByProps({testID: 'row-editor-input'})).toBeDefined();
    });
});

describe('PreferenceLongTextRow · 立即生效', () => {
    it('点完成 toast「已保存」', async () => {
        const onCommit = jest.fn().mockResolvedValue(Result.ok(undefined));
        const {renderer} = commitSetup('long', '说明', onCommit, '旧');
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        act(() => {
            renderer.root.findByProps({testID: 'row-editor-input'}).props.onChangeText('新');
        });
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => n.props.testID === 'row-editor-done')?.props.onPress?.();
        });
        expect(onCommit).toHaveBeenCalledWith('新');
        expect(mockShowToast).toHaveBeenLastCalledWith('ui.common.field_saved|说明', {kind: 'success'});
        await flush();
    });
});

describe('PreferenceLongTextRow · 编辑页的键盘避让按平台分支', () => {
    const originalOS = Platform.OS;
    const editor = () => mount(<PreferenceLongTextRow testID="row" accessibilityLabel="说明" title="说明" preference={draft('旧说明', jest.fn())} />);
    afterEach(() => {
        Platform.OS = originalOS;
    });

    // Android：RN Modal 的独立窗口自带 adjustResize，这里不再套第二层避让。
    it('android：没有 KeyboardAvoidingView，输入区与「完成」都在', () => {
        Platform.OS = 'android';
        const {renderer} = editor();
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        expect(renderer.root.findAllByType(KeyboardAvoidingView)).toHaveLength(0);
        expect(renderer.root.findByProps({testID: 'row-editor-input'})).toBeDefined();
        expect(renderer.root.findByProps({testID: 'row-editor-done'})).toBeDefined();
    });

    it('ios：KeyboardAvoidingView 存在且 behavior 为 padding', () => {
        Platform.OS = 'ios';
        const {renderer} = editor();
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        const avoiding = renderer.root.findAllByType(KeyboardAvoidingView);
        expect(avoiding).toHaveLength(1);
        expect(avoiding[0].props.behavior).toBe('padding');
    });

    it('返回键是单线图标 back，不再是 TabIcons 的 BackIcon', () => {
        const {renderer} = editor();
        act(() => {
            rowPressable(renderer).props.onPress();
        });
        expect(renderer.root.findByProps({testID: 'row-editor-back'}).findAllByType(LineIcon)[0].props.name).toBe('back');
        expect(renderer.root.findAllByType(BackIcon)).toHaveLength(0);
    });
});

describe('源码约束', () => {
    const dir = join(__dirname, '../../src/ui');
    const files = ['preference-row/PreferenceTextRow.tsx', 'preference-row/PreferenceLongTextRow.tsx', 'preference-row/PreferenceTextEditorScreen.tsx', 'dialog/TextInputDialog.tsx'];
    it('不写颜色字面量，不碰 Services / lib 业务层', () => {
        for (const file of files) {
            const source = readFileSync(join(dir, file), 'utf8');
            expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            expect(source).not.toMatch(/\brgba?\s*\(/);
            expect(source).not.toMatch(/Services\.get/);
            expect(source).not.toMatch(/@\/lib\/(screens|components|hooks|service|manager|repository)\//);
        }
    });
});
