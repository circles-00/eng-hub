/** By the link's own host, so that an address inside another link never counts. */
const services: readonly { host: RegExp; path: RegExp }[] = [
  {
    host: /^teams\.(microsoft\.com|live\.com|cloud\.microsoft)$/,
    path: /^\/(l\/meetup-join|meet)\//,
  },
  { host: /^([\w-]+\.)*(zoom\.us|zoomgov\.com)$/, path: /^\/(j|w|s|my)\// },
  { host: /^meet\.google\.com$/, path: /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}/ },
  { host: /^([\w-]+\.)*webex\.com$/, path: /^\/./ },
];

const longestLink = 2_000;

/** The first link to a known meeting service, or null. */
export function findMeetingUrl(texts: readonly string[]): string | null {
  for (const text of texts) {
    for (const [link] of text.slice(0, 20_000).matchAll(/https:\/\/[^\s<>"')\]]+/gi)) {
      if (link.length <= longestLink && isMeeting(link)) return link;
    }
  }
  return null;
}

function isMeeting(link: string): boolean {
  if (!URL.canParse(link)) return false;
  const { hostname, pathname, username, password, port } = new URL(link);
  if (username || password || port) return false;
  return services.some(({ host, path }) => host.test(hostname) && path.test(pathname));
}
