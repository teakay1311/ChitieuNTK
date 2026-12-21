import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UndoProvider, useUndo } from './UndoContext';
vi.mock('./LanguageContext', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
let undo: ReturnType<typeof useUndo>;
function Consumer() { undo = useUndo(); return <span>{String(undo.canUndo)}</span>; }
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
it('expires failed undo together with its action', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(<UndoProvider><Consumer /></UndoProvider>);
  act(() => undo.registerUndo({ label:'old', undo:async () => { throw Error('network'); } }));
  await act(() => undo.undoLastAction());
  expect(screen.getByText('undo.failed')).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(3500));
  expect(undo.canUndo).toBe(false);
  expect(screen.queryByRole('status')).toBeNull();
});
it('does not let an older promise erase a new action and blocks same-frame double undo', async () => {
  let finish!: () => void;
  const oldUndo = vi.fn(() => new Promise<void>(resolve => { finish=resolve; }));
  render(<UndoProvider><Consumer /></UndoProvider>);
  act(() => undo.registerUndo({label:'old', undo:oldUndo}));
  let pending!: Promise<void>;
  act(() => { pending=undo.undoLastAction(); void undo.undoLastAction(); });
  expect(oldUndo).toHaveBeenCalledTimes(1);
  act(() => undo.registerUndo({label:'new', undo:async () => {}}));
  await act(async () => { finish(); await pending; });
  expect(screen.getByText('new')).toBeInTheDocument();
  expect(undo.canUndo).toBe(true);
  fireEvent.click(screen.getByRole('button', {name:'undo.action'}));
  await act(async () => {});
  expect(undo.canUndo).toBe(false);
});
