import type { CalendarFeeds } from '@eng/core';

/** Calendars by their address. */
export function createFakeCalendarFeeds(find: (url: string) => string | undefined): CalendarFeeds {
  return {
    refusal: () => null,
    async read({ url }) {
      const text = find(url);
      return text === undefined ? { ok: false, message: 'No such calendar.' } : { ok: true, text };
    },
  };
}
