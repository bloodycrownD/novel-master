/**
 * react-native-svg 的 Jest 替身：真包渲染时要走原生视图管理器，会抛错。
 * 每个导出都是转发 props 的 View（带 testID），子树照样可按 testID / 属性查询。
 * 测试文件内的 jest.mock('react-native-svg', …) 仍会覆盖这里的全局映射。
 */
import React from 'react';
import {View} from 'react-native';

function passthrough(tag: string) {
    return function Passthrough({testID, ...rest}: {testID?: string; [key: string]: unknown}) {
        return <View testID={testID ?? tag} {...rest} />;
    };
}

export default passthrough('svg');
export const Path = passthrough('svg-path');
export const Circle = passthrough('svg-circle');
export const Ellipse = passthrough('svg-ellipse');
export const Rect = passthrough('svg-rect');
export const Line = passthrough('svg-line');
export const G = passthrough('svg-g');
export const Text = passthrough('svg-text');
