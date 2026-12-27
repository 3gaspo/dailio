import { ChevronDown } from 'lucide-react';

export function TodayPickerLabel({ label, value, color }: { label: string; value: string; color?: string }) {
  return <>
    <span className="min-w-0 flex-1">
      <span className="block text-[10px] leading-4 uppercase tracking-widest font-semibold text-ui-ink/60">{label}</span>
      <span className="flex items-center gap-2 text-sm font-semibold">
        {color && <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
        <span className="truncate">{value}</span>
      </span>
    </span>
    <ChevronDown size={16} className="shrink-0 text-ui-ink/60" aria-hidden="true" />
  </>;
}
