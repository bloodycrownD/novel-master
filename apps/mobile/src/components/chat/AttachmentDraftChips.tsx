/**
 * Composer 状态 chip（不可叉）：workplace + user_ops（含 annotate 预览）。
 * 文件引用不再使用 attach chip（认正文 `@路径`）；userAttach 不进状态条。
 * 判定 / partition 单点：核心 ChatParts，经 chat 服务行（Container.get('chat')）触达。
 */
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import {AttachmentChip} from '@novel-master/core/model/chat/presentation/attachment-chip';
import { type MessageAttachment } from '@novel-master/core/model/message';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';
import {attachmentDraftChipsStyles} from '@/styles/components/chat/attachment-draft-chips.styles';

type AttachmentDraftChipsProps = {
    attachments: readonly MessageAttachment[];
    disabled?: boolean;
    accessibilityLabel?: string;
    /** 行容器透明。 */
    transparentRow?: boolean;
};

// 偏离登记：文件名 AttachmentDraftChips 与组件同名，tsx helper namespace 不得撞组件名；
// helper 主体是 chip 状态文案，按内容主体起名 AttachmentChipLabel，成员剥主体词剩动词。
export const AttachmentChipLabel = {
    /**
   * Chip 明文（core descriptor 经 coreT 渲染；文案在 chat catalog，zh 逐字同旧口径）。
   */
    // nm-style: keep-public — chip 文案契约：core AttachmentChip.fromAttachment 的命名收口
    format(a: MessageAttachment): string {
        const d = AttachmentChip.fromAttachment(a);
        return d == null ? '' : coreT(d);
    },
} as const;

function AttachmentDraftChips({attachments, disabled, accessibilityLabel, transparentRow = false}: AttachmentDraftChipsProps) {
    if (attachments.length === 0) {
        return null;
    }
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[attachmentDraftChipsStyles.row, transparentRow ? attachmentDraftChipsStyles.rowTransparent : null]}
            contentContainerStyle={attachmentDraftChipsStyles.content}
            accessibilityLabel={accessibilityLabel}
        >
            {attachments.map((a, index) => {
                const label = AttachmentChipLabel.format(a);
                return (
                    <View
                        key={`${a.source}:${a.path ?? a.name}:${index}`}
                        style={attachmentDraftChipsStyles.chip}
                    >
                        <Text style={attachmentDraftChipsStyles.label} numberOfLines={1}>
                            {label}
                        </Text>
                    </View>
                );
            })}
        </ScrollView>
    );
}

/** 状态 chip（无叉）：放在输入框内顶部。 */
export function ComposerStatusChips({attachments, disabled}: {attachments: readonly MessageAttachment[]; disabled?: boolean}) {
    // partition 收进核心 ChatParts，经 chat 服务行触达（界面不直引 core/common 零件）。
    const {status} = Container.get('chat').partition(attachments);
    return <AttachmentDraftChips attachments={status} disabled={disabled} transparentRow accessibilityLabel={coreT({key: "ui.chat.attachment_status_aria"})} />;
}

