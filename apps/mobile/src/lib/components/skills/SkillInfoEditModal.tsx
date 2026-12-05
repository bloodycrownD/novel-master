/**
 * 编辑技能信息弹窗（重命名 + 展示名 + 描述编辑同一提交）。
 *
 * - 提交走技能域服务 service().updateSkillInfo（core 单事务：目录迁移 +
 *   front matter 同步 + 负清单迁移）；仅提交真正变更的字段。
 * - global 域内置技能名称框只读（core 侧 BUILTIN_SKILL_RENAME 双保险）；
 *   仅改展示名/描述对内置技能放行。
 * - invalid 技能入口由调用方禁用（core 侧跳过 front matter 重写双保险），
 *   本组件不处理 invalid 态。
 */
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {BUILTIN_SKILL_NAMES, SkillName, type SkillDomain} from '@novel-master/core/skills';
import {Button} from '@/ui/button/Button';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {Services} from '@/lib/service/services';
import {useTheme} from '@/ui/theme/ThemeContext';
import {coreT} from '@/i18n/core';

/** 待编辑技能定位（跳详情同构）。 */
export type SkillInfoTarget = {
    domain: SkillDomain;
    name: string;
    projectId?: string;
};

type Props = {
    visible: boolean;
    /** 待编辑技能（含域定位）。 */
    target: SkillInfoTarget;
    currentDescription: string | null;
    /** 当前展示名（frontmatter displayName；未设置时 null，输入框留空 = 缺省回落 name）。 */
    currentDisplayName: string | null;
    onClose: () => void;
    /** 保存成功；参数为最新技能名（可能已改名，调用方刷新导航状态）。 */
    onSaved: (name: string) => void;
};

export function SkillInfoEditModal({visible, target, currentDescription, currentDisplayName, onClose, onSaved}: Props) {
    const {tokens} = useTheme();
    const [name, setName] = useState(target.name);
    const [displayName, setDisplayName] = useState(currentDisplayName ?? '');
    const [description, setDescription] = useState(currentDescription ?? '');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | undefined>(undefined);

    // 每次打开以当前值重置（技能切换/描述外部变更都跟随）
    useEffect(() => {
        if (!visible) {
            return;
        }
        setName(target.name);
        setDisplayName(currentDisplayName ?? '');
        setDescription(currentDescription ?? '');
        setError(undefined);
    }, [visible, target.name, currentDisplayName, currentDescription]);

    if (!visible) {
        return null;
    }

    const builtin = target.domain === 'global' && BUILTIN_SKILL_NAMES.has(target.name);
    // 判定与提交值统一先 trim（对齐 desktop：首尾空白不算变更、不带空白落盘）
    const trimmedName = name.trim();
    const trimmedDisplayName = displayName.trim();
    const trimmedDesc = description.trim();
    const nameChanged = !builtin && trimmedName !== target.name;
    // 展示名留空 = 不改（core SkillInfoChanges.displayName 无「清除」语义，缺省回落 name 展示）。
    const displayNameChanged = trimmedDisplayName !== '' && trimmedDisplayName !== (currentDisplayName ?? '');
    const descChanged = trimmedDesc !== (currentDescription ?? '');
    // SkillName.validate 的 descriptor 经 coreT 渲染成 string（nameIssue 只做展示与空判定）
    const nameReason = nameChanged && name.length > 0 ? SkillName.validate(trimmedName) : null;
    const nameIssue = nameReason == null ? null : coreT(nameReason);
    const canSubmit = (nameChanged || displayNameChanged || descChanged) && nameIssue == null && name.length > 0 && !saving;

    const handleSave = async () => {
        if (!canSubmit) {
            return;
        }
        setSaving(true);
        setError(undefined);
        try {
            const targetRef = {
                domain: target.domain,
                name: target.name,
                ...(target.domain === 'project' && target.projectId != null ? {projectId: target.projectId} : {}),
            };
            const infoPatch = {
                ...(nameChanged ? {newName: trimmedName} : {}),
                ...(displayNameChanged ? {displayName: trimmedDisplayName} : {}),
                ...(descChanged ? {description: trimmedDesc} : {}),
            };
            await Services.get().skills.service().updateSkillInfo(targetRef, infoPatch);
            onSaved(nameChanged ? trimmedName : target.name);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setSaving(false);
        }
    };

    return (
        <ModalShell visible={visible} onClose={onClose} variant="bottom" animationType="slide" keyboardAvoid={{kind: 'adaptive', maxHeightRatio: 0.85}} panelStyle={styles.panel}>
            <Text style={[styles.title, {color: tokens.text}]}>{coreT({key: "ui.skills.edit_info"})}</Text>
            <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <Text style={[styles.label, {color: tokens.textSecondary}]}>{builtin ? coreT({key: "ui.skills.name_label_builtin_hint"}) : coreT({key: "ui.skills.name_label_plain"})}</Text>
                <TextInput
                    testID="skill-info-name-input"
                    style={[
                        styles.input,
                        {
                            color: builtin ? tokens.textSecondary : tokens.text,
                            borderColor: nameIssue ? tokens.danger : tokens.border,
                            backgroundColor: tokens.background,
                        },
                    ]}
                    value={name}
                    onChangeText={setName}
                    editable={!builtin}
                    autoCorrect={false}
                />
                {nameIssue ? <Text style={[styles.error, {color: tokens.danger}]}>{nameIssue}</Text> : null}
                <Text style={[styles.label, {color: tokens.textSecondary}]}>{coreT({key: "ui.skills.display_name_label"})}</Text>
                <TextInput
                    testID="skill-info-display-name-input"
                    style={[styles.input, {color: tokens.text, borderColor: tokens.border, backgroundColor: tokens.background}]}
                    value={displayName}
                    onChangeText={setDisplayName}
                    placeholder={coreT({key: "ui.skills.display_name_hint"})}
                    placeholderTextColor={tokens.textSecondary}
                    autoCorrect={false}
                />
                <Text style={[styles.label, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.description"})}</Text>
                <TextInput
                    testID="skill-info-description-input"
                    style={[styles.input, styles.descriptionInput, {color: tokens.text, borderColor: tokens.border, backgroundColor: tokens.background}]}
                    value={description}
                    onChangeText={setDescription}
                    placeholder={coreT({key: "ui.skills.desc_hint"})}
                    placeholderTextColor={tokens.textSecondary}
                    multiline
                />
                {error ? <Text style={[styles.error, {color: tokens.danger}]}>{error}</Text> : null}
            </ScrollView>
            <View style={styles.foot}>
                <Button mode="text" tone="neutral" onPress={onClose}>
                    {coreT({key: "ui.common.cancel"})}
                </Button>
                <Button mode="contained" testID="skill-info-submit" loading={saving} disabled={!canSubmit} onPress={() => handleSave().catch(() => undefined)}>
                    {coreT({key: "ui.common.save"})}
                </Button>
            </View>
        </ModalShell>
    );
}

const styles = StyleSheet.create({
    panel: {
        padding: 16,
        borderTopLeftRadius: 16,
        borderTopRightRadius: 16,
        gap: 8,
    },
    form: {flexGrow: 0, flexShrink: 1},
    formContent: {gap: 8},
    title: {fontSize: 18, fontWeight: '600'},
    label: {fontSize: 13, marginTop: 4},
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 15,
    },
    descriptionInput: {
        minHeight: 72,
        maxHeight: 140,
        textAlignVertical: 'top',
    },
    error: {fontSize: 12, lineHeight: 16},
    foot: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 4,
        marginTop: 8,
    },
});
