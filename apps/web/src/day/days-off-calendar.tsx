import styles from './day.module.css';

interface DaysOffCalendarProps {
  from: string;
  to: string;
  excludeWeekends: boolean;
  excludedDays: readonly string[];
  existingSecondsByDay: Record<string, number> | undefined;
  onToggleDay: (day: string) => void;
}

const weekDays = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function parseIso(iso: string): { year: number; month: number; day: number } {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

function toIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthsBetween(from: string, to: string): Array<{ year: number; month: number }> {
  const start = parseIso(from);
  const end = parseIso(to);
  const out: Array<{ year: number; month: number }> = [];
  let y = start.year;
  let m = start.month;
  while ((y < end.year || (y === end.year && m <= end.month)) && out.length < 3) {
    out.push({ year: y, month: m });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

function monthTitle(year: number, month: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

export function DaysOffCalendar({
  from,
  to,
  excludeWeekends,
  excludedDays,
  existingSecondsByDay,
  onToggleDay,
}: DaysOffCalendarProps) {
  const excludedSet = new Set(excludedDays);
  const months = monthsBetween(from, to);

  return (
    <div className={styles.calendarGrid}>
      {months.map(({ year, month }) => {
        const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7; // 0 = Mon
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const leading = Array.from(
          { length: firstDow },
          (_, idx) => `empty-${year}-${month}-${idx}`,
        );
        const dayNumbers = Array.from({ length: daysInMonth }, (_, idx) => idx + 1);

        return (
          <div key={`${year}-${month}`} className={styles.calMonth}>
            <div className={styles.calMonthTitle}>{monthTitle(year, month)}</div>
            <div className={styles.calWeekdays}>
              {weekDays.map((label) => (
                <span key={label}>{label}</span>
              ))}
            </div>
            <div className={styles.calDays}>
              {leading.map((key) => (
                <span key={key} />
              ))}
              {dayNumbers.map((dayNum) => {
                const iso = toIso(year, month, dayNum);
                const dow = new Date(Date.UTC(year, month - 1, dayNum)).getUTCDay();
                const isWeekend = dow === 0 || dow === 6;
                const inRange = iso >= from && iso <= to;
                const disabled = !inRange || (excludeWeekends && isWeekend);
                const isExcluded = excludedSet.has(iso);
                const hasLogged = (existingSecondsByDay?.[iso] ?? 0) > 0;

                const className = [
                  styles.calDay,
                  isExcluded ? styles.calDayOff : '',
                  disabled ? styles.calDayMuted : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <button
                    key={iso}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isExcluded}
                    title={
                      isExcluded
                        ? `${iso} — Day off (click to include)`
                        : hasLogged
                          ? `${iso} — Already has logged time (click to mark day off)`
                          : `${iso} — Click to mark day off`
                    }
                    className={className}
                    onClick={() => onToggleDay(iso)}
                  >
                    <span>{dayNum}</span>
                    {hasLogged && !isExcluded && (
                      <span className={styles.calLoggedDot} aria-hidden />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
