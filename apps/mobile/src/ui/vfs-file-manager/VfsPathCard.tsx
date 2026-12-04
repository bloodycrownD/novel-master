/**
 * 文件浏览器的路径卡片：从根到当前目录逐级排列，根与中间各级可点跳回，当前级只显示不可点。
 * 根一级钉在卡片最左不随滚动移动（随时能点它回根目录）；其余各级在一行放不下时可横向滑动，
 * 路径变化时自动滚到最右，保证当前级可见。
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
    const inRoot = crumbs.length === 0;

    return (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderLight}]} testID={testID}>
            <View style={styles.pinned}>
                <Text
                    testID={`${testID}-root`}
                    suppressHighlighting
                    onPress={inRoot ? undefined : () => onGoTo('/')}
                    style={[styles.chip, {color: inRoot ? tokens.text : tokens.textSecondary}, inRoot && styles.current]}
                >
                    {rootLabel}
                </Text>
                {inRoot ? null : (
                    <View style={styles.step}>
                        <LineIcon name="chevron" color={tokens.textTertiary} size={14} />
                    </View>
                )}
            </View>
            {inRoot ? null : (
                <ScrollView
                    ref={scrollRef}
                    testID={`${testID}-trail`}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    onContentSizeChange={onContentSizeChange}
                    style={styles.trail}
                    contentContainerStyle={styles.trailInner}
                >
                    {crumbs.map((crumb, index) => {
                        const last = index === crumbs.length - 1;
                        return (
                            <View key={crumb.path} style={styles.step} testID={`${testID}-crumb-${crumb.label}`}>
                                <Text
                                    suppressHighlighting
                                    onPress={last ? undefined : () => onGoTo(crumb.path)}
                                    style={[styles.chip, last ? styles.current : null, {color: last ? tokens.text : tokens.textSecondary}]}
                                >
                                    {crumb.label}
                                </Text>
                                {last ? null : <LineIcon name="chevron" color={tokens.textTertiary} size={14} />}
                            </View>
                        );
                    })}
                </ScrollView>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    card: {height: 48, borderRadius: 16, borderWidth: 1, marginBottom: 8, flexDirection: 'row', alignItems: 'center', paddingLeft: 12},
    // 钉住的根一级：不伸缩，后面的路径再长也不挤它。
    pinned: {flexGrow: 0, flexShrink: 0, flexDirection: 'row', alignItems: 'center'},
    trail: {flex: 1, minWidth: 0},
    trailInner: {alignItems: 'center'},
    step: {flexDirection: 'row', alignItems: 'center'},
    chip: {fontSize: 14, lineHeight: 20, flexShrink: 0},
    current: {fontWeight: '600'},
});
