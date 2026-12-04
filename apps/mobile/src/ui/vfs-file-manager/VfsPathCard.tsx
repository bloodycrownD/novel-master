/**
 * 文件浏览器的路径卡片：从根到当前目录逐级排列，根与中间各级可点跳回，当前级只显示不可点。
 * 一行放不下时可横向滑动（路径变化时自动滚到最右，保证当前级可见）。
 * 与项目工作区头部的文字面包屑（VfsCrumbs）不同：这里头部返回键直接退出页面，跨级跳转全靠这张卡。
 */
import React, {useCallback, useRef} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {LineIcon} from '@/ui/icons/line-icons';
import {useTheme} from '@/ui/theme/ThemeContext';
import {type VfsCrumb} from '@/lib/hooks/vfs/types';

type Props = {
    /** 根目录的显示名。 */
    readonly rootLabel: string;
    readonly crumbs: readonly VfsCrumb[];
    readonly onGoTo: (path: string) => void;
    readonly testID?: string;
};

export function VfsPathCard({rootLabel, crumbs, onGoTo, testID = 'vfs-path-card'}: Props) {
    const {tokens} = useTheme();
    const scrollRef = useRef<ScrollView>(null);
    const onContentSizeChange = useCallback(() => {
        // 路径变长时贴到最右：当前级必须在可视区内。
        scrollRef.current?.scrollToEnd({animated: false});
    }, []);

    return (
        <ScrollView
            ref={scrollRef}
            testID={testID}
            horizontal
            showsHorizontalScrollIndicator={false}
            onContentSizeChange={onContentSizeChange}
            style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderLight}]}
            contentContainerStyle={styles.inner}
        >
            <Text
                testID={`${testID}-root`}
                suppressHighlighting
                onPress={crumbs.length > 0 ? () => onGoTo('/') : undefined}
                style={[styles.chip, {color: crumbs.length > 0 ? tokens.textSecondary : tokens.text}, crumbs.length === 0 && styles.current]}
            >
                {rootLabel}
            </Text>
            {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                    <View key={crumb.path} style={styles.step} testID={`${testID}-crumb-${crumb.label}`}>
                        <LineIcon name="chevron" color={tokens.textTertiary} size={14} />
                        <Text
                            suppressHighlighting
                            onPress={last ? undefined : () => onGoTo(crumb.path)}
                            style={[styles.chip, last ? styles.current : null, {color: last ? tokens.text : tokens.textSecondary}]}
                        >
                            {crumb.label}
                        </Text>
                    </View>
                );
            })}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    card: {height: 48, borderRadius: 16, borderWidth: 1, marginBottom: 8},
    inner: {alignItems: 'center', paddingHorizontal: 12},
    step: {flexDirection: 'row', alignItems: 'center'},
    chip: {fontSize: 14, lineHeight: 20, flexShrink: 0},
    current: {fontWeight: '600'},
});
