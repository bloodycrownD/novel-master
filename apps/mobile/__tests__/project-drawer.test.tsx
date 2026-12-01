/**
 * T-S1 侧边栏渲染：行内容、头部图标按钮、菜单三项、全选、新建。
 * T-S2 复制中：行上显示进行中提示。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React, {type ReactNode} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Modal} from 'react-native';
import type {ChatProject} from '@novel-master/core/chat';
import {Result} from '@novel-master/core/errors';
import {ProjectDrawer} from '@/features/chat/components/ProjectDrawer';
import type {ProjectsService} from '@/features/projects/service/projects.service';
import {ToastContext} from '@/lib/toast/toast-context';
import type {ProjectIconSetResult} from '@/lib/manager/project-icon.manager';
import type {ThemeTokens} from '@/ui/theme/tokens';

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: (
            jest.requireActual('@/ui/theme/tokens') as {lightTheme: ThemeTokens}
        ).lightTheme,
    }),
}));
// paper 的 Menu 靠原生量测与动画时序挂载内容，Jest 下时序不稳；这里换成「visible 即渲染 children」的替身，只测菜单给了哪些项。
jest.mock('react-native-paper', () => {
    const actual = jest.requireActual('react-native-paper') as {
        Menu: {Item: unknown};
    } & Record<string, unknown>;
    const {View} = require('react-native') as typeof import('react-native');
    const Menu = (props: {
        visible: boolean;
        anchor?: ReactNode;
        children?: ReactNode;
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
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
    SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
}));

// 图标选择面板与 Drawer 的退场动画要能在 act 内同步收尾，才能验「关了就不在树上」。
jest.mock('react-native-reanimated', () => {
    const actual = jest.requireActual('react-native-reanimated') as typeof import('react-native-reanimated');
    actual.withTiming = (value, _config, finished) => {
        finished?.(true);
        return value;
    };
    return actual;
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

const projects: ChatProject[] = [
    {id: 'p1', name: '星际漂流', createdAtMs: 1, updatedAtMs: 2},
    {id: 'p2', name: '武侠', createdAtMs: 3, updatedAtMs: 4},
    {id: 'p3', name: '散文', createdAtMs: 5, updatedAtMs: 6},
];

function makeService(
    overrides: Partial<ProjectsService> = {},
): ProjectsService {
    return {
        list: jest.fn(async () => projects),
        create: jest.fn<ProjectsService['create']>(),
        rename: jest.fn<ProjectsService['rename']>(),
        deleteMany: jest.fn<ProjectsService['deleteMany']>(),
        copy: jest.fn<ProjectsService['copy']>(),
        copyingProjectIds: () => new Set(),
        iconChoices: jest.fn(async () => ({})),
        setIconEmoji: jest.fn<ProjectsService['setIconEmoji']>(),
        setIconImage: jest.fn<ProjectsService['setIconImage']>(),
        removeIcon: jest.fn<ProjectsService['removeIcon']>(),
        ...overrides,
    };
}

type Props = React.ComponentProps<typeof ProjectDrawer>;

/** useProjectDrawer 经 useToast 取提示通道：测试树里垫一个 no-op Provider。 */
function withToast(node: ReactNode): ReactNode {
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
        service: makeService(),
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

    it('头部「新建」「管理」是纯图标按钮：无可见文字标签，朗读文字正确', async () => {
        const {renderer} = await mount();
        expect(
            renderer.root.findByProps({testID: 'project-drawer-new'}).props
                .accessibilityLabel,
        ).toBe('新建');
        expect(
            renderer.root.findByProps({testID: 'project-drawer-manage'}).props
                .accessibilityLabel,
        ).toBe('管理');
        const all = texts(renderer).join('|');
        expect(all).toContain('项目');
        expect(all.split('|')).not.toContain('新建');
        expect(all.split('|')).not.toContain('管理');
    });

    it('行尾菜单含重命名、复制项目、删除；选删除弹出带项目名的确认框', async () => {
        const {renderer} = await mount();
        await press(renderer, 'project-menu-p1');
        const titles = renderer.root
            .findAll(node => typeof node.props.title === 'string')
            .map(node => node.props.title);
        expect(titles).toEqual(
            expect.arrayContaining(['重命名', '复制项目', '删除']),
        );

        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '删除')
                .at(-1)!
                .props.onPress();
        });
        expect(texts(renderer).join('|')).toContain('确定删除项目「星际漂流」');
    });

    it('点「管理」进入批量态，全选后已选数等于项目数，再点一次全不选', async () => {
        const {renderer} = await mount();
        await press(renderer, 'project-drawer-manage');
        renderer.root.findByProps({testID: 'project-check-p1'});
        expect(texts(renderer).join('|')).toContain('已选 0 项');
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

    it('批量态下删除选中项：确认后才调 onDeleteProjects，参数是全部选中 id；成功后退出批量态', async () => {
        const {renderer, props} = await mount();
        await press(renderer, 'project-drawer-manage');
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
        await press(renderer, 'project-drawer-manage');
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

    it('新建：提交名称（去首尾空白）后调 onCreateProject，成功后列表多一项', async () => {
        const onCreateProject = jest.fn(async (_name: string) => true);
        function Harness() {
            const [list, setList] = React.useState(projects);
            return withToast(
                <ProjectDrawer
                    visible={true}
                    projects={list}
                    currentProjectId="p2"
                    service={makeService()}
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

    it('行尾菜单只有「设置图标」；面板里有自选图标时多出「移除图标」，点它调 service.removeIcon', async () => {
        const choices: Record<string, {kind: 'image'; uri: string}> = {
            p1: {kind: 'image', uri: '/documents/images/project-icon/p1.jpg?v=1'},
        };
        const service = makeService({
            iconChoices: jest.fn(async () => ({...choices})),
        });
        const {renderer} = await mount({service});
        await press(renderer, 'project-menu-p1');
        const titles = () =>
            renderer.root
                .findAll(node => typeof node.props.title === 'string')
                .map(node => node.props.title);
        expect(titles()).toEqual(expect.arrayContaining(['设置图标']));
        expect(titles()).not.toContain('更换图标');
        expect(titles()).not.toContain('移除图标');

        service.removeIcon = jest.fn<ProjectsService['removeIcon']>(
            async (_projectId: string) => Result.ok(undefined),
        );
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '设置图标')
                .at(-1)!
                .props.onPress();
        });
        delete choices.p1;
        await press(renderer, 'project-icon-picker-remove');
        expect(service.removeIcon).toHaveBeenCalledWith('p1');
        expect(
            renderer.root.findAll(node => node.props.testID === 'project-icon-picker-remove'),
        ).toHaveLength(0);
    });
});

describe('ProjectDrawer T-S2 复制中', () => {
    it('复制中的项目行显示进行中提示，行尾菜单不可点', async () => {
        const {renderer} = await mount({
            service: makeService({copyingProjectIds: () => new Set(['p1'])}),
        });
        // 行是一张 Pressable 卡片：「正在复制项目…」只出现在复制中的那一行。
        const rowTexts = (id: string) =>
            renderer.root.findByProps({testID: `project-row-${id}`}).findAll(node => node.type === 'Text').map(node => String(node.props.children));
        expect(rowTexts('p1')).toContain('正在复制项目…');
        expect(rowTexts('p2')).not.toContain('正在复制项目…');
        expect(
            renderer.root.findByProps({testID: 'project-menu-p1'}).props
                .disabled,
        ).toBe(true);
    });

    it('菜单选「复制项目」调 onCopyProject；复制期间显示进行中提示，结束后消失', async () => {
        let finish!: () => void;
        const pending = new Promise<void>(resolve => {
            finish = resolve;
        });
        const {renderer, props} = await mount({
            onCopyProject: jest.fn(async () => pending.then(() => true)),
        });
        await press(renderer, 'project-menu-p1');
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '复制项目')
                .at(-1)!
                .props.onPress();
        });
        expect(props.onCopyProject).toHaveBeenCalledWith('p1');
        expect(renderer.root.findByProps({testID: 'project-row-p1'}).findAll(node => node.type === 'Text').map(node => String(node.props.children))).toContain('正在复制项目…');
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
    it('service 已登记复制中时，菜单选「复制项目」不再调 onCopyProject', async () => {
        const onCopyProject = jest.fn(async () => true);
        const {renderer} = await mount({
            onCopyProject,
            service: makeService({copyingProjectIds: () => new Set(['p1'])}),
        });
        await press(renderer, 'project-menu-p1');
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '复制项目')
                .at(-1)!
                .props.onPress();
        });
        expect(onCopyProject).not.toHaveBeenCalled();
    });

    it('设置图标是两级弹窗：菜单先开选择面板（搜索框 + 自定义入口），不直接调 service', async () => {
        const service = makeService();
        const {renderer} = await mount({service});
        await press(renderer, 'project-menu-p1');
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '设置图标')
                .at(-1)!
                .props.onPress();
        });
        renderer.root.findByProps({testID: 'project-icon-picker'});
        renderer.root.findByProps({testID: 'project-icon-picker-search'});
        renderer.root.findByProps({testID: 'project-icon-picker-custom'});
        expect(service.setIconImage).not.toHaveBeenCalled();
        expect(service.setIconEmoji).not.toHaveBeenCalled();
    });

    it('面板里点 emoji：立即保存并关闭，成功后重读一次图标描述', async () => {
        const service = makeService();
        service.setIconEmoji = jest.fn<ProjectsService['setIconEmoji']>(
            async (_projectId: string, _char: string) => Result.ok(undefined),
        );
        const {renderer} = await mount({service});
        const iconChoices = service.iconChoices as jest.Mock;
        await press(renderer, 'project-menu-p1');
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '设置图标')
                .at(-1)!
                .props.onPress();
        });
        iconChoices.mockClear();

        // FlatList 懒渲染：取第一屏里的任意一个格子，点它就应保存那个 emoji 字符。
        const cell = renderer.root
            .findAll(
                node =>
                    typeof node.props.testID === 'string' &&
                    node.props.testID.startsWith('project-icon-picker-icon-') &&
                    typeof node.props.onPress === 'function',
            )
            .at(-1)!;
        const pickedChar = String(cell.props.testID).replace('project-icon-picker-icon-', '');
        await act(async () => {
            cell.props.onPress();
        });
        expect(service.setIconEmoji).toHaveBeenCalledWith('p1', pickedChar);
        expect(iconChoices).toHaveBeenCalledTimes(1);
        // 面板随保存关闭（退场动画同步收尾）：Modal 不再在树上。
        expect(
            renderer.root.findAll(
                node => node.type === Modal && node.props.testID === 'project-icon-picker',
            ),
        ).toHaveLength(0);
    });

    it('点「自定义图标」走选图流程：保存后重读，用户取消不重读', async () => {
        const service = makeService();
        const {renderer} = await mount({service});
        const iconChoices = service.iconChoices as jest.Mock;
        // 挂载时的初次加载不算数，只看这两次流程有没有触发重读。
        iconChoices.mockClear();
        const pick = async () => {
            await press(renderer, 'project-menu-p1');
            await act(async () => {
                renderer.root
                    .findAll(node => node.props.title === '设置图标')
                    .at(-1)!
                    .props.onPress();
            });
            await act(async () => {
                renderer.root.findByProps({testID: 'project-icon-picker-custom'}).props.onPress();
            });
        };

        service.setIconImage = jest.fn<ProjectsService['setIconImage']>(
            async (_projectId: string) =>
                Result.ok<ProjectIconSetResult>({status: 'cancelled'}),
        );
        await pick();
        expect(service.setIconImage).toHaveBeenCalledWith('p1');
        expect(iconChoices).not.toHaveBeenCalled();

        service.setIconImage = jest.fn<ProjectsService['setIconImage']>(
            async (_projectId: string) =>
                Result.ok<ProjectIconSetResult>({
                    status: 'saved',
                    path: '/documents/images/project-icon/p1.jpg',
                }),
        );
        await pick();
        expect(iconChoices).toHaveBeenCalledTimes(1);
    });

    it('面板里点某格时有 emoji 图标选择的项目高亮该格', async () => {
        // 用清单第一项：FlatList 懒渲染，排在后面的 emoji 不在首屏树上。
        const service = makeService({
            iconChoices: jest.fn<ProjectsService['iconChoices']>(async () => ({
                p1: {kind: 'emoji', char: '📁'},
            })),
        });
        const {renderer} = await mount({service});
        await press(renderer, 'project-menu-p1');
        await act(async () => {
            renderer.root
                .findAll(node => node.props.title === '设置图标')
                .at(-1)!
                .props.onPress();
        });
        const active = renderer.root.findAll(
            node =>
                typeof node.props.testID === 'string' &&
                node.props.testID.startsWith('project-icon-picker-icon-') &&
                node.props.accessibilityState?.selected === true,
        );
        // testID 会透传到子节点：同一格在树上可能出现多层，按字符去重后应只有高亮的那一个。
        expect([...new Set(active.map(node => node.props.testID))]).toEqual([
            'project-icon-picker-icon-📁',
        ]);
    });
});
