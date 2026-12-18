/**
 * T-S1 侧边栏渲染：行内容、头部图标按钮、菜单三项、全选、新建。
 * T-S2 复制中：行上显示进行中提示（复制中状态只来自本地登记，防重已收进核心包）。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React, {type ReactNode} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import type {Project} from '@novel-master/core/model/project';
import {ProjectDrawer} from '@/components/projects/ProjectDrawer';
import {ToastContext} from '@/ui/toast/toast-context';
import type {ThemeTokens} from '@/ui/theme/tokens';
import {openPopoverMenu, popoverItemLabels, pressPopoverItem} from './helpers/ui-test-utils';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (
            jest.requireActual('@/ui/theme/tokens') as {lightTheme: ThemeTokens}
        ).lightTheme,
    }),
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));

// Drawer 的退场动画要能在 act 内同步收尾。
jest.mock('react-native-reanimated', () => {
    const actual = jest.requireActual('react-native-reanimated') as typeof import('react-native-reanimated');
    actual.withTiming = (value, _config, finished) => {
        finished?.(true);
        return value;
    };
    return actual;
});

// BatchMode（多选顶栏/胶囊，内部含 useStackOverrideSetter 与 useBatchBackExit）：
// 测试树没有 HeaderProvider 与导航容器，两个导航侧依赖都桩掉。
jest.mock('@/components/context/HeaderContext', () => ({
    useStackOverrideSetter: () => () => undefined,
}));
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
}));

/** 本文件挂过的 renderer；统一在 afterEach 里于 act 内卸载。 */
const mounted: TestRenderer.ReactTestRenderer[] = [];

afterEach(async () => {
    await act(async () => {
        for (const renderer of mounted.splice(0)) {
            renderer.unmount();
        }
    });
});

const projects: Project[] = [
    {id: 'p1', name: '星际漂流', createdAtMs: 1, updatedAtMs: 2},
    {id: 'p2', name: '武侠', createdAtMs: 3, updatedAtMs: 4},
    {id: 'p3', name: '散文', createdAtMs: 5, updatedAtMs: 6},
];

type Props = React.ComponentProps<typeof ProjectDrawer>;

/** useProjectDrawer 经 useToast 取提示通道：测试树里垫一个 no-op Provider。 */
function withToast(node: ReactNode): React.ReactElement {
    return React.createElement(
        ToastContext.Provider,
        {value: {showToast: jest.fn()}},
        node,
    );
}

async function mount(overrides: Partial<Props> = {}) {
    const props: Props = {
        visible: true,
        projects,
        currentProjectId: 'p2',
        onClose: jest.fn(),
        onSelect: jest.fn(async () => undefined),
        onCreateProject: jest.fn(async () => true),
        onRenameProject: jest.fn(async () => true),
        onCopyProject: jest.fn(async () => true),
        onDeleteProjects: jest.fn(async () => true),
        ...overrides,
    };
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        renderer = TestRenderer.create(withToast(React.createElement(ProjectDrawer, props)));
    });
    mounted.push(renderer);
    return {renderer, props};
}

function texts(renderer: TestRenderer.ReactTestRenderer): string[] {
    return renderer.root
        .findAll(
            node =>
                typeof node.type === 'function' &&
                node.type.name === 'Text' &&
                typeof node.props.children === 'string',
        )
        .map(node => node.props.children as string);
}

async function press(renderer: TestRenderer.ReactTestRenderer, testID: string) {
    await act(async () => {
        renderer.root.findByProps({testID}).props.onPress();
    });
}

/** 复选框自身的无障碍状态（外层包装 View 上）。 */
function checkboxState(
    renderer: TestRenderer.ReactTestRenderer,
    projectName: string,
): {checked: boolean; disabled: boolean} {
    return renderer.root
        .findAll(
            node =>
                node.props.accessibilityLabel === `选择 ${projectName}` &&
                node.props.accessibilityState != null,
        )
        .at(-1)!.props.accessibilityState;
}

/** 按可见文字找可点元素（批量条上的按钮没有 testID）。 */
async function pressByLabel(
    renderer: TestRenderer.ReactTestRenderer,
    label: string,
) {
    const hit = renderer.root
        .findAll(
            node =>
                (node.props.children === label ||
                    node.props.accessibilityLabel === label) &&
                typeof node.props.onPress === 'function',
        )
        .at(-1)!;
    await act(async () => {
        hit.props.onPress();
    });
}

/** 长按项目行进入多选并勾上这条（ListCard 的 onLongPress 直调）。 */
async function longPressRow(renderer: TestRenderer.ReactTestRenderer, projectId: string) {
    await act(async () => {
        renderer.root.findByProps({testID: `project-row-${projectId}`}).props.onLongPress();
    });
}

describe('ProjectDrawer T-S1', () => {
    it('每行只有图标、名称、「当前」标识和行尾菜单：没有「更新于」、没有会话数', async () => {
        const {renderer} = await mount();
        const all = texts(renderer).join('|');
        for (const project of projects) {
            renderer.root.findByProps({testID: `project-row-${project.id}`});
            renderer.root.findByProps({testID: `project-menu-${project.id}`});
            expect(all).toContain(project.name);
        }
        expect(all).not.toContain('更新于');
        expect(all).not.toMatch(/\d+\s*个会话/);
        // 只有当前项目 p2 带「当前」标识。
        renderer.root.findByProps({testID: 'project-current-p2'});
        expect(
            renderer.root.findAll(
                node => node.props.testID === 'project-current-p1',
            ),
        ).toHaveLength(0);
        expect(
            renderer.root.findAll(
                node => node.props.testID === 'project-current-p3',
            ),
        ).toHaveLength(0);
    });

    it('普通态头部只有「新建」一颗图标按钮（无「管理」入口）：无可见文字标签，朗读文字正确', async () => {
        const {renderer} = await mount();
        expect(
            renderer.root.findByProps({testID: 'project-drawer-new'}).props
                .accessibilityLabel,
        ).toBe('新建');
        expect(
            renderer.root.findAllByProps({testID: 'project-drawer-manage'}),
        ).toHaveLength(0);
        const all = texts(renderer).join('|');
        expect(all).toContain('项目');
        expect(all.split('|')).not.toContain('新建');
    });

    it('行尾菜单含重命名、复制项目、删除；选删除弹出带项目名的确认框', async () => {
        const {renderer} = await mount();
        // 行尾菜单是锚定浮窗菜单（PopoverMenu）：点锚点 → 量测 → 手动回填卡片高度，项以 accessibilityLabel（= 文案）断言。
        const card = await openPopoverMenu(renderer.root, 'project-menu-p1', 'project-menu-content-p1');
        expect(popoverItemLabels(card)).toEqual(
            expect.arrayContaining(['重命名', '复制项目', '删除']),
        );

        await act(async () => {
            pressPopoverItem(card, '删除');
        });
        expect(texts(renderer).join('|')).toContain('确定删除项目「星际漂流」');
    });

    it('长按一行进入批量态并勾上这条；全选后已选数等于项目数，再点一次全不选', async () => {
        const {renderer} = await mount();
        await longPressRow(renderer, 'p1');
        renderer.root.findByProps({testID: 'project-check-p1'});
        expect(checkboxState(renderer, '星际漂流').checked).toBe(true);
        expect(texts(renderer).join('|')).toContain('已选 1 项');
        // 多选态头部：✕ 退出 + 已选数 + 全选开关（新建按钮让位）。
        renderer.root.findByProps({testID: 'project-batch-exit'});
        expect(
            renderer.root.findAllByProps({testID: 'project-drawer-new'}),
        ).toHaveLength(0);
        await pressByLabel(renderer, '全选');
        expect(texts(renderer).join('|')).toContain(
            `已选 ${projects.length} 项`,
        );
        for (const project of projects) {
            expect(checkboxState(renderer, project.name).checked).toBe(true);
        }
        await pressByLabel(renderer, '全不选');
        expect(texts(renderer).join('|')).toContain('已选 0 项');
    });

    it('多选态底部操作胶囊：删除与复制；没选中时置灰（处理器卸掉）', async () => {
        const {renderer} = await mount();
        await longPressRow(renderer, 'p1');
        for (const key of ['delete', 'copy']) {
            const action = renderer.root.findByProps({
                testID: `project-batch-${key}`,
            });
            // 刚长按勾上一条：操作项可点。
            expect(action.props.accessibilityState.disabled).toBe(false);
            expect(typeof action.props.onPress).toBe('function');
        }
        // 取消全选后没有任何选中项：删除 / 复制置灰。
        await pressByLabel(renderer, '全选');
        await pressByLabel(renderer, '全不选');
        for (const key of ['delete', 'copy']) {
            const action = renderer.root.findByProps({
                testID: `project-batch-${key}`,
            });
            expect(action.props.accessibilityState.disabled).toBe(true);
            expect(action.props.onPress).toBeUndefined();
        }
    });

    it('批量态下删除选中项：确认后才调 onDeleteProjects，参数是全部选中 id；成功后退出批量态', async () => {
        const {renderer, props} = await mount();
        await longPressRow(renderer, 'p1');
        await pressByLabel(renderer, '全选');
        await pressByLabel(renderer, '删除');
        expect(props.onDeleteProjects).not.toHaveBeenCalled();
        await pressByLabel(renderer, '确定');
        expect(props.onDeleteProjects).toHaveBeenCalledTimes(1);
        expect((props.onDeleteProjects as jest.Mock).mock.calls[0][0]).toEqual([
            'p1',
            'p2',
            'p3',
        ]);
        renderer.root.findByProps({testID: 'project-drawer-new'});
    });

    it('删除被拒（忙碌）时：onDeleteProjects 返回 false，仍留在批量态且选中项保留', async () => {
        const {renderer} = await mount({
            onDeleteProjects: jest.fn(async () => false),
        });
        await longPressRow(renderer, 'p1');
        await pressByLabel(renderer, '全选');
        await pressByLabel(renderer, '删除');
        await pressByLabel(renderer, '确定');

        expect(texts(renderer).join('|')).toContain(
            `已选 ${projects.length} 项`,
        );
        expect(
            renderer.root.findAll(
                node => node.props.testID === 'project-drawer-new',
            ),
        ).toHaveLength(0);
    });

    it('批量复制：胶囊「复制」逐条调 onCopyProject（防重收进核心包，手机端不再跳过）', async () => {
        const onCopyProject = jest.fn(async (_projectId: string) => true);
        const {renderer} = await mount({
            onCopyProject,
        });
        await longPressRow(renderer, 'p1');
        await pressByLabel(renderer, '全选');
        await act(async () => {
            renderer.root.findByProps({testID: 'project-batch-copy'}).props.onPress();
            for (let i = 0; i < 6; i++) {
                await Promise.resolve();
            }
        });
        // 手机端不再前置拦截（原 service 登记跳过分支已删）：全部选中项逐条发起，
        // 复制中的拒绝由核心包 PROJECT_BUSY_COPYING 承接（静默收 false）。
        expect(onCopyProject).toHaveBeenCalledTimes(3);
        expect(onCopyProject.mock.calls.map(call => call[0])).toEqual(['p1', 'p2', 'p3']);
    });

    it('新建：提交名称（去首尾空白）后调 onCreateProject，成功后列表多一项', async () => {
        const onCreateProject = jest.fn(async (_name: string) => true);
        function Harness() {
            const [list, setList] = React.useState(projects);
            return withToast(
                <ProjectDrawer
                    visible={true}
                    projects={list}
                    currentProjectId="p2"
                    onClose={jest.fn()}
                    onSelect={jest.fn(async () => undefined)}
                    onCreateProject={async name => {
                        onCreateProject(name);
                        setList(prev => [
                            ...prev,
                            {id: 'p4', name, createdAtMs: 9, updatedAtMs: 9},
                        ]);
                        return true;
                    }}
                    onRenameProject={jest.fn(async () => true)}
                    onCopyProject={jest.fn(async () => true)}
                    onDeleteProjects={jest.fn(async () => true)}
                />,
            );
        }
        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(React.createElement(Harness));
        });
        mounted.push(renderer);
        renderer.root.findByProps({testID: 'project-row-p3'});
        expect(
            renderer.root.findAll(
                node => node.props.testID === 'project-row-p4',
            ),
        ).toHaveLength(0);
        await press(renderer, 'project-drawer-new');
        await act(async () => {
            renderer.root
                .findAll(
                    node =>
                        node.props.testID === 'project-name-dialog' &&
                        typeof node.props.onSubmit === 'function',
                )
                .at(-1)!
                .props.onSubmit('  新小说  ');
        });
        expect(onCreateProject).toHaveBeenCalledWith('新小说');
        renderer.root.findByProps({testID: 'project-row-p4'});
    });
});

describe('ProjectDrawer T-S2 复制中', () => {
    it('复制中的项目行显示进行中提示（只在这一行），行尾菜单不可点', async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {
            finish = resolve;
        });
        const {renderer} = await mount({
            onCopyProject: jest.fn(async () => pending.then(() => true)),
        });
        // 复制中状态只来自本地登记（service 登记合并视图已删）：经菜单发起并挂起。
        const card = await openPopoverMenu(renderer.root, 'project-menu-p1', 'project-menu-content-p1');
        await act(async () => {
            pressPopoverItem(card, '复制项目');
        });
        // 行是一张 Pressable 卡片：「正在复制项目…」只出现在复制中的那一行。
        const rowTexts = (id: string) =>
            renderer.root.findByProps({testID: `project-row-${id}`}).findAll(node => String(node.type) === 'Text').map(node => String(node.props.children));
        expect(rowTexts('p1')).toContain('正在复制项目…');
        expect(rowTexts('p2')).not.toContain('正在复制项目…');
        expect(
            renderer.root.findByProps({testID: 'project-menu-p1'}).props
                .disabled,
        ).toBe(true);

        await act(async () => {
            finish();
        });
        expect(rowTexts('p1')).not.toContain('正在复制项目…');
    });

    it('菜单选「复制项目」调 onCopyProject；复制期间显示进行中提示，结束后消失', async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {
            finish = resolve;
        });
        const {renderer, props} = await mount({
            onCopyProject: jest.fn(async () => pending.then(() => true)),
        });
        const card = await openPopoverMenu(renderer.root, 'project-menu-p1', 'project-menu-content-p1');
        await act(async () => {
            pressPopoverItem(card, '复制项目');
        });
        expect(props.onCopyProject).toHaveBeenCalledWith('p1');
        expect(renderer.root.findByProps({testID: 'project-row-p1'}).findAll(node => String(node.type) === 'Text').map(node => String(node.props.children))).toContain('正在复制项目…');
        expect(
            renderer.root.findByProps({testID: 'project-menu-p1'}).props
                .disabled,
        ).toBe(true);

        await act(async () => {
            finish();
        });
        expect(
            renderer.root.findByProps({testID: 'project-row-p1'}).props
                .description,
        ).toBeUndefined();
    });
    it('复制进行中再次发起：手机端不再拦截（防重收进核心包），onCopyProject 照常调', async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {
            finish = resolve;
        });
        let calls = 0;
        const onCopyProject = jest.fn(async () => {
            calls += 1;
            return calls === 1 ? pending.then(() => true) : true;
        });
        const {renderer} = await mount({onCopyProject});
        const first = await openPopoverMenu(renderer.root, 'project-menu-p1', 'project-menu-content-p1');
        await act(async () => {
            pressPopoverItem(first, '复制项目');
        });
        // 第一次复制挂起中（本地登记复制中、菜单置灰），再次经菜单发起：
        // 原「service 登记跳过」分支已删，hook 层照常发起，重复请求由核心包
        // PROJECT_BUSY_COPYING 拒绝（上层静默收 false）。
        const second = await openPopoverMenu(renderer.root, 'project-menu-p1', 'project-menu-content-p1');
        await act(async () => {
            pressPopoverItem(second, '复制项目');
        });
        expect(onCopyProject).toHaveBeenCalledTimes(2);

        await act(async () => {
            finish();
        });
    });

});
