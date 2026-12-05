/**
 * 多选态下按安卓返回键先退出多选、不离开本页；非多选态不拦截。
 * BackHandler 是全局的：只在多选态且本屏聚焦时挂着，上层屏在栈顶时把返回留给它。
 */
import {useCallback} from 'react';
import {BackHandler} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';

// nm-style: keep-public — 测试接缝：多个页面级测试文件专门 mock 本 hook，避免测试环境注册全局 BackHandler；
// 内联进唯一调用方 BatchMode 后模块 mock 失效，测试会真实挂上返回键监听。
export function useBatchBackExit(active: boolean, exit: () => void): void {
    useFocusEffect(
        useCallback(() => {
            if (!active) {
                return undefined;
            }
            const sub = BackHandler.addEventListener('hardwareBackPress', () => {
                exit();
                return true;
            });
            return () => sub.remove();
        }, [active, exit]),
    );
}
