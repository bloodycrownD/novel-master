import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {Avatar} from '@/ui/avatar/Avatar';
import {EntityIcon} from '@/utils/entity-icon';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectIconChoice} from '@/lib/repository/project-icon.repository';

const PROJECT_ICONS = ['📁', '📚', '✨', '🚀', '📝', '🎯'];

interface ProjectIconProps {
    projectId: string;
    /** 图标选择（自选 emoji 或图片引用，图片引用带版本后缀）；null 或 undefined 时显示自动 emoji。 */
    iconChoice?: ProjectIconChoice | null;
}

/** 项目图标位：自选 emoji 与自动 emoji 都按字符显示（字号一致）、图片引用显示圆角方形图片（加载失败回退自动 emoji）。 */
export function ProjectIcon({projectId, iconChoice}: ProjectIconProps) {
    const {tokens} = useTheme();
    const source = iconChoice?.kind === 'image' ? {uri: iconChoice.uri} : undefined;
    const emoji = iconChoice?.kind === 'emoji' ? iconChoice.char : EntityIcon.pick(projectId, PROJECT_ICONS);
    return (
        <Avatar
            source={source}
            fallback={
                <Text
                    style={[styles.emoji, {color: tokens.text}]}
                    maxFontSizeMultiplier={1.3}
                >
                    {emoji}
                </Text>
            }
        />
    );
}

const styles = StyleSheet.create({
    emoji: {fontSize: 22},
});
