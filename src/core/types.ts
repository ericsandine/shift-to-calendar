/** Calendar date, YYYY-MM-DD, with no time zone. */
export type LocalDate = string;
/** Wall-clock time, HH:MM, 24-hour. */
export type LocalTime = string;

export type EntryKind = 'shift' | 'oncall' | 'timeoff' | 'class' | 'unavailable';
export type EntryStatus = 'published' | 'pending' | 'cancelled' | 'unknown';

/** One thing read from a schedule. Only what the page states; nothing guessed. */
export interface RawEntry {
  date: LocalDate;
  /** The hospital's free-text activity code. Its meaning is unknown to us. */
  code: string;
  start: LocalTime;
  /** Only when the source shows an end time. */
  end?: LocalTime;
  /** Paid hours. EXCLUDES unpaid lunch, so never treat start + hours as the end. */
  hours?: number;
  kind: EntryKind;
  status: EntryStatus;
}

export interface DateRange { from: LocalDate; to: LocalDate }

export interface ParseResult {
  source: string;
  entries: RawEntry[];
  /** Dates the source certainly covers. Null means "unknown", which disables removals. */
  range: DateRange | null;
  /** The range is only the first to last entry, so shifts may exist outside it. */
  inferredRange?: boolean;
  /** Anything skipped or not understood. A non-empty list disables removals. */
  warnings: string[];
  /** Harmless things ignored on purpose, shown for transparency. */
  notes: string[];
}

/** What the user taught us about one code + start + hours combination. */
export interface Rule { end: LocalTime }
export type Rules = Record<string, Rule>;

export interface PlannedShift {
  key: string;
  ruleKey: string;
  entry: RawEntry;
  /** Null until the user supplies an end time. */
  end: LocalTime | null;
  endDate: LocalDate | null;
  endSource: 'page' | 'rule' | null;
  suggestedEnd: LocalTime | null;
  /** Whether the row starts ticked. */
  include: boolean;
  flags: string[];
}

/** A shift ready to be written out. Deliberately has no code, unit or facility. */
export interface CalendarShift {
  key: string;
  title: string;
  start: { date: LocalDate; time: LocalTime };
  end: { date: LocalDate; time: LocalTime };
}
