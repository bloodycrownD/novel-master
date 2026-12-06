/**
 * AppConfirm 模块级确认桥（lib/app-confirm.ts）的桥接语义：
 * 两按钮确认/取消、单按钮纯告知、三按钮、宿主未挂载、并发覆盖、宿主中途卸载。
 * 纯模块测试：sink 手写打桩，不渲染任何组件（宿主的渲染接线在 confirm-host.test.tsx）。
 */
import {describe, expect, it, beforeEach, afterEach} from '@jest/globals';
import {AppConfirm, type AppConfirmChoice, type AppConfirmRequest} from '@/lib/app-confirm';

type Capture = {request: AppConfirmRequest; complete: (choice: AppConfirmChoice) => void};

let captured: Capture[];

function installSink(): void {
    AppConfirm.registerSink((request, complete) => {
        captured.push({request, complete});
    });
}

/** 装上 sink 后发起一次确认，返回「调用方拿到的 promise」与「宿主捕获的收场器」（最新一次）。 */
function ask(request: AppConfirmRequest): {promise: Promise<AppConfirmChoice>; capture: Capture} {
    const before = captured.length;
    const promise = AppConfirm.confirm(request);
    expect(captured).toHaveLength(before + 1);
    return {promise, capture: captured[captured.length - 1]!};
}

beforeEach(() => {
    captured = [];
    installSink();
});

afterEach(() => {
    AppConfirm.registerSink(null);
});

describe('AppConfirm.confirm', () => {
    it('两按钮：按确认 resolve confirm，请求里的按钮文案原样到达宿主', async () => {
        const {promise, capture} = ask({
            title: '删除服务商',
            message: '确定删除？',
            cancel: {label: '取消'},
            confirm: {label: '删除', danger: true},
        });
        expect(capture.request).toEqual({title: '删除服务商', message: '确定删除？', cancel: {label: '取消'}, confirm: {label: '删除', danger: true}});

        capture.complete('confirm');
        await expect(promise).resolves.toBe('confirm');
    });

    it('两按钮：按取消 resolve cancel', async () => {
        const {promise, capture} = ask({title: 't', cancel: {label: '取消'}, confirm: {label: '删除'}});
        capture.complete('cancel');
        await expect(promise).resolves.toBe('cancel');
    });

    it('单按钮纯告知：请求不带 cancel（宿主据此隐藏取消钮），按钮照常回填', async () => {
        const {promise, capture} = ask({title: '回滚被阻止', message: 'run 在途', confirm: {label: '明白了'}});
        expect(capture.request.cancel).toBeUndefined();
        expect(capture.request.middle).toBeUndefined();

        capture.complete('confirm');
        await expect(promise).resolves.toBe('confirm');
    });

    it('三按钮：cancel / middle / confirm 三个槽位都到达宿主，各自回填', async () => {
        const {promise, capture} = ask({
            title: '发现新版本',
            cancel: {label: '取消'},
            middle: {label: '稍后'},
            confirm: {label: '去下载'},
        });
        expect(capture.request.middle).toEqual({label: '稍后'});

        capture.complete('middle');
        await expect(promise).resolves.toBe('middle');

        // 上一问收场后再问，槽位照常轮转。
        const second = ask({title: '第二问', cancel: {label: '取消'}, confirm: {label: '确认'}});
        second.capture.complete('cancel');
        await expect(second.promise).resolves.toBe('cancel');
    });

    it('宿主未挂载：confirm 立即按 null 收场，不把请求递给任何人', async () => {
        AppConfirm.registerSink(null);
        const promise = AppConfirm.confirm({title: 't', confirm: {label: '确认'}});
        await expect(promise).resolves.toBeNull();
        expect(captured).toHaveLength(0);
    });

    it('宿主中途卸载：在途的确认按 null 收场，不悬挂', async () => {
        const {promise} = ask({title: 't', confirm: {label: '确认'}});
        AppConfirm.registerSink(null);
        await expect(promise).resolves.toBeNull();
    });

    it('并发：后到的覆盖先到的，先到的按 null 收场，弹窗只剩最新的请求', async () => {
        const first = AppConfirm.confirm({title: '第一问', confirm: {label: '确认'}});
        const second = AppConfirm.confirm({title: '第二问', confirm: {label: '确认'}});
        await expect(first).resolves.toBeNull();

        expect(captured).toHaveLength(2);
        expect(captured[1]!.request.title).toBe('第二问');
        // 旧的收场器已失效：重复回填不影响第二问的 promise。
        captured[0]!.complete('confirm');
        captured[1]!.complete('confirm');
        await expect(second).resolves.toBe('confirm');
    });

    it('registerSink(null) 幂等：重复注销不抛错', async () => {
        AppConfirm.registerSink(null);
        expect(() => AppConfirm.registerSink(null)).not.toThrow();
        await expect(AppConfirm.confirm({title: 't', confirm: {label: '确认'}})).resolves.toBeNull();
    });
});
