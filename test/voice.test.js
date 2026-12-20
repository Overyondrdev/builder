import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkText, checkDeck, applySuggestion, RULES, APPROVED_FIGURES, GUIDE } from '../public/js/shared/voice.js';

const rulesHit = (text, opts) => checkText(text, opts).map((i) => i.rule);
const only = (text, rule, opts) => checkText(text, opts).filter((i) => i.rule === rule);

// Each rule: [positive examples (must flag), negative examples (must not flag)]
const CASES = {
  'program-not-pouch': [['Yondr is a pouch company.', 'The leading phone pouch vendor'], ['The Yondr Program, not a pouch vendor', 'Yondr is not just a pouch company.']],
  'program-not-product': [['We sell phone pouches to schools.', 'Phone pouches for sale'], ['Anyone can sell you a pouch.', 'The pouch was never the hard part.']],
  'no-confiscation': [['Phones are confiscated at the door.', 'We confiscate devices.'], ['Nothing is confiscated. Everyone keeps their phone.', 'without pat-downs, confiscation, or friction at the door']],
  'no-taking-away': [['We take away students’ phones.', 'Phones are collected at the gate.'], ['We’re not taking something away. We’re giving something back.', 'every phone stays with its owner, nothing handed over or confiscated']],
  'not-a-ban': [['Our phone ban works.', 'No phones, no problem', 'Schools that ban phones see results.'], ['Unlike venue phone bans or honor-system policies', 'New state law bans phones in class.', 'No phone management at all']],
  'phone-not-enemy': [['The phone is the enemy.', 'Phones are the enemy of learning.'], ['The phone isn’t the enemy. It just doesn’t belong in every room.', 'The phone is not the enemy.']],
  'experience-not-phones': [['We manage students’ phones all day.', 'Simple phone management'], ['People don’t hire Yondr to manage phones.', 'free from the risks unmanaged phones introduce']],
  'term-phone-free': [['Phone-free schools', 'A cellphone-free space', 'device-free classrooms'], ['Yondr creates phone free spaces that actually work.', 'device free spaces']],
  'term-yondr-program': [['Join the Yondr program today.'], ['The Yondr Program is tailored by vertical.']],
  'term-yondr-name': [['Why YONDR works', 'Talk to yondr'], ['WHY YONDR', 'Visit overyondr.com or yondr.com', 'Yondr helps']],
  'internal-pillars': [['Our experiential pillar covers presence.', 'Our three pillars'], ['Presence, immersion and privacy from the crowd.']],
  'internal-positioning': [['Who We’re Really Competing With', 'Handling the price objection'], ['What you’re buying is a program that actually works.']],
  'internal-premium': [['Yondr is the premium option.'], ['Premium seating stays phone free.']],
  'claim-figure': [['Trusted by 4 million students', '95% of teachers agree', 'Named one of TIME’s Best Inventions 2023', 'Partnering with schools in 40 states'], ['Trusted by more than 3 million students', '93% of teachers say Yondr minimizes classroom distraction']],
  'plain-language': [['We leverage best-in-class synergy.', 'A game-changer for venues'], ['The pouch was never the hard part.', 'A turnkey, white-glove experience']],
  'tone-exclamation': [['Wow!! So good!', 'Great! Really great!'], ['Enjoy the freedom!']],
  'tone-caps': [['This is REALLY important'], ['BE HERE NOW', 'Built for 504/IEP needs, backed by NBER research', 'KIS/ticket support']],
};

test('guide metadata', () => {
  assert.equal(GUIDE.title, 'Yondr Brand Messaging Guide');
  assert.equal(GUIDE.updated, 'October 2026');
});

test('every rule has a source, a message and test cases', () => {
  for (const r of RULES) {
    assert.ok(r.source && typeof r.source === 'string', r.id);
    assert.ok(r.message && typeof r.message === 'string', r.id);
    assert.ok(['error', 'warning', 'tip'].includes(r.severity), r.id);
    assert.ok(CASES[r.id], `test cases for ${r.id}`);
  }
  for (const f of APPROVED_FIGURES) assert.ok(f.text && f.source && Array.isArray(f.subject), f.id);
});

for (const [rule, [yes, no]] of Object.entries(CASES)) {
  test(`rule ${rule}`, () => {
    for (const t of yes) assert.ok(rulesHit(t).includes(rule), `should flag: ${t}`);
    for (const t of no) assert.ok(!rulesHit(t).includes(rule), `should not flag: ${t} (${JSON.stringify(only(t, rule))})`);
  });
}

test('offsets point at the matched words', () => {
  const text = 'At Lincoln High, our phone-free program means phones are confiscated each morning.';
  for (const i of checkText(text)) assert.equal(text.slice(i.start, i.end), i.match);
  const pf = only(text, 'term-phone-free')[0];
  assert.equal(pf.start, text.indexOf('phone-free'));
  assert.equal(pf.end, text.indexOf('phone-free') + 'phone-free'.length);
  assert.deepEqual(pf.suggestions, ['phone free']);
  assert.equal(only(text, 'no-confiscation')[0].match, 'confiscated');
  const issue = checkText(text)[0];
  assert.ok(issue.id && issue.rule && issue.severity && issue.message && issue.source && Array.isArray(issue.suggestions));
});

test('figures: approved figure suggested for the same subject; non-claims ignored', () => {
  const [s] = only('Trusted by 4 million students', 'claim-figure');
  assert.equal(s.match, '4 million students');
  assert.deepEqual(s.suggestions, ['more than 3 million students']);
  assert.equal(applySuggestion('Trusted by 4 million students', s, s.suggestions[0]), 'Trusted by more than 3 million students');
  assert.deepEqual(only('Over 90% of students support it', 'claim-figure')[0].suggestions, ['more than 81%']);
  assert.deepEqual(only('Partnering with 5,000 schools', 'claim-figure')[0].suggestions, ['thousands of schools']);
  assert.deepEqual(only('15 years as the category founder', 'claim-figure')[0].suggestions, ['12+ years']);
  for (const t of ['Investment: $2,250 per school', 'Unlock takes 10–60 minutes', '01', 'Call 555-1234 at 3:30pm',
    'from a 200-cap club to an arena', 'K-12 and 504/IEP accommodations', 'Launch in August 2026', '3 schools in your district',
    'a 1 year warranty with extended option']) {
    assert.deepEqual(only(t, 'claim-figure'), [], t);
  }
});

test('internal text skips customer-only rules', () => {
  const t = 'Lead with the experiential pillar, then handle the price objection.';
  assert.ok(rulesHit(t).includes('internal-pillars'));
  assert.ok(!rulesHit(t, { internal: true }).includes('internal-pillars'));
  assert.ok(!rulesHit(t, { internal: true }).includes('internal-positioning'));
  assert.ok(rulesHit('Our phone-free policy', { internal: true }).includes('term-phone-free'));
});

test('on-brand lines from the guide pass clean (no errors or warnings)', () => {
  const lines = [
    // Appendix: How We Talk — 15-second version and language bank
    '“Yondr creates phone free spaces that actually work. When the phone’s away, people are actually free to be there, and everyone in the room feels it. We’ve done it for thousands of schools and the biggest names in entertainment, and we don’t just ship a pouch, we run it with you.”',
    '“Nothing is confiscated. Everyone keeps their phone.” “We’re not taking something away. We’re giving something back.” “The phone isn’t the enemy. It just doesn’t belong in every room.” “The Yondr Program, not a pouch vendor”',
    '“Year one can be a hard year. Year two is when it pays off. We’re the ones who get you to year two.” “Anyone can sell you a pouch.” “The pouch was never the hard part.” “We help you write policies your teachers will actually enforce.”',
    // Company boilerplate
    'Yondr is the experience-enabling partner that helps organizations create phone free spaces where people, not devices, set the terms of participation. Our program pairs durable, tamper-resistant equipment with implementation planning and ongoing partner support, so schools, artists, venues, and organizations can restore attention, protect privacy, and give people freedom to be fully present. Yondr has partnered with thousands of schools and supported more than 3 million students worldwide and is trusted by some of the biggest names in the entertainment industry.',
    // Why Yondr, Beat 3
    'Yondr has secured more than 20 million devices across 10,000+ events, and more than 3 million students start the day in a Yondr school.',
    // Short responses (external)
    'Yondr is the phone free program that gives students back a classroom where they can just be kids, present, engaged, and free from the risks unmanaged phones introduce to students, staff, and the school, without confiscation or disruption to the school day. Unlike ad hoc bans, lockers, or basic pouch vendors, Yondr delivers a system schools can actually run every day, backed by a program built specifically for the realities of a school building.',
    'Yondr is the phone free program that protects and enhances fans’ live experience, and the people creating it, from being recorded, leaked, or interrupted, without pat-downs, confiscation, or friction at the door. Unlike venue phone bans or honor-system policies, Yondr delivers a trusted system that actually holds, show after show.',
    // Proof points
    'More than 81% of students surveyed said they supported Yondr pouches\n93% of teachers say Yondr minimizes classroom distraction\n85% of teachers say Yondr is positive and sustainable\nTrusted by more than 3 million students\nPartnering with schools in all 50 U.S. states\nNamed one of TIME’s Best Inventions 2024',
    'phone free events increased 567% globally from 2024 to 2025, while attendance increased 121% and the number of countries represented expanded',
  ];
  for (const l of lines) {
    const bad = checkText(l).filter((i) => i.severity !== 'tip');
    assert.deepEqual(bad, [], l.slice(0, 60));
  }
});

test('applySuggestion replaces the span, and finds the match if the text moved', () => {
  const text = 'Our phone-free program';
  const [i] = only(text, 'term-phone-free');
  assert.equal(applySuggestion(text, i, i.suggestions[0]), 'Our phone free program');
  assert.equal(applySuggestion('Now: ' + text, i, 'phone free'), 'Now: Our phone free program');
  assert.equal(applySuggestion('Nothing to fix', i, 'phone free'), 'Nothing to fix');
});

const run = (t, extra = {}) => ({ t, font: 'Inter Tight', size: 18, color: '#1C300B', ...extra });
const box = (id, paras, extra = {}) => ({
  id, type: 'text', x: 40, y: 40, w: 600, h: 100, rot: 0, alpha: 1, design: false,
  text: { anchor: 't', inset: [0, 0, 0, 0], wrap: true, fit: 'none', paras: paras.map((runs) => ({ align: 'l', level: 0, bullet: null, runs })) },
  ...extra,
});

function fixtureDeck() {
  return {
    v: 1,
    size: { w: 720, h: 405 },
    fonts: ['Inter Tight'],
    palette: ['#1C300B', '#D7F65B'],
    fields: [{ key: 'school_name', label: 'School name', type: 'text', sample: '[School Name]' }],
    values: {},
    media: {},
    slides: [
      {
        id: 's_title', source: 's_title', name: 'Title', internal: false,
        notes: 'Mention our experiential pillar here. Phones are confiscated? No.',
        bg: { color: '#1C300B', image: null },
        elements: [
          box('e_title', [[run('A phone-free day at '), run('[INSERT XX: School] 4 million', { field: 'school_name' })]]),
          box('e_body', [[run('Yondr creates phone free spaces that actually work.')], [run('Trusted by '), run('4 million students', { bold: true })]]),
        ],
      },
      {
        id: 's_table', source: 's_table', name: 'Table', internal: false, notes: '',
        bg: { color: '#FFFFFF', image: null },
        elements: [{
          id: 'e_tbl', type: 'table', x: 40, y: 40, w: 600, h: 200, rot: 0, alpha: 1, design: false, cols: [300, 300],
          rows: [
            { h: 40, cells: [{ text: { paras: [{ runs: [run('Before')] }] } }, { text: { paras: [{ runs: [run('After')] }] } }] },
            { h: 40, cells: [{ hidden: true }, { text: { paras: [{ runs: [run('Our operational pillar')] }] } }] },
          ],
        }],
      },
      {
        id: 's_guide', source: 's_guide', name: 'Rep guide', internal: true, notes: '',
        bg: { color: '#FFFFFF', image: null },
        elements: [box('e_guide', [[run('Use the experiential pillar first.')]])],
      },
    ],
  };
}

test('checkDeck returns slide, element and run paths, skips field runs, checks notes as internal', () => {
  const res = checkDeck(fixtureDeck());
  const by = (rule) => res.issues.filter((i) => i.rule === rule);

  const pf = by('term-phone-free');
  assert.equal(pf.length, 1);
  assert.equal(pf[0].slideId, 's_title');
  assert.equal(pf[0].elementId, 'e_title');
  assert.deepEqual(pf[0].path, { para: 0, run: 0 });
  assert.equal('A phone-free day at '.slice(pf[0].start, pf[0].end), 'phone-free');

  const fig = by('claim-figure');
  assert.equal(fig.length, 1, 'the field run "4 million" is skipped');
  assert.equal(fig[0].elementId, 'e_body');
  assert.deepEqual(fig[0].path, { para: 1, run: 1 });
  assert.equal(fig[0].start, 0);
  assert.equal(fig[0].end, '4 million students'.length);
  assert.ok(!res.issues.some((i) => i.rule === 'tone-caps'), 'placeholder text in a field run is not checked');

  const pillars = by('internal-pillars');
  assert.equal(pillars.length, 1, 'notes and the internal slide skip internal-language rules');
  assert.equal(pillars[0].slideId, 's_table');
  assert.equal(pillars[0].elementId, 'e_tbl');
  assert.deepEqual(pillars[0].path, { row: 1, col: 1, para: 0, run: 0 });

  const notes = res.issues.filter((i) => i.path === 'notes');
  assert.ok(notes.some((i) => i.rule === 'no-confiscation'));
  assert.equal(notes[0].slideId, 's_title');
  assert.equal(notes[0].elementId, null);

  assert.deepEqual(res.counts, {
    error: res.issues.filter((i) => i.severity === 'error').length,
    warning: res.issues.filter((i) => i.severity === 'warning').length,
    tip: res.issues.filter((i) => i.severity === 'tip').length,
  });
  assert.ok(res.score < 100 && res.score >= 0);
});

test('checkDeck: a clean deck scores 100 and the score never goes below 0', () => {
  const clean = { slides: [{ id: 's1', elements: [box('e1', [[run('Freedom to be fully present.')]])], notes: '' }] };
  assert.deepEqual(checkDeck(clean), { score: 100, counts: { error: 0, warning: 0, tip: 0 }, issues: [] });
  const bad = { slides: [{ id: 's1', elements: Array.from({ length: 20 }, (_, i) => box(`e${i}`, [[run('Our experiential pillar is phone-free')]])) }] };
  assert.equal(checkDeck(bad).score, 0);
  assert.deepEqual(checkDeck(null).issues, []);
});
