const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const clockTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });

export const formatDay = (time: string) => day.format(new Date(time));

export const formatDayAndTime = (time: string) => dayAndTime.format(new Date(time));

export const formatClock = (time: string) => clockTime.format(new Date(time));

/** Such as "5 minutes ago", and the date once that says more. */
export function formatAgo(time: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(time)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, 'hour');
  return hours < 24 * 7 ? relative.format(-Math.floor(hours / 24), 'day') : formatDay(time);
}
