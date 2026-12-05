import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {StyleSheet, Text, View} from 'react-native';
import {AppToast} from '@/lib/app-toast';
import {ToastHost} from '@/shell/providers/ToastHost';
import {useToast} from '@/ui/toast/toast-context';
import {UI_TOKENS, UiHost, treeText} from '../helpers/ui-test-utils';

jest.mock('@/lib/components/chrome/AppHeader', () => ({APP_HEADER_CONTENT_HEIGHT: 48}));
jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

type Probe = {last: string | undefined; showToast: ReturnType<typeof useToast>['showToast']};
let probe: Probe;

function Probe() {
    const {showToast} = useToast();
    probe = {last: undefined, showToast};
    return null;
}

/** 卡片本体（testID 挂在它上面）的样式（数组拍平）。 */
function cardStyleOf(renderer: TestRenderer.ReactTestRenderer) {
    const host = renderer.root.findAllByProps({testID: 'toast-message'}).find(n => n.type === View);
    return StyleSheet.flatten(host?.props.style) as Record<string, unknown>;
}

function render() {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <ToastHost>
                    <Probe />
                </ToastHost>
            </UiHost>,
        );
    });
    return renderer;
}

describe('ToastHost（顶部提示卡片）', () => {
    it('没有提示时不渲染卡片；弹一条后文字在、圆角 16、贴在顶部标题栏下方 10', () => {
        const renderer = render();
        expect(renderer.root.findAllByProps({testID: 'toast-message'})).toHaveLength(0);
        act(() => {
            probe.showToast('已导出 大纲.md');
        });
        expect(treeText(renderer.root.findByProps({testID: 'toast-message'}))).toContain('已导出 大纲.md');
        const style = cardStyleOf(renderer);
        expect(style.borderRadius).toBe(16);
        expect(style.top).toBe(0 + 48 + 10);
    });

    it('配色按种类分：info 白卡、success 浅绿底配绿图标、error 浅红底配红叹号；不传种类按 info', () => {
        const renderer = render();
        const snapshot = () => {
            const card = cardStyleOf(renderer);
            const texts = renderer.root.findAllByType(Text).map(n => StyleSheet.flatten(n.props.style).color);
            return `${card.backgroundColor}|${texts.join(',')}`;
        };
        act(() => {
            probe.showToast('已删除，可撤销');
        });
        expect(snapshot()).toBe(`${UI_TOKENS.surfaceElevated}|${UI_TOKENS.text}`);
        act(() => {
            probe.showToast('已保存', {kind: 'success'});
        });
        expect(snapshot()).toBe(`${UI_TOKENS.successContainer}|${UI_TOKENS.onSuccessContainer}`);
        act(() => {
            probe.showToast('导出失败：空间不足', {kind: 'error'});
        });
        expect(snapshot()).toBe(`${UI_TOKENS.errorContainer}|${UI_TOKENS.onErrorContainer}`);
        // 成功 / 失败卡的图标各自是绿勾 / 红叹号；info 是信息图标。
        act(() => {
            probe.showToast('x', {kind: 'success'});
        });
        expect(renderer.root.findAllByProps({name: 'check-circle'})).not.toHaveLength(0);
        act(() => {
            probe.showToast('x', {kind: 'error'});
        });
        expect(renderer.root.findAllByProps({name: 'alert-circle'})).not.toHaveLength(0);
    });

    it('带操作按钮：按钮文字与卡片图标同色（error 卡是 danger），点按钮执行回调并收起', () => {
        const renderer = render();
        const onAction = jest.fn();
        act(() => {
            probe.showToast('删除失败', {kind: 'error', actionLabel: '重试', onAction});
        });
        const button = renderer.root.findAll(n => treeText(n) === '重试' && n.type !== Text)[0];
        expect(StyleSheet.flatten(button.props.style({pressed: false})[1]).backgroundColor).toBe('#FF3B3024');
        act(() => {
            button.props.onPress();
        });
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(renderer.root.findAllByProps({testID: 'toast-message'})).toHaveLength(0);
    });

    it('service 层的桥 AppToast.show 带种类时也走同一套配色', () => {
        const renderer = render();
        act(() => {
            AppToast.show('同步完成', 'success');
        });
        expect(cardStyleOf(renderer).backgroundColor).toBe(UI_TOKENS.successContainer);
    });
});
