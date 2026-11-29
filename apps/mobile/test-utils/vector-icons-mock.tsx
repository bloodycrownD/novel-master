/**
 * @react-native-vector-icons/material-design-icons 的 Jest 替身（jest.config.js 的 moduleNameMapper 指到这里）。
 *
 * 真包的入口是 ESM，Jest 下 require 会抛，paper 会退化成「没装图标库」并每次渲染告警。
 * 这里渲染成带图标名的 Text，测试可以直接断言用了哪个图标；与真组件的缺名行为一致
 * （resolveGlyph 对未知名字渲染字面「?」），字体里不存在的名字在断言里会现形。
 */
import React from 'react';
import {Text} from 'react-native';
import glyphMapJson from '@react-native-vector-icons/material-design-icons/glyphmaps/MaterialDesignIcons.json';

const glyphMap = glyphMapJson as Record<string, number>;

type Props = {
    name: string;
    color?: string;
    size?: number;
    testID?: string;
};

function MaterialDesignIcons({name, color, size, testID}: Props) {
    return <Text testID={testID} style={{color, fontSize: size}}>{name in glyphMap ? name : '?'}</Text>;
}

module.exports = MaterialDesignIcons;
module.exports.default = MaterialDesignIcons;
