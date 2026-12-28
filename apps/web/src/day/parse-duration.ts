const hour = 3_600;
const clock = /^(\d{1,2}):([0-5]\d)$/;
const hours = /^(\d+(?:\.\d+)?) ?(?:h|hrs?|hours?)$/;
const hoursAndMinutes = /^(\d+) ?(?:h|hrs?|hours?) ?([0-5]?\d) ?(?:m|mins?|minutes?)?$/;
const minutes = /^(\d+(?:\.\d+)?) ?(?:m|mins?|minutes?)$/;

/** Reads `1h 30m`, `90m`, `1.5h` or `1:30`, as whole minutes. */
export function parseDuration(typed: string): { seconds: number } | { problem: string } {
  const text = typed.trim().toLowerCase().replace(',', '.').replace(/\s+/g, ' ');
  if (!text) return { problem: 'Enter how long it took.' };
  if (/^\d+(\.\d+)?$/.test(text)) {
    return { problem: `Hours or minutes? Write ${text}h or ${text}m.` };
  }
  const exact = readSeconds(text);
  if (exact === undefined) return { problem: 'Write it like 1h 30m, 90m, 1.5h or 1:30.' };
  const seconds = Math.round(exact / 60) * 60;
  if (seconds < 60) return { problem: 'Enter at least 1 minute.' };
  if (seconds > 24 * hour) return { problem: 'Enter at most 24 hours for one day.' };
  return { seconds };
}

function readSeconds(text: string): number | undefined {
  const both = clock.exec(text) ?? hoursAndMinutes.exec(text);
  if (both) return Number(both[1]) * hour + Number(both[2]) * 60;
  const onlyHours = hours.exec(text);
  if (onlyHours) return Number(onlyHours[1]) * hour;
  const onlyMinutes = minutes.exec(text);
  return onlyMinutes ? Number(onlyMinutes[1]) * 60 : undefined;
}
