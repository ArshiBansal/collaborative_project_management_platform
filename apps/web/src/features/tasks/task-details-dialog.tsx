"use client";

import type { FormEvent } from "react";
import type { Member, User } from "../auth/types";
import type { Attachment, Comment, Label, Task } from "./types";
import { dateInputValue, initials } from "../../lib/format";

const taskTypeLabels = {
  FEATURE: "Feature",
  BUG: "Bug",
  CHORE: "Chore",
  DOCS: "Docs",
  SPIKE: "Spike",
} as const;

export function TaskDetailsDialog({
  task,
  editing,
  editingCommentId,
  comments,
  attachments,
  members,
  labels,
  currentUser,
  canEdit,
  canManageMembers,
  busy,
  onClose,
  onSetEditing,
  onSaveTask,
  onUploadAttachment,
  onDownloadAttachment,
  onAddComment,
  onSaveComment,
  onSetEditingComment,
  onDeleteComment,
  onDeleteTask,
}: {
  task: Task;
  editing: boolean;
  editingCommentId: string;
  comments: Comment[];
  attachments: Attachment[];
  members: Member[];
  labels: Label[];
  currentUser: User;
  canEdit: boolean;
  canManageMembers: boolean;
  busy: boolean;
  onClose: () => void;
  onSetEditing: (value: boolean) => void;
  onSaveTask: (event: FormEvent<HTMLFormElement>) => void;
  onUploadAttachment: (file: File) => void;
  onDownloadAttachment: (attachment: Attachment) => void;
  onAddComment: (event: FormEvent<HTMLFormElement>) => void;
  onSaveComment: (event: FormEvent<HTMLFormElement>, comment: Comment) => void;
  onSetEditingComment: (id: string) => void;
  onDeleteComment: (comment: Comment) => void;
  onDeleteTask: (task: Task) => void;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal task-detail-modal" role="dialog" aria-modal="true" aria-labelledby="task-detail-title">
        <button className="modal-close" onClick={onClose} aria-label="Close dialog">×</button>
        {editing ? (
          <>
            <div className="eyebrow">KEEP IT MOVING</div>
            <h2 id="task-detail-title">Edit work item</h2>
            <form className="stack-form" onSubmit={onSaveTask}>
              <label>Title<input name="title" defaultValue={task.title} required maxLength={180} /></label>
              <label>Type<select name="type" defaultValue={task.type}><option value="FEATURE">Feature</option><option value="BUG">Bug</option><option value="CHORE">Chore</option><option value="DOCS">Documentation</option><option value="SPIKE">Technical investigation</option></select></label>
              <label>Description<textarea name="description" rows={3} defaultValue={task.description} maxLength={5000} /></label>
              <label>Acceptance criteria<textarea name="acceptanceCriteria" rows={2} defaultValue={task.acceptanceCriteria} maxLength={2000} /></label>
              <label>Pull request / merge request URL<input name="pullRequestUrl" type="url" defaultValue={task.pullRequestUrl ?? ""} placeholder="https://github.com/company/repository/pull/123" /></label>
              <label>Priority<select name="priority" defaultValue={task.priority}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label>
              <label>Assignee<select name="assigneeId" defaultValue={task.assignee?.id ?? ""}><option value="">Unassigned</option>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label>
              <label>Due date<input type="date" name="dueDate" defaultValue={dateInputValue(task.dueAt)} /></label>
              {labels.length > 0 && (
                <fieldset className="choice-list">
                  <legend>Labels</legend>
                  {labels.map((label) => <label key={label.id}><input type="checkbox" name="labelIds" value={label.id} defaultChecked={task.labels?.some((item) => item.label.id === label.id)} />{label.name}</label>)}
                </fieldset>
              )}
              <div className="modal-actions"><button type="button" className="button button-quiet" disabled={busy} onClick={() => onSetEditing(false)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button></div>
            </form>
          </>
        ) : (
          <>
            <div className="task-detail-type-row">
              <span className={`task-type task-type-${task.type.toLowerCase()}`}>{taskTypeLabels[task.type]}</span>
              <span className={`priority priority-${task.priority.toLowerCase()}`}><i />{task.priority.toLowerCase()}</span>
            </div>
            <h2 id="task-detail-title">{task.title}</h2>
            <p className="task-detail-description">{task.description || "No technical notes yet."}</p>
            {task.acceptanceCriteria && <div className="detail-section"><h3>Acceptance criteria</h3><p className="task-detail-description">{task.acceptanceCriteria}</p></div>}
            {task.pullRequestUrl && <a className="task-detail-pr" href={task.pullRequestUrl} target="_blank" rel="noreferrer">Open pull request / merge request ↗</a>}
            {canEdit && <button className="button button-quiet task-edit-button" onClick={() => onSetEditing(true)}>Edit work item</button>}
            <div className="detail-section">
              <h3>Files <span>{attachments.length}</span></h3>
              <div className="attachment-list">
                {attachments.map((attachment) => (
                  <button className="attachment-item" key={attachment.id} onClick={() => onDownloadAttachment(attachment)}>
                    <span className="attachment-icon">↧</span>
                    <span><b>{attachment.name}</b><small>{Math.max(1, Math.round(attachment.size / 1024))} KB · {new Date(attachment.createdAt).toLocaleDateString()}</small></span>
                    <span className="attachment-download">Download</span>
                  </button>
                ))}
                {!attachments.length && <p className="muted attachment-empty">No files attached.</p>}
              </div>
              {canEdit && (
                <label className="upload-button">
                  ＋ Attach a file
                  <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onUploadAttachment(file);
                    event.currentTarget.value = "";
                  }} />
                </label>
              )}
            </div>
            <div className="detail-section">
              <h3>Comments <span>{comments.length}</span></h3>
              <div className="comment-list">
                {comments.map((comment) => (
                  <div className="comment-row" key={comment.id}>
                    <span className="avatar comment-avatar avatar-lavender">{initials(comment.author.name)}</span>
                    <div className="comment-content">
                      <b>{comment.author.name}</b>
                      <small>{new Date(comment.createdAt).toLocaleString()}</small>
                      {editingCommentId === comment.id ? (
                        <form className="stack-form" onSubmit={(event) => onSaveComment(event, comment)}>
                          <textarea name="body" defaultValue={comment.body} maxLength={4000} required rows={2} />
                          <label>Mention members<select name="mentionIds" multiple defaultValue={comment.mentions?.map((mention) => mention.user.id) ?? []}>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label>
                          <div className="modal-actions"><button type="button" className="button button-quiet" onClick={() => onSetEditingComment("")}>Cancel</button><button className="button button-primary">Save</button></div>
                        </form>
                      ) : (
                        <>
                          <p>{comment.body}</p>
                          {comment.mentions?.length ? <small>Mentions: {comment.mentions.map((mention) => mention.user.name).join(", ")}</small> : null}
                          {canEdit && (comment.author.id === currentUser.id || canManageMembers) && (
                            <div className="comment-actions">
                              <button onClick={() => onSetEditingComment(comment.id)}>Edit</button>
                              <button onClick={() => onDeleteComment(comment)}>Delete</button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
                {!comments.length && <p className="muted">Start the conversation with a helpful update.</p>}
              </div>
              {canEdit && (
                <form className="comment-form" onSubmit={onAddComment}>
                  <textarea name="body" placeholder="Write a technical update…" maxLength={4000} required rows={2} />
                  <label>Mention teammates<select name="mentionIds" multiple>{members.map((member) => <option key={member.user.id} value={member.user.id}>{member.user.name}</option>)}</select></label>
                  <button className="button button-primary">Send</button>
                </form>
              )}
            </div>
            {canEdit && <div className="delete-row"><span>Need to remove this work item?</span><button onClick={() => onDeleteTask(task)}>Delete item</button></div>}
          </>
        )}
      </section>
    </div>
  );
}
