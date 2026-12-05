import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import type {WorkplaceListRow} from '@novel-master/core/workplace';
import {composerAtPath, FileReferencePicker, PickerRows} from '@/lib/components/vfs/FileReferencePicker';

const mockBuildListRows = jest.fn(async () => ({
    ok: true as const,
    value: [] as WorkplaceListRow[],
}));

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

jest.mock('@/lib/components/app/useRuntime', () => {
    const runtime = {
        workplace: () => ({
            buildListRows: (...args: unknown[]) => mockBuildListRows(...args),
        }),
    };
    return {
        useRuntime: () => runtime,
    };
});

// at-ref 的工作区根是会话子树绝对路径（统一路径模型），fixture 行路径同口径。
const ROOT = '/projects/p1/sessions/s1/workplace';

const fixtureRows: WorkplaceListRow[] = [
    {kind: 'dir', path: ROOT, ruleState: 'rule_on'},
    {kind: 'dir', path: `${ROOT}/notes`, ruleState: 'rule_on'},
    {
        kind: 'file',
        path: `${ROOT}/a.md`,
        inclusionMode: 'show',
        displayState: 'full',
    },
    {
        kind: 'file',
        path: `${ROOT}/notes/b.md`,
        inclusionMode: 'show',
        displayState: 'full',
    },
    {
        kind: 'file',
        path: `${ROOT}/notes/c.md`,
        inclusionMode: 'show',
        displayState: 'full',
    },
    {
        kind: 'file',
        path: `${ROOT}/hidden.md`,
        inclusionMode: 'hide',
        displayState: 'hidden',
    },
];

function findByTestId(root: TestRenderer.ReactTestInstance, testID: string) {
    return root.findByProps({testID});
}

describe('listPickerChildRows / atPathTokensFromPickerSelection', () => {
    it('只列出 cwd 直子（含隐藏文件，不含 cwd 自身）', () => {
        const atRoot = PickerRows.listPickerChildRows(fixtureRows, ROOT);
        expect(atRoot.map(r => r.path)).toEqual([`${ROOT}/notes`, `${ROOT}/a.md`, `${ROOT}/hidden.md`]);

        const inNotes = PickerRows.listPickerChildRows(fixtureRows, `${ROOT}/notes`);
        expect(inNotes.map(r => r.path)).toEqual([`${ROOT}/notes/b.md`, `${ROOT}/notes/c.md`]);
    });

    it('目录多选 + 文件多选同确认产出 @path token', () => {
        const tokens = composerAtPath.tokensFromPickerSelection(
            [`${ROOT}/notes`, ROOT],
            [`${ROOT}/a.md`, `${ROOT}/notes/b.md`],
        );
        if (!tokens.ok) throw tokens.error;
        expect(tokens.value).toEqual([`@${ROOT}/notes/`, `@${ROOT}/`, `@${ROOT}/a.md`, `@${ROOT}/notes/b.md`]);
    });
});

describe('FileReferencePicker', () => {
    beforeEach(() => {
        mockBuildListRows.mockReset();
        mockBuildListRows.mockResolvedValue({ok: true, value: fixtureRows});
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

    it('pick-directory：确认当前 cwd；隐藏文件行；拦截源自身', async () => {
        // pick-directory 的浏览根由调用方注入（本用例注入 "/"），行数据独立给。
        mockBuildListRows.mockResolvedValue({ok: true, value: [{kind: 'dir', path: '/notes', ruleState: 'rule_on'}]});
        const onConfirmDir = jest.fn();
        const onClose = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    mode="pick-directory"
                    rootPath="/"
                    blockedSourcePaths={['/notes']}
                    onClose={onClose}
                    onConfirmDir={onConfirmDir}
                />,
            );
        });

        // 不展示文件勾选
        expect(() => findByTestId(tree!.root, 'file-ref-file-/a.md')).toThrow();
        expect(findByTestId(tree!.root, 'file-ref-dir-/notes')).toBeTruthy();

        await act(async () => {
            findByTestId(tree!.root, 'file-ref-confirm').props.onPress();
        });
        expect(onConfirmDir).toHaveBeenCalledWith('/');
        expect(onClose).toHaveBeenCalled();

        onConfirmDir.mockClear();
        onClose.mockClear();
        await act(async () => {
            findByTestId(tree!.root, 'file-ref-dir-enter-/notes').props.onPress();
        });
        expect(findByTestId(tree!.root, 'file-ref-cwd-blocked')).toBeTruthy();
        expect(findByTestId(tree!.root, 'file-ref-confirm').props.disabled).toBe(
            true,
        );
    });

    it('pick-directory：选择当前文件夹直接确认', async () => {
        mockBuildListRows.mockResolvedValue({ok: true, value: []});
        const onConfirmDir = jest.fn();
        let tree: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <FileReferencePicker
                    visible
                    mode="pick-directory"
                    rootPath="/"
                    onClose={jest.fn()}
                    onConfirmDir={onConfirmDir}
                />,
            );
        });

        await act(async () => {
            findByTestId(tree!.root, 'file-ref-select-cwd').props.onPress();
        });
        expect(onConfirmDir).toHaveBeenCalledWith('/');
    });
});
