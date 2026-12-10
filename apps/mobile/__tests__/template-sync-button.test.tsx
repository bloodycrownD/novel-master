/**
 * workspace-push spec T-WP8（mobile）——推送确认流：Step 13 起按钮提纯为
 * ui/vfs-file-manager 纯组件，确认弹窗与推送动作归 useVfsFileManager，本测试
 * 改以宿主形态走 hook 断言（确认弹窗为 ui/dialog/ConfirmDialog，替身捕获 props）：
 * - 点击弹确认：标题/一句话覆盖事实与不可撤销，danger 确认钮；
 * - 取消不调用 pushSessionTemplate；
 * - 确认调用 sessions.pushSessionTemplate 且出「推送完成」 toast + onPushed。
 */
import {WorkplaceOpsService} from '@novel-master/core/service/workplace';
import React from 'react';
import {describe, expect, it, jest, beforeEach, afterEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {fakeServices} from '../test-utils/fake-services';

const mockShowToast = jest.fn();
const mockPushTemplate = jest.fn();
const mockPullTemplate = jest.fn(async () => ({ok: true as const, value: undefined}));
const mockUnifiedToolTurn = jest.fn((): boolean => false);

jest.mock('@react-navigation/native', () => ({
    useFocusEffect: () => undefined,
    useIsFocused: () => true,
    // navigation-container-ref（「移动」入口的编程式导航）经本模块取工厂，给个空 ref。
    createNavigationContainerRef: () => ({current: null}),
}));

// 推送入口已收进 files 服务（hooks 经登记表现取）：推送断言落在
// mockPushTemplate 上（断言意图与原 sessions.pushSessionTemplate 一致）。
jest.mock('@/lib/service/registry', () => ({
    Services: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('files', {
    sessionTemplatePull: (...args: unknown[]) => mockPullTemplate(...args),
    sessionTemplatePush: (...args: unknown[]) => mockPushTemplate(...args),
    unifiedToolTurnEnabled: mockUnifiedToolTurn,
});

// vfs 三个子 hook 已切登记行：vfsList / vfsEntries 槽用真工厂 + 字面量假 deps
// （vfs 返回与宿主同一形状的 fake；模板同步断言仍落 files 槽的 mockPushTemplate）。
fakeServices('vfsList', new VfsListManager({vfs: () => ({list, relativePath: (path: string, base: string) => Path.relative(base, path)}) as never, workplace: () => ({}) as never, workplaceOps: WorkplaceOpsService}));
fakeServices('vfsEntries', new VfsEntryManager({
    workplace: () => ({}) as never,
    vfsRepo: createVfsRepository({vfs: () => ({list, relativePath: (path: string, base: string) => Path.relative(base, path)}) as never, conn: {} as never, workplace: () => ({}) as never}),
    userVfsTurnManager: new UserVfsTurnManager({userVfsTurnRepo: createUserVfsTurnRepository({userVfsTurn: {} as never, vfs: () => ({list, relativePath: (path: string, base: string) => Path.relative(base, path)}), projectComposerStatus: {forSession: async () => []} as never}) as never}),
    userVfsTurnRepo: createUserVfsTurnRepository({userVfsTurn: {} as never, vfs: () => ({list, relativePath: (path: string, base: string) => Path.relative(base, path)}) as never}),
}));
fakeServices('vfsApi', {pickImportBytes: jest.fn(), importBytes: jest.fn(), exportBytes: jest.fn(), inclusionModeLabel: mode => WorkplaceOpsService.inclusionModeLabel(mode), nextInclusionMode: mode => WorkplaceOpsService.nextInclusionMode(mode), validateEntryName: name => VfsParts.validateEntryName(name)});

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            border: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/ui/theme/ThemeContext', () => ({
    useTheme: () => ({
        tokens: {
            background: '#000',
            surface: '#111',
            border: '#222',
            text: '#fff',
            textSecondary: '#ccc',
            primary: '#08f',
            danger: '#f00',
        },
    }),
}));

jest.mock('@/lib/hooks/common/useDismissOverlaysOnBlur', () => ({
    useDismissOverlaysOnBlur: () => undefined,
}));

jest.mock('@/ui/toast/toast-context', () => ({
    useToast: () => ({showToast: mockShowToast}),
}));

jest.mock('@/ui/sheet/BottomSheetMenu', () => ({
    BottomSheetMenu: () => null,
}));

jest.mock('@/components/vfs/DirectoryRuleSheet', () => ({
    DirectoryRuleSheet: () => null,
}));

/** 确认弹窗（ConfirmDialog）：visible 期间捕获请求（推送确认的断言面）。 */
type CapturedConfirm = {
    title: string;
    message?: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
};
let capturedConfirm: CapturedConfirm | undefined;

jest.mock('@/ui/dialog/ConfirmDialog', () => ({
    ConfirmDialog: (props: {visible: boolean} & Record<string, unknown>) => {
        capturedConfirm = props.visible ? (props as unknown as CapturedConfirm) : undefined;
        return null;
    },
}));

jest.mock('@/ui/dialog/TextInputDialog', () => ({
    TextInputDialog: () => null,
}));

jest.mock('@/ui/dialog/ChoiceDialog', () => ({
    ChoiceDialog: () => null,
}));

import {VfsParts} from '@novel-master/core/service/vfs';
import {VfsRepositoryApi} from '@/lib/service/vfs/impl/vfs-repository.service';
import {VfsFileManager} from '@/components/vfs/VfsFileManager';
import {useVfsFileManager} from '@/lib/hooks/vfs/useVfsFileManager';
import {Path} from '@novel-master/core/common';
import {createVfsRepository} from '@/lib/repository/vfs/impl/vfs.repository';
import {VfsListManager} from '@/lib/service/vfs/impl/vfs-list.service';
import {createUserVfsTurnRepository} from '@/lib/repository/vfs/impl/user-vfs-turn.repository';
import {VfsEntryManager} from '@/lib/service/vfs/impl/vfs-entry.service';
import {UserVfsTurnManager} from '@/lib/service/vfs/impl/user-vfs-turn.service';

const list = jest.fn(async () => ({ok: true as const, value: []}));

function flushPromises(): Promise<void> {
    return new Promise(resolve => setImmediate(resolve));
}

function Host({onPushed}: {onPushed?: () => void}) {
    const fm = useVfsFileManager({
        rootPath: '/',
        sessionId: 's-1',
        vfs: {list, relativePath: (path: string, base: string) => Path.relative(base, path)} as never,
        onOpenFile: () => {},
        pushToParent: {
            sessionId: 's-1',
            onPushed,
        },
    });
    return <VfsFileManager fm={fm} />;
}

async function mountButton(onPushed?: () => void) {
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    await act(async () => {
        renderer = TestRenderer.create(<Host onPushed={onPushed} />);
        await flushPromises();
    });
    if (renderer == null) {
        throw new Error('渲染失败');
    }
    return renderer;
}

/** 点「推送到项目工作区」按钮并等确认弹窗出现。 */
async function openPushConfirm(host: TestRenderer.ReactTestRenderer): Promise<void> {
    await act(async () => {
        host.root
            .findByProps({accessibilityLabel: '推送到项目工作区'})
            .props.onPress();
        await flushPromises();
    });
}

describe('推送确认流（T-WP8，hook → repository）', () => {
    let renderer: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        jest.clearAllMocks();
        capturedConfirm = undefined;
    });

    afterEach(() => {
        if (renderer != null) {
            act(() => {
                renderer!.unmount();
            });
            renderer = undefined;
        }
    });

    it('点击弹确认：文案一句话讲清覆盖事实与不可撤销，推送按钮 danger', async () => {
        renderer = await mountButton();
        await openPushConfirm(renderer!);

        expect(capturedConfirm).toBeDefined();
        expect(capturedConfirm!.title).toBe('推送到项目工作区');
        expect(String(capturedConfirm!.message)).toContain('将用当前聊天工作区覆盖项目工作区');
        // 2026-09-08 真机反馈：不展开项目工作区作用说明，保留不可撤销提示。
        expect(String(capturedConfirm!.message)).toContain('无法撤销');
        expect(String(capturedConfirm!.message)).not.toContain('模板母本');
        expect(capturedConfirm!.confirmLabel).toBe('推送');
        expect(capturedConfirm!.cancelLabel).toBeUndefined();
        expect(capturedConfirm!.danger).toBe(true);
        // 弹确认阶段不调用推送
        expect(mockPushTemplate).not.toHaveBeenCalled();
    });

    it('取消不调用 pushSessionTemplate、不出 toast', async () => {
        renderer = await mountButton();
        await openPushConfirm(renderer!);
        // 取消（遮罩 / 返回键同源）：只清请求，无任何推送与 toast。
        await act(async () => {
            capturedConfirm!.onCancel();
            await flushPromises();
        });
        expect(mockPushTemplate).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(capturedConfirm).toBeUndefined();
    });

    it('确认调用 pushSessionTemplate 并出「推送完成」 toast + onPushed 回调', async () => {
        const onPushed = jest.fn();
        renderer = await mountButton(onPushed);
        await openPushConfirm(renderer!);
        mockPushTemplate.mockResolvedValueOnce({ok: true, value: undefined});
        await act(async () => {
            capturedConfirm!.onConfirm();
            await flushPromises();
        });

        expect(mockPushTemplate).toHaveBeenCalledTimes(1);
        expect(mockPushTemplate).toHaveBeenCalledWith('s-1');
        expect(mockShowToast).toHaveBeenCalledWith('推送完成', {kind: 'success'});
        expect(onPushed).toHaveBeenCalledTimes(1);
    });
});
