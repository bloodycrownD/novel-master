/**
 * T-M6（Step 11）：SessionRow 的占位行交互——复制中的行点击不触发 onPress、
 * 失败的行显示「删除」一键入口；普通行点击照常；批量态勾选不受占位限制。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type { Session } from '@novel-master/core/model/session';
import {SessionRow} from '@/components/chat/SessionRow';
import type {ThemeTokens} from '@/ui/theme/tokens';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (jest.requireActual('@/ui/theme/tokens') as {lightTheme: ThemeTokens}).lightTheme,
    }),
}));
// paper 的 Menu 靠原生量测与动画时序挂载内容且依赖 safe-area；这里换成「visible 即渲染 children」的替身（同 project-drawer.test.tsx），只测锚点与属性。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));
jest.mock('react-native-paper', () => {
    const actual = jest.requireActual('react-native-paper') as {
        Menu: {Item: unknown};
    } & Record<string, unknown>;
    const {View} = require('react-native') as typeof import('react-native');
    const Menu = (props: {
        visible: boolean;
        anchor?: React.ReactNode;
        children?: React.ReactNode;
        testID?: string;
    }) => (
        <View testID={props.testID}>
            {props.anchor}
            {props.visible ? props.children : null}
        </View>
    );
    Menu.Item = actual.Menu.Item;
    return {...actual, Menu};
});

/** 本文件挂过的 renderer；统一在 afterEach 里于 act 内卸载。 */
const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

function makeSession(overrides: Partial<Session> = {}): Session {
    return {
        id: 's1',
        projectId: 'p1',
        title: '会话一',
        parentSessionId: null,
        createdAtMs: 1,
        updatedAtMs: 2,
        deletedAtMs: null,
        agentConfig: null,
        copyStatus: null,
        copySourceSessionId: null,
        copySourceSeq: null,
        ...overrides,
    };
}

type RenderOverrides = {
    batchActive?: boolean;
    selected?: boolean;
    onDelete?: () => void;
};

function renderRow(session: Session, overrides: RenderOverrides = {}) {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    const onMenu = jest.fn();
    const onMenuDismiss = jest.fn();
    const onMenuSelect = jest.fn();
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(
            <SessionRow
                session={session}
                meta="5 分钟前"
                isCurrent={false}
                batchActive={overrides.batchActive ?? false}
                selected={overrides.selected ?? false}
                badges={[]}
                onPress={onPress}
                onLongPress={onLongPress}
                onMenu={onMenu}
                menuVisible={false}
                menuRunning={false}
                menuCopyBlocked={session.copyStatus != null}
                onMenuDismiss={onMenuDismiss}
                onMenuSelect={onMenuSelect}
                onDelete={overrides.onDelete}
            />,
        );
    });
    mounted.push(renderer);
    return {renderer, onPress, onLongPress, onMenu, onMenuDismiss, onMenuSelect};
}

/** 整张卡片就是一个 Pressable（testID 带 session-row- 前缀），onPress 直接挂在它上面。 */
function pressRow(renderer: TestRenderer.ReactTestRenderer) {
    renderer.root.find(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('session-row-') && node.props.onPress != null).props.onPress();
}

describe('SessionRow 占位行交互（T-M6）', () => {
    it("copyStatus='copying' 的行点击不触发 onPress", () => {
        const {renderer, onPress} = renderRow(makeSession({copyStatus: 'copying'}));
        pressRow(renderer);
        expect(onPress).not.toHaveBeenCalled();
    });

    it("copyStatus='failed' 的行点击同样不触发 onPress", () => {
        const {renderer, onPress} = renderRow(makeSession({copyStatus: 'failed'}));
        pressRow(renderer);
        expect(onPress).not.toHaveBeenCalled();
    });

    it('普通行点击触发 onPress', () => {
        const {renderer, onPress} = renderRow(makeSession());
        pressRow(renderer);
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('批量态下占位行点击触发 onPress（勾选删除占位是合法操作）', () => {
        const {renderer, onPress} = renderRow(makeSession({copyStatus: 'copying'}), {batchActive: true});
        pressRow(renderer);
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it("failed 行显示「删除」一键入口，普通行不显示", () => {
        const failedDelete = jest.fn();
        const failed = renderRow(makeSession({id: 'sf', copyStatus: 'failed'}), {onDelete: failedDelete});
        const deleteButton = failed.renderer.root.findByProps({testID: 'session-row-delete-sf'});
        deleteButton.props.onPress();
        expect(failedDelete).toHaveBeenCalledTimes(1);

        const normal = renderRow(makeSession({id: 'sn'}));
        expect(normal.renderer.root.findAllByProps({testID: 'session-row-delete-sn'})).toEqual([]);
    });

    it('行与菜单的 testID 按 session id 命名', () => {
        const {renderer} = renderRow(makeSession({id: 'sx'}));
        expect(renderer.root.findAllByProps({testID: 'session-row-sx'}).length).toBeGreaterThan(0);
        expect(renderer.root.findAllByProps({testID: 'session-row-menu-sx'}).length).toBeGreaterThan(0);
    });
});
