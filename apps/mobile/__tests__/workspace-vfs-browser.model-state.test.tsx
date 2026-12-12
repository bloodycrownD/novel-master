/**
 * 项目工作区浏览器快照通道（WorkspaceVfsBrowser → onModelState → 宿主 setState）
 * 的回归锁。生产形态是「快照 setState 反馈 + WorkspacePanel 无 memo + onOpenFile
 * 内联箭头」：toolbar / batch 引用链一旦再有每渲染换引用的环节，就是挂载即死循环
 * （React Maximum update depth exceeded）。两条防线各有测试：
 * - 壳 hook 的 rowPaths 用 useMemo 系在 nav.rows 上（引用链稳定，见
 *   use-vfs-file-manager.test.tsx 的引用稳定用例）；
 * - 推送端按展示值判等，值相同不重复触发宿主 setState（本文件的推送次数用例）。
 * 另锁「浏览器卸载时推送 null 清掉宿主镜像」（无项目时标签行不得拿旧快照渲染按钮）。
 */
import React, {useState} from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';

const mockTokens = {
    background: '#000',
    surface: '#111',
    surfaceElevated: '#111',
    border: '#222',
    borderLight: '#222',
    text: '#fff',
    textSecondary: '#ccc',
    textTertiary: '#777',
    primary: '#08f',
    danger: '#f00',
};

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
}));

// BottomSheetMenu 渲染要读安全区 insets（无 provider 的树）。
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

jest.mock('../src/ui/theme/ThemeContext', () => ({
    useTheme: () => ({tokens: mockTokens}),
}));

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

const mockShowToast = jest.fn();

jest.mock('@/ui/toast/toast-context', () => ({
    // showToast 引用必须稳定：reload 的 useCallback 依赖它，换引用即无限重刷。
    useToast: () => ({showToast: mockShowToast}),
}));

// hook 链已切登记表取件（spec §10.4）：jest.mock registry + fake-services 槽。
// vfs/workplace 句柄仍按组件 props 传入（WorkspaceVfsBrowser 签名如此），挂载期只读
// 句柄上的 relativePath（面包屑）；列表走 vfsList 槽，增删改走 vfsEntries / vfsApi 槽
// （本文件不触发，fakeGet 读未填槽即红，缺哪个名字看消息）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));

import {fakeServices} from '../test-utils/fake-services';
import {WorkspaceVfsBrowser} from '@/components/chat/WorkspaceVfsBrowser';
import type {VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import type {VfsModelStateSnapshot} from '@/lib/model/vfs/vfs-file-manager';
import {Path} from '@novel-master/core/common';
import {WorkplaceLabels} from '@/internal/domain/component/workplace/workplace-labels.js';
import {WorkplaceRuleOps} from '@/internal/domain/manager/workplace/workplace-rule-ops.manager.js';

// vfs/workplace 句柄仍按组件 props 传入；挂载期只读 relativePath（面包屑），其余
// 操作已走 vfsList / vfsEntries 槽。
const fakeVfs = {
    relativePath: (path: string, root: string) => Path.relative(root, path),
};

// 引用必须稳定（reload 依赖它，换引用会无限重刷）。
// relativePath 参照点 = 项目工作区根（WorkspaceVfsBrowser 按 projectId=p1 经 VfsRoots 取根）。
const fakeWorkplace = {
    relativePath: (path: string) => Path.relative('/projects/p1/workplace', path),
};

// vfsList 槽（vfs-list 行）：挂载 reloadRows 的行集合数据源（原 RuntimeHolder.vfs 的
// listDir 同一批两行，reload 真的换 rows 引用，rowIds 断言不变）。
fakeServices('vfsList', {
    reloadRows: jest.fn(async () => ({
        ok: true as const,
        value: [
            {path: '/sub', name: 'sub', kind: 'dir' as const, subtitle: '', badge: null, ruleEnabled: false},
            {path: '/note.md', name: 'note.md', kind: 'file' as const, subtitle: '', badge: null, ruleEnabled: false, inclusionMode: 'auto' as const},
        ],
    })),
});

// vfsApi 槽（VfsFileManager 实体菜单的包含模式标签）：判定与文案真源在核心零件
// WorkplaceLabels / WorkplaceRuleOps（workplaceOps 行的成员本体，与生产同源直调），只露菜单用到的两个成员。
fakeServices('vfsApi', {
    inclusionModeLabel: (mode: 'auto' | 'show' | 'hide') => WorkplaceLabels.inclusionModeLabel(mode),
    nextInclusionMode: (current: 'auto' | 'show' | 'hide') => WorkplaceRuleOps.nextInclusionMode(current),
});

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

/** 快照的哑消费者：模拟 ChatTabScreen 读快照渲染标签行（不消费的话 state 更新会被裁掉）。 */
function SnapshotProbe({snapshot}: {snapshot: VfsModelStateSnapshot | null}) {
    return <Text>{snapshot == null ? 'none' : `${snapshot.toolbar.busy}/${snapshot.batch.active}`}</Text>;
}

/**
 * 生产反馈形态的宿主：onModelState 内联箭头（ChatTabScreen.tsx 的 onNew/onMore 同
 * 形态的内联写法）+ 收到快照即 setState 重渲染 + onOpenFile 内联箭头 + 浏览器组件
 * 无 memo。修复前这个形态挂载即 Maximum update depth exceeded。
 */
function ProbeHost({onSnapshot, handleRef}: {onSnapshot: (snapshot: VfsModelStateSnapshot | null) => void; handleRef: React.RefObject<VfsFileManagerHandle | null>}) {
    const [snapshot, setSnapshot] = useState<VfsModelStateSnapshot | null>(null);
    return (
        <>
            <WorkspaceVfsBrowser
                projectId="p1"
                vfs={fakeVfs as never}
                workplace={fakeWorkplace as never}
                onOpenFile={() => undefined}
                onOpenFileHistory={() => undefined}
                handleRef={handleRef}
                onModelState={next => {
                    onSnapshot(next);
                    setSnapshot(next);
                }}
            />
            <SnapshotProbe snapshot={snapshot} />
        </>
    );
}

describe('WorkspaceVfsBrowser 快照通道（挂载收敛 / 卸载清镜像）', () => {
    let tree: TestRenderer.ReactTestRenderer | undefined;
    const handleRef: React.RefObject<VfsFileManagerHandle | null> = React.createRef();
    let onSnapshot: jest.Mock<(snapshot: VfsModelStateSnapshot | null) => void>;

    beforeEach(() => {
        onSnapshot = jest.fn();
    });

    afterEach(() => {
        if (tree != null) {
            act(() => {
                tree!.unmount();
            });
        }
        tree = undefined;
        jest.restoreAllMocks();
    });

    async function renderProbe(): Promise<void> {
        await act(async () => {
            tree = TestRenderer.create(<ProbeHost onSnapshot={onSnapshot} handleRef={handleRef} />);
            await flushPromises();
        });
    }

    it('挂载即收敛：快照 setState 反馈不形成死循环；行集合到达后按 rowIds 变化补推一次', async () => {
        await renderProbe();
        // 收敛且快照值正确（busy=false、批量态 false）。首推发生在 listDir 兑现前（rowIds 空），
        // 行集合到达后 rowIds 变化 → 按新签名补推一次，恰好两次；判等兜底让引用噪音不再推送
        // （死循环形态是数千次）。
        expect(onSnapshot).toHaveBeenCalledTimes(2);
        const first = onSnapshot.mock.calls[0]![0]!;
        expect(first.toolbar.busy).toBe(false);
        expect(first.batch.active).toBe(false);
        expect(tree!.root.findByType(SnapshotProbe).findByType(Text).props.children).toBe('false/false');

        // 稳定后强制重渲染：无新推送（引用链稳定 + 判等兜底）。
        const pushes = onSnapshot.mock.calls.length;
        await act(async () => {
            tree!.update(<ProbeHost onSnapshot={onSnapshot} handleRef={handleRef} />);
            await flushPromises();
        });
        expect(onSnapshot).toHaveBeenCalledTimes(pushes);
        // 最后一次推送带着当前目录全部行 id（宿主 BatchMode 的 allIds 数据源）。
        expect(onSnapshot.mock.calls[pushes - 1]![0]!.rowIds).toEqual(['/sub', '/note.md']);
    });

    it('卸载时推送 null：宿主镜像被清掉（无项目旧快照不得驱动标签行按钮）', async () => {
        await renderProbe();
        expect(onSnapshot).toHaveBeenCalledTimes(2);
        act(() => {
            tree!.unmount();
        });
        tree = undefined;
        expect(onSnapshot).toHaveBeenLastCalledWith(null);
    });
});
