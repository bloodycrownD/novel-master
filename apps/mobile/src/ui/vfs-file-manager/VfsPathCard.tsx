/**
 * 文件浏览器的路径卡片：从根到当前目录逐级排列，根与中间各级可点跳回，当前级只显示不可点。
 * 根一级钉在卡片最左不随滚动移动（随时能点它回根目录）；其余各级在一行放不下时可横向滑动，
 * 进入更深目录时自动滚到最右，当前级完整展示；之后用户手动滑动不影响，直到路径再变。
 * 与项目工作区头部的文字面包屑（VfsCrumbs）不同：这里头部返回键直接退出页面，跨级跳转全靠这张卡。
 *
 * 滚动距离不取滚动容器的「内容尺寸变化」通知：安卓上进入更深目录时，容器报出的宽度可能还是
 * 上一级的，正确宽度要到下一次路径变化才补报。这里让每一级自己量宽度，加总后直接写成容器的宽度，
 * 并按「总宽 - 滚动区宽度」滚到最右。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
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

/** 滚动区内容的右侧留白，计入总宽。 */
const TRAIL_PADDING_RIGHT = 12;

export function VfsPathCard({rootLabel, crumbs, onGoTo, testID = 'vfs-path-card'}: Props) {
    const {tokens} = useTheme();
    const scrollRef = useRef<ScrollView>(null);
    const [viewWidth, setViewWidth] = useState(0);
    const [stepsWidth, setStepsWidth] = useState(0);
    // 每一级自己量出的宽度，按路径记。
    const measured = useRef(new Map<string, number>());
    const inRoot = crumbs.length === 0;
    const lastPath = crumbs[crumbs.length - 1]?.path;
    const recompute = useCallback(() => {
        const total = crumbs.reduce((sum, crumb) => sum + (measured.current.get(crumb.path) ?? 0), TRAIL_PADDING_RIGHT);
        setStepsWidth(total);
    }, [crumbs]);
    useEffect(() => {
        // 离开的级不再占宽度。
        for (const path of measured.current.keys()) {
            if (!crumbs.some((crumb) => crumb.path === path)) {
                measured.current.delete(path);
            }
        }
        recompute();
    }, [crumbs, recompute]);

    useEffect(() => {
        // 贴到最右：当前级必须完整可见。等一帧再滚，避开「新内容已提交、原生还没排版」的时机。
        if (inRoot || stepsWidth <= viewWidth) {
            return undefined;
        }
        const frame = requestAnimationFrame(() => {
            scrollRef.current?.scrollTo({x: stepsWidth - viewWidth, animated: false});
        });
        return () => cancelAnimationFrame(frame);
    }, [inRoot, stepsWidth, viewWidth, lastPath]);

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
                {inRoot ? null : <LineIcon name="chevron" color={tokens.textTertiary} size={14} />}
            </View>
            {inRoot ? null : (
                <ScrollView
                    ref={scrollRef}
                    testID={`${testID}-trail`}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    onLayout={(event) => setViewWidth(event.nativeEvent.layout.width)}
                    style={styles.trail}
                    contentContainerStyle={[styles.trailInner, stepsWidth > 0 ? {width: stepsWidth} : null]}
                >
                    {crumbs.map((crumb, index) => {
                        const last = index === crumbs.length - 1;
                        return (
                            <View
                                key={crumb.path}
                                style={styles.step}
                                testID={`${testID}-crumb-${crumb.label}`}
                                onLayout={(event) => {
                                    measured.current.set(crumb.path, event.nativeEvent.layout.width);
                                    recompute();
                                }}
                            >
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
    card: {height: 48, borderRadius: 16, borderWidth: 1, marginBottom: 8, flexDirection: 'row', alignItems: 'center', paddingLeft: 12, overflow: 'hidden'},
    // 钉住的根一级：不伸缩，后面的路径再长也不挤它。
    pinned: {flexGrow: 0, flexShrink: 0, flexDirection: 'row', alignItems: 'center'},
    trail: {flex: 1, minWidth: 0},
    // 右侧留 12：滚到最右时当前级不贴着卡片边框。
    trailInner: {alignItems: 'center', paddingRight: TRAIL_PADDING_RIGHT},
    step: {flexDirection: 'row', alignItems: 'center'},
    chip: {fontSize: 14, lineHeight: 20, flexShrink: 0},
    current: {fontWeight: '600'},
});
