/**
 * BatchMode 栈内页顶栏（top="stack-header"）与「写顶栏的宿主」的写入稳定性。
 *
 * 回归背景：宿主页面自己拿顶栏写入函数（如技能文件页经 useVfsBackNavigation），而它每次渲染都给
 * BatchMode 新的内联回调 / 动作位元素。若写入方同时订阅顶栏内容，就会「写顶栏 → 上下文变化 →
 * 宿主重渲染 → 新引用 → 再写顶栏」死循环（真机报 Maximum update depth，测试里表现为内存耗尽）。
 * 这里用真实的 HeaderProvider + 一个「拿写入函数、内联传参」的宿主复现该形态。
 */
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({key: 'route-skill'}),
    useNavigation: () => ({setOptions: jest.fn()}),
}));
jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: {background: '#fff', surface: '#f8f8f8', text: '#111', textSecondary: '#666', textTertiary: '#999', border: '#ddd', primary: '#007aff', danger: '#f00', alwaysWhite: '#fff'}}),
}));
jest.mock('@/lib/hooks/common/useBatchBackExit', () => ({useBatchBackExit: jest.fn()}));
jest.mock('react-native-safe-area-context', () => ({...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0})}));

import {HeaderProvider, useHeaderContext, useStackOverrideSetter, type HeaderOverride} from '@/lib/hooks/common/HeaderContext';
import {BatchMode} from '@/lib/components/batch/BatchMode';

type Props = {active: boolean; selectedCount: number; onExit: () => void};

/** 只读的探针：每次渲染记下本屏当前的顶栏覆盖（AppHeader 取覆盖的方式）。 */
const seenOverrides: Array<HeaderOverride | undefined> = [];
function Reader() {
    const {stackOverrideFor} = useHeaderContext();
    seenOverrides.push(stackOverrideFor('route-skill'));
    return null;
}

/** 宿主：像 useVfsBackNavigation 那样拿屏级写入函数，并像真实页面那样内联地给 BatchMode 传回调与动作位元素。 */
function Host({active, selectedCount, onExit}: Props) {
    useStackOverrideSetter();
    return (
        <BatchMode
            selection={{active, selectedCount, exit: onExit, selectRange: () => undefined}}
            allIds={['a', 'b']}
            actions={[{key: 'delete', label: '删除', line: 'trash', onPress: () => undefined}]}
            testIDPrefix="host-batch"
            top="stack-header"
            header={{title: '技能', showMenu: true, menuIcon: null, onMenu: () => undefined, action: null}}
        />
    );
}

describe('BatchMode 栈内页顶栏：写顶栏的宿主重渲染不触发死循环', () => {
    it('宿主拿屏级写入函数且每次渲染给新回调时，渲染能收敛，顶栏内容写进了真实上下文', async () => {
        const errors: string[] = [];
        const spy = jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
            errors.push(String(args[0]));
        });
        let renderer!: TestRenderer.ReactTestRenderer;
        try {
            await act(async () => {
                renderer = TestRenderer.create(
                    <HeaderProvider>
                        <Host active={false} selectedCount={0} onExit={() => undefined} />
                        <Reader />
                    </HeaderProvider>,
                );
            });
        } finally {
            spy.mockRestore();
        }
        expect(errors.filter(message => message.includes('Maximum update depth'))).toEqual([]);
        // 普通态：宿主给的标题与灰底进了真实顶栏上下文，归属在本屏 key 下。
        expect(seenOverrides.at(-1)).toMatchObject({title: '技能', blendWithPage: true, showMenu: true, ownerRouteKey: 'route-skill'});
    });
});
