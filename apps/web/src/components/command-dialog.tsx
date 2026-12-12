"use client";

import { type FormEvent, useState } from "react";

export type CommandDialogOptions = {
  title: string;
  description: string;
  inputLabel?: string;
  initialValue?: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
};

export function CommandDialog({
  dialog,
  onClose,
}: {
  dialog: CommandDialogOptions | null;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  if (!dialog) return null;
  const activeDialog = dialog;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const value = String(form.get("value") ?? "");
    setSubmitting(true);
    try {
      await activeDialog.onConfirm(value.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal command-dialog" role="dialog" aria-modal="true" aria-labelledby="command-dialog-title" aria-describedby="command-dialog-description">
        <button type="button" className="modal-close" autoFocus={!activeDialog.inputLabel} onClick={onClose} aria-label="Close dialog">×</button>
        <h2 id="command-dialog-title">{activeDialog.title}</h2>
        <p id="command-dialog-description" className="muted">{activeDialog.description}</p>
        <form className="stack-form" onSubmit={submit}>
          {activeDialog.inputLabel && (
            <label>
              {activeDialog.inputLabel}
              <input
                autoFocus
                required
                maxLength={100}
                name="value"
                defaultValue={activeDialog.initialValue ?? ""}
                placeholder={activeDialog.initialValue ?? ""}
              />
            </label>
          )}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" disabled={submitting} onClick={onClose}>Cancel</button>
            <button className={`button ${activeDialog.destructive ? "button-danger" : "button-primary"}`} disabled={submitting}>
              {submitting ? "Working…" : activeDialog.confirmLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
