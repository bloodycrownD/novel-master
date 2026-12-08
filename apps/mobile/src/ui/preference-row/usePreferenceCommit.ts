/**
 * 偏好行的乐观提交：点下去界面先变，onCommit 在后台落盘。
 *
 * - 写入期间不丢弃后续点击：只记下最后一次，前一次写完接着写它（最后一次为准，中间值不落盘）。
 * - 失败：弹「设置失败：原因」、清掉乐观值与排队中的值，界面回到父级的已保存值；onCommit 抛异常同样按失败处理，
 *   非 Error 的失败值包成 Error 再交给 onFailed。
 * - 乐观值只在三种情况清除：失败；父级 value 追上（等于乐观值）；父级 value 被外部改成别的值。
 *   写入期间父级给了第三个值时，写入结束后乐观值被清，界面从乐观值跳到父级的那个值——父级为准。
 */
import {useEffect, useRef, useState} from 'react';
import {Result} from '@novel-master/core/common';
import {coreT} from '@/lib/infra/i18n/core';
import {ToastMessage} from '@/lib/errors/toast-message';
import {useToast} from '@/ui/toast/toast-context';
import type {Preference} from '@/lib/logic/preference/preference-value';

export function usePreferenceCommit<T>(preference: Preference<T> | undefined): {value: T | undefined; apply: (next: T) => void} {
    const {showToast} = useToast();
    const [override, setOverride] = useState<T | undefined>(undefined);
    const [pending, setPending] = useState(false);
    // 渲染态的镜像 ref：连续调用 apply 时读到的是最新显示值与写入状态，不是渲染时的闭包。
    const overrideRef = useRef<T | undefined>(undefined);
    const pendingRef = useRef(false);
    const queuedRef = useRef<T | undefined>(undefined);
    const baseRef = useRef<T | undefined>(undefined);
    const preferenceRef = useRef(preference);
    preferenceRef.current = preference;

    const commitValue = preference?.mode === 'commit' ? preference.value : undefined;
    useEffect(() => {
        if (override === undefined || pending || commitValue === undefined) {
            return;
        }
        if (commitValue !== baseRef.current) {
            overrideRef.current = undefined;
            setOverride(undefined);
        }
    }, [commitValue, override, pending]);

    if (preference?.mode !== 'commit') {
        return {value: preference?.value, apply: preference?.mode === 'draft' ? preference.onChange : () => undefined};
    }

    // nm-style: keep-local — 排队写入的收尾循环：pendingRef / queuedRef / overrideRef 三个 ref 的共享状态由它收尾
    // （成功清队列、失败清乐观值）；apply 必须同步返回（连点时第二次调用要读到第一次写下的 ref），
    // 并进去会让 apply 变成 async、同步前缀落到 await 之后的续体里。
    const run = async (first: T) => {
        pendingRef.current = true;
        setPending(true);
        let next: T | undefined = first;
        let failed = false;
        // 两条失败路径（onCommit 返回 err / 抛出）共用：非 Error 的抛出值包成 Error，提示带原因，立即生效模式把错误交给 onFailed。
        const failCommit = (caught: unknown) => {
            const error = caught instanceof Error ? caught : new Error(String(caught));
            failed = true;
            showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), error), {kind: 'error'});
            if (preferenceRef.current?.mode === 'commit') {
                preferenceRef.current.onFailed?.(error);
            }
        };
        try {
            while (next !== undefined) {
                queuedRef.current = undefined;
                const current = preferenceRef.current;
                let result: Result<void, Error> = Result.ok(undefined);
                if (current?.mode === 'commit') {
                    result = await current.onCommit(next);
                }
                if (!result.ok) {
                    failCommit(result.error);
                    break;
                }
                next = queuedRef.current;
            }
        } catch (error) {
            failCommit(error);
        }
        pendingRef.current = false;
        queuedRef.current = undefined;
        setPending(false);
        if (failed) {
            overrideRef.current = undefined;
            setOverride(undefined);
        }
    };

    const apply = (next: T) => {
        const current = preferenceRef.current;
        if (current?.mode !== 'commit' || next === (overrideRef.current ?? current.value)) {
            return;
        }
        if (!pendingRef.current) {
            baseRef.current = current.value;
        }
        overrideRef.current = next;
        setOverride(next);
        if (pendingRef.current) {
            queuedRef.current = next;
            return;
        }
        void run(next);
    };

    return {value: override ?? preference.value, apply};
}
