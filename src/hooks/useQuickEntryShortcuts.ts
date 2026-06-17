import type React from 'react';

type QuickEntryShortcutOptions = {
  canSave: boolean;
  canAddToBatch: boolean;
  showQuickAdd: boolean;
  onSave: () => void;
  onAddToBatch: () => void;
  onClearDraft: () => void;
  onCloseQuickAdd: () => void;
};

const isCategoryEditorTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('[data-quick-add-category="true"]'));
};

export function useQuickEntryShortcuts({
  canSave,
  canAddToBatch,
  showQuickAdd,
  onSave,
  onAddToBatch,
  onClearDraft,
  onCloseQuickAdd,
}: QuickEntryShortcutOptions) {
  return (event: React.KeyboardEvent<HTMLElement>) => {
    if (isCategoryEditorTarget(event.target)) return;
    const key = event.key.toLowerCase();
    const isCommand = event.metaKey || event.ctrlKey;

    if (key === 'enter' && isCommand) {
      if (!canAddToBatch) return;
      event.preventDefault();
      onAddToBatch();
      return;
    }

    if (key === 'backspace' && isCommand) {
      event.preventDefault();
      onClearDraft();
      return;
    }

    if (key === 'escape') {
      event.preventDefault();
      if (showQuickAdd) onCloseQuickAdd();
      else onClearDraft();
      return;
    }

    if (key === 'enter' && !event.shiftKey && !event.altKey && !isCommand) {
      if (!canSave) return;
      event.preventDefault();
      onSave();
    }
  };
}
