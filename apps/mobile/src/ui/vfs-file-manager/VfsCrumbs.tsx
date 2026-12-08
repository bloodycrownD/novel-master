/**
 * 文件域面包屑「📁 根名 / 一级 / 当前级」：根名与中间各级可点跳回该目录，当前级高亮。
 * 整条路径是一个 Text：嵌套段各自可点，超长时在中间省略。没有下级目录时只显示根名。
 * 目前只有项目工作区头部在用；「我的 → 文件浏览器」的跨级跳转走 VfsPathCard。
 * paper IconButton 的 iconColor 是 props（非样式），经 useUnistyles 取主题值。
 */
import React from 'react';
import {Dimensions, Text, View} from 'react-native';
import {IconButton as PaperIconButton} from 'react-native-paper';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/infra/i18n/core';
import {vfsCrumbsStyles as styles} from '@/styles/ui/vfs-file-manager/VfsCrumbs.styles';
import {type VfsCrumb} from '@/lib/model/vfs/vfs-file-manager';

type Props = {
    /** 根目录的显示名（项目工作区是项目名）。 */
    readonly title: string;
    readonly crumbs: readonly VfsCrumb[];
    readonly onGoTo?: (path: string) => void;
    /** 各段的 testID 前缀：`${prefix}-root`、`${prefix}-${段名}`。 */
    readonly testIDPrefix?: string;
};

export function VfsCrumbs({title, crumbs, onGoTo, testIDPrefix = 'chat-crumb'}: Props) {
    const {theme} = useUnistyles();
    const folderIcon = <PaperIconButton icon="folder-open-outline" size={18} iconColor={theme.primary} onPress={() => onGoTo?.('/')} accessibilityLabel={coreT({key: 'ui.vfs.parent_dir_aria'})} style={styles.folderIcon} />;
    const parts: React.ReactNode[] = [
        <Text key="root" onPress={() => onGoTo?.('/')} style={styles.crumbPart} testID={`${testIDPrefix}-root`}>
            {title}
        </Text>,
    ];
    for (const [i, crumb] of crumbs.entries()) {
        const last = i === crumbs.length - 1;
        parts.push(
            <Text key={`sep-${crumb.path}`} style={styles.crumbSep}>
                {' / '}
            </Text>,
            <Text key={crumb.path} onPress={last ? undefined : () => onGoTo?.(crumb.path)} style={styles.crumbPart} testID={`${testIDPrefix}-${crumb.label}`}>
                {crumb.label}
            </Text>,
        );
    }
    return (
        <View style={styles.crumbs} accessibilityRole="header" accessibilityLabel={title}>
            {folderIcon}
            <Text style={styles.crumb} numberOfLines={1} ellipsizeMode={crumbs.length > 0 ? 'middle' : 'tail'}>
                {parts}
            </Text>
        </View>
    );
}
