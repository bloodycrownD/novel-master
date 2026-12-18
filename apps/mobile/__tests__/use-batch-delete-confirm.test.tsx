/**
 * useBatchDeleteConfirm 三分支单测（screens/C-1 验收）：
 * 确认（逐条删除 + onDone）/ 取消（不动）/ 中途失败（中断 + toast，不回调 onDone）。
 */
import React from 'react';
import {describe, expect, it, jest, beforeEach} from '@jest/globals';
import {Result, type AppError} from '@novel-master/core/common';
import TestRenderer, {act} from 'react-test-renderer';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';

const mockShowToast = jest.fn();

jest.mock('@/lib/app-toast', () => {
    const legacy = {
    showAppToast: (...args: unknown[]) => mockShowToast(...args),
};
    return {...legacy, AppToast: {show: legacy.showAppToast}};
});

jest.mock('@/lib/errors/toast-message', () => {
    const legacy = {
    toastMessage: (title: string, _err: unknown) => title,
};
    return {...legacy, ToastMessage: {toast: legacy.toastMessage}};
});

// 确认弹窗桥替身：回填时机由各用例控制（默认挂着不回填，不误触下游）。
const mockAppConfirm = jest.fn();
jest.mock('@/lib/app-confirm', () => ({AppConfirm: {confirm: (...args: unknown[]) => mockAppConfirm(...args)}}));

const deleteOne = jest.fn<(id: string) => Promise<Result<void, AppError>>>();
const onDone = jest.fn(() => Promise.resolve());

/** 每次 confirm 调用挂一个可手动回填的 promise；返回「按确认 / 按取消」两个触发器（只挂最近一次）。 */
let resolveLatestConfirm: (choice: 'confirm' | 'cancel' | null) => void = () => undefined;

function mountConfirm(): (items: readonly string[]) => void {
    let confirm: ((items: readonly string[]) => void) | undefined;
    function TestHost() {
        confirm = useBatchDeleteConfirm<string>({
            title: '删除规则',
            message: items => `确定删除选中的 ${items.length} 条规则？`,
            deleteOne: id => deleteOne(id),
            onDone: () => onDone(),
        });
        return null;
    }
    TestRenderer.act(() => {
        TestRenderer.create(<TestHost />);
    });
    return (items: readonly string[]) => confirm!(items);
}

async function pressConfirm(): Promise<void> {
    await act(async () => {
        resolveLatestConfirm('confirm');
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });
}

async function pressCancel(): Promise<void> {
    await act(async () => {
        resolveLatestConfirm('cancel');
        await Promise.resolve();
        await Promise.resolve();
    });
}

beforeEach(() => {
    jest.clearAllMocks();
    deleteOne.mockReset();
    onDone.mockReset();
    mockAppConfirm.mockImplementation(
        () =>
            new Promise<'confirm' | 'cancel' | null>(resolve => {
                resolveLatestConfirm = resolve;
            }),
    );
});

describe('useBatchDeleteConfirm', () => {
    it('确认：确认请求带条目数文案，逐条删除后回调 onDone，不弹 toast', async () => {
        deleteOne.mockResolvedValue(Result.ok(undefined));
        const confirm = mountConfirm();

        confirm(['a', 'b']);

        expect(mockAppConfirm).toHaveBeenCalledWith({title: '删除规则', message: '确定删除选中的 2 条规则？', cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});
        expect(deleteOne).not.toHaveBeenCalled();

        await pressConfirm();

        expect(deleteOne).toHaveBeenCalledTimes(2);
        expect(deleteOne).toHaveBeenNthCalledWith(1, 'a');
        expect(deleteOne).toHaveBeenNthCalledWith(2, 'b');
        expect(onDone).toHaveBeenCalledTimes(1);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('取消：点取消按钮（或不确认）不触发删除与 onDone', async () => {
        deleteOne.mockResolvedValue(Result.ok(undefined));
        const confirm = mountConfirm();

        confirm(['a']);

        await pressCancel();

        expect(deleteOne).not.toHaveBeenCalled();
        expect(onDone).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('中途失败：顺序删除到失败项即中断，toast 删除失败，不回调 onDone', async () => {
        deleteOne.mockResolvedValueOnce(Result.ok(undefined));
        deleteOne.mockRejectedValueOnce(new Error('boom'));
        const confirm = mountConfirm();

        confirm(['a', 'b', 'c']);

        await pressConfirm();

        // 已删的 a 保留（部分成功语义），b 失败后不再碰 c
        expect(deleteOne).toHaveBeenCalledTimes(2);
        expect(deleteOne).not.toHaveBeenCalledWith('c');
        expect(onDone).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(mockShowToast).toHaveBeenCalledWith('删除失败', 'error');
    });

    it('空集不弹确认框', () => {
        const confirm = mountConfirm();

        confirm([]);

        expect(mockAppConfirm).not.toHaveBeenCalled();
    });
});
