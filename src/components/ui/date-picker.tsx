import { Children, isValidElement, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { format, parseISO } from 'date-fns';
import type { DropdownProps } from 'react-day-picker';
import { CalendarIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/** react-day-picker v8 builds its month/year dropdowns as native <select>; this renders the same options with Radix Select. */
function Dropdown({ value, onChange, children, name }: DropdownProps) {
  const options = Children.toArray(children).filter(isValidElement) as ReactElement<{ value: string | number; disabled?: boolean; children?: ReactNode }>[];
  return (
    <Select value={String(value ?? '')} onValueChange={(v) => onChange?.({ target: { value: v } } as React.ChangeEvent<HTMLSelectElement>)}>
      <SelectTrigger className="h-8 w-auto gap-1 px-2 text-sm" aria-label={name === 'months' ? 'Month' : 'Year'}><SelectValue /></SelectTrigger>
      <SelectContent className="max-h-64">
        {options.map((o) => <SelectItem key={String(o.props.value)} value={String(o.props.value)} disabled={o.props.disabled}>{o.props.children}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** Calendar + Popover date field. value / onChange use 'YYYY-MM-DD' ('' = empty). */
export function DatePicker({ value, onChange, fromYear, toYear, defaultMonth, id, 'aria-label': ariaLabel, placeholder = 'Pick a date' }: {
  value: string; onChange: (v: string) => void; fromYear?: number; toYear?: number; defaultMonth?: Date; id?: string; 'aria-label'?: string; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const date = value ? parseISO(value) : undefined;
  const years = fromYear ? { captionLayout: 'dropdown-buttons' as const, fromYear, toYear: toYear ?? new Date().getFullYear() + 15, components: { Dropdown } } : {};
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} aria-label={ariaLabel} type="button" variant="outline" className="w-full justify-start font-normal">
          <CalendarIcon className="mr-2 h-4 w-4" />{date ? format(date, 'd MMM yyyy') : <span className="text-muted-foreground">{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={date} defaultMonth={date ?? defaultMonth} {...years}
          classNames={{ caption_dropdowns: 'flex gap-1', caption_label: fromYear ? 'hidden' : 'text-sm font-medium', vhidden: 'sr-only' }}
          onSelect={(d) => { onChange(d ? format(d, 'yyyy-MM-dd') : ''); setOpen(false); }} initialFocus />
        {!!value && <div className="border-t p-2"><Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => { onChange(''); setOpen(false); }}><X className="mr-2 h-3.5 w-3.5" />Clear</Button></div>}
      </PopoverContent>
    </Popover>
  );
}
