import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { useDialogFocus } from './useDialogFocus';

function DialogFixture() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { dialogRef, captureTrigger } = useDialogFocus<HTMLDivElement>(open, close);

  return (
    <>
      <button onClick={(event) => { captureTrigger(event.currentTarget); setOpen(true); }}>Open filters</button>
      {open && (
        <div ref={dialogRef} role="dialog" tabIndex={-1}>
          <button onClick={close}>Close filters</button>
          <input aria-label="Search" />
        </div>
      )}
    </>
  );
}

describe('useDialogFocus', () => {
  it('traps Tab, dismisses with Escape, and restores focus to its trigger', async () => {
    render(<DialogFixture />);

    const trigger = screen.getByRole('button', { name: 'Open filters' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    const close = screen.getByRole('button', { name: 'Close filters' });
    const search = screen.getByRole('textbox', { name: 'Search' });

    expect(document.body.style.overflow).toBe('hidden');
    await waitFor(() => expect(close).toHaveFocus());
    search.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(close).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(document.body.style.overflow).toBe('');
  });
});
