/**
 * ProvidersScreen 行菜单「重命名」（2026-12-04 追加需求）：行尾 ⋮ 菜单两项——「重命名」在上、「删除」在下；
 * 点「重命名」打开 TextInputDialog、输入框预填当前名称，点「确定」经 providers.edit({displayName})
 * 保存（与「服务商配置」页签同一保存通道），点「取消」不保存。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {TextInput as DialogInput} from 'react-native';
import {Button as PaperButton} from 'react-native-paper';
import {Result} from '@novel-master/core/common';

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

jest.mock('@react-navigation/native', () => {
    const mockReact = require('react');
    return {
        useFocusEffect: (cb: () => void | (() => void)) => {
            mockReact.useEffect(cb, []);
        },
        useNavigation: () => ({navigate: jest.fn()}),
    };
});

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({useDismissOverlaysOnBlur: (_dismiss: () => void) => undefined}));
jest.mock('@/components/context/HeaderContext', () => ({useStackOverrideSetter: () => () => undefined}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: () => undefined}));

const mockShowToast = jest.fn();
jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

const mockEdit = jest.fn();
const mockList = jest.fn(async () => Result.ok([{id: 'P1', displayName: '网关甲', protocol: 'openai', apiKeyStatus: 'set'}]));
const mockSavedList = jest.fn(async () => Result.ok([]));
jest.mock('@/lib/service/services', () => ({Services: {get: () => ({providers: {providers: {list: mockList, edit: mockEdit}, providerModels: {savedList: mockSavedList}}})}}));
// 屏幕已切 registry 取件（Services.get('providers')）：测试按槽给替身（spec §10.1），读未填槽即抛；旧 services mock 并存（双 jest.mock）。
jest.mock('@/lib/service/registry', () => ({Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)}}));
fakeServices('providers', {providers: {list: mockList, edit: mockEdit}, providerModels: {savedList: mockSavedList}});

import {ProvidersScreen} from '@/screens/providers/ProvidersScreen';
import {fakeServices} from '../test-utils/fake-services';
import {coreT} from '@/lib/utils/i18n/core';
import {treeText, UiHost, openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';

/** 冲干净 reload / edit 的 await 链。 */
async function flushAsync() {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
}

async function renderScreen() {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(<UiHost><ProvidersScreen /></UiHost>);
    });
    return renderer;
}

async function pressDialogConfirm(renderer: TestRenderer.ReactTestRenderer) {
    await act(async () => {
        renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.onPress?.();
        await flushAsync();
    });
}

describe('ProvidersScreen 行菜单「重命名」', () => {
    beforeEach(() => {
        mockShowToast.mockClear();
        mockList.mockClear();
        mockSavedList.mockClear();
        mockEdit.mockReset().mockImplementation(async (_id: string, patch: object) => Result.ok({id: 'P1', displayName: (patch as {displayName: string}).displayName, protocol: 'openai', apiKeyStatus: 'set'}));
    });

    it('行菜单两项：「重命名」在上（edit 图标）、「删除」在下；点重命名打开弹窗且预填当前名称', async () => {
        const renderer = await renderScreen();
        const card = await openPopoverMenu(renderer.root, 'provider-menu-P1', 'provider-menu-content-P1');
        expect(popoverItemLabels(card)).toEqual([coreT({key: 'ui.common.rename'}), coreT({key: 'ui.common.delete'})]);

        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.common.rename'}));
        });
        expect(treeText(renderer.root.findByProps({testID: 'provider-rename-dialog'}))).toContain(coreT({key: 'ui.provider.rename_title'}));
        expect(renderer.root.findAllByType(DialogInput)[0].props.value).toBe('网关甲');
    });

    it('确定后经 providers.edit({displayName}) 保存并重载列表；取消不调 edit', async () => {
        const renderer = await renderScreen();
        const card = await openPopoverMenu(renderer.root, 'provider-menu-P1', 'provider-menu-content-P1');
        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.common.rename'}));
            await flushAsync();
        });

        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('网关乙');
        });
        await pressDialogConfirm(renderer);
        expect(mockEdit).toHaveBeenCalledTimes(1);
        expect(mockEdit).toHaveBeenCalledWith('P1', {displayName: '网关乙'});
        // 保存成功后列表重载（reload 走 providers.list）
        expect(mockList).toHaveBeenCalledTimes(2);

        // 取消：菜单再开一次，点重命名后直接取消，不落任何改动
        const card2 = await openPopoverMenu(renderer.root, 'provider-menu-P1', 'provider-menu-content-P1');
        await act(async () => {
            pressPopoverItem(card2, coreT({key: 'ui.common.rename'}));
            await flushAsync();
        });
        await act(async () => {
            renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '取消')?.props.onPress?.();
        });
        expect(mockEdit).toHaveBeenCalledTimes(1);
    });

    it('名称空白被拦：确定置灰、不调 edit', async () => {
        const renderer = await renderScreen();
        const card = await openPopoverMenu(renderer.root, 'provider-menu-P1', 'provider-menu-content-P1');
        await act(async () => {
            pressPopoverItem(card, coreT({key: 'ui.common.rename'}));
            await flushAsync();
        });
        await act(async () => {
            renderer.root.findAllByType(DialogInput)[0].props.onChangeText('   ');
        });
        expect(renderer.root.findAllByType(PaperButton).find(node => treeText(node) === '确定')?.props.disabled).toBe(true);
        expect(mockEdit).not.toHaveBeenCalled();
    });
});
