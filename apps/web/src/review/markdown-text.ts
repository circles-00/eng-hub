/** Common GitHub and GitLab emoji shortcodes used in PR/MR descriptions, comments, and CI bots. */
const emojis: Readonly<Record<string, string>> = {
  '+1': '👍',
  '-1': '👎',
  '100': '💯',
  alert: '🚨',
  arrow_down: '⬇️',
  arrow_left: '⬅️',
  arrow_right: '➡️',
  arrow_up: '⬆️',
  bangbang: '‼️',
  bar_chart: '📊',
  bell: '🔔',
  black_circle: '⚫',
  blue_circle: '🔵',
  bookmark: '🔖',
  books: '📚',
  boom: '💥',
  bug: '🐛',
  bulb: '💡',
  calendar: '📅',
  chart_with_downwards_trend: '📉',
  chart_with_upwards_trend: '📈',
  check: '✅',
  checkered_flag: '🏁',
  clap: '👏',
  clipboard: '📋',
  clock1: '🕐',
  construction: '🚧',
  cross_mark: '❌',
  exclamation: '❗',
  eyes: '👀',
  file_folder: '📁',
  fire: '🔥',
  gear: '⚙️',
  globe_with_meridians: '🌐',
  green_circle: '🟢',
  green_heart: '💚',
  grey_exclamation: '❕',
  grey_question: '❔',
  hammer: '🔨',
  hammer_and_wrench: '🛠️',
  heart: '❤️',
  heavy_check_mark: '✔️',
  heavy_exclamation_mark: '❗',
  heavy_minus_sign: '➖',
  heavy_multiplication_x: '✖️',
  heavy_plus_sign: '➕',
  hourglass: '⌛',
  hourglass_flowing_sand: '⏳',
  info: 'ℹ️',
  information_source: 'ℹ️',
  joy: '😂',
  key: '🔑',
  label: '🏷️',
  large_blue_circle: '🔵',
  large_blue_diamond: '🔷',
  large_orange_diamond: '🔶',
  link: '🔗',
  lock: '🔒',
  mag: '🔍',
  mag_right: '🔎',
  memo: '📝',
  no_entry: '⛔',
  no_entry_sign: '🚫',
  octagonal_sign: '🛑',
  ok_hand: '👌',
  orange_circle: '🟠',
  package: '📦',
  page_facing_up: '📄',
  pencil: '📝',
  pencil2: '✏️',
  point_right: '👉',
  pray: '🙏',
  purple_circle: '🟣',
  pushpin: '📌',
  question: '❓',
  recycle: '♻️',
  red_circle: '🔴',
  rocket: '🚀',
  rotating_light: '🚨',
  scream: '😱',
  see_no_evil: '🙈',
  shield: '🛡️',
  ship: '🚢',
  slightly_smiling_face: '🙂',
  smile: '😄',
  sob: '😭',
  sparkles: '✨',
  speech_balloon: '💬',
  star: '⭐',
  stop_sign: '🛑',
  sweat_smile: '😅',
  tada: '🎉',
  test_tube: '🧪',
  thinking: '🤔',
  thumbsdown: '👎',
  thumbsup: '👍',
  tools: '🛠️',
  triangular_flag_on_post: '🚩',
  unlock: '🔓',
  warning: '⚠️',
  wastebasket: '🗑️',
  wave: '👋',
  white_check_mark: '✅',
  white_circle: '⚪',
  wrench: '🔧',
  x: '❌',
  yellow_circle: '🟡',
  zap: '⚡',
};

// Matches fenced code blocks (``` or ~~~) or inline code spans (`...`) so we never alter code.
const codeOrPlain = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)|`[^`\n]+`/g;
const htmlComment = /<!--[\s\S]*?-->/g;
const shortcode = /:([a-z0-9_+-]+):/gi;

function cleanPlain(text: string): string {
  return text
    .replace(htmlComment, '')
    .replace(shortcode, (match, name: string) => emojis[name.toLowerCase()] ?? match);
}

/**
 * Strips HTML comments (such as CI bot markers) and turns GitHub/GitLab `:emoji:` shortcodes into
 * Unicode emoji, without touching fenced or inline code.
 */
export function cleanMarkdown(text: string): string {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(codeOrPlain)) {
    const start = match.index;
    result += cleanPlain(text.slice(last, start));
    result += match[0];
    last = start + match[0].length;
  }
  result += cleanPlain(text.slice(last));
  return result.replace(/^\s*\n/, '');
}
