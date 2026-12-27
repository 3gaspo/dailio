import { useId, useRef, useState } from 'react';
import { Check, ChevronDown, List, Pencil, Plus, Trash2 } from 'lucide-react';
import { ACTIONS } from '@3gaspo/app-ui/labels';
import { Select } from '@3gaspo/app-ui/Select';
import { ActionMenu } from './ActionMenu';
import { Dialog, DialogActions } from './Dialog';
import { ValidatedForm } from './ValidatedForm';
import type { HabitList, HabitListSelection } from '../types';
import { MAX_HABIT_LIST_NAME, suggestCopyName } from '../utils/habitLists';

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
      <Select name="copyFromId" disabled={busy} onValueChange={selectSource}>
        <option value="">None</option>
        {lists.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
      </Select>
    </label>
    <label className="block">
      <span className="ui-field-label">Name</span>
      <input ref={nameInput} className="ui-field w-full" name="name" required maxLength={MAX_HABIT_LIST_NAME} disabled={busy} />
    </label>
  </>;
}

const resetNotice = 'Today’s daily checks and this week’s checks will be cleared.';

function ManageLists({ lists, activeListId, hasChecks, onChange, onClose }: HabitListPickerProps & { onClose: () => void }) {
  const formId = useId();
  const closeId = useId();
  const [edit, setEdit] = useState<{ list: HabitList; action: 'rename' | 'delete' } | null>(null);
  const deleting = edit?.action === 'delete';
  const replacement = deleting && edit.list.id === activeListId
    ? lists.find(list => list.id !== activeListId) ?? null : undefined;

  return (
    <Dialog open title="Manage lists" onClose={onClose} closeButtonId={closeId}>
      <ul className="divide-y divide-ui-border">
        {lists.map(list => (
          <li key={list.id} className="flex items-center gap-1 py-1">
            <span className="min-w-0 flex-1 break-words font-medium">{list.name}</span>
            {list.id === activeListId && <Check size={16} aria-label="Active list" className="shrink-0 text-ui-ink/60" />}
            <button type="button" className="ui-icon-button ui-row-action text-ui-ink/60"
              aria-label={`Rename ${list.name}`} title="Rename list" onClick={() => setEdit({ list, action: 'rename' })}>
              <Pencil aria-hidden="true" />
            </button>
            <button type="button" className="ui-icon-button ui-row-action text-red-500"
              aria-label={`Delete ${list.name}`} title="Delete list" onClick={() => setEdit({ list, action: 'delete' })}>
              <Trash2 aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {edit && (
        <Dialog open title={deleting ? 'Delete list' : 'Rename list'} onClose={() => setEdit(null)}
          returnFocusId={deleting ? closeId : undefined}>
          <ValidatedForm id={formId} className="space-y-3" busyLabel={deleting ? ACTIONS.deleting : ACTIONS.saving}
            onSubmit={async event => {
              await onChange(deleting ? { remove: edit.list, replacement }
                : { rename: edit.list, newName: String(new FormData(event.currentTarget).get('name') ?? '') });
              setEdit(null);
            }}>
            {deleting ? <>
              <p className="break-words">Delete <strong>{edit.list.name}</strong>? Past entries will be kept.</p>
              {replacement && <p className="break-words">Switch to <strong>{replacement.name}</strong>.</p>}
              {replacement === null && <p>A new, empty Default list will replace it.</p>}
              {replacement !== undefined && hasChecks && <p className="text-sm text-ui-ink/60">{resetNotice}</p>}
            </> : (
              <label className="block">
                <span className="ui-field-label">Name</span>
                <input className="ui-field w-full" name="name" required maxLength={MAX_HABIT_LIST_NAME} defaultValue={edit.list.name} />
              </label>
            )}
          </ValidatedForm>
          <DialogActions form={formId}>
            <button type="button" className="ui-button ui-button-secondary" onClick={() => setEdit(null)}>{ACTIONS.cancel}</button>
            <button type="submit" className={deleting ? 'ui-button ui-button-danger' : 'ui-button ui-button-primary'}>
              {deleting ? ACTIONS.delete : ACTIONS.save}
            </button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}

export function HabitListPicker(props: HabitListPickerProps) {
  const { lists, activeListId, hasChecks, onChange } = props;
  const formId = useId();
  const pickerId = useId();
  const addId = useId();
  const [dialog, setDialog] = useState<{ list: HabitList } | 'add' | null>(null);
  const [busy, setBusy] = useState(false);
  const [managing, setManaging] = useState(false);
  const active = lists.find(list => list.id === activeListId) ?? lists[0];
  const listLabel = <>
    <List size={18} className="shrink-0 text-ui-ink/60" aria-hidden="true" />
    <span className="min-w-0 flex-1 truncate">{active.name}</span>
  </>;
  const listClassName = 'ui-select-trigger flex min-w-0 items-center gap-2 text-start font-semibold';

  return (
    <>
      <div className="mb-4 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2">
        {lists.length > 1 ? <ActionMenu
          label={`Habit list: ${active.name}`}
          triggerId={pickerId}
          triggerClassName={listClassName}
          icon={<>{listLabel}<ChevronDown size={16} className="shrink-0 text-ui-ink/60" aria-hidden="true" /></>}
          items={lists.map(list => ({
            label: list.name,
            icon: list.id === active.id ? <Check aria-hidden="true" /> : undefined,
            disabled: list.id === active.id,
            onSelect: () => {
              if (hasChecks) setDialog({ list });
              else return onChange({ listId: list.id });
            },
          }))}
        /> : <div className={listClassName}>{listLabel}</div>}
        <button type="button" className="ui-icon-button ui-action-menu-trigger" title="Manage lists" aria-label="Manage lists"
          onClick={() => setManaging(true)}>
          <Pencil size={20} aria-hidden="true" />
        </button>
        <button id={addId} type="button" className="ui-icon-button ui-action-menu-trigger" title="Add list" aria-label="Add list"
          onClick={() => setDialog('add')}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
      {managing && <ManageLists {...props} onClose={() => setManaging(false)} />}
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
            {dialog === 'add' ? <NewListFields lists={lists} busy={busy} />
              : <p className="break-words">Switch to <strong>{dialog.list.name}</strong>?</p>}
            {hasChecks && <p className="text-sm text-ui-ink/60">{resetNotice}</p>}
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
