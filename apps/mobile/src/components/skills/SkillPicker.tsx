/**
 * 技能引用选择器（`$` 按钮）：当前项目合并视图的平铺单选弹层。
 *
 * - 非层级浏览器：effectiveSkills 已合并同名（只显示项目副本），直接平铺；
 * - 无效技能不出现（显式引用也要有可读的 SKILL.md 才有意义）；
 * - 已关闭技能可选但标注「已关闭」——显式引用优先于项目负清单；
 * - 骨架（加载/错误重试/空态/列表）由 PickerListModal 承担。
 */
import {AppError, Result} from '@novel-master/core/common';
import React, {useCallback} from 'react';
import {Text, View} from 'react-native';
import type {EffectiveSkill} from '@novel-master/core/model/skills';
import {useUnistyles} from 'react-native-unistyles';
import {SkillUi} from '../../lib/logic/skills/skill-ui';
import {skillPickerStyles} from '@/styles/components/skills/skill-picker.styles';
import {
    PickerListModal,
    type PickerListLoadResult,
} from '@/ui/dialog/PickerListModal';
import {Services} from '@/lib/service/registry';
import {coreT} from '@/lib/utils/i18n/core';

type SkillPickerProps = {
    visible: boolean;
    projectId: string;
    onClose: () => void;
    /** 单选后回抛技能名，由调用方插 `$技能名` token。 */
    onConfirm: (skillName: string) => void;
};

export function SkillPicker({
    visible,
    projectId,
    onClose,
    onConfirm,
}: SkillPickerProps) {
    // 徽标色参数与 cancelColor 是 prop 通道（非 style），走 useUnistyles 取主题。
    const {theme: tokens} = useUnistyles();

    const load = useCallback(async (): Promise<
        Result<PickerListLoadResult<EffectiveSkill>, AppError>
    > => {
        const list = await Services.get('skills').service().effectiveSkills(projectId);
        if (!list.ok) return Result.err(list.error);
        return Result.ok({rows: list.value.filter(s => s.valid)});
    }, [projectId]);

    return (
        <PickerListModal
            visible={visible}
            title={coreT({key: "ui.chat.reference_skills"})}
            subtitle={coreT({key: "ui.skills.pick_hint_mobile"})}
            load={load}
            keyExtractor={item => item.name}
            renderRow={item => (
                <View style={skillPickerStyles.rowBody}>
                    <View style={skillPickerStyles.titleRow}>
                        <Text
                            style={skillPickerStyles.rowTitle}
                            numberOfLines={1}
                        >
                            {/* 展示名贯通（M1-38）：displayName 缺省回落 name。 */}
                            {item.displayName ?? item.name}
                        </Text>
                        <Text
                            style={skillPickerStyles.domainBadge(SkillUi.domainBadgeColor(item.domain, tokens))}
                        >
                            {SkillUi.domainBadgeLabel(item.domain, item.overridden)}
                        </Text>
                        {/* 展示名 ≠ name 时副位带身份 name（`$` 引用与负清单按它对账）。 */}
                        {item.displayName != null && item.displayName !== item.name ? (
                            <Text style={skillPickerStyles.rowMeta} numberOfLines={1}>
                                {item.name}
                            </Text>
                        ) : null}
                        {item.disabled ? (
                            <Text style={skillPickerStyles.disabledBadge}>
                                {coreT({key: "ui.skills.disabled_tag"})}
                            </Text>
                        ) : null}
                    </View>
                    {item.description ? (
                        <Text
                            style={skillPickerStyles.rowDescription}
                            numberOfLines={2}
                        >
                            {item.description}
                        </Text>
                    ) : null}
                </View>
            )}
            getRowProps={item => ({
                testID: `skill-picker-row-${item.name}`,
                accessibilityLabel: coreT({key: "ui.skills.pick_ref_aria", params: {name: item.name}}),
                opacity: item.disabled ? 0.55 : undefined,
            })}
            onPick={item => {
                onConfirm(item.name);
                onClose();
            }}
            emptyText={coreT({key: "ui.skills.pick_empty_project"})}
            onClose={onClose}
            // 还原旧面板观感（cr-fix-spec ui-parity P2-4）：maxHeight 80%、圆角 16、取消色主文字色。
            sheetStyle={skillPickerStyles.sheetOverride}
            cancelColor={tokens.text}
        />
    );
}
