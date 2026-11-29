import React from 'react';
import {StyleSheet, View} from 'react-native';
import {List, Text} from 'react-native-paper';
import type {ChatProject} from '@novel-master/core/chat';
import {coreT} from '@/i18n/core';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {ProjectMenuAction} from '../hooks/use-project-drawer';
import type {ProjectIconChoice} from '../types';
import {ProjectIcon} from './ProjectIcon';
import {ProjectRowMenu} from './ProjectRowMenu';

type Props = {
    project: ChatProject;
    isCurrent: boolean;
    /** 图标选择（Material 名或图片引用）；没有自定义图标时不传，行显示自动 emoji。 */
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

    const left = () =>
        batchActive ? (
            <BatchCheckbox
                checked={selected}
                onToggle={onToggle}
                accessibilityLabel={selectLabel}
                testID={`project-check-${project.id}`}
            />
        ) : (
            <ProjectIcon projectId={project.id} iconChoice={iconChoice} />
        );
    const right = () => (
        <View style={styles.right}>
            {isCurrent && !batchActive ? (
                <View
                    style={[
                        styles.badge,
                        {backgroundColor: tokens.primaryContainer},
                    ]}
                    testID={`project-current-${project.id}`}
                >
                    <Text
                        variant="labelMedium"
                        style={{color: tokens.onPrimaryContainer}}
                    >
                        {coreT({key: 'ui.common.current'})}
                    </Text>
                </View>
            ) : null}
            {batchActive ? null : (
                <ProjectRowMenu
                    projectId={project.id}
                    visible={menuOpen}
                    hasIcon={iconChoice != null}
                    copying={copying}
                    onOpen={onOpenMenu}
                    onDismiss={onMenuDismiss}
                    onSelect={onMenuSelect}
                />
            )}
        </View>
    );

    return (
        <List.Item
            testID={`project-row-${project.id}`}
            title={project.name}
            titleStyle={{color: tokens.text}}
            description={
                copying ? coreT({key: 'ui.project.copying'}) : undefined
            }
            descriptionStyle={{color: tokens.textSecondary}}
            descriptionNumberOfLines={1}
            titleNumberOfLines={1}
            style={
                selected
                    ? {backgroundColor: tokens.primaryContainer}
                    : undefined
            }
            onPress={batchActive ? onToggle : onPress}
            left={left}
            right={right}
        />
    );
}

const styles = StyleSheet.create({
    right: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    badge: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 12,
        marginRight: 4,
    },
});
