/**
 * 文件域面包屑「📁 根名 / 一级 / 当前级」：根名与中间各级可点跳回该目录，当前级高亮。
 * 整条路径是一个 Text：嵌套段各自可点，超长时在中间省略。没有下级目录时只显示根名。
 * 项目工作区头部与「我的 → 文件浏览器」栈页头部共用；栈页头部已有返回键，不画文件夹图标块。
 */
import React from 'react';
import {Dimensions, StyleSheet, Text, View} from 'react-native';
import {IconButton as PaperIconButton} from 'react-native-paper';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';
import {type VfsCrumb} from '@/lib/hooks/vfs/types';

type Props = {
    /** 根目录的显示名（项目工作区是项目名）。 */
    readonly title: string;
    readonly crumbs: readonly VfsCrumb[];
    readonly onGoTo?: (path: string) => void;
    /** 各段的 testID 前缀：`${prefix}-root`、`${prefix}-${段名}`。 */
    readonly testIDPrefix?: string;
    /** 是否画可点的文件夹图标块（项目工作区画；带返回键的栈页不画）。 */
    readonly showFolderIcon?: boolean;
};

export function VfsCrumbs({title, crumbs, onGoTo, testIDPrefix = 'chat-crumb', showFolderIcon = true}: Props) {
    const {tokens} = useTheme();
    const folderIcon = <PaperIconButton icon="folder-open-outline" size={18} iconColor={tokens.primary} onPress={() => onGoTo?.('/')} accessibilityLabel={coreT({key: 'ui.vfs.parent_dir_aria'})} style={styles.folderIcon} />;
    const parts: React.ReactNode[] = [
        <Text key="root" onPress={() => onGoTo?.('/')} style={{color: tokens.textSecondary}} testID={`${testIDPrefix}-root`}>
            {title}
        </Text>,
    ];
    for (const [i, crumb] of crumbs.entries()) {
        const last = i === crumbs.length - 1;
        parts.push(
            <Text key={`sep-${crumb.path}`} style={{color: tokens.textTertiary}}>
                {' / '}
            </Text>,
            <Text key={crumb.path} onPress={last ? undefined : () => onGoTo?.(crumb.path)} style={{color: tokens.textSecondary}} testID={`${testIDPrefix}-${crumb.label}`}>
                {crumb.label}
            </Text>,
        );
    }
    return (
        <View style={styles.crumbs} accessibilityRole="header" accessibilityLabel={title}>
            {showFolderIcon ? folderIcon : null}
            <Text style={[styles.crumb, {color: tokens.text}]} numberOfLines={1} ellipsizeMode={crumbs.length > 0 ? 'middle' : 'tail'}>
                {parts}
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    // 面包屑最多占屏宽的 2/3：再长在中间省略；右侧按钮组不被挤压。
    // flexShrink：所在行比 2/3 屏还窄时跟着收。
    crumbs: {flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 8, flexShrink: 1, maxWidth: Math.round(Dimensions.get('window').width * (2 / 3))},
    crumb: {flexShrink: 1, fontSize: 15, fontWeight: '600', includeFontPadding: false},
    folderIcon: {margin: 0, width: 24},
});
