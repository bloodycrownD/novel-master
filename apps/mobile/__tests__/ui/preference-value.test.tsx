/**
 * ui/preference-row 的值契约 hook：usePreferenceCommit 的乐观更新、连点排队（最后一次为准）、失败回滚；
 * usePreferenceSource 的首读、错误与本地写回。异步用例靠手动 resolve 的 Promise 控制时序。
 */
import React from 'react';
import {describe, expect, it, jest} from '@jest/globals';
import TestRenderer, {act} from 'react-test-renderer';
import {AppError, Result} from '@novel-master/core/common';
import {usePreferenceCommit} from '@/ui/preference-row/usePreferenceCommit';
import {usePreferenceSource} from '@/lib/hooks/preference/usePreferenceSource';
import type {Preference} from '@/lib/logic/preference/preference-value';

const mockShowToast = jest.fn();

jest.mock('@/ui/theme/ThemeContext', () => {
    const {Tokens} = jest.requireActual('@/ui/theme/tokens') as typeof import('@/ui/theme/tokens');
    return {useTheme: () => ({tokens: Tokens.forMode('light')})};
});

jest.mock('@/ui/toast/toast-context', () => ({useToast: () => ({showToast: mockShowToast})}));

jest.mock('@/lib/utils/i18n/core', () => ({coreT: ({key}: {key: string}) => key}));

type CommitResult = {value: unknown; apply: (next: never) => void};
type SourceResult = {value: unknown; loading: boolean; error: AppError | undefined; reload: () => void; preference: {mode: string; onCommit: (next: never) => Promise<Result<void, AppError>>} | undefined};
let latestCommit: CommitResult | undefined;
let latestSource: SourceResult | undefined;

function CommitProbe({preference}: {preference: Preference<number> | Preference<boolean> | undefined}) {
    latestCommit = usePreferenceCommit(preference as Preference<number> | undefined) as unknown as CommitResult;
    return null;
}

function SourceProbe<T>({read, write}: {read: () => Promise<Result<T, Error>>; write: (next: T) => Promise<Result<void, Error>>}) {
    latestSource = usePreferenceSource(read, write) as unknown as SourceResult;
    return null;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(res => {
        resolve = res;
    });
    return {promise, resolve};
}

const flush = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};

describe('usePreferenceCommit', () => {
    it('preference 为 undefined：无值，apply 什么也不做', async () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CommitProbe preference={undefined} />);
        });
        expect(latestCommit?.value).toBeUndefined();
        act(() => {
            latestCommit?.apply(1 as never);
        });
        await flush();
        expect(latestCommit?.value).toBeUndefined();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('草稿模式：value 是草稿，apply 直接回调 onChange，不 toast', () => {
        const onChange = jest.fn();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CommitProbe preference={{mode: 'draft', value: 1, onChange}} />);
        });
        expect(latestCommit?.value).toBe(1);
        act(() => {
            latestCommit?.apply(2 as never);
        });
        expect(onChange).toHaveBeenCalledWith(2);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('立即生效 · 成功：先乐观显示，父级未追上时保持乐观值，追上后仍是新值', async () => {
        const first = deferred<Result<void, AppError>>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockImplementationOnce(() => first.promise);
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: false, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(true as never);
        });
        expect(latestCommit?.value).toBe(true);
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenCalledWith(true);

        act(() => {
            renderer.update(<CommitProbe preference={{mode: 'commit', value: false, onCommit: onCommit as never}} />);
        });
        expect(latestCommit?.value).toBe(true);

        await act(async () => {
            first.resolve(Result.ok(undefined));
        });
        expect(latestCommit?.value).toBe(true);

        act(() => {
            renderer.update(<CommitProbe preference={{mode: 'commit', value: true, onCommit: onCommit as never}} />);
        });
        expect(latestCommit?.value).toBe(true);
    });

    it('成功后外部改成别的值：显示父级的新值', async () => {
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockResolvedValue(Result.ok(undefined));
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
        });
        await flush();
        expect(latestCommit?.value).toBe(2);
        act(() => {
            renderer.update(<CommitProbe preference={{mode: 'commit', value: 5, onCommit: onCommit as never}} />);
        });
        expect(latestCommit?.value).toBe(5);
    });

    it('同一个 act 里连调两次：前一次写完接着写最后一次', async () => {
        const first = deferred<Result<void, AppError>>();
        const second = deferred<Result<void, AppError>>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
            latestCommit?.apply(3 as never);
        });
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenNthCalledWith(1, 2);
        expect(latestCommit?.value).toBe(3);

        await act(async () => {
            first.resolve(Result.ok(undefined));
        });
        expect(onCommit).toHaveBeenCalledTimes(2);
        expect(onCommit).toHaveBeenNthCalledWith(2, 3);
        expect(latestCommit?.value).toBe(3);

        await act(async () => {
            second.resolve(Result.ok(undefined));
        });
        expect(latestCommit?.value).toBe(3);
    });

    it('排队只留最后一次：连点 2、3、4 只提交 2 与 4', async () => {
        const first = deferred<Result<void, AppError>>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockImplementationOnce(() => first.promise).mockResolvedValue(Result.ok(undefined));
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
            latestCommit?.apply(3 as never);
            latestCommit?.apply(4 as never);
        });
        await act(async () => {
            first.resolve(Result.ok(undefined));
        });
        expect(onCommit.mock.calls.map(call => call[0])).toEqual([2, 4]);
        // 两次都写完：显示停在最后一次。
        expect(latestCommit?.value).toBe(4);
    });

    it('失败：值回到原值、toast「设置失败」一次、onFailed 收到该错误', async () => {
        const error = new AppError('CHAT_INVALID_ARGUMENT', {detail: 'x'});
        const onFailed = jest.fn<(error: Error) => void>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockResolvedValue(Result.err(error));
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never, onFailed}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
        });
        expect(latestCommit?.value).toBe(2);
        await flush();
        expect(latestCommit?.value).toBe(1);
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        // 提示带原因：不再是光秃秃的标题，也不是整段错误对象。
        expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('ui.common.set_failed：'), {kind: 'error'});
        expect(typeof mockShowToast.mock.calls[0][0]).toBe('string');
        expect(mockShowToast.mock.calls[0][0]).not.toBe('ui.common.set_failed');
        expect(onFailed).toHaveBeenCalledTimes(1);
        expect(onFailed).toHaveBeenCalledWith(error);
    });

    it('排队时第一次失败：排队中的值不再提交，值回到原值', async () => {
        const first = deferred<Result<void, AppError>>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockImplementationOnce(() => first.promise);
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
            latestCommit?.apply(3 as never);
        });
        await act(async () => {
            first.resolve(Result.err(new AppError('CHAT_INVALID_ARGUMENT', {detail: 'x'})));
        });
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(latestCommit?.value).toBe(1);
    });

    it('失败且没传 onFailed、onCommit 抛 Error：不往上抛，toast 带错误信息', async () => {
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockRejectedValue(new Error('boom'));
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        await act(async () => {
            latestCommit?.apply(2 as never);
        });
        expect(latestCommit?.value).toBe(1);
        expect(mockShowToast).toHaveBeenCalledWith('ui.common.set_failed：boom', {kind: 'error'});
    });

    it('onCommit 抛非 Error 值：包成 Error 交给 onFailed，toast 带原因', async () => {
        const onFailed = jest.fn<(error: Error) => void>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockRejectedValue('quota');
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never, onFailed}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
        });
        expect(latestCommit?.value).toBe(2);
        await flush();
        expect(latestCommit?.value).toBe(1);
        expect(onFailed).toHaveBeenCalledTimes(1);
        expect(onFailed.mock.calls[0][0]).toBeInstanceOf(Error);
        expect(onFailed.mock.calls[0][0].message).toBe('quota');
        expect(mockShowToast).toHaveBeenCalledWith('ui.common.set_failed：quota', {kind: 'error'});
    });

    it('next 等于当前值时不提交', () => {
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockResolvedValue(Result.ok(undefined));
        act(() => {
            TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(1 as never);
        });
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('写入期间父级给了第三个值：写完后以父级为准', async () => {
        const first = deferred<Result<void, AppError>>();
        const onCommit = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockImplementationOnce(() => first.promise);
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<CommitProbe preference={{mode: 'commit', value: 1, onCommit: onCommit as never}} />);
        });
        act(() => {
            latestCommit?.apply(2 as never);
        });
        act(() => {
            renderer.update(<CommitProbe preference={{mode: 'commit', value: 5, onCommit: onCommit as never}} />);
        });
        expect(latestCommit?.value).toBe(2);
        await act(async () => {
            first.resolve(Result.ok(undefined));
        });
        expect(latestCommit?.value).toBe(5);
    });
});

describe('usePreferenceSource', () => {
    it('首读：加载中无值，读到后给出 commit 模式的 preference', async () => {
        const read = jest.fn<() => Promise<Result<string, Error>>>().mockResolvedValue(Result.ok('a'));
        const write = jest.fn<(next: string) => Promise<Result<void, Error>>>();
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<SourceProbe read={read} write={write} />);
        });
        expect(latestSource?.loading).toBe(true);
        expect(latestSource?.value).toBeUndefined();
        expect(latestSource?.preference).toBeUndefined();
        await flush();
        expect(latestSource?.loading).toBe(false);
        expect(latestSource?.value).toBe('a');
        expect(latestSource?.preference?.mode).toBe('commit');
    });

    it('read 返回 err：error 是该 AppError，preference 为 undefined', async () => {
        const error = new AppError('CHAT_INVALID_ARGUMENT', {detail: 'x'});
        const read = jest.fn<() => Promise<Result<number, Error>>>().mockResolvedValue(Result.err(error));
        act(() => {
            TestRenderer.create(<SourceProbe read={read} write={jest.fn<(next: number) => Promise<Result<void, Error>>>()} />);
        });
        await flush();
        expect(latestSource?.error).toBe(error);
        expect(latestSource?.value).toBeUndefined();
        expect(latestSource?.preference).toBeUndefined();
    });

    it('写入成功后本地写回，不再重读', async () => {
        const read = jest.fn<() => Promise<Result<number, Error>>>().mockResolvedValue(Result.ok(1));
        const write = jest.fn<(next: number) => Promise<Result<void, Error>>>().mockResolvedValue(Result.ok(undefined));
        act(() => {
            TestRenderer.create(<SourceProbe read={read} write={write} />);
        });
        await flush();
        await act(async () => {
            await latestSource?.preference?.onCommit(2 as never);
        });
        expect(latestSource?.value).toBe(2);
        expect(read).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(2);
    });

    it('reload 再调一次 read', async () => {
        const read = jest.fn<() => Promise<Result<number, Error>>>().mockResolvedValue(Result.ok(1));
        act(() => {
            TestRenderer.create(<SourceProbe read={read} write={jest.fn<(next: number) => Promise<Result<void, Error>>>()} />);
        });
        await flush();
        expect(read).toHaveBeenCalledTimes(1);
        act(() => {
            latestSource?.reload();
        });
        await flush();
        expect(read).toHaveBeenCalledTimes(2);
    });
});
