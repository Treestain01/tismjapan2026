import { AnimatePresence, motion } from 'framer-motion';
import { X, Plus } from 'lucide-react';

interface EventItem {
  id: string;
  time: string;
  label: string;
  day?: number;
}

export interface DayOption {
  day: number;
  label: string; // e.g. "Day 21 · Dec 10"
}

interface EventsListProps {
  events: EventItem[];
  onAdd: () => void;
  onRemove: (id: string) => void;
  onChange: (id: string, field: 'time' | 'label', value: string) => void;
  onChangeDay?: (id: string, day: number) => void;
  addButtonLabel: string;
  timePlaceholder: string;
  labelPlaceholder: string;
  removeAriaLabel: string;
  timeAriaLabel: string;
  descriptionAriaLabel: string;
  dayOptions?: DayOption[];
  dayAriaLabel?: string;
  dayDisabledHint?: string;
  reassignedEventIds?: ReadonlySet<string>;
  reassignedPillLabel?: string;
  addDisabled?: boolean;
}

export function EventsList({
  events,
  onAdd,
  onRemove,
  onChange,
  onChangeDay,
  addButtonLabel,
  timePlaceholder,
  labelPlaceholder,
  removeAriaLabel,
  timeAriaLabel,
  descriptionAriaLabel,
  dayOptions,
  dayAriaLabel,
  dayDisabledHint,
  reassignedEventIds,
  reassignedPillLabel,
  addDisabled,
}: EventsListProps) {
  const showDaySelector = Boolean(dayOptions);
  const daySelectorDisabled = showDaySelector && (dayOptions?.length ?? 0) === 0;

  return (
    <div className="space-y-2">
      <AnimatePresence initial={false}>
        {events.map(event => {
          const isReassigned = reassignedEventIds?.has(event.id) ?? false;
          return (
            <motion.div
              key={event.id}
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 12 }}
              transition={{ duration: 0.2 }}
              className="flex flex-wrap items-center gap-2"
            >
              {showDaySelector && (
                <select
                  value={event.day ?? (dayOptions?.[0]?.day ?? 0)}
                  onChange={e =>
                    onChangeDay?.(event.id, parseInt(e.target.value, 10))
                  }
                  aria-label={dayAriaLabel}
                  aria-describedby={daySelectorDisabled ? 'events-day-selector-hint' : undefined}
                  aria-disabled={daySelectorDisabled}
                  disabled={daySelectorDisabled}
                  title={daySelectorDisabled ? dayDisabledHint : undefined}
                  className="w-40 flex-shrink-0 bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base outline-none focus:ring-2 focus:ring-primary/50 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {dayOptions?.map(opt => (
                    <option key={opt.day} value={opt.day}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={event.time}
                onChange={e => onChange(event.id, 'time', e.target.value)}
                placeholder={timePlaceholder}
                aria-label={timeAriaLabel}
                className="w-24 flex-shrink-0 bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              />
              <input
                type="text"
                value={event.label}
                onChange={e => onChange(event.id, 'label', e.target.value)}
                placeholder={labelPlaceholder}
                aria-label={descriptionAriaLabel}
                className="flex-1 min-w-[120px] bg-surface border border-bg rounded-lg px-3 py-2 text-sm text-text-base placeholder:text-muted outline-none focus:ring-2 focus:ring-primary/50 transition-all"
              />
              {isReassigned && reassignedPillLabel && (
                <span
                  role="status"
                  aria-live="polite"
                  className="flex-shrink-0 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider text-amber-900 bg-amber-300/80"
                >
                  {reassignedPillLabel}
                </span>
              )}
              <button
                type="button"
                onClick={() => onRemove(event.id)}
                aria-label={removeAriaLabel}
                className="p-2 rounded-lg text-muted hover:text-red-500 hover:bg-red-500/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>

      {showDaySelector && daySelectorDisabled && dayDisabledHint && (
        <p id="events-day-selector-hint" className="text-xs text-muted">{dayDisabledHint}</p>
      )}

      <motion.button
        type="button"
        onClick={onAdd}
        disabled={addDisabled}
        whileHover={addDisabled ? undefined : { scale: 1.02 }}
        className="flex items-center gap-1.5 text-sm text-muted hover:text-text-base transition-colors cursor-pointer py-1 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:text-muted"
      >
        <motion.span whileHover={addDisabled ? undefined : { rotate: 90 }} transition={{ duration: 0.2 }}>
          <Plus size={16} />
        </motion.span>
        {addButtonLabel}
      </motion.button>
    </div>
  );
}
