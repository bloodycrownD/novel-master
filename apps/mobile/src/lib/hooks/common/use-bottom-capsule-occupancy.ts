/**
 * 底部胶囊位占用的 React 侧：读（主导航整条让位）与写（批量操作胶囊占用/释放）。
 * store 本体在 lib/hooks/common/bottom-capsule-occupancy（零 React）。
 */
import {useLayoutEffect, useSyncExternalStore} from 'react';
import {bottomCapsuleOccupancy} from './bottom-capsule-occupancy';

// nm-style: keep-public — React hook 不能内联进组件、也不能收进对象（rules of hooks）；
// 读写两个 hook 都是 lib/hooks/common/bottom-capsule-occupancy 占用登记的 React 侧边界，消费方是 MainTabBar 与批量胶囊宿主。
/** 底部胶囊位当前是否被占用；MainTabBar 据此整条隐藏，让位给批量操作胶囊。 */
export function useBottomCapsuleOccupied(): boolean {
    return useSyncExternalStore(bottomCapsuleOccupancy.subscribe, bottomCapsuleOccupancy.owner) != null;
}

/**
 * 占用/释放底部胶囊位：ownerId 非空即申请占用，变化与卸载时自动释放。
 * 用 useLayoutEffect：占用与释放都赶在绘制前生效，主导航与操作胶囊不会同帧并存。
 * ownerId 传 null = 不占用（退出多选 / 页面失焦时宿主把状态算成 null 即可）。
 */
// nm-style: keep-public — React hook 不能内联进组件、也不能收进对象（rules of hooks）；
// 它是 lib/hooks/common/bottom-capsule-occupancy 占用登记的 React 侧写边界，消费方是批量胶囊宿主（BatchMode）。
export function useClaimBottomCapsule(ownerId: string | null): void {
    useLayoutEffect(() => {
        if (ownerId == null) {
            return undefined;
        }
        bottomCapsuleOccupancy.acquire(ownerId);
        return () => {
            bottomCapsuleOccupancy.release(ownerId);
        };
    }, [ownerId]);
}
