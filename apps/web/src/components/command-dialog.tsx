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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const value = String(form.get("value") ?? "");
    setSubmitting(true);
    try {
      await dialog.onConfirm(value.trim());
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal command-dialog" role="dialog" aria-modal="true" aria-labelledby="command-dialog-title" aria-describedby="command-dialog-description">
        <button type="button" className="modal-close" autoFocus={!dialog.inputLabel} onClick={onClose} aria-label="Close dialog">×</button>
        <h2 id="command-dialog-title">{dialog.title}</h2>
        <p id="command-dialog-description" className="muted">{dialog.description}</p>
        <form className="stack-form" onSubmit={submit}>
          {dialog.inputLabel && (
            <label>
              {dialog.inputLabel}
              <input
                autoFocus
                required
                maxLength={100}
                name="value"
                defaultValue={dialog.initialValue ?? ""}
                placeholder={dialog.initialValue ?? ""}
              />
            </label>
          )}
          <div className="modal-actions">
            <button type="button" className="button button-quiet" disabled={submitting} onClick={onClose}>Cancel</button>
            <button className={`button ${dialog.destructive ? "button-danger" : "button-primary"}`} disabled={submitting}>
              {submitting ? "Working…" : dialog.confirmLabel}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
