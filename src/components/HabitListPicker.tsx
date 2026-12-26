import { useId, useRef, useState } from 'react';
import { Check, ChevronDown, List, Plus } from 'lucide-react';
import { ACTIONS } from '@3gaspo/app-ui/labels';
import { ActionMenu } from './ActionMenu';
import { Dialog, DialogActions } from './Dialog';
import { ValidatedForm } from './ValidatedForm';
import type { HabitList, HabitListSelection } from '../types';
import { DEFAULT_HABIT_LIST, MAX_HABIT_LIST_NAME, suggestCopyName } from '../utils/habitLists';

interface HabitListPickerProps {
  lists: HabitList[];
  activeListId: string;
  hasChecks: boolean;
  onChange: (selection: HabitListSelection) => Promise<void>;
}

function NewListFields({ lists, busy }: { lists: HabitList[]; busy: boolean }) {
  const nameInput = useRef<HTMLInputElement>(null);
  const suggestedName = useRef('');

  function selectSource(sourceId: string) {
    const input = nameInput.current;
    if (!input || (input.value.trim() && input.value !== suggestedName.current)) return;
    const source = lists.find(list => list.id === sourceId);
    suggestedName.current = source ? suggestCopyName(source, lists) : '';
    input.value = suggestedName.current;
    // Let ValidatedForm clear a previous required-field error after autofill.
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return <>
    <label className="block">
      <span className="ui-field-label">Copy from</span>
      <span className="relative block">
        <select className="ui-field ui-field-trailing w-full appearance-none truncate" name="copyFromId"
          disabled={busy} onChange={event => selectSource(event.target.value)}>
          <option value="">None</option>
          {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-ui-ink/60" />
      </span>
    </label>
    <label className="block">
      <span className="ui-field-label">Name</span>
      <input ref={nameInput} className="ui-field w-full" name="name" required maxLength={MAX_HABIT_LIST_NAME} disabled={busy} />
    </label>
  </>;
}

export function HabitListPicker({ lists, activeListId, hasChecks, onChange }: HabitListPickerProps) {
  const formId = useId();
  const pickerId = useId();
  const addId = useId();
  const [dialog, setDialog] = useState<{ list: HabitList } | 'add' | null>(null);
  const [busy, setBusy] = useState(false);
  const options = [DEFAULT_HABIT_LIST, ...lists];
  const active = options.find(list => list.id === activeListId) ?? DEFAULT_HABIT_LIST;
  const listLabel = <>
    <List size={18} className="shrink-0 text-ui-ink/60" aria-hidden="true" />
    <span className="min-w-0 flex-1 truncate">{active.name}</span>
  </>;
  const listClassName = 'ui-select-trigger flex min-w-0 items-center gap-2 text-start font-semibold';

  return (
    <>
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        {lists.length > 0 ? <ActionMenu
          label={`Habit list: ${active.name}`}
          triggerId={pickerId}
          triggerClassName={listClassName}
          icon={<>{listLabel}<ChevronDown size={16} className="shrink-0 text-ui-ink/60" aria-hidden="true" /></>}
          items={options.map(list => ({
            label: list.name,
            icon: list.id === active.id ? <Check aria-hidden="true" /> : undefined,
            disabled: list.id === active.id,
            onSelect: () => {
              if (hasChecks) setDialog({ list });
              else return onChange({ listId: list.id });
            },
          }))}
        /> : <div className={listClassName}>{listLabel}</div>}
        <button id={addId} type="button" className="ui-icon-button ui-action-menu-trigger" title="Add list" aria-label="Add list"
          onClick={() => setDialog('add')}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
      {dialog && (
        <Dialog open title={dialog === 'add' ? 'Add list' : 'Switch list'} busy={busy} onClose={() => setDialog(null)}
          returnFocusId={dialog === 'add' ? addId : pickerId}>
          <ValidatedForm id={formId} className="space-y-3" onSubmit={async event => {
            const fields = new FormData(event.currentTarget);
            const selection = dialog === 'add'
              ? { name: String(fields.get('name') ?? ''), copyFromId: String(fields.get('copyFromId') ?? '') || undefined }
              : { listId: dialog.list.id };
            setBusy(true);
            try {
              await onChange(selection);
              setDialog(null);
            } finally {
              setBusy(false);
            }
          }}>
            {dialog === 'add' ? <NewListFields lists={options} busy={busy} />
              : <p className="break-words">Switch to <strong>{dialog.list.name}</strong>?</p>}
            {hasChecks && <p className="text-sm text-ui-ink/60">Today’s daily checks and this week’s checks will be cleared.</p>}
          </ValidatedForm>
          <DialogActions>
            <button type="button" className="ui-button ui-button-secondary" onClick={() => setDialog(null)} disabled={busy}>{ACTIONS.cancel}</button>
            <button type="submit" form={formId} className="ui-button ui-button-primary" disabled={busy}>{dialog === 'add' ? ACTIONS.save : 'Switch list'}</button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
