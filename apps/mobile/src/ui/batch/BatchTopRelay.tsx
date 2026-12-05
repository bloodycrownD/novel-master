/**
 * BatchMode 函数型 top 的转接器：BatchMode 把 top(topRow) 的返回节点渲染在自己的
 * 挂载点（页面根这一层，胶囊靠它贴底），而对话页的多选顶栏行要进 AppHeader 的
 * subrow 槽位——不在挂载点上。本组件渲染为 null，只在布局效应里把行元素上交宿主
 * state（宿主再把它交给 ChatSubrow 渲染在 actions 行里）。
 * 行元素每轮渲染都是新对象，按「已选数 + 是否全选」两个展示值去重，避免
 * 「上交 → 宿主重渲染 → BatchMode 重渲染 → 再上交」的无限循环。
 */
import React, {useLayoutEffect, useRef, type ReactElement, type ReactNode} from 'react';
import {type BatchHeaderProps} from '@/ui/batch/BatchHeader';

export function BatchTopRelay({top, onRelay}: {top: ReactNode; onRelay: (top: ReactElement<BatchHeaderProps>) => void}) {
    // BatchMode 的 topRow 恒为 BatchHeader 元素（BatchMode.tsx 内部唯一构造点），这里才读它的 props 判等。
    const header = top as ReactElement<BatchHeaderProps>;
    const signature = `${header.props.selectedCount}|${header.props.allSelected}`;
    const relayedRef = useRef('');
    useLayoutEffect(() => {
        if (relayedRef.current !== signature) {
            relayedRef.current = signature;
            onRelay(header);
        }
    }, [signature, header, onRelay]);
    return null;
}
