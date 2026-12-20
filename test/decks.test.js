// Templates, decks, design locks, sharing, copies, the export/present gate, profiles, outcomes and insights.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../src/index.js';
import { ADMIN, NEWBIE, OWNER, STAFF, call, makeEnv } from './helpers.js';

const run = (t, extra = {}) => ({ t, font: 'Inter Tight', size: 18, bold: false, italic: false, color: '#1C300B', ...extra });
const para = (runs) => ({ align: 'l', level: 0, bullet: null, marL: 0, indent: 0, lineHeight: 1, spaceBefore: 0, spaceAfter: 0, runs });
const text = (paras) => ({ anchor: 't', inset: [4, 4, 4, 4], wrap: true, fit: 'none', paras });
function fixtureDeck() {
  return {
    v: 1, size: { w: 720, h: 405 }, fonts: ['Inter Tight'], palette: ['#1C300B', '#DAFF6B', '#FFFFFF'],
    fields: [{ key: 'school', label: 'School', type: 'text', sample: '[School]' }, { key: 'photo_kids', label: 'Photo: kids', type: 'image', sample: 'INSERT XX photo: kids' }, { key: 'state', label: 'State', type: 'text', sample: '[State]' }],
    media: { mtplbg: { w: 1920, h: 1080, mime: 'image/jpeg' } },
    slides: [
      { id: 's1', source: 's1', name: 'Title', internal: false, skip: false, notes: 'Say hello', bg: { color: '#1C300B', image: null }, elements: [
        { id: 'bg1', type: 'shape', shape: 'rect', x: 0, y: 300, w: 720, h: 105, rot: 0, alpha: 1, design: true, fill: { color: '#DAFF6B', alpha: 1 }, stroke: null },
        { id: 'title', type: 'text', x: 36, y: 40, w: 600, h: 80, rot: 0, alpha: 1, design: true, text: text([para([run('A program for '), run('[School]', { field: 'school' })])]) },
        { id: 'body', type: 'text', x: 36, y: 150, w: 400, h: 60, rot: 0, alpha: 1, design: false, text: text([para([run('Body copy')])]) },
        { id: 'slot', type: 'image', x: 460, y: 140, w: 200, h: 120, rot: 0, alpha: 1, design: false, media: null, crop: { l: 0, t: 0, r: 0, b: 0 }, radius: 0, field: 'photo_kids' },
      ] },
      { id: 's2', source: 's2', name: 'Rep guide', internal: true, skip: false, notes: '', bg: { color: '#FFFFFF' }, elements: [] },
      { id: 's3', source: 's3', name: 'Optional', internal: false, skip: true, notes: '', bg: { color: '#FFFFFF' }, elements: [
        { id: 't3', type: 'text', x: 36, y: 40, w: 600, h: 80, rot: 0, alpha: 1, design: false, text: text([para([run('Schools in '), run('[State]', { field: 'state' })])]) },
      ] },
    ],
  };
}

async function setup() {
  const env = await makeEnv();
  const t = await call(env, worker, '/api/templates', { method: 'POST', as: ADMIN, body: { name: 'Education pitch', deck: fixtureDeck() } });
  return { env, tid: t.data?.id, t };
}
async function promote(env) { // ADMIN is an admin in D1
  env.DB.raw.exec(`INSERT INTO roles (email, role, updated_by, updated_at) VALUES ('${ADMIN}', 'admin', 'test', '2026-12-20') ON CONFLICT(email) DO UPDATE SET role = 'admin'`);
}

test('templates: only template managers upload; members see published ones only', async () => {
  const env = await makeEnv();
  await call(env, worker, '/api/me'); // schema
  assert.equal((await call(env, worker, '/api/templates', { method: 'POST', as: STAFF, body: { name: 'x', deck: fixtureDeck() } })).status, 403);
  const up = await call(env, worker, '/api/templates', { method: 'POST', as: OWNER, body: { name: 'Education pitch', deck: fixtureDeck() } });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const id = up.data.id;
  assert.equal((await call(env, worker, '/api/templates', { as: STAFF })).data.templates.length, 0, 'drafts are hidden from members');
  assert.equal((await call(env, worker, `/api/templates/${id}`, { as: STAFF })).status, 404);
  await call(env, worker, `/api/templates/${id}/status`, { method: 'POST', as: OWNER, body: { status: 'published' } });
  const list = (await call(env, worker, '/api/templates', { as: STAFF })).data.templates;
  assert.equal(list.length, 1);
  assert.equal(list[0].field_count, 3);
  // Merge "state" into "school" and rename a field: a new version
  const u = await call(env, worker, `/api/templates/${id}`, { method: 'PUT', as: OWNER, body: { merge: { state: 'school' } } });
  assert.equal(u.data.version, 2);
  const tpl = (await call(env, worker, `/api/templates/${id}`, { as: STAFF })).data.deck;
  assert.deepEqual(tpl.fields.map((f) => f.key).sort(), ['photo_kids', 'school']);
});

async function published() {
  const env = await makeEnv();
  await call(env, worker, '/api/me');
  const id = (await call(env, worker, '/api/templates', { method: 'POST', as: OWNER, body: { name: 'Education pitch', deck: fixtureDeck() } })).data.id;
  await call(env, worker, `/api/templates/${id}/status`, { method: 'POST', as: OWNER, body: { status: 'published' } });
  return { env, tid: id };
}

test('decks: create from a template with values, open, save; design elements stay locked', async () => {
  const { env, tid } = await published();
  const c = await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid, values: { school: 'Lincoln High' } } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const id = c.data.id;
  const d = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data;
  assert.equal(d.role, 'owner');
  assert.equal(d.values.school, 'Lincoln High');
  assert.match(d.meta.title, /Lincoln High/);
  const s1 = structuredClone(d.deck.slides[0]);
  // Try to move the design title and restyle the design band; move the body box and edit the title's text.
  s1.elements.find((e) => e.id === 'title').x = 300;
  s1.elements.find((e) => e.id === 'title').text.paras[0].runs[0].t = 'A phone free program for ';
  s1.elements.find((e) => e.id === 'bg1').fill.color = '#FF0000';
  s1.elements.find((e) => e.id === 'body').x = 100;
  const saved = await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { base: d.meta.version, slides: { s1 }, events: [{ kind: 'text.edit', slide: 's1', element: 'title' }] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.conflicts, []);
  const after = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0];
  const title = after.elements.find((e) => e.id === 'title');
  assert.equal(title.x, 36, 'design elements keep their place');
  assert.equal(title.text.paras[0].runs[0].t, 'A phone free program for ', 'their text can change');
  assert.equal(title.text.paras[0].runs[1].field, 'school', 'fields survive');
  assert.equal(after.elements.find((e) => e.id === 'bg1').fill.color, '#DAFF6B', 'design styling is restored');
  assert.equal(after.elements.find((e) => e.id === 'body').x, 36, 'template text keeps its place too (only its words change)');
  // People can add pictures, but not a free text box over the design
  const s1c = structuredClone(after);
  s1c.elements.push({ id: 'enew1', type: 'text', x: 10, y: 10, w: 200, h: 40, rot: 0, alpha: 1, design: false, text: structuredClone(title.text) });
  s1c.elements.push({ id: 'enew2', type: 'image', x: 400, y: 200, w: 100, h: 80, rot: 0, alpha: 1, design: false, media: 'mx', crop: { l: 0, t: 0, r: 0, b: 0 }, radius: 0 });
  await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { s1: s1c } } });
  const after2 = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0];
  assert.ok(!after2.elements.some((e) => e.id === 'enew1'), 'a new free text box is refused');
  const pic = after2.elements.find((e) => e.id === 'enew2');
  assert.ok(pic, 'a new picture is kept');
  // ...and what people add can move
  const s1d = structuredClone(after2); s1d.elements.find((e) => e.id === 'enew2').x = 450;
  await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { s1: s1d } } });
  assert.equal((await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0].elements.find((e) => e.id === 'enew2').x, 450, 'added content moves');
  // Deleting a design element puts it back
  const s1b = structuredClone((await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0]); s1b.elements = s1b.elements.filter((e) => e.id !== 'bg1');
  await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { s1: s1b } } });
  assert.ok((await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0].elements.some((e) => e.id === 'bg1'));
});

test('decks: blank slides are the person\'s own; non-template slides can\'t borrow the template\'s artwork', async () => {
  const { env, tid } = await published();
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid } })).data.id;
  const d = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data;
  const t = structuredClone(d.deck.slides[0].elements.find((e) => e.id === 'title'));
  const blank = { id: 'sblank', name: 'Blank (off-black)', blank: 'dark', added: true, bg: { color: '#202020', image: { media: 'mtplbg' } }, elements: [{ ...t, id: 'eb1', x: 48, y: 40 }, { ...t, id: 'eb2', x: 48, y: 200 }] };
  const copy = { id: 'scopy', name: 'Sneaky', added: true, bg: { color: '#FFFFFF', image: { media: 'mtplbg', crop: { l: 0, t: 0, r: 0, b: 0 } } }, elements: [] };
  const r = await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { sblank: blank, scopy: copy }, order: [...d.deck.slides.map((s) => s.id), 'sblank', 'scopy'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const after = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides;
  const b = after.find((s) => s.id === 'sblank');
  assert.equal(b.blank, 'dark');
  assert.deepEqual(b.bg, { color: '#202020' }, 'a blank slide is a plain colour');
  assert.equal(b.elements.length, 2, 'its text boxes are kept');
  assert.ok(!after.find((s) => s.id === 'scopy').bg.image, 'the template\'s artwork is not used on a slide outside the template');
});

test('decks: a slide someone else changed comes back as a conflict, nothing of it written', async () => {
  const { env, tid } = await published();
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid } })).data.id;
  await call(env, worker, `/api/decks/${id}/shares`, { method: 'PUT', as: STAFF, body: { email: NEWBIE, role: 'edit' } });
  const a = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0];
  const b = structuredClone(a);
  a.elements.find((e) => e.id === 'body').text.paras[0].runs[0].t = 'Mine';
  b.elements.find((e) => e.id === 'body').text.paras[0].runs[0].t = 'Theirs';
  assert.deepEqual((await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: NEWBIE, body: { slides: { s1: b } } })).data.conflicts, []);
  const r = await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { s1: a } } });
  assert.equal(r.data.conflicts.length, 1);
  assert.equal((await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.deck.slides[0].elements.find((e) => e.id === 'body').text.paras[0].runs[0].t, 'Theirs');
  // State since an old version returns the slides
  const st = (await call(env, worker, `/api/decks/${id}/state?since=1`, { as: STAFF })).data;
  assert.ok(st.slides && st.version > 1);
});

test('sharing: view vs edit, nobody else; viewers make their own copy', async () => {
  const { env, tid } = await published();
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid } })).data.id;
  assert.equal((await call(env, worker, `/api/decks/${id}`, { as: NEWBIE })).status, 404, 'not shared: 404');
  assert.equal((await call(env, worker, `/api/decks/${id}/shares`, { method: 'PUT', as: STAFF, body: { email: 'someone@gmail.com', role: 'view' } })).status, 400, 'Yondr colleagues only');
  await call(env, worker, `/api/decks/${id}/shares`, { method: 'PUT', as: STAFF, body: { email: NEWBIE, role: 'view' } });
  const v = await call(env, worker, `/api/decks/${id}`, { as: NEWBIE });
  assert.equal(v.data.role, 'view');
  assert.equal((await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: NEWBIE, body: { title: 'x' } })).status, 403);
  assert.equal((await call(env, worker, `/api/decks/${id}/shares`, { method: 'PUT', as: NEWBIE, body: { email: OWNER, role: 'edit' } })).status, 403, 'only the owner shares');
  const shared = (await call(env, worker, '/api/decks', { as: NEWBIE })).data.shared;
  assert.equal(shared.length, 1);
  const copy = await call(env, worker, `/api/decks/${id}/copy`, { method: 'POST', as: NEWBIE, body: {} });
  const mine = (await call(env, worker, `/api/decks/${copy.data.id}`, { as: NEWBIE })).data;
  assert.equal(mine.role, 'owner');
  assert.equal(mine.meta.copied_from, id);
  // Remove the share
  await call(env, worker, `/api/decks/${id}/shares`, { method: 'PUT', as: STAFF, body: { email: NEWBIE, role: null } });
  assert.equal((await call(env, worker, `/api/decks/${id}`, { as: NEWBIE })).status, 404);
  // Trash: owner only, restorable, others lose it
  assert.equal((await call(env, worker, `/api/decks/${id}/trash`, { method: 'POST', as: NEWBIE, body: {} })).status, 404);
  assert.equal((await call(env, worker, `/api/decks/${id}/trash`, { method: 'POST', as: STAFF, body: {} })).status, 200);
  assert.ok((await call(env, worker, '/api/decks', { as: STAFF })).data.mine[0].trashed_at);
});

test('export and present need every field on a shown slide; internal and skipped slides don’t count', async () => {
  const { env, tid } = await published();
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid } })).data.id;
  const r = await call(env, worker, `/api/decks/${id}/export`, { method: 'POST', as: STAFF, body: { format: 'pptx' } });
  assert.equal(r.status, 422);
  assert.deepEqual(r.data.missing.map((m) => m.key).sort(), ['photo_kids', 'school'], 'the skipped slide’s [State] is not required');
  for (const m of r.data.missing) assert.ok(m.slides.length >= 1 && m.slides.every((sl) => sl.id && sl.n >= 1), 'each missing detail says which shown slides need it');
  await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { values: { school: 'Lincoln High', photo_kids: { media: 'mabc', w: 10, h: 10 } } } });
  const ok = await call(env, worker, `/api/decks/${id}/export`, { method: 'POST', as: STAFF, body: { format: 'pptx' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.slides, 1, 'one slide shown');
  // Including the optional slide makes [State] required
  const d = (await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data;
  const s3 = { ...d.deck.slides[2], skip: false };
  await call(env, worker, `/api/decks/${id}`, { method: 'PATCH', as: STAFF, body: { slides: { s3 } } });
  assert.equal((await call(env, worker, `/api/decks/${id}/present`, { method: 'POST', as: STAFF, body: {} })).status, 422);
});

test('profiles are per person; a new deck fills from one', async () => {
  const { env, tid } = await published();
  const p = await call(env, worker, '/api/profiles', { method: 'POST', as: STAFF, body: { name: 'Lincoln USD', values: { school: 'Lincoln High', state: 'Ohio' } } });
  assert.equal((await call(env, worker, '/api/profiles', { as: NEWBIE })).data.profiles.length, 0);
  assert.equal((await call(env, worker, `/api/profiles/${p.data.id}`, { method: 'PUT', as: NEWBIE, body: { name: 'x' } })).status, 404);
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid, profile_id: p.data.id } })).data.id;
  assert.equal((await call(env, worker, `/api/decks/${id}`, { as: STAFF })).data.values.state, 'Ohio');
  await call(env, worker, `/api/profiles/${p.data.id}/trash`, { method: 'POST', as: STAFF, body: {} });
  assert.equal((await call(env, worker, '/api/profiles', { as: STAFF })).data.profiles.length, 0);
});

test('outcomes and insights: admins only; slides in winning decks', async () => {
  const { env, tid } = await published();
  const id = (await call(env, worker, '/api/decks', { method: 'POST', as: STAFF, body: { template_id: tid, values: { school: 'X', photo_kids: { media: 'm1', w: 1, h: 1 } } } })).data.id;
  await call(env, worker, `/api/decks/${id}/export`, { method: 'POST', as: STAFF, body: { format: 'pdf' } });
  await call(env, worker, `/api/decks/${id}/outcome`, { method: 'PUT', as: STAFF, body: { stage: 'won', amount: '12000', crm_id: 'OPP-1' } });
  await call(env, worker, `/api/decks/${id}/events`, { method: 'POST', as: STAFF, body: { events: [{ kind: 'present.slide', slide: 's1', detail: { ms: 30000 } }, { kind: 'bogus' }] } });
  assert.equal((await call(env, worker, '/api/insights', { as: STAFF })).status, 403);
  const i = (await call(env, worker, '/api/insights', { as: OWNER })).data;
  assert.equal(i.totals.won, 1);
  const s1 = i.slides.find((s) => s.source === 's1');
  assert.equal(s1.win_rate, 100);
  assert.equal(s1.avg_present_s, 30);
  assert.ok(!i.slides.some((s) => s.source === 's2'), 'rep-only slides aren’t listed');
  const csv = await call(env, worker, '/api/insights.csv', { as: OWNER });
  assert.match(csv.text, /OPP-1/);
});

test('media: upload rules, served only signed in', async () => {
  const env = await makeEnv();
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1]);
  const up = await call(env, worker, '/api/media?w=1&h=1', { method: 'POST', raw: png, headers: { 'content-type': 'image/png' } });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await call(env, worker, '/api/media', { method: 'POST', raw: new Uint8Array([1, 2]), headers: { 'content-type': 'text/html' } })).status, 400);
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await call(env, worker, '/api/media', { method: 'POST', raw: svg, headers: { 'content-type': 'image/svg+xml' } })).status, 400);
  assert.equal((await call(env, worker, `/api/media/${up.data.id}`)).status, 200);
  assert.equal((await call(env, worker, `/api/media/${up.data.id}`, { as: null })).status, 401);
});

test('voice rewrites: cached and capped', async () => {
  let calls = 0;
  const env = await makeEnv({ AI_DAILY_CAP: '1', AI: { run: async () => { calls++; return { response: '{"rewrites":["Yondr creates phone free spaces that actually work."]}' }; } } });
  const a = await call(env, worker, '/api/voice/suggest', { method: 'POST', body: { text: 'We sell phone-free pouches.', issues: [] } });
  assert.equal(a.status, 200);
  const again = await call(env, worker, '/api/voice/suggest', { method: 'POST', body: { text: 'We sell phone-free pouches.', issues: [] } });
  assert.deepEqual(again.data, a.data, 'cached');
  const capped = await call(env, worker, '/api/voice/suggest', { method: 'POST', body: { text: 'Something else entirely.', issues: [] } });
  assert.ok(capped.data.error, 'cap reached');
  assert.ok(calls <= 1);
});
void setup; void promote;

test('a template uploaded as a PDF waits for conversion; only template managers upload', async () => {
  const env = await makeEnv();
  await call(env, worker, '/api/me');
  const pdf = new TextEncoder().encode('%PDF-1.7\n%test\n');
  assert.equal((await call(env, worker, '/api/templates/source?name=Deck', { method: 'POST', as: STAFF, raw: pdf, headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) } })).status, 403);
  assert.equal((await call(env, worker, '/api/templates/source?name=Deck', { method: 'POST', as: OWNER, raw: pdf, headers: { 'content-type': 'image/png', 'content-length': String(pdf.length) } })).status, 400);
  const up = await call(env, worker, '/api/templates/source?name=Education%20deck&file=deck.pdf', { method: 'POST', as: OWNER, raw: pdf, headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) } });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.ok(env.FILES.map.has(`sources/${up.data.id}.pdf`));
  const list = (await call(env, worker, '/api/templates', { as: OWNER })).data.templates;
  assert.equal(list[0].conversion, 'pending');
  assert.equal((await call(env, worker, `/api/templates/${up.data.id}`, { as: OWNER })).status, 409);
  assert.equal((await call(env, worker, '/api/templates', { as: STAFF })).data.templates.length, 0, 'members never see it');
});
