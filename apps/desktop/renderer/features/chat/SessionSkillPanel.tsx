/**
 * 会话技能面板（SessionDetailDrawer 内嵌视图）。
 *
 * 当前项目的合并视图（global ∪ project、同名项目副本覆盖）：
 * 域徽标 / 覆盖 / 无效标签 + 启用开关（写技能文件自身所在域的 status）。
 * 头部动作：「‹返回」回抽屉默认视图、「整理」跳设置·技能管理页、「新建」默认项目域；
 * 点行（开关区域外）跳设置·技能详情页。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import { SkillDtoCodec, type Skill } from "@shared/logic/skills";
import type { ProjectDto } from "@shared/ipc-types";
import {
    ipcProjectsList,
    ipcSkillsEffective,
    ipcSkillsUpdate,
} from "@/ipc/client";
import { Switch } from "@/components/ui/Switch";
import { showToast } from "@/components/ui/show-toast";
import { NewSkillModal } from "@/features/skills/NewSkillModal";
import {
    dispatchOpenSettingsView,
    skillDomainLabel,
    toSkillRef,
} from "@/features/skills/skill-ui";

type SessionSkillPanelProps = {
    projectId: string;
    onClose: () => void;
};

export function SessionSkillPanel({ projectId, onClose }: SessionSkillPanelProps) {
    const [rows, setRows] = useState<Skill[]>([]);
    const [error, setError] = useState<string | undefined>();
    const [createOpen, setCreateOpen] = useState(false);
    const [projects, setProjects] = useState<ProjectDto[]>([]);
    const [busyNames, setBusyNames] = useState<Set<string>>(new Set());

    const reload = useCallback(async () => {
        const res = await ipcSkillsEffective({ projectId });
        if (!res.ok) {
            setError(res.error.message);
            return;
        }
        setError(undefined);
        setRows(res.data);
    }, [projectId]);

    useEffect(() => {
        void reload();
    }, [reload]);

    // 新建弹窗的项目下拉（默认当前项目）
    useEffect(() => {
        void ipcProjectsList().then((res) => {
            if (res.ok) {
                setProjects([...res.data]);
            }
        });
    }, []);

    const toggle = async (row: Skill, next: boolean) => {
        setBusyNames((prev) => new Set(prev).add(row.name));
        try {
            const res = await ipcSkillsUpdate({
                // 开关写技能文件自身所在域：全局技能一律改全局那份
                location: row.domain === "project"
                    ? { domain: "project", projectId: row.projectId ?? projectId, name: row.name }
                    : { domain: "global", name: row.name },
                skill: SkillDtoCodec.to(row.with({ disabled: !next })),
            });
            if (!res.ok) {
                showToast(res.error.message);
                return;
            }
            await reload();
        } finally {
            setBusyNames((prev) => {
                const nextSet = new Set(prev);
                nextSet.delete(row.name);
                return nextSet;
            });
        }
    };

    const openDetail = (row: Skill) => {
        onClose();
        dispatchOpenSettingsView({
            view: "skillDetail",
            skillRef: toSkillRef(row.domain, row.name, projectId),
        });
    };

    const summary = useMemo(
        () => {
            const validCount = rows.filter((r) => r.valid).length;
            const enabledCount = rows.filter((r) => r.effective).length;
            return { enabledCount, validCount };
        },
        [rows],
    );

    return (
        <div className="session-skill-panel" id="session-skill-panel">
            <div className="session-skill-panel__head">
                <div className="session-skill-panel__head-side">
                    <button
                        type="button"
                        className="session-skill-panel__back"
                        data-session-detail-action="skill-panel-back"
                        aria-label={coreT({key: "ui.skills.session_panel_back"})}
                        onClick={onClose}
                    >
                        ‹
                    </button>
                    <button
                        type="button"
                        className="session-skill-panel__action"
                        data-session-skill-action="manage"
                        onClick={() => {
                            onClose();
                            dispatchOpenSettingsView({ view: "skillsManage" });
                        }}
                    >
                        {coreT({key: "ui.skills.session_organize"})}
                    </button>
                </div>
                <span className="session-skill-panel__summary">
                    {coreT({key: "ui.skills.session_enabled_stat", params: {enabled: summary.enabledCount, valid: summary.validCount}})}
                </span>
                <button
                    type="button"
                    className="session-skill-panel__action session-skill-panel__action--primary"
                    data-session-skill-action="create"
                    onClick={() => setCreateOpen(true)}
                >
                    {coreT({key: "ui.common.new"})}
                </button>
            </div>
            {error ? <p className="session-skill-panel__error">{error}</p> : null}
            <ul className="session-skill-panel__list">
                {rows.length === 0 ? (
                    <li className="session-skill-panel__empty">
                        {coreT({key: "ui.skills.session_empty"})}
                    </li>
                ) : null}
                {rows.map((row) => (
                    <li
                        key={`${row.domain}:${row.name}`}
                        className={`session-skill-panel__row${
              row.effective ? "" : " is-off"
            }${row.valid ? "" : " is-invalid"}`}
                    >
                        <button
                            type="button"
                            className="session-skill-panel__info"
                            data-session-skill-action="open-detail"
                            onClick={() => openDetail(row)}
                        >
                            {/* 展示名贯通（M1-38/39）：显示 displayName，缺省回落 name */}
                            <span className="session-skill-panel__name">{row.displayName ?? row.name}</span>
                            <span className="session-skill-panel__meta">
                                <span className="skill-domain-badge">
                                    {skillDomainLabel(row.domain, row.overridden)}
                                </span>
                                {!row.valid ? (
                                    <span className="skill-invalid-tag">{coreT({key: "ui.skills.invalid_tag", params: {reason: row.invalidReason ?? coreT({key: "ui.skills.invalid_default_reason"})}})}</span>
                                ) : null}
                                {row.description ?? ""}
                            </span>
                        </button>
                        {row.valid ? (
                            <Switch
                                checked={!row.disabled}
                                disabled={busyNames.has(row.name)}
                                aria-label={coreT({key: "ui.skills.session_toggle_aria", params: {action: row.disabled ? coreT({key: "ui.common.enable"}) : coreT({key: "ui.common.turn_off"}), name: row.name}})}
                                onChange={(next) => void toggle(row, next)}
                            />
                        ) : null}
                    </li>
                ))}
            </ul>
            <NewSkillModal
                open={createOpen}
                defaultDomain="project"
                defaultProjectId={projectId}
                projects={projects}
                onClose={() => setCreateOpen(false)}
                onCreated={() => {
                    void reload();
                }}
            />
        </div>
    );
}
