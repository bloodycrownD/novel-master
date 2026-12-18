import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Linking} from 'react-native';
import {describe, expect, it, jest} from '@jest/globals';
import {Result} from '@novel-master/core/common';
import {AboutScreen} from '@/screens/about/AboutScreen';
import {fakeServices} from '../test-utils/fake-services';

const mockUpdates = {
    app: {version: '0.0.0-test', links: {repo: 'https://repo', releases: 'https://releases', license: 'https://license'}},
    readAboutState: jest.fn(async () => ({autoCheck: true, lastStatus: undefined, lastRemote: undefined})),
    setAutoCheck: jest.fn(async (_next: boolean): Promise<Result<void, Error>> => Result.ok(undefined)),
    check: {check: jest.fn()},
    persistFailed: jest.fn(async () => undefined),
    persistResult: jest.fn(async () => undefined),
    dismiss: jest.fn(async () => undefined),
};

// AboutScreen 已切 registry 取件（Container.get('updates')）：测试按槽给替身（spec §10.1）。
jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('updates', mockUpdates);

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

const mockShowToast = jest.fn();
// 偏好行组件的提示通道与页面共用同一个 mock。
jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));
// SettingsPage 读底部安全区；测试里没有 SafeAreaProvider，给固定 insets。
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

/** 递归收集渲染树里全部展示文本（避开 toJSON 的循环引用）。 */
function treeText(node: TestRenderer.ReactTestInstance | string | number): string {
    if (node == null) {
        return '';
    }
    if (typeof node === 'string' || typeof node === 'number') {
        return String(node);
    }
    return node.children.map(child => treeText(child)).join('');
}

/** 最外层带该 testID 且挂了按压回调的节点。 */
function tappable(root: TestRenderer.ReactTestInstance, testID: string): TestRenderer.ReactTestInstance {
    const nodes = root.findAll(n => n.props && n.props.testID === testID && typeof n.props.onPress === 'function');
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    return nodes[0];
}

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
});

describe('AboutScreen', () => {
    const mount = async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        await flush();
        return tree;
    };

    /** 带该 testID 且挂了按压回调的节点的行首图标名（PreferenceRow 的 icon）。 */
    const rowIcon = (root: TestRenderer.ReactTestInstance, testID: string) => root.findAll(n => n.props?.testID === testID && typeof n.props.onPress === 'function' && typeof n.props.icon === 'string')[0]?.props.icon;

    it('renders version text', async () => {
        const tree = await mount();
        const json = JSON.stringify(tree.toJSON());
        expect(json).toMatch(/版本/);
        expect(json).toMatch(/Novel Master/);
    });

    it('图标全部是单线图标：页头 book，各行按含义取图标名，不再有 emoji', async () => {
        const tree = await mount();
        expect(tree.root.findAll(n => n.props?.name === 'book' && n.props?.size === 32).length).toBeGreaterThanOrEqual(1);
        expect(rowIcon(tree.root, 'about-auto-check')).toBe('refresh');
        expect(rowIcon(tree.root, 'about-check-now')).toBe('cloud-download');
        expect(rowIcon(tree.root, 'about-repo')).toBe('code');
        expect(rowIcon(tree.root, 'about-releases')).toBe('package');
        expect(rowIcon(tree.root, 'about-license')).toBe('doc');
        // 表情符号区（U+1F300–U+1FAFF）与「📖」一个都不该出现在渲染文本里。
        expect(treeText(tree.root)).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    });

    it('「自动检查更新」开关：读一次偏好后显示为开，关掉它调 setAutoCheck(false)', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        await flush();
        const switchNode = () => tree.root.find(n => n.props.testID === 'about-auto-check-switch' && n.props.accessibilityState != null);
        expect(switchNode().props.accessibilityState.checked).toBe(true);
        expect(mockUpdates.readAboutState).toHaveBeenCalled();

        await act(async () => {
            tappable(tree.root, 'about-auto-check').props.onPress();
        });
        expect(mockUpdates.setAutoCheck).toHaveBeenCalledWith(false);
        expect(switchNode().props.accessibilityState.checked).toBe(false);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('「自动检查更新」写入失败：开关回到已保存值并提示「设置失败」', async () => {
        mockUpdates.setAutoCheck.mockResolvedValueOnce(Result.err(new Error('盘炸了')));
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        await flush();
        await act(async () => {
            tappable(tree.root, 'about-auto-check').props.onPress();
        });
        await flush();
        const switchNode = tree.root.find(n => n.props.testID === 'about-auto-check-switch' && n.props.accessibilityState != null);
        expect(switchNode.props.accessibilityState.checked).toBe(true);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        // 行的失败提示带原因（usePreferenceCommit）。
        expect(mockShowToast).toHaveBeenCalledWith('设置失败：盘炸了', {kind: 'error'});
    });

    it('项目链接三行：点击分别打开仓库 / 发行版 / 许可证地址', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        await flush();
        expect(treeText(tree.root)).toContain('项目链接');
        for (const [testID, url] of [['about-repo', 'https://repo'], ['about-releases', 'https://releases'], ['about-license', 'https://license']] as const) {
            await act(async () => {
                tappable(tree.root, testID).props.onPress();
            });
            expect(openURL).toHaveBeenLastCalledWith(url);
        }
        openURL.mockRestore();
    });

    it('「检查更新」行显示状态文字，点击发起一次检查', async () => {
        mockUpdates.check.check.mockResolvedValue({ok: true, value: {status: 'up-to-date', remoteVersion: '0.0.0', releaseUrl: ''}} as never);
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<AboutScreen />);
        });
        await flush();
        const row = tree.root.find(n => n.props.testID === 'about-check-now');
        expect(row.props.value).toBe('—');
        await act(async () => {
            tappable(tree.root, 'about-check-now').props.onPress();
        });
        await flush();
        expect(mockUpdates.check.check).toHaveBeenCalledTimes(1);
        expect(tree.root.find(n => n.props.testID === 'about-check-now').props.value).toBe('当前已是最新版本');
    });
});
