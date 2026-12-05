/**
 * 底部胶囊位的进程级占用登记（零 React，模块级桥）。
 *
 * 主导航「对话 / 我的」胶囊在导航器里，列表在页面里，跨树。批量操作胶囊要原地
 * 替换它时，占用方在这里登记，MainTabBar 订阅后整条让位；同一时刻只允许一个
 * 占用方。占用方（useClaimBottomCapsule）负责在退出多选、页面失焦、卸载时释放。
 */
export const bottomCapsuleOccupancy = (() => {
    let owner: string | null = null;
    const listeners = new Set<() => void>();
    const emit = () => {
        for (const listener of listeners) {
            listener();
        }
    };
    return {
        /** 当前占用者；null = 空闲（主导航胶囊照常显示）。 */
        owner: (): string | null => owner,
        /** 登记占用；已有其他占用者时请求被忽略（同一时刻只有一个占用方）。 */
        acquire(id: string): void {
            if (owner != null && owner !== id) {
                return;
            }
            if (owner === id) {
                return;
            }
            owner = id;
            emit();
        },
        /** 释放占用；非当前占用者的释放请求被忽略（防迟到清理误伤新占用方）。 */
        release(id: string): void {
            if (owner !== id) {
                return;
            }
            owner = null;
            emit();
        },
        /** 订阅占用变化（useSyncExternalStore 用）；返回退订函数。 */
        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
})();
