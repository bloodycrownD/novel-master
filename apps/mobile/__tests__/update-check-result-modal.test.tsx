/**
 * UpdateCheckResultModal（App 根的首屏更新结果弹窗）：两种结果的标题 / 正文，
 * 以及两个文字按钮的回调。按钮换成 ui Button 后，点「确定」式回调不再依赖 Pressable 的 testID 外壳，
 * 所以同时断言 testID 落在真实可点节点上。
 */
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Button as PaperButton} from 'react-native-paper';
import {UpdateCheckResultModal} from '@/components/updates/UpdateCheckResultModal';
import {coreT} from '@/lib/utils/i18n/core';
import {Tokens} from '@/ui/theme/tokens';
import {UiHost, treeText} from './helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

function mount(kind: 'up-to-date' | 'error') {
    const onClose = jest.fn();
    const onSnoozeToday = jest.fn(async () => undefined);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <UpdateCheckResultModal visible kind={kind} onClose={onClose} onSnoozeToday={onSnoozeToday} />
            </UiHost>,
        );
    });
    /** 带 testID 且挂了 onPress 的宿主节点（真正的可点目标）。 */
    const tap = (testID: string) => {
        const nodes = renderer.root.findAll(n => n.props?.testID === testID && typeof n.props.onPress === 'function');
        expect(nodes.length).toBeGreaterThanOrEqual(1);
        act(() => {
            nodes[nodes.length - 1].props.onPress();
        });
    };
    return {renderer: renderer!, onClose, onSnoozeToday, tap};
}

describe('UpdateCheckResultModal', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('已是最新：标题「版本检查」+ 正文「当前已是最新版本」', () => {
        const {renderer} = mount('up-to-date');
        const text = treeText(renderer.root);
        expect(text).toContain(coreT({key: 'ui.update.check_title'}));
        expect(text).toContain(coreT({key: 'ui.update.up_to_date'}));
        expect(text).not.toContain(coreT({key: 'ui.update.check_failed'}));
    });

    it('检查失败：标题「版本检查」+ 正文「无法检查更新，请检查网络」', () => {
        const {renderer} = mount('error');
        const text = treeText(renderer.root);
        expect(text).toContain(coreT({key: 'ui.update.check_title'}));
        expect(text).toContain(coreT({key: 'ui.update.check_failed'}));
        expect(text).not.toContain(coreT({key: 'ui.update.up_to_date'}));
    });

    it('点「今日不再提醒」调 onSnoozeToday；点关闭调 onClose', async () => {
        const {onClose, onSnoozeToday, tap} = mount('up-to-date');
        tap('update-check-result-snooze');
        await act(async () => {
            await Promise.resolve();
        });
        expect(onSnoozeToday).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();

        tap('update-check-result-close');
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onSnoozeToday).toHaveBeenCalledTimes(1);
    });

    it('两个按钮都是文字按钮（ui Button），「今日不再提醒」用主题色', () => {
        const {renderer} = mount('error');
        const buttons = renderer.root.findAllByType(PaperButton);
        const byText = (label: string) => buttons.find(n => treeText(n) === label);
        expect(byText(coreT({key: 'ui.common.close'}))?.props.mode).toBe('text');
        expect(byText(coreT({key: 'ui.update.remind_off_today'}))?.props.mode).toBe('text');
        expect(byText(coreT({key: 'ui.update.remind_off_today'}))?.props.textColor).toBe(Tokens.forMode('light').primary);
    });
});
