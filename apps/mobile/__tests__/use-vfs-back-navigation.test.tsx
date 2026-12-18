/**
 * useVfsBackNavigation 的头牌契约（c71c9b4b2）：
 * - exitFromHeader=true 且不要求 blend：不写 stackOverride（头部返回直接退出本页）；
 * - exitFromHeader=false（缺省）：override 带 onBack，子目录上翻、根目录退出；
 * - title 与 blendWithPage 经本 hook 唯一写入口与 onBack 同写，字段不丢；
 * - 硬件返回：canGoUp=true 消费事件并上翻；根目录放行（回调返回 false）。
 */
import React from 'react';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {useVfsBackNavigation} from '@/lib/hooks/vfs/useVfsBackNavigation';
import type {RootStackParamList} from '@/lib/hooks/common/types';

const mockSetStackOverride = jest.fn();
const mockAddBackHandler = jest.fn<(...args: unknown[]) => {remove: () => void}>(() => ({remove: jest.fn()}));

jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => mockSetStackOverride,
}));

jest.mock('react-native', () => ({
    BackHandler: {addEventListener: (...args: unknown[]) => mockAddBackHandler(...args)},
}));

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Options = Parameters<typeof useVfsBackNavigation>[2];

function makeNav(): Nav {
    return {goBack: jest.fn(), isFocused: jest.fn(() => true), setOptions: jest.fn()} as unknown as Nav;
}

function makeFileRef(canGoUp: boolean): React.RefObject<VfsFileManagerHandle | null> {
    return {current: {canGoUp: () => canGoUp, goUp: jest.fn()} as unknown as VfsFileManagerHandle};
}

function Harness({fileRef, nav, options}: {fileRef: React.RefObject<VfsFileManagerHandle | null>; nav: Nav; options?: Options}) {
    useVfsBackNavigation(fileRef, nav, options);
    return null;
}

function renderHook(fileRef: React.RefObject<VfsFileManagerHandle | null>, options?: Options): {nav: Nav; renderer: TestRenderer.ReactTestRenderer} {
    const nav = makeNav();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<Harness fileRef={fileRef} nav={nav} options={options} />);
    });
    return {nav, renderer};
}

describe('useVfsBackNavigation', () => {
    beforeEach(() => {
        mockSetStackOverride.mockClear();
        mockAddBackHandler.mockClear();
    });

    it('exitFromHeader=true 且不要求 blend：不写 stackOverride（头部返回直接退出本页）', () => {
        renderHook(makeFileRef(false), {exitFromHeader: true});
        expect(mockSetStackOverride).not.toHaveBeenCalled();
    });

    it('exitFromHeader=false（缺省）：override 带 onBack，子目录上翻、根目录退出', () => {
        const up = makeFileRef(true);
        const {nav} = renderHook(up);
        expect(mockSetStackOverride).toHaveBeenCalledTimes(1);
        const override = mockSetStackOverride.mock.calls[0]![0] as {onBack: () => void; blendWithPage?: boolean};
        expect(override.blendWithPage).toBeUndefined();
        act(() => {
            override.onBack();
        });
        expect(up.current!.goUp).toHaveBeenCalledTimes(1);

        const atRoot = makeFileRef(false);
        const {nav: rootNav} = renderHook(atRoot);
        const rootOverride = mockSetStackOverride.mock.calls[1]![0] as {onBack: () => void};
        act(() => {
            rootOverride.onBack();
        });
        expect(atRoot.current!.goUp).not.toHaveBeenCalled();
        expect(rootNav.goBack).toHaveBeenCalledTimes(1);
        expect(nav.goBack).not.toHaveBeenCalled();
    });

    it('title 与 blendWithPage 同写一次：字段不丢，卸载时清掉 override', () => {
        const {renderer} = renderHook(makeFileRef(false), {title: '技能文件', blendWithPage: true});
        expect(mockSetStackOverride).toHaveBeenCalledTimes(1);
        expect(mockSetStackOverride.mock.calls[0]![0]).toEqual({title: '技能文件', blendWithPage: true, onBack: expect.any(Function)});
        act(() => {
            renderer.unmount();
        });
        expect(mockSetStackOverride).toHaveBeenLastCalledWith(undefined);
    });

    it('exitFromHeader=true + blendWithPage=true（文件浏览器入口页）：只写 blendWithPage，不接管 onBack', () => {
        renderHook(makeFileRef(false), {exitFromHeader: true, blendWithPage: true});
        expect(mockSetStackOverride).toHaveBeenCalledTimes(1);
        expect(mockSetStackOverride.mock.calls[0]![0]).toEqual({blendWithPage: true});
    });

    it('硬件返回：canGoUp=true 时消费事件并上翻；根目录放行（回调返回 false）', () => {
        const up = makeFileRef(true);
        renderHook(up, {exitFromHeader: true});
        const handler = mockAddBackHandler.mock.calls[0]![1] as () => boolean;
        expect(handler()).toBe(true);
        expect(up.current!.goUp).toHaveBeenCalledTimes(1);

        const root = makeFileRef(false);
        renderHook(root, {exitFromHeader: true});
        const rootHandler = mockAddBackHandler.mock.calls[1]![1] as () => boolean;
        expect(rootHandler()).toBe(false);
        expect(root.current!.goUp).not.toHaveBeenCalled();
    });
});
