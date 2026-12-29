export type CalendarFeedRead = { ok: true; text: string } | { ok: false; message: string };

/** Reads calendars other people's servers publish. Only the user names the address. */
export interface CalendarFeeds {
  /** Why the hub won't read this address, as far as the address itself tells. */
  refusal: (url: URL) => string | null;
  read: (feed: { url: string; headers: Record<string, string> }) => Promise<CalendarFeedRead>;
}
