/**
 * 全屏弹窗窗口：透明 RN Modal，带系统 fade 进场。内容不经 Portal 直接挂进来——
 * Portal 会把内容送进最近宿主（如侧边栏面板内），窗格只有面板那么宽；
 * 独立 Modal 窗口不受宿主约束，弹窗相对整屏居中且盖过侧边栏。
 */
import React, {type ReactNode} from 'react';
import {Modal} from 'react-native';

type Props = {
    visible: boolean;
    /** Android 返回键的落点（通常与取消同源）。 */
    onRequestClose: () => void;
    testID?: string;
    children: ReactNode;
};

export function DialogWindow({visible, onRequestClose, testID, children}: Props) {
    if (!visible) {
        return null;
    }
    // statusBarTranslucent：窗口盖满整屏（含状态栏），居中与遮罩都相对真个屏幕。
    return (
        <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={onRequestClose} testID={testID}>
            {children}
        </Modal>
    );
}
