/**
 * 项目行：一条项目一张卡片（对照 SessionRow）——左侧图标块（批量态换成勾选框）、项目名、
 * 「当前」徽标、行尾菜单。
 */
import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import type {ChatProject} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectMenuAction} from '../hooks/use-project-drawer';
import type {ProjectIconChoice} from '@/lib/repository/project-icon.repository';
import {Badge} from '@/ui/badge/Badge';
import {ProjectIcon} from './ProjectIcon';
import {ProjectRowMenu} from './ProjectRowMenu';

type Props = {
    project: ChatProject;
    isCurrent: boolean;
    /** 图标选择（自选 emoji 或图片引用）；没有自定义图标时不传，行显示自动 emoji。 */
    iconChoice?: ProjectIconChoice | null;
    batchActive: boolean;
    selected: boolean;
    copying: boolean;
    menuOpen: boolean;
    onPress: () => void;
    onToggle: () => void;
    onOpenMenu: () => void;
    onMenuDismiss: () => void;
    onMenuSelect: (action: ProjectMenuAction) => void;
};

/** 项目行：图标、名称、「当前」标识、行尾菜单。批量态下图标位换成复选框，行尾菜单收起。 */
export function ProjectRow({
    project,
    isCurrent,
    iconChoice,
    batchActive,
    selected,
    copying,
    menuOpen,
    onPress,
    onToggle,
    onOpenMenu,
    onMenuDismiss,
    onMenuSelect,
}: Props) {
    const {tokens} = useTheme();
    const selectLabel = coreT({key: 'ui.common.select'}) + ' ' + project.name;

    return (
        <Pressable
            testID={`project-row-${project.id}`}
            role="button"
            accessibilityLabel={project.name}
            onPress={batchActive ? onToggle : onPress}
            style={[styles.card, selected ? {borderColor: tokens.primary} : null, {backgroundColor: tokens.surface, shadowColor: tokens.text}]}
        >
            <View style={[styles.tile, {backgroundColor: tokens.surfaceVariant}]}>
                <ProjectIcon projectId={project.id} iconChoice={iconChoice} />
            </View>
            <View style={styles.main}>
                <Text style={[styles.title, {color: tokens.text}]} numberOfLines={1}>
                    {project.name}
                </Text>
                {copying ? (
                    <Text style={[styles.sub, {color: tokens.textSecondary}]} numberOfLines={1}>
                        {coreT({key: 'ui.project.copying'})}
                    </Text>
                ) : null}
            </View>
            {isCurrent ? (
                <Badge tone="neutral" variant="soft" testID={`project-current-${project.id}`}>
                    {coreT({key: 'ui.common.current'})}
                </Badge>
            ) : null}
            {/* 批量态：行原样保留，只是行尾的菜单位换成勾选框，进出批量态布局不跳。 */}
            {batchActive ? (
                <BatchCheckbox checked={selected} onToggle={onToggle} accessibilityLabel={selectLabel} testID={`project-check-${project.id}`} />
            ) : (
                <>
                {/* paper 的 Menu 会给锚点按钮上下各垫 6；限高 40，行高才和多选态的勾选框一致。 */}
                <View style={styles.slot}>
                <ProjectRowMenu
                    projectId={project.id}
                    visible={menuOpen}
                    copying={copying}
                    onOpen={onOpenMenu}
                    onDismiss={onMenuDismiss}
                    onSelect={onMenuSelect}
                />
                </View>
                </>
            )}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: 'transparent',
        paddingHorizontal: 14,
        paddingVertical: 13,
        marginBottom: 10,
        ...Platform.select({
            android: {elevation: 1},
            ios: {shadowOffset: {width: 0, height: 1}, shadowOpacity: 0.08, shadowRadius: 3},
        }),
    },
    tile: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    slot: {height: 40, justifyContent: 'center'},
    main: {flex: 1, minWidth: 0, gap: 2},
    title: {fontSize: 15, fontWeight: '600'},
    sub: {fontSize: 13},
});
