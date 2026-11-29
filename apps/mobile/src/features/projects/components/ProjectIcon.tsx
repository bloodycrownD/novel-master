import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {Avatar} from '@/ui/avatar/Avatar';
import {useTheme} from '@/ui/theme/ThemeContext';
import {EntityIcon} from '@/utils/entity-icon';

const PROJECT_ICONS = ['📁', '📚', '✨', '🚀', '📝', '🎯'];

interface ProjectIconProps {
    projectId: string;
    /** 图标引用（`file://…?v=<版本>`，由图标仓储给出）；null 或 undefined 时显示自动 emoji。 */
    iconUri?: string | null;
}

/** 项目图标位：有自定义图片显示圆角方形图片（加载失败回退 emoji），否则显示按项目 id 选出的 emoji。 */
export function ProjectIcon({projectId, iconUri}: ProjectIconProps) {
    const {tokens} = useTheme();
    return (
        <Avatar
            source={iconUri != null ? {uri: iconUri} : undefined}
            fallback={
                <Text
                    style={[styles.emoji, {color: tokens.text}]}
                    maxFontSizeMultiplier={1.3}
                >
                    {EntityIcon.pick(projectId, PROJECT_ICONS)}
                </Text>
            }
        />
    );
}

const styles = StyleSheet.create({
    emoji: {fontSize: 22},
});
