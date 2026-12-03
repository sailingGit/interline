// Sites whose interface is mostly names, counters and buttons get a rule that
// limits translation to what people actually wrote there.
const SITE_RULES = [
  {
    hosts: ['x.com', 'twitter.com'],
    // X marks user-written text with a lang attribute: posts, replies, quotes,
    // bios. Names, handles, counters and the app's own labels have none.
    // Long-form Articles carry no lang. Signed in, their title and body have test
    // ids; signed out, X serves a different page that marks them as article parts.
    include:
      '[data-testid="tweetText"], [data-testid="UserDescription"], div[lang], ' +
      '[data-testid="twitter-article-title"], [data-testid="twitterArticleRichTextView"], ' +
      '[data-article-part="title"], [data-article-part="body"]',
    block: true,
  },
];

export function ruleFor(hostname) {
  return SITE_RULES.find((rule) => rule.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))) ?? null;
}
