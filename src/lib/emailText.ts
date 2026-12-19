/**
 * Turns email bodies into short readable text for the parsers: HTML becomes one line per block,
 * tracking links and footer boilerplate go, so the role/company block near the top stays intact
 * (LinkedIn puts the title and "<Company> · <Location>" on their own lines under the header).
 */

const BLOCK_TAGS = 'p|div|tr|td|th|table|tbody|thead|section|article|header|footer|h[1-6]|li|ul|ol|center|blockquote';

export function htmlToText(html: string): string {
  return tidy(
    html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&middot;|&#183;/gi, '·')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;|&apos;|&rsquo;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))),
  ).replace(/\n{2,}/g, '\n'); // block tags open and close: one line per block
}

/** A line where the footer starts: everything from here on is boilerplate. */
const FOOTER =
  /^(?:unsubscribe\b|you(?:'re| are)? receiv(?:ed|ing) this|this (?:e-?mail|message) was (?:sent|intended)|©\s*\d{4}|copyright\s+(?:©\s*)?\d{4}|learn why we included this|manage (?:your )?(?:e-?mail )?(?:preferences|notifications|settings)|help center\b|privacy policy\b)/i;

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Drops tracking URLs and the footer; keeps the readable lines in order. */
export function cleanEmailText(text: string): string {
  const lines = tidy(text)
    .replace(/<https?:\/\/[^>\s]*>/g, '')
    .replace(/\bhttps?:\/\/\S+/g, '')
    .split('\n');
  const footer = lines.findIndex((line, i) => i > 0 && FOOTER.test(line.trim()));
  return tidy((footer > 0 ? lines.slice(0, footer) : lines).join('\n'));
}
