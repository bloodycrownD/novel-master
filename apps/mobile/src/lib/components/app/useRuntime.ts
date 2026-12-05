/**
 * Access the mobile Novel Master runtime when bootstrap is ready.
 */
import {useNovelMaster} from '@/lib/components/app/novel-master-context';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

/** Returns runtime or throws if not ready (call only under ready provider tree). */
export function useRuntime(): MobileNovelMasterRuntime {
    const {runtime, status} = useNovelMaster();
    if (status !== 'ready' || !runtime) {
        // nm-throw: keep — invariant：hook 契约要求只在 status==='ready' 的 Provider 树内调用
        throw new Error('Runtime is not ready');
    }
    return runtime;
}
