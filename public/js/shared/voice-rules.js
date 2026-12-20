// Brand voice rules for the deck editor, taken from the Yondr Brand Messaging Guide (October 2026).
// Every rule cites the guide section it comes from (`source`). Never add a rule, figure or claim the guide doesn't
// support: when the guide changes, change this file (and the tests in test/voice*.test.js) with it.
//
// Rule shape: { id, severity: 'error' | 'warning' | 'tip', test, message, suggestions, source, customerOnly? }
// - test: a global RegExp, or a function (text) => [{ start, end, match?, message?, suggestions? }]
// - unless(text, start, end): optional; true skips that match (used for negated phrases such as "nothing is confiscated")
// - suggestions: replacement strings for the matched span, or a function (match, text, start) => [string]
// - customerOnly: the rule is about language customers must not see; skipped on internal slides and speaker notes

export const GUIDE = { title: 'Yondr Brand Messaging Guide', updated: 'October 2026' };

// ---------------------------------------------------------------------------------------------------------------
// Helpers

// Keeps the capitalisation of the matched text: "Phone-Free" -> "Phone Free", "Pouch company" -> "Phone free partner".
export function matchCase(match, replacement) {
  if (!replacement) return replacement;
  const letters = match.replace(/[^A-Za-z]/g, '');
  if (letters.length > 1 && letters === letters.toUpperCase()) return replacement.toUpperCase();
  if (/^[A-Z]/.test(match)) {
    const words = match.split(/[\s\-‐‑–]+/);
    const title = words.length > 1 && words.every((w) => /^[A-Z]/.test(w));
    if (title) return replacement.replace(/(^|\s)([a-z])/g, (_, s, c) => s + c.toUpperCase());
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

// True when the phrase at `start` is already negated or contrasted earlier in the same sentence:
// "Nothing is confiscated", "without confiscation", "Unlike venue phone bans", "not a pouch vendor".
const NEGATION =
  /(?:\b(?:not|no|never|nothing|without|unlike|instead of|rather than|more than|beyond)\b|n['’]t\b)/i;
export function negated(text, start) {
  const before = text.slice(Math.max(0, start - 120), start);
  const sentence = before.split(/[.!?;:\n]/).pop();
  return NEGATION.test(sentence);
}

const fixed = (list) => (m) => list.map((s) => matchCase(m, s));

// ---------------------------------------------------------------------------------------------------------------
// Approved figures: the guide's proof points. A number claimed in slide copy must be one of these.
// value: the number (null = said in words only); unit: '%' | 'count' | 'year'; plus: the guide says "more than"/"+".
// text: the approved statement; phrase/bare: replacements for a matched span with/without its noun;
// subject: words that tie a figure to what it measures.

export const APPROVED_FIGURES = [
  {
    id: 'students',
    value: 3_000_000,
    unit: 'count',
    plus: true,
    text: 'more than 3 million students',
    phrase: 'more than 3 million students',
    bare: 'more than 3 million',
    subject: ['student', 'students', 'pupils', 'learners', 'kids'],
    source: 'Company Boilerplate; Proof Points (Education)',
  },
  {
    id: 'schools',
    value: null,
    unit: 'count',
    text: 'thousands of schools',
    phrase: 'thousands of schools',
    bare: 'thousands of',
    subject: ['school', 'schools', 'district', 'districts', 'campus', 'campuses'],
    source: 'Company Boilerplate; Reason to Believe',
  },
  {
    id: 'states',
    value: 50,
    unit: 'count',
    text: 'partnering with schools in all 50 U.S. states',
    phrase: 'all 50 U.S. states',
    bare: 'all 50',
    subject: ['state', 'states'],
    source: 'Proof Points (Education)',
  },
  {
    id: 'student-support',
    value: 81,
    unit: '%',
    plus: true,
    text: 'more than 81% of students surveyed said they supported Yondr pouches',
    phrase: 'more than 81%',
    bare: 'more than 81%',
    subject: ['student', 'students', 'surveyed', 'pupils', 'kids'],
    source: 'Proof Points (Education)',
  },
  {
    id: 'teachers-distraction',
    value: 93,
    unit: '%',
    text: '93% of teachers say Yondr minimizes classroom distraction',
    phrase: '93%',
    bare: '93%',
    subject: ['teacher', 'teachers', 'educators', 'staff'],
    source: 'Proof Points (Education)',
  },
  {
    id: 'teachers-sustainable',
    value: 85,
    unit: '%',
    text: '85% of teachers say Yondr is positive and sustainable',
    phrase: '85%',
    bare: '85%',
    subject: ['teacher', 'teachers', 'educators', 'staff'],
    source: 'Proof Points (Education)',
  },
  {
    id: 'devices',
    value: 20_000_000,
    unit: 'count',
    plus: true,
    text: 'more than 20 million devices secured',
    phrase: 'more than 20 million devices',
    bare: 'more than 20 million',
    subject: ['device', 'devices', 'phone', 'phones', 'secured'],
    source: 'Why Yondr (Beat 3)',
  },
  {
    id: 'events',
    value: 10_000,
    unit: 'count',
    plus: true,
    text: 'across 10,000+ events',
    phrase: '10,000+ events',
    bare: '10,000+',
    subject: ['event', 'events', 'shows', 'concerts', 'gigs'],
    source: 'Why Yondr (Beat 3)',
  },
  {
    id: 'years',
    value: 12,
    unit: 'count',
    plus: true,
    text: '12+ years as the category founder',
    phrase: '12+ years',
    bare: '12+',
    subject: ['year', 'years', 'founder', 'experience'],
    source: 'Positioning Statement; Reason to Believe (Entertainment)',
  },
  {
    id: 'durability',
    value: 63,
    unit: '%',
    text: '63% more durability (the strongest pin on the market)',
    phrase: '63%',
    bare: '63%',
    subject: ['durable', 'durability', 'stronger', 'strength', 'pin'],
    source: 'Messaging Pillars (Operational)',
  },
  {
    id: 'events-growth',
    value: 567,
    unit: '%',
    text: 'phone free events increased 567% globally from 2024 to 2025',
    phrase: '567%',
    bare: '567%',
    subject: ['event', 'events', 'shows', 'concerts'],
    source: 'Proof Points (Entertainment)',
  },
  {
    id: 'attendance-growth',
    value: 121,
    unit: '%',
    text: 'attendance at phone free events increased 121% from 2024 to 2025',
    phrase: '121%',
    bare: '121%',
    subject: ['attendance', 'attendees', 'audience', 'audiences', 'fans'],
    source: 'Proof Points (Entertainment)',
  },
  {
    id: 'time-award',
    value: 2024,
    unit: 'year',
    text: "Named one of TIME's Best Inventions 2024",
    phrase: '2024',
    bare: '2024',
    subject: ['time', 'invention', 'inventions'],
    source: 'Proof Points (Education)',
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Figures: find numeric claims and compare them with APPROVED_FIGURES.

const MULT = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, b: 1e9 };
const QUALIFIER = /(?:\b(?:more than|over|nearly|almost|about|around|approximately|up to|at least|close to)\s+)$/i;
const NUM =
  /(?<![\w$£€¥.,/:#+-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:\s?(%|percent\b)|(\+)?(?:\s?(thousand|million|billion)\b|([kKmMbB])\b)?(\+)?)/g;
const BIG_NOUNS = ['students', 'schools', 'districts', 'events', 'devices', 'phones', 'teachers', 'venues', 'artists',
  'shows', 'concerts', 'fans', 'countries', 'partners', 'customers', 'rollouts', 'campuses', 'organizations'];
const NOT_A_CLAIM_AFTER = /^\s?(?:-?\s?cap\b|st\b|nd\b|rd\b|th\b|(?:minutes?|mins?|hours?|hrs?|seconds?|secs?|days?|weeks?|months?|am\b|pm\b|a\.m\.|p\.m\.|pt\b|px\b))/i;

function words(s) {
  return s.toLowerCase().match(/[a-z]+/g) || [];
}

function sentenceAround(text, start, end) {
  const from = Math.max(text.lastIndexOf('.', start - 1), text.lastIndexOf('\n', start - 1), text.lastIndexOf('!', start - 1),
    text.lastIndexOf('?', start - 1), start - 80);
  let to = text.slice(end).search(/[.!?\n](?:\s|$)/);
  to = to < 0 ? text.length : end + to;
  return text.slice(from + 1, Math.min(to, end + 80));
}

export function findFigureClaims(text) {
  const out = [];
  NUM.lastIndex = 0;
  let m;
  while ((m = NUM.exec(text))) {
    const [all, numText, pct, plusBefore, multWord, multLetter, plusAfter] = m;
    let start = m.index;
    let end = start + all.length;
    if (/^0\d/.test(numText)) continue; // slide numbers such as "01"
    const after = text.slice(end, end + 24);
    if (!pct && NOT_A_CLAIM_AFTER.test(after)) continue;
    if (!pct && /^\s?[–—-]\s?\d/.test(after)) continue; // ranges such as "10–60 minutes"
    if (/\d[–—-]$/.test(text.slice(Math.max(0, start - 2), start))) continue;
    const value = Number(numText.replace(/,/g, '')) * (MULT[(multWord || multLetter || '').toLowerCase()] || 1);
    const plus = Boolean(plusBefore || plusAfter);
    const isYear = !pct && !plus && !multWord && !multLetter && /^(19|20)\d\d$/.test(numText);
    // The noun right after the number ("4 million students"), up to two words later ("50 U.S. states").
    const nounMatch = /^\s+(?:(?:[A-Za-z.]+)\s+){0,2}?([A-Za-z]+)\b/.exec(text.slice(end, end + 40));
    const noun = nounMatch ? nounMatch[1].toLowerCase() : '';
    const context = words(sentenceAround(text, start, end));

    if (isYear) {
      // Only one year is a claim in the guide: TIME's Best Inventions 2024.
      const near = text.slice(Math.max(0, start - 40), start);
      if (/\bTIME(?:['’]s)?\s+Best\s+Inventions?\s+(?:of\s+)?$/i.test(near) && value !== 2024) {
        out.push({ start, end, match: numText, value, unit: 'year', noun: 'time', context: ['time', 'invention'] });
      }
      continue;
    }

    const yearsClaim = noun === 'years' && value >= 2 && /\b(founder|experience|in business|category|industry)\b/i.test(text.slice(end, end + 60));
    const claim =
      Boolean(pct) || Boolean(multWord || multLetter) || plus || value >= 1000 ||
      (['states', 'countries'].includes(noun) && value >= 2) ||
      (BIG_NOUNS.includes(noun) && value >= 100) || yearsClaim;
    if (!claim) continue;

    // Include a qualifier ("more than") and the noun in the span, so a suggestion can replace the whole phrase.
    const q = QUALIFIER.exec(text.slice(Math.max(0, start - 30), start));
    if (q) start -= q[0].length;
    let withNoun = false;
    const direct = /^\s+([A-Za-z]+)\b/.exec(text.slice(end, end + 30));
    if (!pct && direct && direct[1].toLowerCase() === noun && noun) {
      end += direct[0].length;
      withNoun = true;
    }
    out.push({ start, end, match: text.slice(start, end), value, unit: pct ? '%' : 'count', plus, noun, withNoun, context });
  }
  return out;
}

function figureIssues(text) {
  const issues = [];
  for (const c of findFigureClaims(text)) {
    const ctx = new Set(c.context);
    const sameUnit = APPROVED_FIGURES.filter((f) => f.unit === c.unit);
    const related = sameUnit.filter((f) => f.subject.some((w) => ctx.has(w)));
    const exact = sameUnit.filter((f) => f.value === c.value);
    const ok = exact.some((f) => related.includes(f)) || (exact.length && !related.length);
    if (ok) continue;
    const byNoun = related.filter((f) => c.noun && f.subject.includes(c.noun));
    const pick = (byNoun.length ? byNoun : related).slice(0, 2);
    const suggestions = pick.map((f) => (c.unit === 'count' ? (c.withNoun ? f.phrase : f.bare) : f.phrase));
    const tail = pick.length ? ` The guide's figure is “${pick[0].text}”.` : '';
    issues.push({
      start: c.start,
      end: c.end,
      match: c.match,
      message: `Check this figure against an approved source (Brand Messaging Guide proof points).${tail}`,
      suggestions: [...new Set(suggestions)],
    });
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------------------------
// Plain language: buzzwords that the guide's plain-spoken voice never uses, with plainer words.

const PLAIN = [
  [/\bsynerg(?:y|ies|istic)\b/gi, ['working together']],
  [/\bleverag(?:e|es|ed|ing)\b/gi, ['use', 'build on']],
  [/\butili[sz](?:e|es|ed|ing|ation)\b/gi, ['use']],
  [/\bbest[- ]in[- ]class\b/gi, ['proven at scale']],
  [/\bworld[- ]class\b/gi, ['proven']],
  [/\b(?:cutting|bleeding|leading)[- ]edge\b/gi, ['proven', 'durable']],
  [/\bstate[- ]of[- ]the[- ]art\b/gi, ['proven', 'durable']],
  [/\brevolutioni[sz](?:e|es|ed|ing)\b/gi, ['change']],
  [/\brevolutionary\b/gi, ['new', 'different']],
  [/\bgame[- ]?changers?\b/gi, ['a real difference']],
  [/\bgame[- ]?changing\b/gi, ['meaningful']],
  [/\bdisrupt(?:s|ed|ing)? the (?:market|industry|space|category)\b/gi, ['change the category']],
  [/\bdisruptive (?:innovation|technology|solution|product)\b/gi, ['new approach']],
  [/\bparadigm shifts?\b/gi, ['real change']],
  [/\bsolutioning\b/gi, ['planning']],
  [/\bholistic(?:ally)?\b/gi, ['complete']],
  [/\bmove the needle\b/gi, ['make a difference']],
  [/\blow[- ]hanging fruit\b/gi, ['quick wins']],
  [/\bcircle back\b/gi, ['follow up']],
  [/\bdeep[- ]dive\b/gi, ['close look']],
  [/\bvalue[- ]add(?:ed)?\b/gi, ['benefit']],
  [/\bnext[- ]gen(?:eration)?\b/gi, ['newest']],
  [/\brobust\b/gi, ['durable', 'strong']],
  [/\bactionable\b/gi, ['practical']],
  [/\bideat(?:e|es|ed|ing|ion)\b/gi, ['plan']],
];

function plainLanguage(text) {
  const out = [];
  for (const [re, alts] of PLAIN) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) out.push({ start: m.index, end: m.index + m[0].length, match: m[0], suggestions: fixed(alts)(m[0]) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Tone: exclamation marks and capitals.

function exclamations(text) {
  const groups = [...text.matchAll(/!+/g)];
  const out = [];
  groups.forEach((g, i) => {
    if (g[0].length > 1) out.push({ start: g.index, end: g.index + g[0].length, match: g[0], suggestions: ['!', '.'] });
    else if (i > 0) out.push({ start: g.index, end: g.index + 1, match: '!', suggestions: ['.'] });
  });
  return out;
}

export const ACRONYMS = new Set(['IEP', 'IEPS', '504', 'PSM', 'NBER', 'TIME', 'K-12', 'AI', 'US', 'USA', 'U.S.', 'KIS', 'FAQ',
  'FAQS', 'IP', 'PTA', 'PTO', 'ADA', 'HR', 'CEO', 'COO', 'CFO', 'CMO', 'CTO', 'VP', 'ROI', 'RFP', 'RFQ', 'NDA', 'STEM', 'STEAM',
  'COVID', 'FERPA', 'HIPAA', 'ESSER', 'NCAA', 'OSHA', 'ADHD', 'SEL', 'LMS', 'PDF', 'URL', 'QR', 'NYC', 'LA', 'UK', 'EU', 'NASA',
  'NASDAQ', 'UNESCO', 'YONDR']);

function shouting(text) {
  if (!/[a-z]/.test(text)) return []; // an all-capitals heading is a style, not shouting
  const out = [];
  for (const m of text.matchAll(/(?<![\w'’-])[A-Z][A-Z'’]{4,}(?![\w-])/g)) {
    const word = m[0].replace(/['’]S?$/, '');
    if (ACRONYMS.has(word)) continue;
    const lower = m[0].toLowerCase();
    out.push({ start: m.index, end: m.index + m[0].length, match: m[0], suggestions: [lower, lower[0].toUpperCase() + lower.slice(1)] });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The rules

export const RULES = [
  // Lead with the program and the experience, not the product.
  {
    id: 'program-not-pouch',
    severity: 'warning',
    test: /\b(?:phone[- ]?)?pouch (?:company|companies|vendor|vendors|supplier|suppliers|provider|providers|manufacturer|manufacturers|seller|sellers|business|maker|makers)\b/gi,
    unless: (text, start) => negated(text, start),
    message: 'Yondr is the Yondr Program, a phone free partner, not a pouch vendor; framing us as a pouch company invites a price comparison with pouches.',
    suggestions: fixed(['phone free partner', 'full-service solution partner']),
    source: 'Introduction; Category; Appendix: How We Talk (language bank)',
  },
  {
    id: 'program-not-product',
    severity: 'warning',
    test: /\b(?:(?:we|yondr|our company)\s+(?:sells?|ships?|supplies?|provides?)\s+(?:phone\s+|locking\s+|lockable\s+)?pouch(?:es)?|(?:phone\s+)?pouches\s+for\s+sale|buy\s+(?:our\s+|yondr\s+)?pouches)\b/gi,
    unless: (text, start) => negated(text, start),
    message: 'Lead with the program, not the product: “The pouch was never the hard part”, and the Yondr Program (planning, training, ongoing support) is the reason to buy.',
    suggestions: (m) => (/^(?:we|yondr|our)\b/i.test(m)
      ? [matchCase(m, 'we partner with'), matchCase(m, 'we create phone free spaces for')]
      : [matchCase(m, 'the Yondr Program'), matchCase(m, 'phone free spaces that actually work')]),
    source: 'Introduction; Reason to Believe; Appendix: How We Talk (language bank)',
  },
  // Nothing is confiscated.
  {
    id: 'no-confiscation',
    severity: 'warning',
    test: /\bconfiscat(?:e|es|ed|ing|ion|ions)\b/gi,
    unless: (text, start) => negated(text, start),
    message: 'Nothing is confiscated with Yondr: everyone keeps their phone, so describe phones as secured in a pouch, not taken.',
    suggestions: (m) => {
      const w = m.toLowerCase();
      const r = w.endsWith('ed') ? ['secured in a pouch'] : w.endsWith('ing') ? ['securing'] : w.startsWith('confiscation')
        ? ['a phone free policy where everyone keeps their phone'] : ['secure'];
      return r.map((s) => matchCase(m, s));
    },
    source: 'Appendix: How We Talk (language bank); Customer Challenges #1 and #2 (Operational)',
  },
  {
    id: 'no-taking-away',
    severity: 'warning',
    test: /\b(?:tak(?:e|es|ing)|took|taken|collect(?:s|ed|ing)?|hand(?:s|ed|ing)? over|remov(?:e|es|ed|ing))\s+(?:away\s+)?(?:(?:their|your|students['’]?|kids['’]?|fans['’]?|people['’]s|everyone['’]s|all|the)\s+)?(?:cell\s?|mobile\s|smart)?(?:phones?|devices)(?:\s+away)?\b|\b(?:phones?|devices)\s+(?:are|is|get|gets|will be)\s+(?:taken(?:\s+away)?|collected|handed over|removed)\b/gi,
    unless: (text, start) => negated(text, start),
    message: 'Everyone keeps their phone with Yondr: “We’re not taking something away. We’re giving something back.”',
    suggestions: fixed(['keep phones secured in a pouch', 'create phone free spaces']),
    source: 'Appendix: How We Talk (language bank); Customer Challenges #1 and #2 (Operational)',
  },
  // Not a ban, not "no phones".
  {
    id: 'not-a-ban',
    severity: 'warning',
    test: /\b(?:(?:cell\s?|mobile\s|smart)?phone bans?|ban(?:s|ned|ning)?\s+(?:all\s+|the\s+)?(?:cell\s?|mobile\s|smart)?phones|no[- ]phones(?! management)|no[- ]phone (?:policy|policies|zones?|rules?))\b/gi,
    // Saying that a law or district bans phones is context, not Yondr's framing ("Why now": new state legislation).
    unless: (text, start) => negated(text, start) || (/^ban/i.test(text.slice(start)) && /\b(?:law|laws|legislation|legislature|bill|state|states|district|mandate|act)\b/i.test(text.slice(Math.max(0, start - 80), start).split(/[.!?;\n]/).pop())),
    message: 'Yondr isn’t a ban or a “no phones” rule; it gives something back, so describe the phone free policy or space instead.',
    suggestions: (m) => {
      const w = m.toLowerCase();
      if (/^ban/.test(w)) return [matchCase(m, 'create phone free spaces'), matchCase(m, 'go phone free')];
      if (/polic|zone|rule|bans?$/.test(w)) return [matchCase(m, /zone/.test(w) ? 'phone free space' : 'phone free policy')];
      return [matchCase(m, 'phone free')];
    },
    source: 'Positioning Statement; Customer Challenge #3; Appendix: How We Talk (language bank)',
  },
  // The phone isn't the enemy.
  {
    id: 'phone-not-enemy',
    severity: 'warning',
    test: /\b(?:the\s+)?(?:cell\s?|smart)?(phones?|devices?|screens?|technology)\s+(?:is|are|=)\s+(?:the\s+|an?\s+|our\s+)?enem(?:y|ies)\b/gi,
    message: 'The guide is clear that the phone isn’t the enemy: it just doesn’t belong in every room.',
    suggestions: (m) => {
      const plural = /s\s+(?:are|=)/i.test(m) || /\bare\b/i.test(m);
      const noun = /^the\s/i.test(m) ? m.split(/\s+/).slice(0, 2).join(' ') : m.split(/\s+/)[0];
      return [plural ? `${noun} aren’t the enemy; they just don’t belong in every room` : `${noun} isn’t the enemy; it just doesn’t belong in every room`];
    },
    source: 'Brand Foundation (Belief); Appendix: How We Talk (language bank)',
  },
  // Market touchstone: people don't hire Yondr to manage phones.
  {
    id: 'experience-not-phones',
    severity: 'tip',
    test: /\b(?:manag(?:e|es|ed|ing)|control(?:s|led|ling)?|polic(?:e|es|ed|ing))\s+(?:(?:their|your|students['’]?|kids['’]?|fans['’]?|people['’]s|the|cell|mobile|all)\s+)*(?:cell\s?)?(?:phones|devices)\b|\bphone management\b/gi,
    unless: (text, start) => negated(text, start),
    message: 'People don’t hire Yondr to manage phones; lead with the experience it creates, where people can participate, learn, perform and connect fully.',
    suggestions: fixed(['create phone free spaces', 'give people the freedom to be fully present']),
    source: 'Market Touchstone',
  },
  // Term consistency.
  {
    id: 'term-phone-free',
    severity: 'warning',
    test: /\b(?:cell\s?phone|smart\s?phone|phone|device)(?:[-‐‑–]\s?free|free)\b/gi,
    message: 'The guide always writes “phone free” as two words with no hyphen, so the deck reads the same as the rest of Yondr.',
    suggestions: (m) => [matchCase(m, /^device/i.test(m) ? 'device free' : 'phone free')],
    source: 'Company Boilerplate; Appendix: How We Talk (15-second version)',
  },
  {
    id: 'term-yondr-program',
    severity: 'tip',
    test: /\b[Yy]ondr program(s?)\b/g,
    message: 'The guide writes “the Yondr Program” with a capital P.',
    suggestions: (m) => [m.replace(/^y/, 'Y').replace(/program/, 'Program')],
    source: 'Brand Foundation (Reason to Believe); Appendix: How We Talk (language bank)',
  },
  {
    id: 'term-yondr-name',
    severity: 'tip',
    test: (text) => (/[a-z]/.test(text)
      ? [...text.matchAll(/(?<![\w@./-])(?:YONDR|yondr)(?![\w@]|\.\w)/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, match: m[0] }))
      : []),
    message: 'In running text the name is written “Yondr” (the capitals belong to the logo).',
    suggestions: ['Yondr'],
    source: 'Brand Messaging Guide (throughout)',
  },
  // Internal-only language.
  {
    id: 'internal-pillars',
    severity: 'error',
    customerOnly: true,
    test: /\b(?:(?:our|the)\s+)?(?:(?:experiential|protective|operational)\s+pillars?|(?:three|messaging|brand|core)\s+pillars?|our\s+pillars)\b/gi,
    message: 'The pillar names are internal shorthand; say what’s inside the pillar to customers instead of naming it.',
    suggestions: (m) => {
      const w = m.toLowerCase();
      if (w.includes('experiential')) return [matchCase(m, 'a better experience')];
      if (w.includes('protective')) return [matchCase(m, 'protecting what matters')];
      if (w.includes('operational')) return [matchCase(m, 'phone free spaces that actually work')];
      return [];
    },
    source: 'Messaging Pillars (usage note)',
  },
  {
    id: 'internal-positioning',
    severity: 'error',
    customerOnly: true,
    test: /\b(?:who we['’]?re really competing with|positioning failure|price objections?|(?:hold|holds|holding|defend|defends|defending)\s+(?:our|the)\s+price|less expensive path)\b/gi,
    message: 'This is internal framing from the guide (competition, price and positioning notes), not customer-facing language.',
    suggestions: [],
    source: 'What This Means for Price; Who We’re Really Competing With (internal)',
  },
  {
    id: 'internal-premium',
    severity: 'warning',
    customerOnly: true,
    test: /\b(?:the\s+|a\s+)?premium\s+(?:option|choice|price|pricing|product|solution|offering|brand|tier|vendor)\b/gi,
    message: 'Price positioning stays internal; establish what is being bought (a program that makes the policy hold) rather than calling it premium.',
    suggestions: fixed(['a program that actually works']),
    source: 'What This Means for Price (internal)',
  },
  // Claims and statistics.
  {
    id: 'claim-figure',
    severity: 'warning',
    test: figureIssues,
    message: 'Check this figure against an approved source (Brand Messaging Guide proof points).',
    suggestions: [],
    source: 'Proof Points; Company Boilerplate; Why Yondr',
  },
  // Tone.
  {
    id: 'plain-language',
    severity: 'tip',
    test: plainLanguage,
    message: 'Yondr talks plainly, no jargon required: a simpler word lands better with schools, artists and venues.',
    suggestions: [],
    source: 'Positioning Statement (external version: plain-spoken, no jargon required); Introduction',
  },
  {
    id: 'tone-exclamation',
    severity: 'tip',
    test: exclamations,
    message: 'One exclamation mark per text box is plenty; more starts to shout, and Yondr’s voice is plain-spoken.',
    suggestions: [],
    source: 'Positioning Statement (external version: plain-spoken); Appendix: How We Talk',
  },
  {
    id: 'tone-caps',
    severity: 'tip',
    test: shouting,
    message: 'Words typed in capitals read as shouting in a sentence; use the text style for capitals and keep the copy plain-spoken.',
    suggestions: [],
    source: 'Positioning Statement (external version: plain-spoken); Appendix: How We Talk',
  },
];
