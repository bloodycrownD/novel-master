/**
 * 聊天消息编辑弹窗。回车换行；仅按钮保存。
 * 多行输入对齐 ChatComposer 模式（TextInput 直挂 min/maxHeight），禁止 ScrollView 包裹。
 * 垂直位置：justifyContent center 居中面板。
 * 键盘避让：只给面板加 translateY 上移键盘高度的一半，走 GPU 合成层不触发 layout。
 * 遮罩保持 flex:1 覆盖全屏不动。readOnly 无需键盘避让。
 */
import React, {useEffect, useMemo, useState} from 'react';
import {Dimensions, Pressable, Text, TextInput, View} from 'react-native';
import {useReanimatedKeyboardAnimation} from 'react-native-keyboard-controller';
import Animated, {useAnimatedStyle} from 'react-native-reanimated';
import {useUnistyles} from 'react-native-unistyles';
import {coreT} from '@/lib/infra/i18n/core';
import {messageEditModalStyles} from '@/styles/components/chat/message-edit-modal.styles';
import {AppModal} from '@/ui/dialog/AppModal';

const INPUT_MIN_HEIGHT = 120;

type Props = {
    visible: boolean;
    title: string;
    label?: string;
    placeholder?: string;
    initialValue?: string;
    confirmLabel?: string;
    /** 只读预览：同高度输入框禁用编辑，操作栏改为删除/关闭/编辑。 */
    readOnly?: boolean;
    onClose: () => void;
    onConfirm?: (value: string) => void | Promise<void>;
    onEdit?: () => void;
    onDelete?: () => void;
};

export function MessageEditModal({visible, title, label, placeholder, initialValue = '', confirmLabel = coreT({key: "ui.common.confirm"}), readOnly = false, onClose, onConfirm, onEdit, onDelete}: Props) {
    // placeholderTextColor 是 prop 不是 style，unistyles 管不到；走 useUnistyles 取主题。
    const {theme: tokens} = useUnistyles();
    const [value, setValue] = useState(initialValue);
    const [saving, setSaving] = useState(false);
    // Android Modal 是独立 window，useReanimatedKeyboardAnimation 走 native event emitter
    // 在 Modal 内也能正常收事件。只给面板加 translateY，遮罩不动，不触发 flex layout。
    const {height: keyboardHeightSV} = useReanimatedKeyboardAnimation();
    const panelAvoidStyle = useAnimatedStyle(() => {
        // 上移键盘高度的一半，既避免被键盘遮挡，又不至于推到屏幕顶部。
        // keyboardHeightSV.value 在键盘弹起时为负值（如 -250），收起时为 0。
        return {transform: [{translateY: Math.min(0, keyboardHeightSV.value) / 2}]};
    }, [keyboardHeightSV]);

    const inputMaxHeight = useMemo(() => {
        const windowHeight = Dimensions.get('window').height;
        // 为标题、标签、操作栏、padding 与键盘留出空间
        return Math.min(280, windowHeight * 0.32);
    }, []);

    useEffect(() => {
        if (visible) {
            setValue(initialValue);
        }
    }, [visible, initialValue]);

    const trimmed = value.trim();
    const canSubmit = !readOnly && trimmed.length > 0 && !saving;

    const handleConfirm = async () => {
        if (!canSubmit || !onConfirm) {
            return;
        }
        setSaving(true);
        try {
            await onConfirm(trimmed);
            onClose();
        } finally {
            setSaving(false);
        }
    };

    const displayValue = readOnly && !trimmed ? coreT({key: "ui.common.empty_note"}) : value;

    let actions: React.ReactNode;
    if (readOnly) {
        actions = (
            <View style={messageEditModalStyles.actionsRow}>
                {onDelete ? (
                    <Pressable onPress={onDelete} style={messageEditModalStyles.btn}>
                        <Text style={messageEditModalStyles.btnDelete}>{coreT({key: "ui.common.delete"})}</Text>
                    </Pressable>
                ) : (
                    <View />
                )}
                <View style={messageEditModalStyles.actionsEnd}>
                    <Pressable onPress={onClose} style={messageEditModalStyles.btn}>
                        <Text style={messageEditModalStyles.btnMuted}>{coreT({key: "ui.common.close"})}</Text>
                    </Pressable>
                    {onEdit ? (
                        <Pressable onPress={onEdit} style={messageEditModalStyles.btn}>
                            <Text style={messageEditModalStyles.btnEdit}>{coreT({key: "ui.common.edit"})}</Text>
                        </Pressable>
                    ) : null}
                </View>
            </View>
        );
    } else {
        actions = (
            <View style={messageEditModalStyles.actions}>
                <Pressable onPress={onClose} style={messageEditModalStyles.btn}>
                    <Text style={messageEditModalStyles.btnMuted}>{coreT({key: "ui.common.cancel"})}</Text>
                </Pressable>
                <Pressable onPress={() => handleConfirm().catch(() => undefined)} style={messageEditModalStyles.btn} disabled={!canSubmit}>
                    <Text style={messageEditModalStyles.btnConfirm(canSubmit)}>
                        {saving ? coreT({key: "ui.common.saving"}) : confirmLabel}
                    </Text>
                </Pressable>
            </View>
        );
    }

    const modalBody = (
        <Pressable style={messageEditModalStyles.backdrop} onPress={onClose}>
            {/* 只在触摸落点就是面板自身时认领：无条件认领会抢走面板内 TextInput 的慢拖滚动（同 ModalShell）。 */}
            <Animated.View style={[messageEditModalStyles.panel, !readOnly ? panelAvoidStyle : undefined]} onStartShouldSetResponder={event => event.target === event.currentTarget}>
                <Pressable onPress={e => e.stopPropagation()}>
                    <Text style={messageEditModalStyles.title}>{title}</Text>
                    {label ? <Text style={messageEditModalStyles.label}>{label}</Text> : null}
                    <TextInput
                        testID={readOnly ? 'message-edit-readonly-input' : 'message-edit-input'}
                        style={[
                            messageEditModalStyles.input,
                            {
                                minHeight: INPUT_MIN_HEIGHT,
                                maxHeight: inputMaxHeight,
                            },
                        ]}
                        value={displayValue}
                        onChangeText={readOnly ? undefined : setValue}
                        placeholder={placeholder}
                        placeholderTextColor={tokens.textSecondary}
                        autoFocus={!readOnly}
                        editable={!readOnly}
                        showSoftInputOnFocus={!readOnly}
                        scrollEnabled
                        autoCorrect={false}
                        multiline
                        submitBehavior="newline"
                        textAlignVertical="top"
                    />
                    {actions}
                </Pressable>
            </Animated.View>
        </Pressable>
    );

    return (
        <AppModal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
            {modalBody}
        </AppModal>
    );
}

