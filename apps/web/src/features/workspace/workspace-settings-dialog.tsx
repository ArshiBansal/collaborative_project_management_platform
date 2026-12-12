"use client";

import type { FormEvent } from "react";
import type { Member, User } from "../auth/types";
import type { Label } from "../tasks/types";
import { initials, prettyDate } from "../../lib/format";

export type WorkspaceTeam = {
  id: string;
  name: string;
  description: string;
  members: { user: User }[];
};

export type WorkspaceInvitation = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
};

export function WorkspaceSettingsDialog({
  members,
  teams,
  labels,
  invitations,
  inviteUrl,
  canEdit,
  canManageMembers,
  isOwner,
  onClose,
  onSaveInvitation,
  onCopyInvite,
  onRevokeInvitation,
  onChangeMemberRole,
  onRemoveMember,
  onCreateTeam,
  onRenameTeam,
  onDeleteTeam,
  onAddTeamMember,
  onRemoveTeamMember,
  onCreateLabel,
  onDeleteLabel,
}: {
  members: Member[];
  teams: WorkspaceTeam[];
  labels: Label[];
  invitations: WorkspaceInvitation[];
  inviteUrl: string;
  canEdit: boolean;
  canManageMembers: boolean;
  isOwner: boolean;
  onClose: () => void;
  onSaveInvitation: (event: FormEvent<HTMLFormElement>) => void;
  onCopyInvite: () => void;
  onRevokeInvitation: (id: string) => void;
  onChangeMemberRole: (member: Member, role: string) => void;
  onRemoveMember: (member: Member) => void;
  onCreateTeam: () => void;
  onRenameTeam: (team: WorkspaceTeam) => void;
  onDeleteTeam: (team: WorkspaceTeam) => void;
  onAddTeamMember: (teamId: string, userId: string) => void;
  onRemoveTeamMember: (teamId: string, userId: string) => void;
  onCreateLabel: (event: FormEvent<HTMLFormElement>) => void;
  onDeleteLabel: (label: Label) => void;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal workspace-settings-modal" role="dialog" aria-modal="true" aria-labelledby="workspace-settings-title">
        <button className="modal-close" onClick={onClose} aria-label="Close dialog">×</button>
        <div className="eyebrow">WORKSPACE</div>
        <h2 id="workspace-settings-title">People, teams &amp; labels</h2>
        <div className="settings-section">
          <h3>Members <span>{members.length}</span></h3>
          <div className="settings-list">
            {members.map((member) => (
              <div className="settings-row" key={member.id}>
                <span className="avatar task-avatar avatar-lavender">{initials(member.user.name)}</span>
                <span className="settings-row-copy"><b>{member.user.name}</b><small>{member.user.email}</small></span>
                <span>{member.role}</span>
                {canManageMembers && member.role !== "OWNER" && (
                  <>
                    <select aria-label={`Role for ${member.user.name}`} value={member.role} onChange={(event) => onChangeMemberRole(member, event.target.value)}>
                      <option value="MEMBER">Member</option>
                      <option value="VIEWER">Viewer</option>
                      {isOwner && <option value="ADMIN">Admin</option>}
                    </select>
                    <button className="button button-quiet" onClick={() => onRemoveMember(member)}>Remove</button>
                  </>
                )}
              </div>
            ))}
            {!members.length && <p className="muted">No members found.</p>}
          </div>
        </div>

        {canManageMembers && (
          <div className="settings-section">
            <h3>Invite a member</h3>
            <form className="inline-form" onSubmit={onSaveInvitation}>
              <input name="email" type="email" placeholder="name@company.com" required />
              <select name="role" defaultValue="MEMBER">
                <option value="MEMBER">Member</option>
                <option value="VIEWER">Viewer</option>
                {isOwner && <option value="ADMIN">Admin</option>}
              </select>
              <button className="button button-primary">Create invite link</button>
            </form>
            {inviteUrl && <div className="invite-link"><input aria-label="Invitation link" readOnly value={inviteUrl} /><button className="button button-quiet" onClick={onCopyInvite}>Copy link</button></div>}
            <div className="settings-list">
              {invitations.map((invitation) => (
                <div className="settings-row" key={invitation.id}>
                  <span className="settings-row-copy"><b>{invitation.email}</b><small>Expires {prettyDate(invitation.expiresAt)} · {invitation.role}</small></span>
                  <button className="button button-quiet" onClick={() => onRevokeInvitation(invitation.id)}>Revoke</button>
                </div>
              ))}
            </div>
            <p className="muted">Invitation links are shown once and are not emailed automatically.</p>
          </div>
        )}

        <div className="settings-section">
          <div className="settings-section-heading">
            <h3>Teams <span>{teams.length}</span></h3>
            {canEdit && <button className="button button-quiet" onClick={onCreateTeam}>＋ Add team</button>}
          </div>
          {teams.map((team) => (
            <div className="team-row" key={team.id}>
              <div className="settings-section-heading">
                <b>{team.name}</b>
                {canEdit && <button className="button button-quiet" onClick={() => onRenameTeam(team)}>Rename</button>}
                {canManageMembers && <button className="button button-quiet" onClick={() => onDeleteTeam(team)}>Delete</button>}
              </div>
              <div className="team-members">
                {team.members.map(({ user: teamUser }) => (
                  <span className="team-member-chip" key={teamUser.id}>
                    {teamUser.name}
                    {canManageMembers && <button aria-label={`Remove ${teamUser.name} from ${team.name}`} onClick={() => onRemoveTeamMember(team.id, teamUser.id)}>×</button>}
                  </span>
                ))}
              </div>
              {canManageMembers && (
                <select aria-label={`Add member to ${team.name}`} defaultValue="" onChange={(event) => {
                  onAddTeamMember(team.id, event.target.value);
                  event.currentTarget.value = "";
                }}>
                  <option value="">Add workspace member…</option>
                  {members.filter((member) => !team.members.some(({ user: teamUser }) => teamUser.id === member.user.id))
                    .map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}
                </select>
              )}
            </div>
          ))}
          {!teams.length && <p className="muted">Create teams to organize workspace members.</p>}
        </div>

        <div className="settings-section">
          <div className="settings-section-heading"><h3>Task labels <span>{labels.length}</span></h3></div>
          {canEdit && (
            <form className="inline-form" onSubmit={onCreateLabel}>
              <input name="name" placeholder="Label name" required maxLength={40} />
              <button className="button button-primary">Add label</button>
            </form>
          )}
          <div className="team-members">
            {labels.map((label) => (
              <span className="task-label" key={label.id} style={{ borderColor: label.color, color: label.color }}>
                {label.name}
                {canEdit && <button aria-label={`Delete ${label.name} label`} onClick={() => onDeleteLabel(label)}>×</button>}
              </span>
            ))}
          </div>
        </div>
        <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}
