/**
 * 提示词内联输入包装（UX 简化）：完整字段结构——label 行（label 文本居左、
 * 「全屏编辑」icon 按钮居右，标准表单动作位）+ 输入区。内联编辑器经 ctx.style
 * 限高 8 行（超出部分输入框内部滚动，仍可正常输入），点按钮跳转
 * PromptEditor 全屏页（保存才回填，离开未保存即丢弃）。
 *
 * R6：按钮去文字只留 ⛶ 字形（与 desktop 一致，四角全屏框更醒目），
 * 尺寸放大到 20，触达区收紧到 28×28（含 hitSlop 更大）。
 *
 * 初始视口置顶：Android 受控 multiline TextInput 挂载带长文时，原生默认把
 * 光标放到文末，输入框内部滚动跟随光标，初始视口落在文本尾部。这里挂载后
 * 一拍短暂把 selection 置 0（仿 ComposerAtPathInput 的 pendingSelection 模式）
 * 把视口拉回顶部；原生应用后回报 selectionChange 即解除受控，用户交互不再
 * 被干预。真机行为待验收确认。
 */
import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, Text, View, type NativeSyntheticEvent, type StyleProp, type TextInputSelectionChangeEventData, type TextStyle} from 'react-native';
import {coreT} from '@/lib/infra/i18n/core';
import {expandablePromptInputStyles} from '@/styles/components/agents/expandable-prompt-input.styles';

type PromptSelection = {start: number; end: number};

type InlineRenderContext = {
    /** 内联输入补充样式：maxHeight 限 8 行。 */
    style: StyleProp<TextStyle>;
    /** 短暂受控的初始光标位置（挂载置顶用），用户交互后回到 undefined。 */
    selection?: PromptSelection;
    /** 内联输入的 selectionChange：任何回报都解除初始受控。 */
    onSelectionChange: (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => void;
};

type Props = {
    /** 字段 label（由本组件统一渲染在 label 行左侧）。 */
    label: string;
    /** 渲染内联编辑器（宏能力保留；限高/置顶样式与事件经 ctx 传给输入框）。 */
    renderInline: (ctx: InlineRenderContext) => React.ReactNode;
    /** 打开全屏编辑页（保存才回填，取消不动）。 */
    openEditor: () => void;
    /** 禁用态（只读详情）：全屏编辑按钮禁点并灰显。 */
    disabled?: boolean;
    testID?: string;
};

export function ExpandablePromptInput({label, renderInline, openEditor, disabled = false, testID}: Props) {
    const [initialSelection, setInitialSelection] = useState<PromptSelection | null>(null);

    // 挂载后一拍才置 0：避开原生初始把光标放文末的定位过程，
    // 我们的 selection 生效后视口随光标回到顶部。
    useEffect(() => {
        const timer = setTimeout(() => setInitialSelection({start: 0, end: 0}), 0);
        return () => clearTimeout(timer);
    }, []);

    const handleOpenPress = useCallback(() => {
        openEditor();
    }, [openEditor]);

    const handleInlineSelectionChange = useCallback(() => {
        setInitialSelection(null);
    }, []);

    return (
        <View testID={testID} style={expandablePromptInputStyles.root}>
            <View style={expandablePromptInputStyles.labelRow}>
                <Text style={expandablePromptInputStyles.labelText} numberOfLines={1}>
                    {label}
                </Text>
                <Pressable
                    testID={testID ? `${testID}-fullscreen` : undefined}
                    onPress={handleOpenPress}
                    disabled={disabled}
                    accessibilityLabel={coreT({key: "ui.common.open_fullscreen"})}
                    style={[expandablePromptInputStyles.openBtn, disabled ? expandablePromptInputStyles.openBtnDisabled : null]}
                    hitSlop={8}
                >
                    <Text style={expandablePromptInputStyles.openGlyph}>⛶</Text>
                </Pressable>
            </View>
            {renderInline({
                style: expandablePromptInputStyles.inlineInput,
                selection: initialSelection ?? undefined,
                onSelectionChange: handleInlineSelectionChange,
            })}
        </View>
    );
}
