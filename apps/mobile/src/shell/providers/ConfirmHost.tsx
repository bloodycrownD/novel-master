/**
 * 全 app 共用的确认弹窗宿主：把 lib/app-confirm 的命令式调用渲染成 ConfirmDialog。
 * 挂载时把实现注册给模块级桥，卸载时注销（未决的确认按「无选择」收场）。
 * 放在 App 根（ThemeProvider / PaperThemeBridge 之下，导航容器之外也能工作——
 * ConfirmDialog 的窗口是独立 RN Modal，不依赖导航树，UpdateCheckHost 就在容器外）。
 */
import React, {useEffect, useState} from 'react';
import {AppConfirm, type AppConfirmChoice, type AppConfirmRequest} from '@/lib/app-confirm';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';

type ActiveConfirm = {request: AppConfirmRequest; complete: (choice: AppConfirmChoice) => void};

export function ConfirmHost() {
    const [active, setActive] = useState<ActiveConfirm | null>(null);

    // 挂载期间把弹窗实现注册给模块级桥，供各层命令式调用。
    useEffect(() => {
        AppConfirm.registerSink((request, complete) => setActive({request, complete}));
        return () => AppConfirm.registerSink(null);
    }, []);

    // 任一出口（按钮 / 遮罩 / 返回键）都先回填选择再收起弹窗。
    const finish = (choice: AppConfirmChoice) => {
        active?.complete(choice);
        setActive(null);
    };

    if (active == null) {
        return null;
    }
    return (
        <ConfirmDialog
            visible
            title={active.request.title}
            message={active.request.message}
            confirmLabel={active.request.confirm.label}
            danger={active.request.confirm.danger}
            cancelLabel={active.request.cancel?.label}
            hideCancel={active.request.cancel == null}
            middleLabel={active.request.middle?.label}
            onMiddle={active.request.middle == null ? undefined : () => finish('middle')}
            onConfirm={() => finish('confirm')}
            onCancel={() => finish('cancel')}
        />
    );
}
