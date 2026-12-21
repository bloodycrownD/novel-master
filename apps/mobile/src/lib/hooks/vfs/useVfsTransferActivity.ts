/**
 * 全局进行中的导入导出数量：订阅 vfsIoService 的进行中计数。
 * 核心在每次导入导出开始 / 结束时发事件，服务累计数量，变化时通知这里来读；
 * 全局加载条完全由事件驱动，与发起处解耦，发起处不必等 promise。
 */
import {useEffect, useState} from 'react';
import {Container} from '@/lib/container';

// nm-style: keep-public — React hook 不能内联进组件（rules of hooks）；独立成 hook 是全局宿主与文件树 hook 树的分层边界。
/** 进行中的导入导出数量；0 = 空闲，可能大于 1；全局加载条只在大于 0 时显示。 */
export function useVfsTransferActivity(): {active: number} {
    const [active, setActive] = useState(() => Container.get('vfsIoService').active);
    useEffect(() => {
        const service = Container.get('vfsIoService');
        return service.subscribeTransfers(() => setActive(service.active));
    }, []);
    return {active};
}
