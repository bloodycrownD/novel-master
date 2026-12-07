/**
 * ui/preference-row 长文本盒行（PreferenceLongTextBoxRow）：标题行 + 铅笔 + 只读文本区，
 * 点铅笔或文本区弹多行 TextInputDialog。锁定：已填值全文展示不截断、空值占位、
 * 两个入口都开窗、确认回传新值（draft onChange / commit onCommit + toast）、取消不改、
 * validate 拦截、preference 未读到时置灰不可点。
 * coreT 在 jest 下回显 key（带参数写成 `key|name`），样式取真实浅色 token。
 */
import React, {useState} from 'react';
import {beforeEach, describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {AppError, Result} from '@novel-master/core/errors';
import {StyleSheet, Text as RNText, TextInput as RNTextInput} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {AppDialog} from '@/ui/dialog/AppDialog';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {UiHost, UI_TOKENS, treeText} from '../helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('@/i18n/core', () => ({coreT: ({key, params}: {key: string; params?: Record<string, string>}) => (params ? `${key}|${params.name ?? ''}` : key)}));
const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

function styleOf(node: TestRenderer.ReactTestInstance) {
    const s = node.props.style;
    return StyleSheet.flatten(typeof s === 'function' ? s({pressed: false}) : s);
}

/** 行根节点（宿主 View）：findByProps 会先撞上同 testID 的复合组件自身，所以只取宿主节点。 */
function rowHost(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll(n => typeof n.type === 'string' && n.props.testID === 'row')[0];
}

/** 带该 testID 且挂了按压回调的最外层节点（铅笔 / 文本区）；只读态返回 undefined。 */
function pressableOf(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    return renderer.root.findAll(n => n.props.testID === testID && typeof n.type === 'function' && typeof n.props.onPress === 'function')[0];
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
    return renderer;
}

const draft = <T,>(value: T, onChange: (next: T) => void) => ({mode: 'draft', value, onChange}) as const;

const setup = (props: Partial<React.ComponentProps<typeof PreferenceLongTextBoxRow>> = {}, value = '') => {
    const onChange = jest.fn();
    const renderer = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" preference={draft(value, onChange)} {...props} />);
    const openByEdit = () => {
        act(() => {
            pressableOf(renderer, 'row-edit')!.props.onPress();
        });
    };
    const openByBox = () => {
        act(() => {
            pressableOf(renderer, 'row-box')!.props.onPress();
        });
    };
    const input = (text: string) => {
        act(() => {
            renderer.root.findAllByType(RNTextInput)[0].props.onChangeText(text);
        });
    };
    const pressDialogButton = (label: string) => {
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === label)?.props.onPress?.();
        });
    };
    return {renderer, onChange, openByEdit, openByBox, input, confirm: () => pressDialogButton('ui.common.confirm'), cancel: () => pressDialogButton('ui.common.cancel')};
};

/** 立即生效宿主：模拟页面「落盘成功后父级追上」。 */
function CommitHost({initial, onCommit, children}: {initial: string; onCommit: (next: string) => Promise<Result<void, AppError>>; children: (preference: {mode: 'commit'; value: string; onCommit: (next: string) => Promise<Result<void, AppError>>}) => React.ReactNode}) {
    const [value, setValue] = useState(initial);
    return <>{children({mode: 'commit', value, onCommit: async next => { const result = await onCommit(next); if (result.ok) setValue(next); return result; }})}</>;
}

const flush = () => act(async () => {
    await Promise.resolve();
});

beforeEach(() => {
    mockShowToast.mockClear();
});

describe('PreferenceLongTextBoxRow · 渲染', () => {
    it('已填值全文展示在文本区（含换行原样保留），Text 不带 numberOfLines（不截断），值文字一律次级淡灰（只读展示，同禁用输入框观感）', () => {
        const value = '博查（POST）：搜索词字段 query（必传，字符串）；\n可选 count（1..50）、freshness。';
        const renderer = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" preference={draft(value, jest.fn())} />);
        const node = textNode(renderer, value);
        expect(node).toBeDefined();
        expect(node?.props.numberOfLines).toBeUndefined();
        expect(textColor(renderer, value)).toBe(UI_TOKENS.textSecondary);
    });

    it('文本区是输入框同款填充：底色 surfaceVariant、圆角 fieldCornerRadius', () => {
        const renderer = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" preference={draft('x', jest.fn())} />);
        const box = renderer.root.findByProps({testID: 'row-box'});
        const style = styleOf(box);
        expect(style.backgroundColor).toBe(UI_TOKENS.surfaceVariant);
        expect(style.borderRadius).toBe(UI_TOKENS.fieldCornerRadius);
    });

    it('没填显示占位并用 textTertiary；不传 placeholder 显示「未填」', () => {
        const withHint = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" placeholder="写给模型的参数说明" preference={draft('', jest.fn())} />);
        expect(textNode(withHint, '写给模型的参数说明')).toBeDefined();
        expect(textColor(withHint, '写给模型的参数说明')).toBe(UI_TOKENS.textTertiary);
        const plain = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" preference={draft('', jest.fn())} />);
        expect(textNode(plain, 'ui.common.unfilled')).toBeDefined();
    });

    it('preference 为 undefined：显示「未填」、整行置灰、铅笔与文本区都不可点', () => {
        const renderer = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" />);
        expect(textNode(renderer, 'ui.common.unfilled')).toBeDefined();
        expect(styleOf(rowHost(renderer)).opacity).toBe(0.45);
        expect(pressableOf(renderer, 'row-edit')).toBeUndefined();
        expect(pressableOf(renderer, 'row-box')).toBeUndefined();
    });

    it('disabled：铅笔与文本区不可点，全文仍展示且文字是明确的次级灰（不靠透明度压淡）', () => {
        const renderer = mount(<PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" disabled preference={draft('只读说明', jest.fn())} />);
        expect(pressableOf(renderer, 'row-edit')).toBeUndefined();
        expect(pressableOf(renderer, 'row-box')).toBeUndefined();
        expect(textNode(renderer, '只读说明')).toBeDefined();
        expect(textColor(renderer, '只读说明')).toBe(UI_TOKENS.textSecondary);
    });
});

describe('PreferenceLongTextBoxRow · 交互', () => {
    it('点铅笔弹出多行弹窗：回填当前值，输入区允许换行（回车不提交）、placeholder 透传', () => {
        const {renderer, openByEdit} = setup({placeholder: '写给模型的参数说明'}, '旧说明');
        openByEdit();
        expect(renderer.root.findAllByType(AppDialog).map(n => n.props.testID)).toContain('row-dialog');
        const inputProps = renderer.root.findAllByType(RNTextInput)[0].props;
        expect(inputProps.value).toBe('旧说明');
        expect(inputProps.placeholder).toBe('写给模型的参数说明');
        expect(inputProps.blurOnSubmit).toBe(false);
        expect(inputProps.returnKeyType).toBe('default');
    });

    it('点文本区同样弹窗', () => {
        const {renderer, openByBox} = setup({}, '旧说明');
        openByBox();
        expect(renderer.root.findAllByType(AppDialog).map(n => n.props.testID)).toContain('row-dialog');
    });

    it('输入后点确定 → onChange 回传新值，弹窗关闭；草稿模式不 toast', () => {
        const {renderer, onChange, openByEdit, input, confirm} = setup({}, '旧说明');
        openByEdit();
        input('第一行\n第二行');
        confirm();
        expect(onChange).toHaveBeenCalledWith('第一行\n第二行');
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('取消：不回传，弹窗关闭，文本区还是旧值', () => {
        const {renderer, onChange, openByEdit, input, cancel} = setup({}, '旧说明');
        openByEdit();
        input('临时改动');
        cancel();
        expect(onChange).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(0);
        expect(textNode(renderer, '旧说明')).toBeDefined();
        expect(textNode(renderer, '临时改动')).toBeUndefined();
    });

    it('输入与现值相同：不回传、不 toast', () => {
        const {onChange, openByEdit, input, confirm} = setup({}, '同值');
        openByEdit();
        input('同值');
        confirm();
        expect(onChange).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('validate 返回错误文案：确定按钮置灰，点它不回传、弹窗不关', () => {
        const {renderer, onChange, openByEdit, input, confirm} = setup({validate: value => (value.length < 3 ? '太短了' : undefined)});
        openByEdit();
        input('ab');
        expect(renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.disabled).toBe(true);
        confirm();
        expect(onChange).not.toHaveBeenCalled();
        expect(renderer.root.findAllByType(AppDialog)).toHaveLength(1);
    });

    it('autoCapitalize / autoCorrect：透传给弹窗输入区（地址类字段关掉自动大写与更正）', () => {
        const {renderer, openByEdit} = setup({autoCapitalize: 'none', autoCorrect: false}, 'x');
        openByEdit();
        const inputProps = renderer.root.findAllByType(RNTextInput)[0].props;
        expect(inputProps.autoCapitalize).toBe('none');
        expect(inputProps.autoCorrect).toBe(false);
    });
});

describe('PreferenceLongTextBoxRow · 立即生效', () => {
    it('点确定发起 onCommit 并 toast「已保存」；成功后父级追上，文本区显示新值', async () => {
        const onCommit = jest.fn().mockResolvedValue(Result.ok(undefined));
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <UiHost>
                    <CommitHost initial="旧说明" onCommit={onCommit}>
                        {preference => <PreferenceLongTextBoxRow testID="row" accessibilityLabel="说明" title="说明" preference={preference} />}
                    </CommitHost>
                </UiHost>,
            );
        });
        act(() => {
            pressableOf(renderer, 'row-edit')!.props.onPress();
        });
        act(() => {
            renderer.root.findAllByType(RNTextInput)[0].props.onChangeText('新说明');
        });
        act(() => {
            renderer.root.findAllByType(PaperButton).find(n => treeText(n) === 'ui.common.confirm')?.props.onPress?.();
        });
        expect(onCommit).toHaveBeenCalledWith('新说明');
        expect(mockShowToast).toHaveBeenLastCalledWith('ui.common.field_saved|说明', {kind: 'success'});
        await flush();
        expect(textNode(renderer, '新说明')).toBeDefined();
    });
});

describe('源码约束', () => {
    const file = join(__dirname, '../../src/ui/preference-row/PreferenceLongTextBoxRow.tsx');
    it('不写颜色字面量，不碰 Services / lib 业务层', () => {
        const source = readFileSync(file, 'utf8');
        expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(source).not.toMatch(/\brgba?\s*\(/);
        expect(source).not.toMatch(/Services\.get/);
        expect(source).not.toMatch(/@\/lib\/(screens|components|hooks|service|manager|repository)\//);
    });
});
