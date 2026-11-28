// ==UserScript==
// @name         아카 AI채팅 자료 검색기
// @namespace    arca-search
// @version      1.8.0
// @description  arca.live/b/characterai 글 목록을 직접 모아서 분류·검색·정렬(추천/댓글/조회/최신)하고, 들어올 때마다 새 글을 자동으로 반영합니다.
// @match        https://arca.live/b/characterai*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @require      https://raw.githubusercontent.com/Pyser08/arca-search/31623c1d2a53f4980ec4471f852edb443a9ab03b/seed.js
// @noframes
// @homepageURL  https://github.com/Pyser08/arca-search
// @updateURL    https://raw.githubusercontent.com/Pyser08/arca-search/main/arca-search.user.js
// @downloadURL  https://raw.githubusercontent.com/Pyser08/arca-search/main/arca-search.user.js
// ==/UserScript==

(() => {
"use strict";

/* ============================== 설정 ============================== */
const BOARD = "characterai";
const BOARD_PATH = `/b/${BOARD}`;
const DEF = {
  autoMin: 30,        // 마지막 업데이트 후 이 시간(분)이 지나면 들어올 때 자동 업데이트
  refreshDays: 1,     // 자동 업데이트 때 최근 N일 글만 추천·댓글 수를 다시 갱신 (0=새 글만)
  delayMs: 1500,      // 페이지 요청 간격 (너무 줄이면 아카에서 막힘)
  fullMaxPages: 300,  // 전체 수집 시 최대 페이지
  pageSize: 60,       // 한 번에 보여줄 결과 수
  resCats: "연구소,자료,에셋·모듈봇,AI봇,프롬,로어북,페르소나,팁/정보",   // "자료 탭만" 칩이 보여줄 말머리
  glowCats: "연구소,자료,에셋·모듈봇,AI봇,프롬",  // 이 탭(말머리)의 개념글은 노란 테두리로 반짝임
  bodyPerRun: 30,     // 자동 업데이트 1번에 본문을 새로 가져올 최대 글 수 (자료성 탭·개념글만)
  bestRate: 14,       // 추천이 이 수 이상이면 개념글로 취급 (0=끔)
  glowRate: 0,        // 0보다 크면: 위 탭에서 추천이 이 수 이상인 글도 반짝임
};

/* ============================== 저장소 ============================== */
const K = { posts: "posts_v1", meta: "meta_v1", cfg: "cfg_v1", fav: "fav_v1", ui: "ui_v1" };
const load = (k, d) => { try { const v = GM_getValue(k); return v == null ? d : (typeof v === "string" ? JSON.parse(v) : v); } catch { return d; } };
const save = (k, v) => GM_setValue(k, JSON.stringify(v));
const cfg = Object.assign({}, DEF, load(K.cfg, {}));
if (!cfg.mig17) { if (cfg.refreshDays >= 7) cfg.refreshDays = 1; cfg.glowCats = String(cfg.glowCats).replace("에셋/모듈봇", "에셋·모듈봇"); cfg.mig17 = 1; save(K.cfg, cfg); }   // 예전 기본값 정리
let posts = load(K.posts, {});          // id -> post
let meta = load(K.meta, { last: 0, fullPage: 0, fullDone: false });
let favs = new Set(load(K.fav, []));
const ui = Object.assign({ q: "", sort: "new", period: "all", ty: "", pl: "", group: true, favOnly: false, bestOnly: false, dlOnly: false, resOnly: true, theme: "auto" }, load(K.ui, {}));
const saveUi = () => save(K.ui, ui);

/* ============================== 분류 규칙 ============================== */
// 제목(+카테고리 말머리)만 보고 분류. 위에서부터 먼저 맞는 것.
// 분류 이름은 기본 탑재 데이터(CSV)와 같은 체계
const TYPES = [
  ["Risu 포크(클라이언트)", /포크\s*(클라|버전|빌드)|fork.*(client|build)|lbi-?\d/i],
  ["플러그인", /플러그인|plugin|\.js\b|애드온|addon/i],
  ["모듈", /모듈|module|\.risum\b/i],
  ["프리셋", /프리셋|preset|\.risup/i],
  ["CSS/테마", /테마|css|스킨|ui\s*꾸미|html|스타일러/i],
  ["정규식", /정규식|regex|리젝스/i],
  ["로어북", /로어북|lorebook/i],
  ["그림체/이미지 프롬프트", /그림체|화풍|작가\s*태그|nai\s*태그|이미지\s*프롬/i],
  ["봇/DLC", /캐릭터|캐릭\b|봇\s*카드|\bcharx?\b|봇\s*공유|\bdlc\b|확장팩|봇\b|페르소나|시뮬레이터/i],
  ["에셋/이미지", /에셋|asset|이미지\s*팩|일러스트|표정|스탠딩|배경\s*이미지/i],
  ["프롬프트/지침", /프롬프트|프롬\b|지침|시스템\s*프롬|jb\b|탈옥/i],
  ["툴/앱/사이트", /프로그램|툴\b|tool|확장\s*프로그램|extension|유저스크립트|스크립트|exe|앱\b|사이트|웹\s*페이지/i],
  ["가이드/팁", /가이드|팁\b|tip|강좌|공략|사용법|하는\s*법|정리|설명|faq/i],
];
const PLATS = [
  ["Risu 포크", /포크|fork|lbi/i],
  ["Risu", /리스|risu/i],
  ["실리", /실리|sillytavern|tavern|타번/i],
  ["NAI", /\bnai\b|노벨ai|novelai|v4\.?5|v5f?\b/i],
  ["SD", /\bsd\b|stable\s*diffusion|comfy|webui/i],
];
const FEATS = [
  ["장기기억", /장기\s*기억|메모리|memory|요약/i], ["상태창", /상태창|스테이터스|status/i],
  ["번역", /번역|translat/i], ["TTS/음성", /tts|음성|보이스/i], ["이미지", /삽화|이미지\s*생성|그림\s*생성|이미지/i],
  ["생성", /생성|제너레이터|generator/i], ["UI/편의", /\bui\b|편의|단축키|버튼|레이아웃/i], ["게임/시뮬", /게임|시뮬|미니게임|rpg|가챠/i],
  ["탈옥/검열", /탈옥|검열|jailbreak|필터\s*우회/i], ["캐시/비용", /캐시|비용|토큰\s*절약/i],
  ["Gemini", /gemini|제미니|제미나이/i], ["Claude", /claude|클로드|opus|sonnet/i],
  ["GPT", /\bgpt|openai|챗지피티/i], ["DeepSeek", /deepseek|딥시크/i],
];
const RULES_VER = 4;
const seriesKey = p => p.sg ? `s${p.sg}` : `${p.a}|${stem(p.t) || p.id}`;   // TYPES/PLATS/FEATS 고치면 올리기
function classify(p) {
  const s = `${p.c || ""} ${p.t}`;
  const body = (bodies.get(p.id) || "").slice(0, 1500);     // 제목 우선, 제목으로 안 되면 본문
  const pick = (L, d) => (L.find(([, r]) => r.test(s)) || (body && L.find(([, r]) => r.test(body))) || [d])[0];
  p.ty = p.sty && p.sty !== "기타" ? p.sty : pick(TYPES, "기타");     // sty/spl/sf = 기본 탑재 데이터의 분류
  p.pl = p.spl || pick(PLATS, "");
  p.f = [...new Set([...(p.sf || []), ...FEATS.filter(([, r]) => r.test(s) || (body && r.test(body))).map(([n]) => n)])];
  return p;
}

/* ============================== 본문 (IndexedDB) ============================== */
const bodies = new Map();   // id -> 본문 텍스트(앞부분)
const BODY_MAX = 3000;
function idb() {
  return idb.p || (idb.p = new Promise((res, rej) => {
    const r = indexedDB.open("arca-search-body", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("b");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
async function bodyPut(id, txt) {
  bodies.set(id, txt);
  try {   // IndexedDB가 막힌 환경(사생활 보호 모드 등)에서도 나머지는 동작하게
    const d = await idb();
    await new Promise(r => { const t = d.transaction("b", "readwrite"); t.objectStore("b").put(txt, id); t.oncomplete = t.onerror = r; });
  } catch {}
}
async function bodyLoadAll() {
  try {
    const d = await idb();
    await new Promise(r => {
      const q = d.transaction("b").objectStore("b").openCursor();
      q.onsuccess = () => { const c = q.result; if (!c) return r(); bodies.set(+c.key, c.value); c.continue(); };
      q.onerror = r;
    });
  } catch {}
}
const DL_EXT = /\.(charx|risum|risup|risupreset|risurealm|json|js|css|zip|7z|rar|lua)(\?|#|$)/i;
const DL_HOSTS = [   // [표시 이름, 주소 패턴]
  ["리스릴름", /realm\.risuai\.net|risuai\.net\/realm|realm\.risu/i],
  ["GitHub", /github\.com|githubusercontent\.com|github\.io|gist\.github/i],
  ["Proton", /drive\.proton\.me|proton\.me\/(urls|drive)|pdrv\.ch/i],
  ["구글드라이브", /drive\.google\.com|docs\.google\.com/i],
  ["MEGA", /mega\.nz|mega\.io/i],
  ["HF", /huggingface\.co/i],
  ["기타 링크", /dropbox\.com|pixeldrain|catbox\.moe|mediafire|chub\.ai/i],
];
const URL_RE = /https?:\/\/[^\s"'<>)\]]+/gi;
function dlFrom(urls, txt) {
  const dl = new Set();
  for (const u of urls) {
    const h = realHref(u);
    const m = DL_HOSTS.find(([, r]) => r.test(h)); if (m) dl.add(m[0]);
    if (DL_EXT.test(h)) dl.add("파일");
  }
  if (/\.(charx|risum|risup|risupreset)\b/i.test(txt || "")) dl.add("파일");
  return [...dl];
}
function realHref(h) {   // 아카 외부링크 경유 주소 풀기
  try { const u = new URL(h, location.origin); if (/unsafelink/.test(u.hostname)) return decodeURIComponent(u.pathname.slice(1) + u.search); return u.href; } catch { return h; }
}
function parseArticle(doc) {
  const el = doc.querySelector(".article-body .article-content, .fr-view.article-content, .article-content, .article-body");
  if (!el) return null;
  const c = el.cloneNode(true);
  c.querySelectorAll("br,p,div,li,h1,h2,h3,h4,tr").forEach(n => n.append("\n"));
  const txt = c.textContent.replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, BODY_MAX);
  // 링크(a href) + 본문에 그냥 적힌 주소 + 첨부파일 이름 모두 확인
  const urls = [...el.querySelectorAll("a[href]")].flatMap(a => [a.getAttribute("href"), a.textContent || ""]);
  urls.push(...(el.textContent.match(URL_RE) || []));
  const files = [...el.querySelectorAll("a[href]")].map(a => a.textContent || "").join(" ");
  return { txt, dl: dlFrom(urls, txt + " " + files) };
}
async function saveArticle(id, a) {
  dataVer++;
  if (!posts[id]) return;
  await bodyPut(id, a.txt);
  Object.assign(posts[id], { hb: 1, dl: a.dl, gone: 0 });
  classify(posts[id]);
}
async function fetchArticle(id) {
  let p;
  const res = await fetch(`${BOARD_PATH}/${id}`, { credentials: "include" });
  if (res.status === 404 || res.status === 410) { posts[id].gone = 1; posts[id].hb = 1; return; }
  if (!res.ok) throw new Error(`본문 HTTP ${res.status}`);
  const html = await res.text();
  const a = parseArticle(new DOMParser().parseFromString(html, "text/html"));
  if (!a) { if (/삭제된 게시물|존재하지 않는/.test(html)) { posts[id].gone = 1; posts[id].hb = 1; return; } p = posts[id]; p.bf = (p.bf || 0) + 1; if (p.bf >= 2) p.hb = 1;   // 2번 실패한 글은 건너뜀
    throw new Error("본문을 못 읽었어요 (차단됐거나 페이지 구조가 바뀜)"); }
  await saveArticle(id, a);
}
// 같은 자료의 버전 글 묶기용 키: 작성자 + 버전/괄호/특수문자 뺀 제목
function stem(t) {
  // "제목 3화 - 부제" 처럼 회차 표시가 있으면 그 앞까지만 시리즈 이름으로
  const ep = t.replace(/\[[^\]]*\]|【[^】]*】/g, " ").match(/^(.*?\S)\s*(\d+\s*(화|편|부|장|탄|회)|ep\.?\s*\d+|part\s*\d+|#\s*\d+)/i);
  if (ep && ep[1].replace(/[^\p{L}\p{N}]/gu, "").length >= 2) t = ep[1];
  return t.toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, " ")
    .replace(/v?\d+(\.\d+)+[a-z]?|ver\.?\s*\d+|버전\s*\d+|\d+\s*(차|화|편|부|장|탄|회|번째)|ep\.?\s*\d+|part\s*\d+|#\s*\d+|(^|\s)\d+(\s|$)|上|中|下|완결|최종|업데이트|업뎃|수정|패치|update|fix(ed)?/gi, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 30);
}

/* ============================== 수집 ============================== */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = s => parseInt(String(s || "").replace(/[^\d]/g, ""), 10) || 0;
function parseList(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const rows = [...doc.querySelectorAll("a.vrow.column, div.vrow.column")].filter(r => !r.classList.contains("notice") && !r.classList.contains("head"));
  const out = [];
  for (const r of rows) {
    const href = r.getAttribute("href") || r.querySelector("a.title, a[href*='/b/']")?.getAttribute("href") || "";
    const id = num((href.match(/\/b\/[^/]+\/(\d+)/) || [])[1]) || num(r.querySelector(".col-id")?.textContent);
    if (!id) continue;
    const titleEl = r.querySelector(".col-title .title, .title");
    const t = (titleEl?.textContent || "").trim().replace(/\s+/g, " ");
    if (!t) continue;
    const tm = r.querySelector(".col-time time, time");
    out.push({
      id, t,
      c: (r.querySelector(".col-title .badge, .badge")?.textContent || "").trim(),
      a: (r.querySelector(".col-author [data-filter]")?.getAttribute("data-filter") || r.querySelector(".col-author")?.textContent || "").trim(),
      d: tm?.getAttribute("datetime") || tm?.textContent?.trim() || "",
      cm: num(r.querySelector(".comment-count")?.textContent),
      v: num(r.querySelector(".col-view")?.textContent),
      r: num(r.querySelector(".col-rate")?.textContent),
    });
  }
  return { list: out, blocked: !rows.length && /captcha|challenge|cf-|차단|로그인/i.test(html) };
}
async function fetchPage(p, best) {
  const res = await fetch(`${BOARD_PATH}?${best ? "mode=best&" : ""}p=${p}`, { credentials: "include" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const r = parseList(await res.text());
  if (r.blocked) throw new Error("아카에서 요청을 막았어요 (캡차/차단). 잠시 후 다시 해주세요.");
  return r.list;
}
function upsert(list) {
  dataVer++;
  let added = 0;
  for (const p of list) {
    if (!posts[p.id] || posts[p.id].tu) added++;
    posts[p.id] = classify(Object.assign(posts[p.id] || {}, p, { tu: 0, sn: 0 }));
  }
  return added;
}
let busy = false, stopReq = false, dataVer = 0;
async function sync(mode) {   // mode: "auto" | "full"
  if (busy) return;
  busy = true; stopReq = false; posts = load(K.posts, posts); setStatus(mode === "full" ? "전체 수집 시작…" : "업데이트 중…");
  const cutoff = Date.now() - cfg.refreshDays * 864e5;
  let added = 0, err = null;
  try {
   for (const best of [false]) {   // 개념글 목록(mode=best)은 아카가 일반 목록을 돌려줘서 안 씀 — 개념글은 추천 수로 판단
    const pk = best ? "bestPage" : "fullPage";
    let page = mode === "full" ? Math.max(1, meta[pk] || 1) : 1;
    for (; page <= cfg.fullMaxPages && !stopReq; page++) {
      const list = await fetchPage(page, best);
      if (!list.length) break;
      if (best) list.forEach(p => { p.best = true; });
      const fresh = upsert(list); added += fresh;
      if (mode === "full") { meta[pk] = page + 1; }
      save(K.posts, posts); save(K.meta, meta);
      setStatus(`${mode === "full" ? "전체 수집" : "업데이트"}${best ? " (개념글)" : ""} ${page}쪽 · 새 글 ${added}개`);
      if (mode === "auto") {
        // 최근 N일 범위를 다 훑었고, 이미 아는 글까지 내려왔으면 그만
        // 이 쪽에 새 글이 하나도 없고, 갱신 기간(최근 N일)도 벗어났으면 그만 — 이미 본 글은 다시 안 훑음
        const oldest = Math.min(...list.map(p => Date.parse(p.d) || Date.now()));
        if (!fresh && oldest < cutoff) break;
      }
      await sleep(cfg.delayMs + Math.random() * 500);
    }
   }
    // 자료성 탭 + 개념글 본문 (최신 글부터)
    const set = glowSet();
    const q = Object.values(posts).filter(p => !p.hb && (isBest(p) || set.has(normCat(p.c)))).sort((a, b) => b.id - a.id);
    let fails = 0;
    const lim = mode === "full" ? q.length : Math.min(q.length, cfg.bodyPerRun);
    for (let i = 0; i < lim && !stopReq; i++) {
      try { await fetchArticle(q[i].id); fails = 0; }
      catch (e) { if (++fails >= 3) throw e; }              // 연속 3번 실패하면 차단으로 보고 멈춤
      if (i % 5 === 4 || i === lim - 1) save(K.posts, posts);
      setStatus(`본문 ${i + 1}/${lim}${q.length > lim ? ` (남은 ${q.length - lim}개는 다음에)` : ""}`);
      await sleep(cfg.delayMs + Math.random() * 500);
    }
  } catch (e) { err = e; }
  meta.last = Date.now(); save(K.meta, meta); save(K.posts, posts);
  busy = false; markPage();
  setStatus(err ? `⚠ ${err.message}` : `완료 · 새 글 ${added}개`, !!err);
  render();
}

/* ============================== 검색·정렬 ============================== */
const DAY = 864e5;
const PERIODS = { all: 0, w: 7, m: 30, q: 90, y: 365 };
const SORTS = { new: "최신순", rate: "추천순", cm: "댓글순", view: "조회순", rel: "관련도순" };
const normCat = s => String(s || "").replace(/[\s·・ㆍ\/]+/g, "").toLowerCase();   // "에셋·모듈봇" = "에셋/모듈봇"
const glowSet = () => new Set(String(cfg.glowCats).split(",").map(normCat).filter(Boolean));
// 기본 데이터 글은 추천이 시리즈 합계라 글 수(sn)로 나눠서 판단
const resSet = () => new Set(String(cfg.resCats).split(",").map(normCat).filter(Boolean));
let _rs; const isRes = p => !!p.sg || (_rs || (_rs = resSet())).has(normCat(p.c));   // 기본 데이터 자료(sg)는 항상 자료
const isBest = p => !!p.best || (cfg.bestRate > 0 && p.r / (p.sn || 1) >= cfg.bestRate);
const glows = (p, set = glowSet()) => set.has(normCat(p.c)) && (isBest(p) || (cfg.glowRate > 0 && p.r >= cfg.glowRate));
let _gc = null, _gk = "";
function groups() {   // 데이터가 안 바뀌었으면 캐시 사용 (글 1만 개 이상이라 매번 묶으면 느림)
  const k = `${Object.keys(posts).length}|${ui.group}|${bodies.size}|${meta.last}|${dataVer}`;
  if (_gc && k === _gk) return _gc;
  _gk = k; return (_gc = groupsRaw());
}
function groupsRaw() {
  const map = new Map();
  for (const p of Object.values(posts)) {
    const k = ui.group ? seriesKey(p) : String(p.id);
    let g = map.get(k);
    if (!g) map.set(k, g = { k, ps: [] });
    g.ps.push(p);
  }
  for (const g of map.values()) {
    g.ps.sort((a, b) => b.id - a.id);
    const top = g.ps[0];
    Object.assign(g, {
      id: top.id, t: top.t, a: top.a, c: top.c, ty: top.ty, pl: top.pl,
      f: [...new Set(g.ps.flatMap(p => p.f))],
      best: g.ps.some(isBest), res: g.ps.some(isRes), glow: g.ps.some(p => glows(p)),
      d: top.d, ts: Date.parse(top.d) || 0,
      r: g.ps.reduce((s, p) => s + p.r, 0), cm: g.ps.reduce((s, p) => s + p.cm, 0), v: g.ps.reduce((s, p) => s + p.v, 0),
    });
    g.dl = [...new Set(g.ps.flatMap(p => p.dl || []))]; g.gone = g.ps.every(p => p.gone);
    g.body = bodies.get(top.id) || bodies.get(g.ps.find(p => bodies.has(p.id))?.id) || "";
    g.hay = (g.ps.map(p => p.t + " " + (bodies.get(p.id) || "")).join(" ") + ` ${g.a} ${g.c} ${g.ty} ${g.pl} ${g.f.join(" ")}`).toLowerCase();
  }
  return [...map.values()];
}
function parseQ(q) {
  const P = { must: [], not: [], any: [] };
  for (const m of q.toLowerCase().matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    const neg = m[1] || m[3], w = m[2] || m[4];
    (neg ? P.not : P.any).push(w);
  }
  return P;
}
function results(over) {
  const U = over ? Object.assign({}, ui, over) : ui;   // over: 특정 필터만 빼고 계산할 때
  const P = parseQ(U.q.trim());
  const since = PERIODS[U.period] ? Date.now() - PERIODS[U.period] * DAY : 0;
  let gs = groups().filter(g =>
    (!since || g.ts >= since) && (!U.ty || g.ty === U.ty) && (!U.pl || g.pl === U.pl) &&
    (!U.favOnly || favs.has(g.id)) && (!U.bestOnly || g.best) && (!U.dlOnly || g.dl.length) && (!U.resOnly || g.res) && !P.not.some(w => g.hay.includes(w)));
  if (P.any.length) {
    gs = gs.map(g => {
      let s = 0;
      for (const w of P.any) { if (g.t.toLowerCase().includes(w)) s += 3; else if (g.hay.includes(w)) s += 1; else if (g.hay.replace(/\s/g, "").includes(w)) s += .5; }
      g.score = s; return g;
    }).filter(g => g.score > 0);
  }
  const by = { new: g => g.ts, rate: g => g.r, cm: g => g.cm, view: g => g.v, rel: g => (g.score || 0) * 1e3 + Math.log1p(g.r) };
  const f = by[U.sort] || by.new;
  return gs.sort((a, b) => f(b) - f(a) || b.ts - a.ts);
}

/* ============================== UI ============================== */
const host = document.createElement("div");
host.id = "arca-search-host";
document.documentElement.appendChild(host);
const root = host.attachShadow({ mode: "open" });
// 아카 단축키 핸들러가 검색창 입력을 가로채지 않도록, 우리 UI 안의 키 이벤트는 밖으로 안 내보냄
for (const ev of ["keydown", "keyup", "keypress"]) {
  host.addEventListener(ev, e => { if (!(e.altKey && e.code === "KeyS") && e.key !== "Escape") e.stopPropagation(); });
}
root.innerHTML = `
<style>
:host{all:initial}
.w{--bg:#f7f6f3;--sf:#fff;--sf2:#efede8;--tx:#1d1c1a;--tx2:#6b6861;--tx3:#9a968e;--bd:#e5e2db;--ac:#2f5bd3;--acb:#e8eefc;--hl:#ffeb8a;--star:#e0a000;--ok:#1d6b43;--okb:#e3f4ea;--gold:#7a5a00;--goldb:#fff1bf;
  font:14px/1.45 -apple-system,"Segoe UI","Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:var(--tx);-webkit-tap-highlight-color:transparent}
.w.dark{--bg:#151514;--sf:#1f1f1d;--sf2:#2b2b28;--tx:#ecebe7;--tx2:#aaa79f;--tx3:#77746d;--bd:#34332f;--ac:#8fb0ff;--acb:#1f2b4b;--hl:#5a4a00;--star:#ffc93c;--ok:#8fe0b5;--okb:#0f3a26;--gold:#ffd66b;--goldb:#3d3000}
*{box-sizing:border-box}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer}
[hidden]{display:none!important}
.fab{position:fixed;right:16px;bottom:16px;z-index:2147483646;background:var(--ac);color:#fff;border:0;border-radius:999px;padding:11px 18px;box-shadow:0 4px 14px rgba(0,0,0,.25);font-weight:600}
.ov{position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.4);display:flex;justify-content:center;align-items:center}
.pn{background:var(--bg);width:min(860px,100%);height:min(94vh,100%);border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.3)}
@media(max-width:700px){.pn{height:100%;border-radius:0}}

/* 상단 */
.hd{background:var(--sf);border-bottom:1px solid var(--bd);padding:10px 12px 0}
.sr{display:flex;gap:8px;align-items:center}
.qw{flex:1;position:relative}
.q{width:100%;padding:10px 34px 10px 36px;border:1px solid var(--bd);border-radius:12px;background:var(--bg);font-size:15px}
.q:focus{outline:2px solid var(--ac);outline-offset:-1px;background:var(--sf)}
.qi{position:absolute;left:12px;top:50%;transform:translateY(-50%);color:var(--tx3);pointer-events:none}
.qc{position:absolute;right:6px;top:50%;transform:translateY(-50%);border:0;background:var(--sf2);color:var(--tx2);width:22px;height:22px;border-radius:50%;font-size:12px;line-height:22px;padding:0}
.ib{border:0;background:transparent;font-size:20px;padding:4px 8px;color:var(--tx2);border-radius:8px}
.ib:hover{background:var(--sf2)}
.bar{display:flex;gap:6px;flex-wrap:wrap;padding:10px 0}
.bar::-webkit-scrollbar{display:none}
.pill{flex:none;border:1px solid var(--bd);background:var(--sf);border-radius:999px;padding:5px 12px;font-size:13px;color:var(--tx2);white-space:nowrap}
.pill.on{background:var(--ac);border-color:var(--ac);color:#fff}
.pill .n{display:inline-block;min-width:16px;margin-left:4px;padding:0 4px;border-radius:8px;background:rgba(255,255,255,.3);font-size:11px}
select.pill{appearance:none;-webkit-appearance:none;padding-right:24px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 13px) 55%,calc(100% - 9px) 55%;background-size:4px 4px;background-repeat:no-repeat}
.sep{flex-basis:100%;height:0}
@media(min-width:701px){.sep{flex-basis:auto;width:1px;height:auto;background:var(--bd);margin:3px 2px}}

/* 필터 시트 */
.fs{border-top:1px solid var(--bd);padding:10px 0 12px;max-height:45vh;overflow:auto}
.fg{margin-bottom:10px}
.fg h4{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--tx2)}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{border:1px solid var(--bd);background:var(--sf);border-radius:999px;padding:4px 11px;color:var(--tx2);font-size:13px}
.chip.on{background:var(--ac);border-color:var(--ac);color:#fff}
.chip .n{opacity:.6;margin-left:4px;font-size:11.5px}
.fsf{display:flex;justify-content:space-between;align-items:center;gap:8px}
.lnk{border:0;background:transparent;color:var(--ac);font-size:13px;padding:4px 0}
.tg{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--tx2)}

/* 결과 */
.bd{flex:1;overflow:auto;-webkit-overflow-scrolling:touch}
.rh{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:10px 14px 4px;font-size:12.5px;color:var(--tx2)}
.rh b{color:var(--tx)}
.ac{display:inline-flex;align-items:center;gap:4px;background:var(--acb);color:var(--ac);border:0;border-radius:999px;padding:2px 6px 2px 10px;font-size:12px}
.ac i{font-style:normal;opacity:.7}
.it{margin:6px 10px;padding:12px 12px 10px;background:var(--sf);border:1px solid var(--bd);border-radius:12px}
.top{display:flex;gap:8px;align-items:flex-start}
.tt{flex:1;color:var(--tx);text-decoration:none;font-weight:600;font-size:14.5px;word-break:break-all;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tt:visited{color:var(--tx2)}
.fav{flex:none;border:0;background:transparent;font-size:18px;color:var(--tx3);padding:0 2px;line-height:1.2}
.fav.on{color:var(--star)}
.tags{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}
.b{background:var(--sf2);color:var(--tx2);border-radius:6px;padding:1px 7px;font-size:11.5px;white-space:nowrap}
.b.pl{background:var(--acb);color:var(--ac)}
.b.best{background:var(--goldb);color:var(--gold);font-weight:600}
.b.dl{background:var(--okb);color:var(--ok)}
.b.gone{background:#fde2e0;color:#a3261c}
.b.f{background:transparent;color:var(--tx3);padding:1px 3px}
.mt{display:flex;gap:10px;align-items:center;margin-top:6px;font-size:12px;color:var(--tx3);flex-wrap:wrap}
.mt .hot{color:var(--ac);font-weight:600}
.mt .au{color:var(--tx2);max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv{margin-top:6px;font-size:12.5px;color:var(--tx2);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-all}
mark{background:var(--hl);color:inherit;border-radius:2px;padding:0 1px}
.sbtn{margin-top:8px;width:100%;text-align:left;border:1px solid var(--bd);background:var(--bg);border-radius:8px;padding:6px 10px;font-size:12.5px;color:var(--tx2)}
.sbtn b{color:var(--tx)}
.ser{list-style:none;margin:6px 0 0;padding:0;border-left:2px solid var(--bd)}
.ser li{display:grid;grid-template-columns:26px 1fr;gap:0 6px;padding:6px 6px;font-size:13px;border-radius:0 6px 6px 0}
.ser .no{grid-row:1/4;text-align:right;color:var(--tx3);font-variant-numeric:tabular-nums}
.ser a{color:var(--tx);text-decoration:none}
.ser .rd a{color:var(--tx3)}
.ser .cur{background:var(--acb)}.ser .cur a{font-weight:600}
.ser .sm,.ser .sp{grid-column:2;font-size:11.5px;color:var(--tx3)}
.ser .sp{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.more{display:block;margin:12px auto 20px;border:1px solid var(--bd);background:var(--sf);border-radius:10px;padding:9px 22px;color:var(--tx2)}
.empty{text-align:center;color:var(--tx2);padding:56px 20px;line-height:1.8}
.btn{border:1px solid var(--bd);background:var(--sf);border-radius:10px;padding:8px 14px}
.btn.pri{background:var(--ac);border-color:var(--ac);color:#fff}

/* 하단 */
.ft{display:flex;align-items:center;gap:6px;padding:6px 8px 6px 14px;border-top:1px solid var(--bd);background:var(--sf);font-size:12px;color:var(--tx2)}
.st{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st.err{color:#c0392b}
.fb{border:0;background:transparent;border-radius:8px;padding:6px 10px;color:var(--tx2);font-size:13px;white-space:nowrap}
.fb:hover{background:var(--sf2)}

/* 설정 */
.set{padding:6px 14px 20px}
.set h3{font-size:13px;color:var(--tx2);margin:18px 0 8px;font-weight:600}
.sg{background:var(--sf);border:1px solid var(--bd);border-radius:12px;overflow:hidden}
.si{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid var(--bd);font-size:13.5px}
.si:last-child{border-bottom:0}
.si small{display:block;color:var(--tx3);font-size:11.5px}
.si input[type=number]{width:80px;padding:5px 8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);text-align:right}
.si input[type=text]{width:100%;padding:6px 8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);margin-top:6px}
.si.col{display:block}
.sa{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sa .btn{font-size:13px}
.btn.dng{color:#c0392b}
textarea{width:100%;height:200px;margin-top:8px;font:11px monospace;border:1px solid var(--bd);border-radius:8px;background:var(--sf);color:var(--tx);padding:8px}

/* 글 페이지 시리즈 내비 */
.nav{position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:2147483645;display:flex;align-items:center;gap:2px;background:var(--sf);border:1px solid var(--bd);border-radius:999px;padding:4px;box-shadow:0 4px 16px rgba(0,0,0,.2);font-size:13px;max-width:calc(100% - 130px)}
.nav a,.nav button{border:0;background:transparent;color:var(--tx);padding:7px 12px;border-radius:999px;text-decoration:none;white-space:nowrap}
.nav .dis{opacity:.35;pointer-events:none}
.nav .mid{font-weight:600}
.spop{position:fixed;left:50%;transform:translateX(-50%);bottom:66px;z-index:2147483645;width:min(560px,calc(100% - 20px));max-height:60vh;overflow:auto;background:var(--bg);border:1px solid var(--bd);border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);padding:8px 10px}
.spop .h{font-weight:600;padding:4px 4px 6px;font-size:13px}
</style>
<div class="w">
  <button class="fab" id="fab" title="자료 검색 (Alt+S)">🔎 자료</button>
  <div id="snav"></div>
  <div class="ov" id="ov" hidden>
    <div class="pn">
      <div class="hd" id="hd">
        <div class="sr">
          <div class="qw"><span class="qi">🔍</span>
            <input class="q" id="q" placeholder="자료 검색 (예: 상태창 리스 -질문)" autocomplete="off" enterkeyhint="search">
            <button class="qc" id="qc" title="지우기" hidden>✕</button></div>
          <button class="ib" id="close" title="닫기 (Esc)">✕</button>
        </div>
        <div class="bar">
          <button class="pill" id="filt">필터</button>
          <select class="pill" id="sort"></select>
          <select class="pill" id="period"></select>
          <span class="sep"></span>
          <button class="pill" id="resOnly" title="자료성 말머리 글만 (끄면 잡담도 보임)">📦 자료만</button>
          <button class="pill" id="bestOnly" title="추천 많은 글(개념글)만">🏅 개념글</button>
          <button class="pill" id="dlOnly" title="파일·다운로드 링크 있는 글만">📎 다운로드</button>
          <button class="pill" id="favOnly">★ 즐겨찾기</button>
        </div>
        <div class="fs" id="fsheet" hidden>
          <div class="fg"><h4>종류</h4><div class="chips" id="ty"></div></div>
          <div class="fg"><h4>플랫폼</h4><div class="chips" id="pl"></div></div>
          <div class="fg"><h4>키워드 <span style="font-weight:400;color:var(--tx3)">· 누르면 검색어에 추가</span></h4><div class="chips" id="kw"></div></div>
          <div class="fsf">
            <label class="tg"><input type="checkbox" id="group"> 같은 자료의 버전·회차 글 묶어 보기</label>
            <button class="lnk" id="freset">필터 초기화</button>
          </div>
        </div>
      </div>
      <div class="bd" id="list"></div>
      <div class="bd" id="settings" hidden>
        <div class="set">
          <h2 style="font-size:17px;margin:14px 0 0">⚙ 설정</h2>
          <h3>업데이트</h3>
          <div class="sg">
            <div class="si"><span>자동 업데이트 간격 (분)<small>0이면 끔</small></span><input type="number" data-cfg="autoMin"></div>
            <div class="si"><span>추천·댓글 수 다시 읽을 기간 (일)<small>0이면 새 글만</small></span><input type="number" data-cfg="refreshDays"></div>
            <div class="si"><span>요청 간격 (ms)<small>1000 이상 권장 · 너무 짧으면 차단</small></span><input type="number" data-cfg="delayMs"></div>
            <div class="si"><span>본문 가져오기 (1회 최대 글 수)</span><input type="number" data-cfg="bodyPerRun"></div>
            <div class="si"><span>전체 수집 최대 쪽수</span><input type="number" data-cfg="fullMaxPages"></div>
          </div>
          <h3>표시</h3>
          <div class="sg">
            <div class="si"><span>개념글 기준 (추천 N 이상)</span><input type="number" data-cfg="bestRate"></div>
            <div class="si col"><span>"자료만"에 포함할 말머리<small>쉼표로 구분</small></span><input type="text" data-cfg="resCats"></div>
            <div class="si col"><span>노란 테두리로 반짝일 말머리<small>아카 목록에서 이 말머리의 개념글이 반짝여요</small></span><input type="text" data-cfg="glowCats"></div>
            <div class="si"><span>반짝임 추가 기준 (추천 N 이상, 0=개념글만)</span><input type="number" data-cfg="glowRate"></div>
            <div class="si"><span>테마</span><button class="btn" id="theme"></button></div>
          </div>
          <h3>데이터</h3>
          <div class="sa">
            <button class="btn pri" id="full">전체 수집 (이어서)</button>
            <button class="btn" id="stop">수집 멈추기</button>
            <button class="btn" id="export">JSON 내보내기</button>
            <button class="btn" id="diag">🩺 진단 정보 복사</button>
            <button class="btn dng" id="reset">데이터 초기화</button>
          </div>
          <textarea id="diagOut" hidden readonly></textarea>
        </div>
      </div>
      <div class="ft">
        <span class="st" id="st"></span>
        <button class="fb" id="sync" title="새 글 가져오기">↻ 업데이트</button>
        <button class="fb" id="menu">⚙ 설정</button>
      </div>
    </div>
  </div>
</div>`;
const $ = s => root.querySelector(s);
const W = $(".w");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function hl(t, ws) {
  if (!ws.length) return esc(t);
  const re = new RegExp(`(${ws.map(escRe).join("|")})`, "gi");
  return t.split(re).map((x, i) => i % 2 ? `<mark>${esc(x)}</mark>` : esc(x)).join("");
}
function snippet(b, ws) {   // 검색어 주변 본문, 없으면 앞부분
  const low = b.toLowerCase(); let at = -1;
  for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  const st = Math.max(0, at - 40), part = b.slice(st, st + 160).replace(/\n+/g, " · ");
  return (st ? "…" : "") + hl(part, ws);
}
const KEYWORDS = ["모듈", "캐릭터", "봇", "플러그인", "프리셋", "로어북", "에셋", "CSS", "정규식", "상태창", "장기기억", "번역", "TTS", "그림체", "프롬프트", "시뮬", "게임", "페르소나"];
const openSeries = new Set();
function seriesList(ps, ws = [], cur = 0) {   // 오래된 글 → 최신 글 순서, 회차 번호
  const asc = [...ps].sort((a, b) => a.id - b.id);
  return `<ol class="ser">${asc.map((p, i) => `<li class="${p.id === cur ? "cur" : ""}${p.read ? " rd" : ""}">
    <span class="no">${i + 1}</span>
    <a href="${url(p.id)}"${cur ? "" : ` target="_blank" rel="noopener"`}>${p.tu ? `<i>이전 글 #${p.id}</i>` : hl(p.t, ws)}</a>
    <span class="sm">${isBest(p) ? "🏅 " : ""}${p.read ? "✓ " : ""}추천 ${p.r} · 댓글 ${p.cm} · ${ago(Date.parse(p.d))}${p.dl?.length ? " · 📎" : ""}</span>
    ${bodies.get(p.id) ? `<span class="sp">${esc(bodies.get(p.id).slice(0, 90).replace(/\n+/g, " "))}</span>` : ""}
  </li>`).join("")}</ol>`;
}
function ago(ts) {
  if (!ts) return "";
  const m = (Date.now() - ts) / 6e4;
  if (m < 60) return `${Math.max(1, m | 0)}분 전`;
  if (m < 1440) return `${(m / 60) | 0}시간 전`;
  if (m < 43200) return `${(m / 1440) | 0}일 전`;
  const d = new Date(ts); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
}
const url = id => `${BOARD_PATH}/${id}`;
let shown = cfg.pageSize, statusMsg = "", statusErr = false;
const errLog = load("log_v1", []);
function logErr(m) { errLog.push(`${new Date().toISOString()} ${m}`); while (errLog.length > 30) errLog.shift(); save("log_v1", errLog); }
function setStatus(m, err) { if (err) logErr(m); statusMsg = m; statusErr = !!err; paintStatus(); }
function paintStatus() {
  const el = $("#st"); if (!el) return;
  const n = Object.keys(posts).length;
  el.className = "st" + (statusErr ? " err" : "");
  el.textContent = statusMsg || (n ? `글 ${n.toLocaleString()}개 · 개념글 ${Object.values(posts).filter(isBest).length}개 · 본문 ${bodies.size}개 · ${meta.last ? ago(meta.last) + " 업데이트" : ""}` : "");
}
function chips(el, key, all, counts) {   // 결과가 있는 항목만 (선택된 건 항상)
  el.innerHTML = all.filter(v => counts[v] || ui[key] === v).map(v =>
    `<button class="chip${ui[key] === v ? " on" : ""}" data-k="${key}" data-v="${esc(v)}">${esc(v)}<span class="n">${counts[v] || 0}</span></button>`).join("") || `<span style="font-size:12px;color:var(--tx3)">해당 없음</span>`;
}
const PERIOD_L = { all: "전체 기간", w: "최근 1주", m: "최근 1달", q: "최근 3달", y: "최근 1년" };
function render() {
  if ($("#ov").hidden) return;
  W.classList.toggle("dark", ui.theme === "dark" || (ui.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches));
  const rs = results();
  const cntOf = (k, list) => list.reduce((m, g) => (g[k] && (m[g[k]] = (m[g[k]] || 0) + 1), m), {});
  // 종류·플랫폼 개수는 그 항목 필터를 뺀 결과 기준 (다른 항목으로 바꿔 볼 수 있게)
  if (!$("#fsheet").hidden) {
    chips($("#ty"), "ty", [...TYPES.map(t => t[0]), "기타"], cntOf("ty", ui.ty ? results({ ty: "" }) : rs));
    chips($("#pl"), "pl", PLATS.map(p => p[0]), cntOf("pl", ui.pl ? results({ pl: "" }) : rs));
    const qw = ui.q.toLowerCase().split(/\s+/);
    $("#kw").innerHTML = KEYWORDS.map(k => `<button class="chip${qw.includes(k.toLowerCase()) ? " on" : ""}" data-kw="${esc(k)}">${esc(k)}</button>`).join("");
    $("#group").checked = ui.group;
  }
  const nf = (ui.ty ? 1 : 0) + (ui.pl ? 1 : 0);
  $("#filt").innerHTML = `필터${nf ? `<span class="n">${nf}</span>` : ""} ${$("#fsheet").hidden ? "▾" : "▴"}`;
  $("#filt").classList.toggle("on", !!nf);
  $("#sort").innerHTML = Object.entries(SORTS).map(([v, l]) => `<option value="${v}"${ui.sort === v ? " selected" : ""}>${l}</option>`).join("");
  $("#period").innerHTML = Object.entries(PERIOD_L).map(([v, l]) => `<option value="${v}"${ui.period === v ? " selected" : ""}>${l}</option>`).join("");
  $("#period").classList.toggle("on", ui.period !== "all");
  for (const k of ["favOnly", "bestOnly", "dlOnly", "resOnly"]) $("#" + k).classList.toggle("on", ui[k]);
  $("#qc").hidden = !ui.q;
  paintStatus();
  const ws = parseQ(ui.q.trim()).any;
  const L = $("#list");
  if (!Object.keys(posts).length) {
    L.innerHTML = `<div class="empty">아직 모은 글이 없어요.<br><br><button class="btn pri" data-act="sync">최근 글 가져오기</button> <button class="btn" data-act="full">전체 수집</button><br><small>전체 수집은 시간이 걸려요. 창을 닫아도 다음에 이어서 합니다.</small></div>`;
    return;
  }
  // 걸려 있는 조건 요약 (눌러서 해제)
  const act = [];
  if (ui.ty) act.push(["ty", ui.ty]); if (ui.pl) act.push(["pl", ui.pl]);
  const head = `<div class="rh"><span><b>${rs.length.toLocaleString()}</b>개</span>${act.map(([k, v]) => `<button class="ac" data-k="${k}" data-v="${esc(v)}">${esc(v)} <i>✕</i></button>`).join("")}</div>`;
  if (!rs.length) {
    const tips = [ui.resOnly && "📦 자료만", ui.bestOnly && "🏅 개념글", ui.dlOnly && "📎 다운로드", ui.favOnly && "★ 즐겨찾기", ui.period !== "all" && PERIOD_L[ui.period]].filter(Boolean);
    L.innerHTML = head + `<div class="empty">결과가 없어요.${tips.length ? `<br><small>켜져 있는 조건: ${tips.join(", ")}</small>` : ""}<br><br><button class="btn" data-act="clear">조건 모두 풀기</button></div>`;
    return;
  }
  const hot = { rate: "r", cm: "cm", view: "v" }[ui.sort] || "";
  L.innerHTML = head + rs.slice(0, shown).map(g => `
    <div class="it">
      <div class="top">
        <a class="tt" href="${url(g.id)}" target="_blank" rel="noopener">${hl(g.t, ws)}</a>
        <button class="fav${favs.has(g.id) ? " on" : ""}" data-fav="${g.id}" title="즐겨찾기">${favs.has(g.id) ? "★" : "☆"}</button>
      </div>
      <div class="tags">${g.best ? `<span class="b best">🏅 개념글</span>` : ""}${g.gone ? `<span class="b gone">삭제됨</span>` : ""}${g.pl ? `<span class="b pl">${esc(g.pl)}</span>` : ""}<span class="b">${esc(g.ty)}</span>${g.dl.length ? `<span class="b dl" title="${esc(g.dl.join(", "))}">📎 ${esc(g.dl.join(" · "))}</span>` : ""}${g.f.slice(0, 4).map(f => `<span class="b f">#${esc(f)}</span>`).join("")}</div>
      <div class="mt">
        <span class="${hot === "r" ? "hot" : ""}">👍 ${g.r}</span>${g.v || g.cm ? `<span class="${hot === "cm" ? "hot" : ""}">💬 ${g.cm}</span><span class="${hot === "v" ? "hot" : ""}">👁 ${g.v.toLocaleString()}</span>` : ""}
        ${g.a ? `<span class="au">${esc(g.a.split("#")[0])}</span>` : ""}<span>${ago(g.ts)}</span>
      </div>
      ${g.body ? `<div class="pv">${snippet(g.body, ws)}</div>` : ""}
      ${g.ps.length > 1 ? `<button class="sbtn" data-series="${esc(g.k)}">📚 <b>시리즈 ${g.ps.length}편</b>${g.ps.some(p => p.read) ? ` · ${g.ps.filter(p => p.read).length}편 읽음` : ""} <span style="float:right">${openSeries.has(g.k) ? "접기 ▴" : "펼치기 ▾"}</span></button>${openSeries.has(g.k) ? seriesList(g.ps, ws) : ""}` : ""}
    </div>`).join("") + (rs.length > shown ? `<button class="more" data-act="more">더 보기 · ${(rs.length - shown).toLocaleString()}개 남음</button>` : "");
}

/* ---------- 이벤트 ---------- */
const open = () => { $("#ov").hidden = false; shown = cfg.pageSize; render(); setTimeout(() => $("#q").focus(), 0); };
const close = () => { $("#ov").hidden = true; };
$("#fab").onclick = open;
$("#close").onclick = close;
$("#ov").addEventListener("click", e => { if (e.target.id === "ov") close(); });
let qT;
$("#q").value = ui.q;
$("#q").addEventListener("input", () => {
  $("#qc").hidden = !$("#q").value;
  clearTimeout(qT);
  qT = setTimeout(() => { ui.q = $("#q").value; if (ui.q.trim() && ui.sort === "new") ui.sort = "rel"; if (!ui.q.trim() && ui.sort === "rel") ui.sort = "new"; shown = cfg.pageSize; saveUi(); render(); }, 150);
});
$("#sort").onchange = e => { ui.sort = e.target.value; saveUi(); render(); };
$("#period").onchange = e => { ui.period = e.target.value; shown = cfg.pageSize; saveUi(); render(); };
$("#filt").onclick = () => { $("#fsheet").hidden = !$("#fsheet").hidden; render(); };
$("#qc").onclick = () => { $("#q").value = ""; ui.q = ""; if (ui.sort === "rel") ui.sort = "new"; saveUi(); render(); $("#q").focus(); };
$("#freset").onclick = () => { ui.ty = ""; ui.pl = ""; ui.q = ""; $("#q").value = ""; if (ui.sort === "rel") ui.sort = "new"; saveUi(); render(); };
const themeLabel = () => { $("#theme").textContent = { auto: "시스템 따라감", dark: "다크", light: "라이트" }[ui.theme]; };
$("#group").onclick = () => { ui.group = !ui.group; saveUi(); render(); };
$("#favOnly").onclick = () => { ui.favOnly = !ui.favOnly; saveUi(); render(); };
$("#bestOnly").onclick = () => { ui.bestOnly = !ui.bestOnly; saveUi(); render(); };
$("#dlOnly").onclick = () => { ui.dlOnly = !ui.dlOnly; saveUi(); render(); };
$("#resOnly").onclick = () => { ui.resOnly = !ui.resOnly; saveUi(); render(); };
$("#sync").onclick = () => sync("auto");
$("#menu").onclick = () => {
  const s = $("#settings"); s.hidden = !s.hidden;
  $("#list").hidden = !s.hidden; $("#hd").hidden = !s.hidden;
  $("#menu").textContent = s.hidden ? "⚙ 설정" : "← 돌아가기";
  themeLabel(); if (s.hidden) render();
  root.querySelectorAll("[data-cfg]").forEach(i => { i.value = cfg[i.dataset.cfg]; });
};
root.querySelectorAll("[data-cfg]").forEach(i => i.addEventListener("change", () => {
  cfg[i.dataset.cfg] = i.type === "text" ? i.value.trim() : Math.max(0, num(i.value)); _rs = null; save(K.cfg, cfg); schedule(); markPage(); render();
}));
$("#full").onclick = () => sync("full");
$("#stop").onclick = () => { stopReq = true; };
$("#theme").onclick = () => { ui.theme = { auto: "dark", dark: "light", light: "auto" }[ui.theme]; saveUi(); themeLabel(); W.classList.toggle("dark", ui.theme === "dark" || (ui.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches)); };
$("#export").onclick = () => {
  const blob = new Blob([JSON.stringify({ built: new Date().toISOString(), posts: Object.values(posts) })], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `arca-${BOARD}-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
$("#diag").onclick = async () => {
  setStatus("진단 중… (요청 2번)");
  const P = Object.values(posts), cnt = f => P.reduce((m, p) => { const k = f(p) || "(없음)"; m[k] = (m[k] || 0) + 1; return m; }, {});
  const sec = (t, v) => `\n## ${t}\n${typeof v === "string" ? v : JSON.stringify(v)}`;
  const html = el => el ? el.outerHTML.replace(/\s+/g, " ").slice(0, 1500) : "없음";
  const sel = (d, list) => list.map(q => `${q}: ${d.querySelectorAll(q).length}`).join(", ");
  const rows = document.querySelectorAll("a.vrow.column, div.vrow.column");
  // 개념글 목록 테스트
  let best = "";
  try {
    const r = await fetch(`${BOARD_PATH}?mode=best`, { credentials: "include" }), h = await r.text(), l = parseList(h).list;
    best = `HTTP ${r.status} · 최종주소 ${r.url} · 읽은 글 ${l.length}개\n앞 3개: ${JSON.stringify(l.slice(0, 3))}`;
    if (!l.length) best += `\n페이지 앞부분: ${h.replace(/\s+/g, " ").slice(0, 1000)}`;
  } catch (e) { best = "에러 " + e.message; }
  // 본문 읽기 테스트 (가장 최근 글 하나)
  let art = "";
  const tid = artId || P.map(p => p.id).sort((a, b) => b - a)[0];
  if (tid) {
    try {
      const r = await fetch(`${BOARD_PATH}/${tid}`, { credentials: "include" }), h = await r.text();
      const d = new DOMParser().parseFromString(h, "text/html"), a = parseArticle(d);
      art = `글 ${tid} · HTTP ${r.status} · 본문 ${a ? a.txt.length + "자, 다운로드 " + JSON.stringify(a.dl) : "못 읽음"}
선택자: ${sel(d, [".article-body", ".article-content", ".fr-view", ".article-head", ".article-head .title", ".title-row .title", ".article-head .badge", ".article-head time", ".user-info"])}
본문 앞 200자: ${a ? a.txt.slice(0, 200) : "-"}
article-head HTML: ${html(d.querySelector(".article-head, .article-wrapper"))}`;
    } catch (e) { art = "에러 " + e.message; }
  }
  const txt = [
    `# 아카 자료 검색기 진단 · ${new Date().toISOString()}`,
    sec("환경", `버전 ${typeof GM_info !== "undefined" ? GM_info.script.version + " / " + GM_info.scriptHandler + " " + GM_info.version : "?"}\n주소 ${location.href}\nUA ${navigator.userAgent}\n화면 ${innerWidth}x${innerHeight}`),
    sec("설정", cfg), sec("UI 상태", ui), sec("meta", meta),
    sec("수집 현황", { 글: P.length, 개념글취급: P.filter(isBest).length, 개념글목록표시: P.filter(p => p.best).length, 본문저장: bodies.size, 본문처리완료: P.filter(p => p.hb).length,
      본문실패: P.filter(p => p.bf).length, 다운로드있음: P.filter(p => p.dl?.length).length, 삭제됨: P.filter(p => p.gone).length, 반짝임: P.filter(p => glows(p)).length,
      즐겨찾기: favs.size, 가장최근글: Math.max(0, ...P.map(p => p.id)), 가장오래된글: P.length ? Math.min(...P.map(p => p.id)) : 0 }),
    sec("말머리별", cnt(p => p.c)), sec("종류별", cnt(p => p.ty)), sec("플랫폼별", cnt(p => p.pl)),
    sec("추천 분포", cnt(p => p.r >= 50 ? "50+" : p.r >= 14 ? "14~49" : p.r >= 5 ? "5~13" : "0~4")),
    sec("반짝임 탭 매칭", String(cfg.glowCats).split(",").map(c => `${c.trim()}: ${P.filter(p => normCat(p.c) === normCat(c)).length}개`).join(" / ")),
    sec("최근 글 5개", P.sort((a, b) => b.id - a.id).slice(0, 5)),
    sec("지금 페이지", `vrow ${rows.length}개 · 읽은 글 ${parseList(document.documentElement.outerHTML).list.length}개 · 반짝이는 줄 ${document.querySelectorAll(".as-glow").length}개
선택자: ${sel(document, [".vrow.notice", ".col-title .title", ".badge", ".comment-count", ".col-view", ".col-rate", "time", ".article-content"])}
일반 글 첫 줄 HTML: ${html([...rows].find(r => !r.classList.contains("notice") && !r.classList.contains("head")))}`),
    sec("개념글 목록 테스트", best),
    sec("본문 읽기 테스트", art || "대상 글 없음"),
    sec("최근 에러", errLog.join("\n") || "없음"),
  ].join("\n");
  const o = $("#diagOut"); o.hidden = false; o.value = txt; o.select();
  try { await navigator.clipboard.writeText(txt); setStatus("진단 정보를 복사했어요. 그대로 붙여 주세요"); } catch { setStatus("아래 칸을 길게 눌러 전체 복사해 주세요"); }
};
$("#reset").onclick = () => {
  if (!confirm("모은 글 데이터를 전부 지울까요? (즐겨찾기는 유지)")) return;
  posts = {}; meta = { last: 0, fullPage: 0, fullDone: false }; save(K.posts, posts); save(K.meta, meta); render();
};
root.addEventListener("click", e => {
  const kb = e.target.closest("[data-kw]");
  if (kb) {   // 키워드 칩: 검색어에 넣었다 뺐다
    const k = kb.dataset.kw, ws = ui.q.split(/\s+/).filter(Boolean), i = ws.findIndex(w => w.toLowerCase() === k.toLowerCase());
    i >= 0 ? ws.splice(i, 1) : ws.push(k);
    ui.q = ws.join(" "); $("#q").value = ui.q;
    ui.sort = ui.q ? (ui.sort === "new" ? "rel" : ui.sort) : (ui.sort === "rel" ? "new" : ui.sort);
    shown = cfg.pageSize; saveUi(); render(); return;
  }
  const sb = e.target.closest("[data-series]");
  if (sb) { const k = sb.dataset.series; openSeries.has(k) ? openSeries.delete(k) : openSeries.add(k); render(); return; }
  const t = e.target.closest("[data-k],[data-period],[data-fav],[data-act]");
  if (!t) return;
  if (t.dataset.k) { ui[t.dataset.k] = ui[t.dataset.k] === t.dataset.v ? "" : t.dataset.v; }
  else if (t.dataset.period) ui.period = t.dataset.period;
  else if (t.dataset.fav) { const id = +t.dataset.fav; favs.has(id) ? favs.delete(id) : favs.add(id); save(K.fav, [...favs]); }
  else if (t.dataset.act === "more") { shown += cfg.pageSize; render(); return; }
  else if (t.dataset.act === "full") return sync("full");
  else if (t.dataset.act === "sync") return sync("auto");
  else if (t.dataset.act === "clear") { Object.assign(ui, { ty: "", pl: "", q: "", period: "all", favOnly: false, bestOnly: false, dlOnly: false, resOnly: false }); $("#q").value = ""; if (ui.sort === "rel") ui.sort = "new"; }
  shown = cfg.pageSize; saveUi(); render();
});
document.addEventListener("keydown", e => {
  if (e.altKey && e.code === "KeyS") { e.preventDefault(); $("#ov").hidden ? open() : close(); }
  else if (e.key === "Escape" && !$("#ov").hidden) close();
}, true);
try { GM_registerMenuCommand("자료 검색 열기", open); GM_registerMenuCommand("지금 업데이트", () => sync("auto")); } catch {}

/* ---------- 지금 보는 목록 페이지는 요청 없이 바로 반영 ---------- */
if (/^\/b\/characterai\/?$/.test(location.pathname)) {
  const here = parseList(document.documentElement.outerHTML).list;
  upsert(here);
  save(K.posts, posts);
}

/* ---------- 글을 열면 본문을 바로 저장 (추가 요청 없음) ---------- */
const artId = num((location.pathname.match(/^\/b\/characterai\/(\d+)/) || [])[1]);
bodyLoadAll().then(async () => {
  if (artId) {
    const a = parseArticle(document);
    if (a) {
      if (!posts[artId]) {   // 목록에서 못 본 글이면 글 페이지에서 기본 정보 채움
        const tt = document.querySelector(".article-head .title, .title-row .title");
        const badge = document.querySelector(".article-head .badge, .title-row .badge");
        if (tt) posts[artId] = { id: artId, t: tt.textContent.replace(/\s+/g, " ").trim().replace((badge?.textContent || "\u0000").trim(), "").trim(),
          c: (badge?.textContent || "").trim(), a: (document.querySelector(".article-head .user-info, .member-info")?.textContent || "").trim(),
          d: document.querySelector(".article-head time, .article-info time")?.getAttribute("datetime") || "", cm: 0, v: 0, r: 0 };
      }
      posts = load(K.posts, posts);   // 다른 탭이 저장한 최신 데이터 위에 반영
      await saveArticle(artId, a);
    }
    if (posts[artId]) { posts[artId].read = 1; save(K.posts, posts); }
    seriesNav();
  }
  applySeed();
  if ((meta.rulesVer || 0) !== RULES_VER) {          // 분류 규칙이 바뀐 버전에서만 한 번 전체 재분류
    Object.values(posts).forEach(p => {
      if (meta.rulesVer < 3) delete p.best;   // 예전 버전이 일반 목록 글을 개념글로 잘못 표시한 것 지움
      const b = bodies.get(p.id);
      if (b) p.dl = [...new Set([...(p.dl || []), ...dlFrom(b.match(URL_RE) || [], b)])];   // 저장된 본문에서 링크 다시 찾기
      classify(p);
    });
    meta.rulesVer = RULES_VER; save(K.posts, posts); save(K.meta, meta);
  }
  markPage(); render();
});

/* ---------- 기본 탑재 데이터 (seed.js) ---------- */
function applySeed() {
  const S = typeof ARCA_SEED !== "undefined" ? ARCA_SEED : window.ARCA_SEED;
  if (!S || meta.seedVer === S.ver) return;
  let n = 0;
  for (const [id, t, c, a, d, cm, v, r] of S.p || []) {   // 글 단위 실제 데이터 (먼저)
    const o = posts[id];
    if (o && !o.tu && !o.seed && o.a) continue;              // 직접 모은 글이 있으면 그대로
    if (!o) n++;
    posts[id] = Object.assign(o || {}, { id, t, c, a, d, cm, v, r, tu: 0, sn: 0, seed: 1 });
  }
  for (const [sg, t, ty, pl, f, d0, d1, r, ids] of S.g) {
    const last = Math.max(...ids);
    for (const id of ids) {
      const seed = { sg, sty: ty, spl: pl, sf: f ? f.split(" ") : [] };
      if (posts[id]) { Object.assign(posts[id], seed); continue; }   // 이미 있는 글은 수치 유지, 분류·시리즈만
      posts[id] = classify(Object.assign({ id, t, c: "", a: "", d: id === last ? d1 : d0, cm: 0, v: 0, r: id === last ? r : 0, sn: id === last ? ids.length : 0, seed: 1, tu: id === last ? 0 : 1 }, seed));
      n++;
    }
  }
  Object.values(posts).forEach(p => { if (p.seed) classify(p); });
  meta.seedVer = S.ver; save(K.posts, posts); save(K.meta, meta);
  setStatus(`기본 데이터 ${n.toLocaleString()}개 글을 추가했어요 (${S.built} 기준)`);
}

/* ---------- 글 페이지 하단 시리즈 내비게이터 ---------- */
function seriesNav() {
  const me = posts[artId]; if (!me) return;
  const k = seriesKey(me);
  const ps = Object.values(posts).filter(p => seriesKey(p) === k).sort((a, b) => a.id - b.id);
  if (ps.length < 2) return;
  W.classList.toggle("dark", ui.theme === "dark" || (ui.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches));
  const i = ps.findIndex(p => p.id === artId), prev = ps[i - 1], next = ps[i + 1];
  $("#snav").innerHTML = `<div class="nav">
    <a class="${prev ? "" : "dis"}" href="${prev ? url(prev.id) : "#"}" title="${esc(prev?.t || "")}">◀ 이전편</a>
    <button class="mid" id="sopen">📚 ${i + 1} / ${ps.length}</button>
    <a class="${next ? "" : "dis"}" href="${next ? url(next.id) : "#"}" title="${esc(next?.t || "")}">다음편 ▶</a>
  </div><div class="spop" id="spop" hidden><div class="h">시리즈 · ${esc(me.a.split("#")[0])}</div>${seriesList(ps, [], artId)}</div>`;
  $("#sopen").onclick = () => { const p = $("#spop"); p.hidden = !p.hidden; if (!p.hidden) p.querySelector(".cur")?.scrollIntoView({ block: "center" }); };
}

/* ---------- 아카 목록 페이지에서도 해당 탭 개념글을 노란 테두리로 반짝 ---------- */
const pageStyle = document.createElement("style");
pageStyle.textContent = `.as-glow{outline:2px solid #f5c400!important;outline-offset:-2px;border-radius:6px;animation:asglow 1.6s ease-in-out infinite}
@keyframes asglow{0%,100%{box-shadow:0 0 0 0 rgba(245,196,0,0)}50%{box-shadow:0 0 12px 2px rgba(245,196,0,.75)}}
@media(prefers-reduced-motion:reduce){.as-glow{animation:none}}`;
document.head.appendChild(pageStyle);
function markPage() {
  const set = glowSet();
  document.querySelectorAll("a.vrow.column, div.vrow.column").forEach(r => {
    const href = r.getAttribute("href") || r.querySelector("a[href*='/b/']")?.getAttribute("href") || "";
    const id = num((href.match(/\/b\/[^/]+\/(\d+)/) || [])[1]);
    const p = posts[id];
    r.classList.toggle("as-glow", !!p && !r.classList.contains("notice") && glows(p, set));
  });
}
markPage();

/* ---------- 자동 업데이트 ---------- */
let timer;
function schedule() {
  clearTimeout(timer);
  if (!cfg.autoMin) return;
  const wait = Math.max(0, meta.last + cfg.autoMin * 6e4 - Date.now());
  timer = setTimeout(async () => {
    meta = load(K.meta, meta);                         // 다른 탭이 이미 했으면 건너뜀
    if (Date.now() - meta.last >= cfg.autoMin * 6e4 && Object.keys(posts).length) await sync("auto");
    schedule();
  }, wait + 3000);
}
schedule();
})();
