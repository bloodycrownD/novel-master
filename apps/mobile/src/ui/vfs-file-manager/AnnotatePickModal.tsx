/**
 * 同文多条批注时先选一条再打开详情。
 */
import React from 'react';
import {Pressable, Text, View} from 'react-native';
import type {AnnotateDraft} from '@novel-master/core/model/chat';
import {coreT} from '@/lib/utils/i18n/core';
import {annotatePickModalStyles as styles} from '@/styles/ui/vfs-file-manager/AnnotatePickModal.styles';
import {ModalShell} from '@/ui/dialog/ModalShell';

type Props = {
    readonly visible: boolean;
    readonly drafts: readonly AnnotateDraft[];
    readonly onPick: (draft: AnnotateDraft) => void;
    readonly onClose: () => void;
};

export function AnnotatePickModal({visible, drafts, onPick, onClose}: Props) {
    return (
        <ModalShell
            visible={visible}
            onClose={onClose}
            variant="center"
            animationType="fade"
            backdropOpacity={0.45}
            containerStyle={styles.overlay}
            panelStyle={styles.card}
        >
            <Text style={styles.title}>{coreT({key: "ui.vfs.annotate_pick_title"})}</Text>
            <View style={styles.list}>
                {drafts.map(d => (
                    <Pressable
                        key={d.id}
                        style={styles.item}
                        onPress={() => onPick(d)}
                        accessibilityRole="button"
                        accessibilityLabel={d.userAnnotation || coreT({key: "ui.vfs.annotate_empty_aria"})}
                    >
                        <Text style={styles.itemText}>
                            {d.userAnnotation || coreT({key: "ui.common.empty_note"})}
                        </Text>
                    </Pressable>
                ))}
            </View>
            <Pressable
                style={styles.cancel}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel={coreT({key: "ui.common.cancel"})}
            >
                <Text style={styles.cancelText}>{coreT({key: "ui.common.cancel"})}</Text>
            </Pressable>
        </ModalShell>
    );
}
