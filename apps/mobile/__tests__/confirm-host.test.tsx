/**
 * ConfirmHost（shell/providers/ConfirmHost.tsx）的渲染接线：
 * lib/app-confirm 的命令式调用被渲染成 ConfirmDialog，两按钮 / 三按钮 / 单按钮
 * 的按钮接线和 promise 回填都对着真实组件树断言（PaperButton 按文案定位）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Button as PaperButton} from 'react-native-paper';
import {AppConfirm, type AppConfirmChoice} from '@/lib/app-confirm';
import {ConfirmHost} from '@/shell/providers/ConfirmHost';
import {UiHost, treeText} from './helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<Record<string, unknown>>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

function renderHost(): TestRenderer.ReactTestRenderer {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <UiHost>
                <ConfirmHost />
            </UiHost>,
        );
    });
    return renderer;
}

/** 宿主没在展示弹窗时树里没有 PaperButton。 */
function buttonsOf(renderer: TestRenderer.ReactTestRenderer): string[] {
    return renderer.root.findAllByType(PaperButton).map(node => treeText(node));
}

async function pressButton(renderer: TestRenderer.ReactTestRenderer, label: string): Promise<void> {
    const button = renderer.root.findAllByType(PaperButton).find(node => treeText(node) === label);
    expect(button).toBeDefined();
    await act(async () => {
        button!.props.onPress();
        await Promise.resolve();
        await Promise.resolve();
    });
}

async function pick(request: Parameters<typeof AppConfirm.confirm>[0]): Promise<{renderer: TestRenderer.ReactTestRenderer; promise: Promise<AppConfirmChoice>}> {
    const renderer = renderHost();
    let promise: Promise<AppConfirmChoice> = Promise.resolve(null);
    await act(async () => {
        promise = AppConfirm.confirm(request);
        await Promise.resolve();
    });
    return {renderer, promise};
}

beforeEach(() => {
    AppConfirm.registerSink(null);
});

afterEach(() => {
    AppConfirm.registerSink(null);
});

describe('ConfirmHost（确认弹窗宿主）', () => {
    it('两按钮：挂载前树是空的；弹「删除」确认后取消/删除两颗按钮在场，按确认回填 confirm 并收起', async () => {
        const renderer = renderHost();
        expect(renderer.root.findAllByType(PaperButton)).toHaveLength(0);

        let promise: Promise<AppConfirmChoice> = Promise.resolve(null);
        await act(async () => {
            promise = AppConfirm.confirm({title: '删除服务商', message: '确定删除？', cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
            await Promise.resolve();
        });
        expect(buttonsOf(renderer)).toEqual(['取消', '删除']);

        await pressButton(renderer, '删除');
        await expect(promise).resolves.toBe('confirm');
        expect(renderer.root.findAllByType(PaperButton)).toHaveLength(0);
    });

    it('两按钮：按取消回填 cancel', async () => {
        const {renderer, promise} = await pick({title: 't', cancel: {label: '取消'}, confirm: {label: '删除'}});
        await pressButton(renderer, '取消');
        await expect(promise).resolves.toBe('cancel');
    });

    it('单按钮纯告知：不渲染取消钮，只有告知钮；按钮回填 confirm', async () => {
        const {renderer, promise} = await pick({title: '回滚被阻止', message: 'run 在途', confirm: {label: '明白了'}});
        expect(buttonsOf(renderer)).toEqual(['明白了']);

        await pressButton(renderer, '明白了');
        await expect(promise).resolves.toBe('confirm');
    });

    it('三按钮：取消 / 稍后 / 去下载 三颗在场，中间位回填 middle', async () => {
        const {renderer, promise} = await pick({title: '发现新版本', cancel: {label: '取消'}, middle: {label: '稍后'}, confirm: {label: '去下载'}});
        expect(buttonsOf(renderer)).toEqual(['取消', '稍后', '去下载']);

        await pressButton(renderer, '稍后');
        await expect(promise).resolves.toBe('middle');
    });

    it('三按钮：确认位回填 confirm，标题与正文渲染在卡片里', async () => {
        const {renderer, promise} = await pick({title: '发现新版本', message: 'v9.9.9', cancel: {label: '取消'}, middle: {label: '稍后'}, confirm: {label: '去下载'}});
        expect(treeText(renderer.root.findByProps({accessibilityRole: 'header'}))).toBe('发现新版本');
        expect(treeText(renderer.root)).toContain('v9.9.9');

        await pressButton(renderer, '去下载');
        await expect(promise).resolves.toBe('confirm');
    });

    it('宿主卸载时在途弹窗随之消失，promise 按 null 收场', async () => {
        const {renderer, promise} = await pick({title: 't', cancel: {label: '取消'}, confirm: {label: '删除'}});
        expect(buttonsOf(renderer)).toHaveLength(2);

        await act(async () => {
            renderer.unmount();
            await Promise.resolve();
            await Promise.resolve();
        });
        await expect(promise).resolves.toBeNull();
    });

    it('并发：后到的请求覆盖先到的（先到的按 null 收场，按钮换成最新一组）', async () => {
        const renderer = renderHost();
        let first: Promise<AppConfirmChoice> = Promise.resolve(null);
        let second: Promise<AppConfirmChoice> = Promise.resolve(null);
        await act(async () => {
            first = AppConfirm.confirm({title: '第一问', cancel: {label: '取消'}, confirm: {label: '确认'}});
            await Promise.resolve();
        });
        expect(buttonsOf(renderer)).toEqual(['取消', '确认']);

        await act(async () => {
            second = AppConfirm.confirm({title: '第二问', cancel: {label: '取消'}, middle: {label: '稍后'}, confirm: {label: '确认'}});
            await Promise.resolve();
        });
        await expect(first).resolves.toBeNull();
        expect(buttonsOf(renderer)).toEqual(['取消', '稍后', '确认']);

        await pressButton(renderer, '确认');
        await expect(second).resolves.toBe('confirm');
    });
});
