import React from 'react';
import {StyleSheet, Text} from 'react-native';
import MaterialDesignIcons from '@react-native-vector-icons/material-design-icons';
import {Avatar} from '@/ui/avatar/Avatar';
import {MaterialIcons} from '@/lib/icons/material-icons';
import {EntityIcon} from '@/utils/entity-icon';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectIconChoice} from '../types';

const PROJECT_ICONS = ['📁', '📚', '✨', '🚀', '📝', '🎯'];

interface ProjectIconProps {
    projectId: string;
    /** 图标选择（图片引用带版本后缀，Material 名来自字体）；null 或 undefined 时显示自动 emoji。 */
    iconChoice?: ProjectIconChoice | null;
}

/** 项目图标位：Material 名显示字体图标（primary 色）、图片引用显示圆角方形图片（加载失败回退 emoji），都没有显示按项目 id 选出的 emoji。 */
export function ProjectIcon({projectId, iconChoice}: ProjectIconProps) {
    const {tokens} = useTheme();
    const source = iconChoice?.kind === 'image' ? {uri: iconChoice.uri} : undefined;
    const materialName = iconChoice?.kind === 'material' ? MaterialIcons.asIconName(iconChoice.name) : undefined;
    return (
        <Avatar
            source={source}
            fallback={
                materialName != null ? (
                    <MaterialDesignIcons name={materialName} size={24} color={tokens.primary} />
                ) : (
                    <Text
                        style={[styles.emoji, {color: tokens.text}]}
                        maxFontSizeMultiplier={1.3}
                    >
                        {EntityIcon.pick(projectId, PROJECT_ICONS)}
                    </Text>
                )
            }
        />
    );
}

const styles = StyleSheet.create({
    emoji: {fontSize: 22},
});
