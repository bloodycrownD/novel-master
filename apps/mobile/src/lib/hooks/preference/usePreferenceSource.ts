/**
 * 偏好项的读源：挂载时读一次，拿到值后给出可直接喂给偏好行的 CommitPreference。
 *
 * 写入成功后本地直接 setValue，不重读。read / write 请用 useCallback 稳住，本 hook 不替页面兜。
 * `value === undefined && !loading && !error` 即读取抛了异常：此时 value 与 error 都保持 undefined。
 */
import {useCallback, useEffect, useMemo, useState} from 'react';
import type {Result} from '@novel-master/core/errors';
import type {CommitPreference} from '@/lib/logic/preference/preference-value';

// nm-style: keep-public — 组件层的数据来源约定 hook：自带三份 state 与 read / commit 闭包（独立状态边界，React hook 不能内联进调用方）；
// 供「读一次、改了即存」的偏好行复用（AboutScreen、ChatConfigScreen 在用）。
export function usePreferenceSource<T>(read: () => Promise<Result<T, Error>>, write: (next: T) => Promise<Result<void, Error>>): {value: T | undefined; loading: boolean; error: Error | undefined; reload: () => void; preference: CommitPreference<T> | undefined} {
    const [value, setValue] = useState<T | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<Error | undefined>(undefined);

    const load = useCallback(async () => {
        setError(undefined);
        setLoading(true);
        try {
            const result = await read();
            if (result.ok) {
                setValue(result.value);
            } else {
                setError(result.error);
            }
        } catch {
            // 读取抛异常：value 与 error 都保持 undefined。
        }
        setLoading(false);
    }, [read]);

    useEffect(() => {
        void load();
    }, [load]);

    const commit = useCallback(async (next: T) => {
        const result = await write(next);
        if (result.ok) {
            setValue(next);
        }
        return result;
    }, [write]);

    const preference = useMemo<CommitPreference<T> | undefined>(() => (value === undefined ? undefined : {mode: 'commit', value, onCommit: commit}), [value, commit]);

    return {value, loading, error, reload: load, preference};
}
