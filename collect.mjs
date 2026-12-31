// 매장 인스타그램 자동 집계. GitHub Actions가 3시간마다 실행하고 결과를 data/data.json에 저장합니다.
// 토큰은 이 파일에 적지 말고 GitHub 저장소의 Secrets(IG_TOKEN_1 등)에만 넣으세요.
// 매장마다 토큰이 다르면 IG_TOKEN_1, IG_TOKEN_2 ... 순서로 넣습니다. 토큰 하나에 여러 매장이 들어 있어도 모두 읽습니다.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { hkdfSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

const SEEDS = Object.entries(process.env).map(([k, v]) => [k.match(/^IG_TOKEN_(\d+)$/)?.[1], (v || '').trim()])
  .filter(([n, v]) => n && v).sort((a, b) => a[0] - b[0]);
const MAIN = (process.env.IG_TOKEN || '').trim();
let TOKEN = '';
const used = new Set();   // 오류 문구에서 가릴 토큰
const HOST = process.env.IG_API || 'https://graph.instagram.com';
const FB = process.env.IG_FB || 'https://graph.facebook.com';
let API = HOST + '/v25.0';
const FILE = process.env.IG_OUT || 'data/data.json';
const KEEP = FILE.replace(/[^/]*$/, 'tokens.json');
const DAY = 864e5, KST = 9 * 36e5;
const BACKFILL = 88;     // 인스타그램이 보관하는 계정 통계는 최대 90일
const MEDIA_DAYS = 60;   // 최근 60일 안에 올린 콘텐츠의 조회수를 계속 갱신

const kst = t => new Date(+new Date(t) + KST).toISOString();   // 한국 시각 기준 문자열
const day = t => kst(t).slice(0, 10);
const startOf = d => Date.parse(d + 'T00:00:00+09:00');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const warn = [];

async function get(path, params = {}) {
  const url = path.startsWith('http') ? new URL(path) : new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('access_token', TOKEN);
  for (let n = 0; ; n++) {
    let e;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
      const j = await r.json();
      if (!j.error) return j;
      e = Object.assign(Error(`(${j.error.code}) ${j.error.message}`), { code: j.error.code });
    } catch (x) { e = Object.assign(Error('연결 실패: ' + x.message), { code: -1 }); }
    if (n >= 2 || ![-1, 1, 2].includes(e.code)) throw e;     // 일시적 오류만 다시 시도
    await sleep(2000 * (n + 1));
  }
}
async function pages(path, params, stop) {
  const out = [];
  let j = await get(path, params);
  for (let n = 0; n < 20; n++) {
    out.push(...(j.data || []));
    if (!j.paging?.next || stop?.(out)) break;
    j = await get(j.paging.next);
  }
  return out;
}
// 60일짜리 토큰 자동 연장. 연장된 토큰은 Secrets에 넣은 원래 토큰을 열쇠로 암호화해 저장하므로 원래 토큰 없이는 읽을 수 없음
const keyOf = seed => Buffer.from(hkdfSync('sha256', seed, 'withsm-instagram', 'token', 32));
function lock(seed, text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyOf(seed), iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
function unlock(seed, box) {
  try {
    const b = Buffer.from(box, 'base64'), d = createDecipheriv('aes-256-gcm', keyOf(seed), b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
  } catch { return null; }   // Secrets의 토큰을 새것으로 바꾼 경우
}
async function openToken(n, seed, store, now) {
  let k = store[n], saved = k && unlock(seed, k.box);
  if (!saved) { k = store[n] = { at: now, box: lock(seed, seed) }; saved = seed; }
  used.add(seed).add(saved); TOKEN = saved;
  const age = (now - k.at) / DAY;
  if (age < 7) return;                                         // 일주일마다 연장
  try {
    const j = await get(HOST + '/refresh_access_token', { grant_type: 'ig_refresh_token' });
    if (!j.access_token) throw Error('응답 없음');
    used.add(j.access_token); TOKEN = j.access_token; store[n] = { at: now, box: lock(seed, TOKEN) };
  } catch (e) { if (age > 40) warn.push(`IG_TOKEN_${n}: 토큰 연장 실패, 약 ${Math.max(0, Math.round(60 - age))}일 뒤 만료 (${e.message})`); }
}
async function pool(list, fn, n = 4) {
  const q = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); }));
}
// 토큰 만료(190), 권한 없음(10, 200대), 호출 한도(4, 17, 32, 613)는 계속해도 소용없는 오류
const fatal = e => e.code === 190 || e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613;

const kind = k => /STORY/.test(k) ? 's' : /REEL/.test(k) ? 'r' : /^AD/.test(k) ? 'a' : /FEED|POST|CAROUSEL/.test(k) ? 'f' : 'o';
async function dayViews(id, d) {   // 하루 조회수: t 전체, r 릴스, f 게시물, s 스토리, a 광고, o 기타
  const s = startOf(d) / 1000;
  const j = await get(`/${id}/insights`, { metric: 'views', period: 'day', metric_type: 'total_value', breakdown: 'media_product_type', since: s, until: s + 86400 });
  const tv = j.data?.[0]?.total_value;
  if (!tv) return null;
  const o = {}; let sum = 0;
  for (const x of tv.breakdowns?.[0]?.results || []) { const k = kind(String(x.dimension_values?.[0])); o[k] = (o[k] || 0) + x.value; sum += x.value; }
  return { t: tv.value ?? sum, ...o };
}
async function mediaViews(id) {
  const m = (await get(`/${id}/insights`, { metric: 'views' })).data?.[0];
  return m?.values?.[0]?.value ?? m?.total_value?.value ?? null;
}

async function collect(a, ig, now) {
  const today = day(now);
  const p = ig;
  a.username = p.username;
  a.posts = p.media_count;
  if (p.followers_count != null) a.followers[today] = p.followers_count;

  // 스토리: 24시간 뒤 사라지므로 가장 먼저 저장
  let stories = [];
  try { stories = await pages(`/${ig.id}/stories`, { fields: 'id,timestamp,permalink' }); }
  catch (e) { if (fatal(e)) throw e; warn.push(`${a.name}: 스토리 미수집 (${e.message})`); }
  for (const s of stories) {
    const o = a.media[s.id] ??= { k: 's', d: kst(s.timestamp).slice(0, 16), v: null };
    try { const v = await mediaViews(s.id); if (v != null) o.v = Math.max(v, o.v || 0); }
    catch (e) { if (fatal(e)) throw e; }                       // 조회 5 미만이면 수치 미제공
  }

  // 게시물, 릴스
  const since = now - (a.done ? MEDIA_DAYS : BACKFILL) * DAY;
  const list = (await pages(`/${ig.id}/media`, { fields: 'id,media_type,media_product_type,timestamp,permalink,caption,like_count,comments_count', limit: 50 },
    out => +new Date(out.at(-1)?.timestamp) < since)).filter(m => +new Date(m.timestamp) >= since && m.media_product_type !== 'STORY');
  const seen = new Set(list.map(m => m.id));
  for (const [id, m] of Object.entries(a.media)) if (m.k !== 's' && startOf(m.d.slice(0, 10)) > since + DAY && !seen.has(id)) delete a.media[id];   // 삭제된 콘텐츠 정리
  await pool(list, async m => {
    const o = a.media[m.id] ??= { v: null };
    Object.assign(o, { k: m.media_product_type === 'REELS' ? 'r' : 'f', d: kst(m.timestamp).slice(0, 16), u: m.permalink,
      c: [...(m.caption || '').replace(/\s+/g, ' ').trim()].slice(0, 40).join(''), l: m.like_count ?? null, m: m.comments_count ?? null });
    try { const v = await mediaViews(m.id); if (v != null) o.v = v; }
    catch (e) { if (fatal(e)) throw e; }
  });

  // 일별 조회수: 인스타그램 통계가 최대 48시간 늦게 반영되어 최근 4일은 매번 다시 확인
  const need = [];
  for (let i = 0; i <= BACKFILL; i++) { const d = day(now - i * DAY); if (i < 4 || a.days[d] === undefined) need.push([d, i]); }
  let fails = 0, last;
  await pool(need, async ([d, i]) => {
    try { const v = await dayViews(ig.id, d); if (v) a.days[d] = v; else if (i >= 4) a.days[d] = null; }
    catch (e) { if (fatal(e)) throw e; fails++; last = e; }
  });
  if (fails === need.length) throw last;                       // 전부 실패면 권한 문제
  if (fails) console.log(`  ${a.name}: 일별 조회수 ${fails}일 미수집 (${last.message})`);
  a.done = true; a.from ??= today;   // from: 스토리 개수 집계 시작일
}

async function main() {
  if (!MAIN && !SEEDS.length) return console.log('토큰 대기 중: 저장소 Settings > Secrets and variables > Actions에 IG_TOKEN_1을 추가하면 집계가 시작됩니다.');
  const conf = JSON.parse(readFileSync('accounts.json', 'utf8'));
  const low = s => String(s).replace(/^@/, '').trim().toLowerCase();
  const names = Object.fromEntries(Object.entries(conf['매장이름'] || {}).map(([k, v]) => [low(k), v]));
  const skip = new Set((conf['제외'] || []).map(low));
  const db = JSON.parse(readFileSync(FILE, 'utf8'));
  const store = existsSync(KEEP) ? JSON.parse(readFileSync(KEEP, 'utf8')) : {};
  const now = Date.now();
  const save = (f, o) => { writeFileSync(f + '.tmp', JSON.stringify(o)); renameSync(f + '.tmp', f); };

  db.accounts = db.accounts.filter(a => !skip.has(low(a.username)));
  let ok = 0;
  const seen = new Set();
  async function run(ig, label) {
    label = `@${ig.username}` + (label ? ` ${label}` : '');
    if (seen.has(low(ig.username))) return;
    seen.add(low(ig.username));
    if (skip.has(low(ig.username))) return console.log(`제외: ${label}`);
    try {
      let a = db.accounts.find(x => low(x.username) === low(ig.username)) || db.accounts.find(x => x.id === ig.id);
      if (!a) db.accounts.push(a = { id: ig.id, username: ig.username, followers: {}, days: {}, media: {} });
      a.name = names[low(ig.username)] || ig.name || ig.username;
      await collect(a, ig, now);
      a.updated = new Date(now).toISOString(); ok++;
      console.log(`완료: ${a.name} (${label})`);
    } catch (e) { warn.push(`${label}: ${e.message}`); }       // 한 계정이 실패해도 나머지는 계속, 기존 기록은 유지
  }

  // 통합 로그인 토큰: 토큰에 연결된 매장을 모두 읽음 (매장 하나짜리 토큰도 같은 방식)
  async function unified(token, label) {
    TOKEN = token; used.add(token); API = FB + '/v25.0';
    const list = await pages('/me/assigned_instagram_accounts', { fields: 'id,username', limit: 100 });
    if (!list.length) throw Error('토큰에 연결된 인스타그램이 없습니다. 토큰을 만들 때 매장 계정을 선택했는지 확인하세요.');
    console.log(`${label}: ${list.map(x => '@' + x.username).join(', ')}`);
    for (const x of list) {
      if (seen.has(low(x.username))) continue;
      try { await run({ ...await get('/' + x.id, { fields: 'username,name,followers_count,media_count' }), id: String(x.id) }, label); }
      catch (e) { warn.push(`${label} @${x.username}: ${e.message}`); }
    }
  }
  // Instagram 로그인 토큰 (60일짜리, 자동 연장)
  async function login(n, seed) {
    API = HOST + '/v25.0';
    await openToken(n, seed, store, now);
    save(KEEP, store);
    const me = await get('/me', { fields: 'user_id,username,name,followers_count,media_count' });
    await run({ ...me, id: String(me.user_id || me.id) }, 'IG_TOKEN_' + n);
  }
  for (const [n, seed] of [...(MAIN ? [['', MAIN]] : []), ...SEEDS]) {
    const label = n ? 'IG_TOKEN_' + n : 'IG_TOKEN';
    try {
      try { await unified(seed, label); }
      catch (e) { if (!n || e.code !== 190) throw e; await login(n, seed); }
    } catch (e) { warn.push(`${label}: ${e.message}`); }
  }
  if (ok) db.updated = new Date(now).toISOString();
  save(FILE, db);
  if (warn.length) throw Error('일부 수집 실패\n' + warn.join('\n'));
}
main().catch(e => { let m = String(e.message); for (const t of used) if (t) m = m.replaceAll(t, '***'); console.error('오류: ' + m); process.exit(1); });
