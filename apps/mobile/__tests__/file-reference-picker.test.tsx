import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {VfsEntryMeta, VfsEntryRule} from '@novel-master/core/model/vfs';
import {WorkplaceEval} from '@novel-master/core/common';
import type {WorkplaceRuleRow} from '@novel-master/core/model/workplace';
import {FileReferencePicker, PickerRows} from '@/components/vfs/FileReferencePicker';
// composerAtPath 已随 service-rules §一表 6 收进 internal，tokensFromPickerSelection
// 成员由 ChatParts 吸收（逐字转调）：改经核心 chat 服务单例直测（chat-link-nav.test 同款）。
// 对象装配改道：核心零件单例出口随「两端不引核心包实例」退役，直测走 chatParts 常驻行。
import {CoreServices} from '@novel-master/core/registry';
import {DefaultChatService} from '@/lib/service/chat/impl/chat.service';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {fakeServices} from '../test-utils/fake-services';

// 选择器改经登记表取数：vfsService.tree 给全根条目、smartSortRule.queryByParams 给排序规则，
// 平铺行由组件用 WorkplaceEval 推导（事件回调内现取）。
const mockTree = jest.fn(async () => ({ok: true as const, value: [] as VfsEntryMeta[]}));
const mockQueryByParams = jest.fn(async () => ({ok: true as const, value: []}));

jest.mock('@/lib/errors/format-error', () => {
    const legacy = {
    formatError: (err: unknown) => String(err),
};
    return {...legacy, FormatError: {format: legacy.formatError}};
});

jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => true,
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
}))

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

jest.mock('@/ui/dialog/AppModal', () => {
    const mockReact = require('react');
    return {
        AppModal: ({
            children,
            visible,
        }: {
            children?: React.ReactNode;
            visible?: boolean;
        }) =>
            visible ? mockReact.createElement('AppModal', null, children) : null,
    };
});

jest.mock('@/lib/container', () => ({
    Container: {get: (name: string) => require('../test-utils/fake-services').fakeGet(name)},
}));
fakeServices('vfsService', {tree: mockTree});
fakeServices('smartSortRule', {queryByParams: mockQueryByParams});
// chat 槽走真链路替身（chat 服务行 → chatRepository 行 → core chatParts 行纯包装）：确认产出的
// @token 断言走真组装逻辑（token 行为本身由上方 ChatParts 直测用例锁）。
// 对象装配改道（原两类构造注入 deps）：两行都零参直造，chatRepository 填槽供 chat 的类内取值属性现取。
fakeServices('chatRepository', new ChatRepository());
fakeServices('chat', new DefaultChatService());

// at-ref 的工作区根是会话子树绝对路径（统一路径模型），fixture 行路径同口径。
const ROOT = '/projects/p1/sessions/s1/workplace';

const dirRule: VfsEntryRule = {kind: 'directory', enabled: true, sortField: 'name', sortOrder: 'asc', headCount: 0, tailCount: 1000, fillPolicy: 'header'};

const entry = (path: string, rule: VfsEntryRule): VfsEntryMeta => ({path, kind: rule.kind === 'directory' ? 'directory' : 'file', mtimeMs: 0, version: 0, rule});

const fixtureEntries: VfsEntryMeta[] = [
    entry(ROOT, dirRule),
    entry(`${ROOT}/notes`, dirRule),
    entry(`${ROOT}/a.md`, {kind: 'file', inclusionMode: 'show'}),
    entry(`${ROOT}/notes/b.md`, {kind: 'file', inclusionMode: 'show'}),
    entry(`${ROOT}/notes/c.md`, {kind: 'file', inclusionMode: 'show'}),
    entry(`${ROOT}/hidden.md`, {kind: 'file', inclusionMode: 'hide'}),
];

// 平铺行与组件同一条路：条目经 WorkplaceEval 评估后 buildListRows 推导。
function fixtureListRows(): WorkplaceRuleRow[] {
    const evaluated = WorkplaceEval.evaluate(ROOT, fixtureEntries, []);
    if (!evaluated.ok) {
        throw evaluated.error;
    }
    return WorkplaceEval.buildListRows(evaluated.value);
}

function findByTestId(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findByProps({testID});
}

describe('listPickerChildRows / atPathTokensFromPickerSelection', () => {
    it('只列出 cwd 直子（含隐藏文件，不含 cwd 自身）', () => {
        const atRoot = PickerRows.listPickerChildRows(fixtureListRows(), ROOT);
        expect(atRoot.map(r => r.path)).toEqual([`${ROOT}/notes`, `${ROOT}/a.md`, `${ROOT}/hidden.md`]);

        const inNotes = PickerRows.listPickerChildRows(fixtureListRows(), `${ROOT}/notes`);
        expect(inNotes.map(r => r.path)).toEqual([`${ROOT}/notes/b.md`, `${ROOT}/notes/c.md`]);
    });

    it('目录多选 + 文件多选同确认产出 @path token', () => {
        const tokens = CoreServices.get('chatPartsService').tokensFromPickerSelection(
            [`${ROOT}/notes`, ROOT],
            [`${ROOT}/a.md`, `${ROOT}/notes/b.md`],
        );
        if (!tokens.ok) throw tokens.error;
        expect(tokens.value).toEqual([`@${ROOT}/notes/`, `@${ROOT}/`, `@${ROOT}/a.md`, `@${ROOT}/notes/b.md`]);
    });
});

describe('FileReferencePicker', () => {
    beforeEach(() => {
        mockTree.mockReset();
        mockTree.mockResolvedValue({ok: true, value: fixtureEntries});
    });

    it('点目录进入改 cwd；勾选目录确认产出 @path/ token', async () => {
        const onConfirm = jest.fn();
        const onClose = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    projectId="p1"
                    sessionId="s1"
                    onClose={onClose}
                    onConfirm={onConfirm}
                />,
            );
        });

        expect(findByTestId(tree!.root, 'file-ref-cwd').props.children).toBe(ROOT);

        await act(async () => {
            findByTestId(tree!.root, `file-ref-dir-enter-${ROOT}/notes`).props.onPress();
        });
        expect(findByTestId(tree!.root, 'file-ref-cwd').props.children).toBe(
            `${ROOT}/notes`,
        );

        await act(async () => {
            findByTestId(tree!.root, 'file-ref-go-up').props.onPress();
        });
        expect(findByTestId(tree!.root, 'file-ref-cwd').props.children).toBe(ROOT);

        await act(async () => {
            findByTestId(tree!.root, `file-ref-dir-check-${ROOT}/notes`).props.onPress();
        });
        await act(async () => {
            findByTestId(tree!.root, 'file-ref-confirm').props.onPress();
        });

        expect(onConfirm).toHaveBeenCalledWith([`@${ROOT}/notes/`]);
        expect(onClose).toHaveBeenCalled();
    });

    it('文件多选确认产出多条 @path token', async () => {
        const onConfirm = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    projectId="p1"
                    sessionId="s1"
                    onClose={jest.fn()}
                    onConfirm={onConfirm}
                />,
            );
        });

        await act(async () => {
            findByTestId(tree!.root, `file-ref-dir-enter-${ROOT}/notes`).props.onPress();
        });
        await act(async () => {
            findByTestId(tree!.root, `file-ref-file-${ROOT}/notes/b.md`).props.onPress();
            findByTestId(tree!.root, `file-ref-file-${ROOT}/notes/c.md`).props.onPress();
        });
        await act(async () => {
            findByTestId(tree!.root, 'file-ref-confirm').props.onPress();
        });

        expect(onConfirm).toHaveBeenCalledWith([`@${ROOT}/notes/b.md`, `@${ROOT}/notes/c.md`]);
    });

    it('选择当前文件夹可选工作区根', async () => {
        const onConfirm = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    projectId="p1"
                    sessionId="s1"
                    onClose={jest.fn()}
                    onConfirm={onConfirm}
                />,
            );
        });

        await act(async () => {
            findByTestId(tree!.root, 'file-ref-select-cwd').props.onPress();
        });
        await act(async () => {
            findByTestId(tree!.root, 'file-ref-confirm').props.onPress();
        });

        expect(onConfirm).toHaveBeenCalledWith([`@${ROOT}/`]);
    });

    it('隐藏文件可见；勾选目录与文件不互斥', async () => {
        const onConfirm = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    projectId="p1"
                    sessionId="s1"
                    onClose={jest.fn()}
                    onConfirm={onConfirm}
                />,
            );
        });

        // 根列表含隐藏文件
        expect(findByTestId(tree!.root, `file-ref-file-${ROOT}/hidden.md`)).toBeTruthy();

        await act(async () => {
            findByTestId(tree!.root, `file-ref-dir-check-${ROOT}/notes`).props.onPress();
            findByTestId(tree!.root, `file-ref-file-${ROOT}/a.md`).props.onPress();
            findByTestId(tree!.root, `file-ref-file-${ROOT}/hidden.md`).props.onPress();
        });
        await act(async () => {
            findByTestId(tree!.root, 'file-ref-confirm').props.onPress();
        });

        expect(onConfirm).toHaveBeenCalledWith([
            `@${ROOT}/notes/`,
            `@${ROOT}/a.md`,
            `@${ROOT}/hidden.md`,
        ]);
    });

    // 批量移动的目标目录选择已改走独立选择页（VfsMoveTarget + VfsFileManager 选择模式），
    // 本组件的 pick-directory 分支随旧移动弹窗退役，对应用例移到 vfs-move-target-screen.test.tsx。
});
