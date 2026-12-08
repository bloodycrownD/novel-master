/**
 * workplace 文件列表卡（常驻工作区段）：**无组头**——轮摘要已标 workplace，
 * 点轮展开直接见文件列表（每行 = 路径 + 展示档，单行不预览正文）；点文件行
 * 就地展开该文件的预览卡（块内正文预览）；点预览卡才进全屏看完整正文——
 * 用户拍板的层级：轮 → 文件列表 → 预览 → 全屏（不再嵌 workplace 组）。
 *
 * 数据源是 core 的 `ctx.workplaceFiles`（`assembleWorkplaceDisplay` 从 session
 * kkv 规则快照源头顺产，不从展示串反解）。
 *
 * 文件级展开态**受控**（`openGroupIds` 前缀 key / `onToggleFile`，key =
 * `${card.id}:${path}` 落在屏级集合——FlatList 虚拟化卸载不丢态）。
 */
import React, {useCallback} from 'react';
import {Pressable, Text, View} from 'react-native';
import type {PromptWorkplaceCardData} from '@novel-master/core/model/prompt';
import {useOpenPromptDetail} from './PromptTurnCard';
import {promptWorkplaceCardStyles} from '@/styles/components/prompt/prompt-workplace-card.styles';
import {coreT} from '@/lib/infra/i18n/core';

/** 展示档文案：与 VFS/工作区侧 `displayStateLabel` 同源（全内容/文件头/文件名）。 */
const DISPLAY_LABEL: Record<PromptWorkplaceCardData['files'][number]['display'], string> = {
    full: coreT({key: "ui.prompt.mode_full"}),
    filename: coreT({key: "ui.prompt.mode_filename"}),
    header: coreT({key: "ui.prompt.mode_header"}),
};

type Props = {
    card: PromptWorkplaceCardData;
    turnId: string;
    /** 屏级展开集合原样透传：文件级 key = `${card.id}:${path}` 由组件内逐行
   * O(1) 查询（免得每次渲染新建过滤 Set，也避免父层在 map 回调里用 hook）。 */
    openGroupIds: ReadonlySet<string>;
    /** 文件行点按：toggle 该文件的预览卡。 */
    onToggleFile: (path: string) => void;
};

export function PromptWorkplaceCard({
    card,
    turnId,
    openGroupIds,
    onToggleFile,
}: Props) {
    const openDetail = useOpenPromptDetail();

    const openFile = useCallback(
        (path: string, body: string) => {
            openDetail({
                title: path,
                body,
                leafId: `${card.id}:${path}`,
                turnId,
            });
        },
        [openDetail, card.id, turnId],
    );

    return (
        <View
            testID="prompt-workplace-card"
            style={promptWorkplaceCardStyles.card}>
            <View testID="prompt-workplace-list" style={promptWorkplaceCardStyles.list}>
                {card.files.map(file => {
                    const fileOpen = openGroupIds.has(`${card.id}:${file.path}`);
                    return (
                        <View key={file.path} style={promptWorkplaceCardStyles.fileBlock}>
                            {/* 轮 → 文件列表：单行路径 + 展示档（无正文）。 */}
                            <Pressable
                                testID="prompt-workplace-file"
                                accessibilityRole="button"
                                accessibilityLabel={coreT({key: "ui.prompt.file_preview_aria", params: {action: fileOpen ? coreT({key: "ui.common.collapse"}) : coreT({key: "ui.common.expand"}), path: file.path}})}
                                accessibilityState={{expanded: fileOpen}}
                                onPress={() => onToggleFile(file.path)}
                                style={promptWorkplaceCardStyles.fileRow}>
                                <Text
                                    testID="prompt-workplace-file-path"
                                    style={promptWorkplaceCardStyles.path}
                                    numberOfLines={1}>
                                    {file.path}
                                </Text>
                                <Text
                                    testID="prompt-workplace-file-display"
                                    style={promptWorkplaceCardStyles.display}
                                    numberOfLines={1}>
                                    {DISPLAY_LABEL[file.display]}
                                </Text>
                                <Text
                                    testID="prompt-workplace-file-chevron"
                                    style={promptWorkplaceCardStyles.fileChevron}>
                                    {fileOpen ? '⌄' : '›'}
                                </Text>
                            </Pressable>
                            {/* 列表行 → 预览卡（点它进全屏）。 */}
                            {fileOpen ? (
                                <Pressable
                                    testID="prompt-workplace-file-preview"
                                    accessibilityRole="button"
                                    accessibilityLabel={coreT({key: "ui.prompt.file_full_aria", params: {path: file.path}})}
                                    onPress={() => openFile(file.path, file.body)}
                                    style={promptWorkplaceCardStyles.preview}>
                                    <Text
                                        testID="prompt-workplace-file-preview-text"
                                        style={promptWorkplaceCardStyles.code}
                                        numberOfLines={6}>
                                        {file.body}
                                    </Text>
                                </Pressable>
                            ) : null}
                        </View>
                    );
                })}
            </View>
        </View>
    );
}

