/**
 * 多选态下按安卓返回键先退出多选、不离开本页；非多选态不拦截。
 * BackHandler 是全局的：只在多选态且本屏聚焦时挂着，上层屏在栈顶时把返回留给它。
 */
import {useCallback} from 'react';
import {BackHandler} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';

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
