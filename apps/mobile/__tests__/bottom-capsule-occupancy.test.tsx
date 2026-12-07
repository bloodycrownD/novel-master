/**
 * 底部胶囊位占用登记：acquire / release / 订阅通知、单占用方语义，
 * useClaimBottomCapsule 的生命周期（挂载占用、卸载与换主释放）与
 * useBottomCapsuleOccupied 的读取。进程单例共享，用例各自 acquire 后必须在
 * 清理里 release 归还，不把占用带进邻居。
 */
import {afterEach, describe, expect, it, jest} from '@jest/globals';
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {bottomCapsuleOccupancy} from '@/lib/hooks/common/bottom-capsule-occupancy';
import {useBottomCapsuleOccupied, useClaimBottomCapsule} from '@/lib/hooks/common/use-bottom-capsule-occupancy';

describe('bottomCapsuleOccupancy store', () => {
    it('空闲时 owner 为 null；acquire 后登记并通知订阅者，release 归还空闲', () => {
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
        const listener = jest.fn();
        const unsubscribe = bottomCapsuleOccupancy.subscribe(listener);
        bottomCapsuleOccupancy.acquire('a');
        expect(bottomCapsuleOccupancy.owner()).toBe('a');
        expect(listener).toHaveBeenCalledTimes(1);
        bottomCapsuleOccupancy.release('a');
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
        expect(listener).toHaveBeenCalledTimes(2);
        unsubscribe();
    });

    it('同一占用方重复 acquire 不重复通知', () => {
        const listener = jest.fn();
        const unsubscribe = bottomCapsuleOccupancy.subscribe(listener);
        bottomCapsuleOccupancy.acquire('repeat');
        bottomCapsuleOccupancy.acquire('repeat');
        expect(listener).toHaveBeenCalledTimes(1);
        bottomCapsuleOccupancy.release('repeat');
        unsubscribe();
    });

    it('同一时刻只有一个占用方：已被占用时别人的 acquire 被忽略', () => {
        bottomCapsuleOccupancy.acquire('first');
        bottomCapsuleOccupancy.acquire('second');
        expect(bottomCapsuleOccupancy.owner()).toBe('first');
        bottomCapsuleOccupancy.release('first');
    });

    it('非当前占用者的 release 被忽略（迟到清理不误伤新占用方）', () => {
        bottomCapsuleOccupancy.acquire('holder');
        bottomCapsuleOccupancy.release('stranger');
        expect(bottomCapsuleOccupancy.owner()).toBe('holder');
        bottomCapsuleOccupancy.release('holder');
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
    });

    it('subscribe 返回退订函数；退订后不再通知', () => {
        const listener = jest.fn();
        const unsubscribe = bottomCapsuleOccupancy.subscribe(listener);
        unsubscribe();
        bottomCapsuleOccupancy.acquire('unseen');
        expect(listener).not.toHaveBeenCalled();
        bottomCapsuleOccupancy.release('unseen');
    });
});

describe('useClaimBottomCapsule / useBottomCapsuleOccupied', () => {
    const mounted: TestRenderer.ReactTestRenderer[] = [];
    /** 读取侧的观察面：occupied 随占用状态翻转（下面的断言直接读它）。 */
    let lastOccupied: boolean | undefined;

    afterEach(async () => {
        await act(async () => {
            for (const renderer of mounted.splice(0)) {
                renderer.unmount();
            }
        });
        // 卸载清理已把占用归还；万一用例断言路径漏了清理，这里兜底复位，不污染邻居。
        bottomCapsuleOccupancy.release('first');
        bottomCapsuleOccupancy.release('second');
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
    });

    function Host({ownerId}: {ownerId: string | null}) {
        const occupied = useBottomCapsuleOccupied();
        lastOccupied = occupied;
        useClaimBottomCapsule(ownerId);
        return null;
    }

    function renderHost(ownerId: string | null): TestRenderer.ReactTestRenderer {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(<Host ownerId={ownerId} />);
        });
        mounted.push(renderer);
        return renderer;
    }

    it('挂载即占用；换 owner 先释放旧再占用新；卸载释放；读取侧跟随', () => {
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
        expect(lastOccupied).toBeUndefined();
        const renderer = renderHost('first');
        expect(bottomCapsuleOccupancy.owner()).toBe('first');
        expect(lastOccupied).toBe(true);
        act(() => {
            renderer.update(<Host ownerId="second" />);
        });
        expect(bottomCapsuleOccupancy.owner()).toBe('second');
        expect(lastOccupied).toBe(true);
        act(() => {
            renderer.unmount();
        });
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
    });

    it('ownerId 置 null 等价释放', () => {
        const renderer = renderHost('first');
        act(() => {
            renderer.update(<Host ownerId={null} />);
        });
        expect(bottomCapsuleOccupancy.owner()).toBeNull();
        expect(lastOccupied).toBe(false);
    });
});
