// ==UserScript==
// @name         아카 AI채팅 자료 검색기
// @namespace    arca-search
// @version      2.4.0
// @description  arca.live/b/characterai 글 목록을 직접 모아서 분류·검색·정렬(추천/댓글/조회/최신)하고, 들어올 때마다 새 글을 자동으로 반영합니다.
// @match        https://arca.live/b/characterai*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.voyageai.com
// @connect      openrouter.ai
// @connect      api.typesafe.ai
// @connect      *
// @require      https://raw.githubusercontent.com/Pyser08/arca-search/31623c1d2a53f4980ec4471f852edb443a9ab03b/seed.js
// @noframes
// @homepageURL  https://github.com/Pyser08/arca-search
// @updateURL    https://raw.githubusercontent.com/Pyser08/arca-search/main/arca-search.user.js
// @downloadURL  https://raw.githubusercontent.com/Pyser08/arca-search/main/arca-search.user.js
// @copyright    2026, Pyser08 (All rights reserved)
// @license      All Rights Reserved — 저작권자 허락 없이 사용·복제·수정·배포 금지 (LICENSE 참고)
// ==/UserScript==

(() => {
"use strict";

/* ============ 아카 웹소켓 엿듣기 (새 요청 없음) ============
   아카 페이지가 직접 여는 웹소켓의 주소·메시지를 기록만 함. 페이지보다 먼저 감싸야 해서 document-start 에서 실행.
   페이지 쪽에 작은 스크립트를 넣고, 받은 내용은 postMessage 로 넘겨받음. */
const WSLOG_KEY = "wslog_v1";
let onWsEvent = null, wsHook = "대기";
const wsLog = (() => { try { return JSON.parse(GM_getValue(WSLOG_KEY) || "[]"); } catch { return []; } })();
let wsSaveT = 0;
function wsRecord(ev, raw) {
  if (typeof onWsEvent === "function") try { onWsEvent(ev, raw ?? ev.m); } catch {}
  wsLog.push(ev); while (wsLog.length > 40) wsLog.shift();
  clearTimeout(wsSaveT); wsSaveT = setTimeout(() => GM_setValue(WSLOG_KEY, JSON.stringify(wsLog)), 1000);
}
window.addEventListener("message", e => {
  const d = e.data;
  if (e.source === window && d && d.__arcaSearchWS) wsRecord({ k: d.k, u: String(d.u || "").slice(0, 200), m: String(d.m || "").slice(0, 400), t: Date.now() }, String(d.m || ""));
});
try {
  const sc = document.createElement("script");
  sc.textContent = `(() => { document.documentElement.setAttribute("data-asws", "1"); const W = window.WebSocket; if (!W || W.__as) return;
    const post = (k, u, m) => { try { window.postMessage({ __arcaSearchWS: 1, k, u, m }, "*"); } catch (e) {} };
    function H(url, prot) { const ws = prot === undefined ? new W(url) : new W(url, prot); post("open", url, "");
      ws.addEventListener("message", ev => post("msg", url, typeof ev.data === "string" ? ev.data : "[binary " + (ev.data.size || ev.data.byteLength || 0) + "]"));
      ws.addEventListener("close", ev => post("close", url, ev.code + " " + ev.reason));
      const send = ws.send; ws.send = function (d) { post("send", url, typeof d === "string" ? d : "[binary]"); return send.apply(this, arguments); };
      return ws; }
    H.prototype = W.prototype; ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(k => H[k] = W[k]); H.__as = 1;
    window.WebSocket = H; })();`;
  const put = () => {
    const t = document.head || document.documentElement; if (!t) return false;
    t.appendChild(sc); sc.remove();
    if (document.documentElement.getAttribute("data-asws")) wsHook = "페이지 스크립트";
    else hookViaUnsafe();   // 보안 정책(CSP)이 막으면 바로 다른 방식으로
    return true;
  };
  if (!put()) { const mo = new MutationObserver(() => { if (put()) mo.disconnect(); }); mo.observe(document, { childList: true, subtree: true }); }
} catch (e) { wsRecord({ k: "hook-fail", u: "", m: String(e), t: Date.now() }); hookViaUnsafe(); }
function hookViaUnsafe() {   // Tampermonkey의 unsafeWindow 로 페이지의 WebSocket 을 직접 감쌈 (Firefox는 exportFunction 필요)
  try {
    const UW = typeof unsafeWindow !== "undefined" ? unsafeWindow : null;
    if (!UW || !UW.WebSocket) { wsHook = "실패: unsafeWindow 없음"; return; }
    if (UW.WebSocket.__as) { wsHook = "이미 감쌈"; return; }
    const W = UW.WebSocket;
    const rec = (k, u, m) => wsRecord({ k, u: String(u).slice(0, 200), m: String(m || "").slice(0, 400), t: Date.now() }, String(m || ""));
    const H = function (url, prot) {
      const ws = prot === undefined ? new W(url) : new W(url, prot);
      rec("open", url, "");
      ws.addEventListener("message", ev => rec("msg", url, typeof ev.data === "string" ? ev.data : "[binary]"));
      ws.addEventListener("close", ev => rec("close", url, ev.code + " " + ev.reason));
      return ws;
    };
    const F = typeof exportFunction === "function" ? exportFunction(H, UW) : H;
    try { F.prototype = W.prototype; ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].forEach(k => { F[k] = W[k]; }); } catch {}
    UW.WebSocket = F;
    wsHook = "unsafeWindow" + (typeof exportFunction === "function" ? " + exportFunction" : "");
  } catch (e) { wsHook = "실패: " + e; }
}
function main() {

/* ============================== 설정 ============================== */
const BOARD = "characterai";
const BOARD_PATH = `/b/${BOARD}`;
const DEF = {
  autoStart: 1,       // 사이트 들어오면 바로 분석 (마크까지만)
  autoGap: 3,         // 마지막 분석 후 이 시간(분) 안에 페이지를 옮기면 다시 분석하지 않음 (차단 방지)
  autoMin: 30,        // 마지막 업데이트 후 이 시간(분)이 지나면 들어올 때 자동 업데이트
  refreshDays: 0,     // 0 = 마크(지난번 최신 글)까지만. N이면 최근 N일 글의 추천·댓글 수도 다시 갱신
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
if (!cfg.mig22) { cfg.refreshDays = 0; cfg.mig22 = 1; save(K.cfg, cfg); }
if (!cfg.mig17) { if (cfg.refreshDays >= 7) cfg.refreshDays = 1; cfg.glowCats = String(cfg.glowCats).replace("에셋/모듈봇", "에셋·모듈봇"); cfg.mig17 = 1; save(K.cfg, cfg); }   // 예전 기본값 정리
let posts = load(K.posts, {});          // id -> post
let meta = load(K.meta, { last: 0, fullPage: 0, fullDone: false });
let favs = new Set(load(K.fav, []));
const ui = Object.assign({ q: "", sort: "new", period: "all", ty: "", pl: "", feat: "", smode: "kw", view: "card", group: true, favOnly: false, bestOnly: false, dlOnly: false, resOnly: true, theme: "auto" }, load(K.ui, {}));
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
  busy = true; stopReq = false; posts = load(K.posts, posts); meta = load(K.meta, meta);
  GM_setValue("lock_v1", String(Date.now()));          // 다른 탭이 동시에 돌지 않게
  const cutoff = Date.now() - cfg.refreshDays * 864e5;
  // 마크 = 지난번 분석 때 가장 최신 글 번호. 자동 업데이트는 이 글이 나오는 쪽까지만 읽음
  if (meta.mark == null) meta.mark = Math.max(0, ...Object.keys(posts).map(Number));
  const mark = meta.mark;
  let added = 0, err = null, reached = false, top = mark;
  setStatus(mode === "full" ? "전체 수집 시작…" : `업데이트 중… (#${mark}까지)`);
  try {
   for (const best of [false]) {   // 개념글 목록(mode=best)은 아카가 일반 목록을 돌려줘서 안 씀 — 개념글은 추천 수로 판단
    const pk = best ? "bestPage" : "fullPage";
    let page = mode === "full" ? Math.max(1, meta[pk] || 1) : 1;
    for (; page <= cfg.fullMaxPages && !stopReq; page++) {
      const list = await fetchPage(page, best);
      if (!list.length) { reached = true; break; }
      if (best) list.forEach(p => { p.best = true; });
      const fresh = upsert(list); added += fresh;
      top = Math.max(top, ...list.map(p => p.id));
      GM_setValue("lock_v1", String(Date.now()));
      if (mode === "full") { meta[pk] = page + 1; }
      save(K.posts, posts); save(K.meta, meta);
      setStatus(`${mode === "full" ? "전체 수집" : "업데이트"} ${page}쪽 · 새 글 ${added}개${mode === "auto" ? ` (#${mark}까지)` : ""}`);
      if (mode === "auto") {
        if (list.some(p => p.id <= mark)) reached = true;   // 마크한 글이 나온 쪽 → 여기까지
        const oldest = Math.min(...list.map(p => Date.parse(p.d) || Date.now()));
        if (reached && (!cfg.refreshDays || oldest < cutoff)) break;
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
  meta.last = Date.now();
  // 마크까지 다 읽었을 때만 마크를 옮김 (중간에 끊기면 다음에 1쪽부터 다시 → 빈틈 없음)
  if (mode === "auto" && reached && top > mark) { meta.prevMark = mark; meta.mark = top; }
  save(K.meta, meta); save(K.posts, posts); GM_deleteValue("lock_v1");
  busy = false; markPage(); dataVer++;
  setStatus(err ? `⚠ ${err.message}` : `완료 · 새 글 ${added}개${mode === "auto" ? ` · 마크 #${meta.mark}` : ""}`, !!err);
  render();
}

/* ============================== 검색·정렬 ============================== */
const DAY = 864e5;
const PERIODS = { all: 0, w: 7, m: 30, q: 90, h: 180, y: 365, v3: -1 };   // v3 = 플러그인 API v3 이후
const V3_TS = Date.parse("2026-01-06");
const SORTS = { rel: "관련도순", new: "최신순", rate: "추천순", cm: "댓글순", view: "조회순", posts: "글 많은 순" };
const normCat = s => String(s || "").replace(/[\s·・ㆍ\/]+/g, "").toLowerCase();   // "에셋·모듈봇" = "에셋/모듈봇"
const glowSet = () => new Set(String(cfg.glowCats).split(",").map(normCat).filter(Boolean));
const resSet = () => new Set(String(cfg.resCats).split(",").map(normCat).filter(Boolean));
let _rs; const isRes = p => !!p.sg || (_rs || (_rs = resSet())).has(normCat(p.c));   // 기본 데이터 자료(sg)는 항상 자료
// 기본 데이터 글은 추천이 시리즈 합계라 글 수(sn)로 나눠서 판단
const isBest = p => !!p.best || (cfg.bestRate > 0 && p.r / (p.sn || 1) >= cfg.bestRate);
const glows = (p, set = glowSet()) => set.has(normCat(p.c)) && (isBest(p) || (cfg.glowRate > 0 && p.r >= cfg.glowRate));
const VER_RE = /(?:^|[^\d.])v?(\d+(?:\.\d+){1,3})(?![\d.])/i;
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
    const top = g.ps[0], old = g.ps[g.ps.length - 1];
    Object.assign(g, {
      id: top.id, t: top.t, a: top.a, c: top.c, ty: top.ty, pl: top.pl, sk: seriesKey(top),
      f: [...new Set(g.ps.flatMap(p => p.f))],
      best: g.ps.some(isBest), nw: !!meta.prevMark && g.ps.some(p => p.id > meta.prevMark), res: g.ps.some(isRes), glow: g.ps.some(p => glows(p)),
      d: top.d, ts: Date.parse(top.d) || 0,
      r: g.ps.reduce((s, p) => s + p.r, 0), cm: g.ps.reduce((s, p) => s + p.cm, 0), v: g.ps.reduce((s, p) => s + p.v, 0),
      first: g.ps.length > 1 && !old.tu && old.t !== top.t ? old.t : "", firstId: old.id,
      vers: [...g.ps].reverse().map(p => !p.tu && (p.t.match(VER_RE) || [])[1]).filter(Boolean).filter((v, i, a) => v !== a[i - 1]),
    });
    g.dl = [...new Set(g.ps.flatMap(p => p.dl || []))]; g.gone = g.ps.every(p => p.gone);
    g.body = bodies.get(top.id) || bodies.get(g.ps.find(p => bodies.has(p.id))?.id) || "";
    g.hay = (g.ps.map(p => p.t + " " + (bodies.get(p.id) || "")).join(" ") + ` ${g.a} ${g.c} ${g.ty} ${g.pl} ${g.f.join(" ")}`).toLowerCase();
    g.hayc = g.hay.replace(/\s+/g, "");
  }
  return [...map.values()];
}

/* ---------- 검색 문법 (원래 검색기와 같음) ---------- */
// 띄어쓰기=하나라도 · "구문" · -빼기 · +필수 · A OR B / A|B · 종류: 플랫폼: 기능: · after: before:
const FIELD = { "종류": "ftype", "type": "ftype", "플랫폼": "fplat", "platform": "fplat", "기능": "ffeat", "feature": "ffeat", "tag": "ffeat", "태그": "ffeat",
  "after": "after", "이후": "after", "since": "after", "before": "before", "이전": "before" };
function normDate(s) {
  const m = String(s).match(/^(\d{4})(?:[-.\/](\d{1,2}))?(?:[-.\/](\d{1,2}))?$/);
  return m ? `${m[1]}-${(m[2] || "01").padStart(2, "0")}-${(m[3] || "01").padStart(2, "0")}` : "";
}
const pcache = new Map();
function parseQuery(q) {
  if (pcache.has(q)) return pcache.get(q);
  const P = { should: [], must: [], not: [], or: [], ftype: [], fplat: [], ffeat: [], after: "", before: "", toks: [], semText: "", ops: false, bad: [] };
  const raw = [], re = /([+-]?)(?:([^\s:"+-][^\s:"]*):)?(?:"([^"]*)"?|([^\s"]+))/g;
  let m;
  while ((m = re.exec(q))) {
    if (!m[0]) { re.lastIndex++; continue; }
    let key = (m[2] || "").toLowerCase(), val = m[3] !== undefined ? m[3] : (m[4] || ""), phrase = m[3] !== undefined;
    if (key && !FIELD[key]) { val = m[2] + ":" + val; key = ""; }
    raw.push({ sign: m[1], key, val, phrase });
  }
  const items = [];
  for (const t of raw) {
    if (!t.sign && !t.key && !t.phrase && (t.val === "OR" || t.val === "|")) { if (items.length) items[items.length - 1].orNext = true; continue; }
    if (!t.key && !t.phrase && t.val.includes("|") && t.val.length > 1) {
      const parts = t.val.split("|").filter(Boolean);
      parts.forEach((p, k) => items.push({ sign: k ? "" : t.sign, key: "", val: p, phrase: false, orNext: k < parts.length - 1 }));
      continue;
    }
    items.push({ ...t, orNext: false });
  }
  let group = null;
  for (const it of items) {
    const v = it.val.toLowerCase().trim();
    if (it.key) {
      const f = FIELD[it.key];
      if (f === "after" || f === "before") { const d = normDate(it.val); if (d) P[f] = d; else P.bad.push(it.key + ":" + it.val); }
      else if (v) P[f].push(v);
      P.ops = true; group = null; continue;
    }
    if (!v || /^[-+|]+$/.test(v)) continue;
    const term = { t: v, exact: it.phrase };
    if (group) { group.push(term); if (!it.orNext) { P.or.push(group); group = null; } continue; }
    if (it.orNext && it.sign !== "-") { group = [term]; continue; }
    if (it.sign === "-") P.not.push(term);
    else if (it.sign === "+" || it.phrase) P.must.push(term);
    else P.should.push(term);
  }
  if (group) { if (group.length > 1) P.or.push(group); else P.should.push(group[0]); }
  if (P.must.length || P.not.length || P.or.length) P.ops = true;
  P.toks = [...new Set([...P.should, ...P.must, ...P.or.flat()].map(x => x.t))];
  P.semText = [...P.should, ...P.must, ...P.or.flat()].map(x => x.t).join(" ");
  P.any = P.toks;   // 하이라이트용
  pcache.set(q, P);
  return P;
}
const hasTerm = (g, x) => {
  if (x.exact) return g.hay.includes(x.t);
  if (g.hay.includes(x.t)) return true;
  const c = x.t.replace(/\s+/g, "");
  return c.length >= 2 && g.hayc.includes(c);
};
function opOk(g, P) {
  for (const x of P.must) if (!hasTerm(g, x)) return false;
  for (const x of P.not) if (hasTerm(g, x)) return false;
  for (const grp of P.or) if (!grp.some(x => hasTerm(g, x))) return false;
  if (P.ftype.length && !P.ftype.some(v => g.ty.toLowerCase().includes(v))) return false;
  if (P.fplat.length && !P.fplat.some(v => g.pl.toLowerCase().includes(v))) return false;
  if (P.ffeat.length && !P.ffeat.some(v => g.f.some(f => f.toLowerCase().includes(v)))) return false;
  const d = (g.d || "").slice(0, 10);
  if (P.after && d && d < P.after) return false;
  if (P.before && d && d > P.before) return false;
  return true;
}
function kwScore(g, toks) {
  let s = 0;
  const tl = g.t.toLowerCase();
  for (const w of toks) {
    if (tl.includes(w)) s += 3; else if (g.hay.includes(w)) s += 1;
    else { const c = w.replace(/\s+/g, ""); if (c.length >= 2 && g.hayc.includes(c)) s += .5; }
  }
  return s;
}

/* ---------- 검색 상태 (의미·AI·비슷한 자료) ---------- */
const S = { emb: new Map(), embModel: "", semScores: null, semFor: "", order: null, jev: null, override: null, simTo: null, aiMsg: "" };
const relAvailable = q => !!(parseQuery(q).toks.length || (S.semScores && S.semFor === q) || S.simTo || (S.order && S.order.q === q));
function results(over) {
  const U = over ? Object.assign({}, ui, over) : ui;   // over: 특정 필터만 빼고 계산할 때 (칩 개수용)
  const q = U.q.trim(), P = parseQuery(q);
  const per = PERIODS[U.period] || 0;
  const since = per === -1 ? V3_TS : per ? Date.now() - per * DAY : 0;
  const base = g => (!since || g.ts >= since) && (!U.ty || g.ty === U.ty) && (!U.pl || g.pl === U.pl) && (!U.feat || g.f.includes(U.feat)) &&
    (!U.favOnly || favs.has(g.id)) && (!U.bestOnly || g.best) && (!U.dlOnly || g.dl.length) && (!U.resOnly || g.res);
  let gs;
  if (S.simTo && S.emb.has(S.simTo)) {          // 비슷한 자료: 임베딩 가까운 순
    const v = S.emb.get(S.simTo);
    gs = groups().filter(g => S.emb.has(g.sk) && base(g));
    for (const g of gs) g.score = g.sk === S.simTo ? 2 : dot(S.emb.get(g.sk), v);
    return gs.sort((a, b) => b.score - a.score).slice(0, 150);
  }
  const toks = S.override?.q === q ? S.override.toks : P.toks;
  gs = groups().filter(g => base(g) && opOk(g, P));
  for (const g of gs) g.score = toks.length ? kwScore(g, toks) : 0;
  if (q && S.semScores && S.semFor === q) {     // 하이브리드: 키워드 순위 + 의미 순위 (RRF)
    const kwR = new Map(gs.filter(g => g.score > 0).sort((a, b) => b.score - a.score).map((g, i) => [g, i]));
    const semR = new Map(gs.filter(g => S.semScores.has(g.sk)).sort((a, b) => S.semScores.get(b.sk) - S.semScores.get(a.sk)).map((g, i) => [g, i]));
    gs = gs.filter(g => kwR.has(g) || (semR.has(g) && semR.get(g) < 300));
    for (const g of gs) g.score = (kwR.has(g) ? 1 / (60 + kwR.get(g)) : 0) + (semR.has(g) ? 1 / (60 + semR.get(g)) : 0);
  } else if (toks.length) gs = gs.filter(g => g.score > 0);
  if (q && S.order && S.order.q === q) for (const g of gs) if (S.order.map.has(g.sk)) g.score = 1000 - S.order.map.get(g.sk);   // 재정렬·AI 순서
  const sort = U.sort === "rel" && !relAvailable(q) ? "new" : U.sort;
  const by = { new: g => g.ts, rate: g => g.r, cm: g => g.cm, view: g => g.v, posts: g => g.ps.length, rel: g => (g.score || 0) * 1e3 + Math.log1p(g.r) * (S.order?.q === q || S.semFor === q ? 0 : 1) };
  const f = by[sort] || by.new;
  return gs.sort((a, b) => f(b) - f(a) || b.ts - a.ts);
}
const dot = (a, b) => { let d = 0; for (let k = 0; k < a.length; k++) d += a[k] * b[k]; return d; };

/* ---------- 외부 API (Voyage 임베딩·재정렬, Jev) — GM_xmlhttpRequest 로 CORS 우회 ---------- */
const ai = Object.assign({ vmodel: "voyage-4-large", rerank: false, jprov: "openrouter", jmodel: "", jurl: "", remember: false, embAll: false }, load("ai_v1", {}));
const keys = Object.assign({ v: "", j: "" }, ai.remember ? load("keys_v1", {}) : {});
const saveAi = () => { save("ai_v1", ai); if (ai.remember) save("keys_v1", keys); else GM_deleteValue("keys_v1"); };
function gmJSON(url, body, key) {
  return new Promise((res, rej) => GM_xmlhttpRequest({
    method: "POST", url, data: JSON.stringify(body), timeout: 120000,
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    onload: r => { let j = {}; try { j = JSON.parse(r.responseText); } catch {} r.status >= 200 && r.status < 300 ? res(j) : rej(new Error(`HTTP ${r.status}: ${j.detail || j.error?.message || j.message || r.responseText.slice(0, 160)}`)); },
    onerror: () => rej(new Error("연결 실패 (네트워크 또는 주소 확인)")), ontimeout: () => rej(new Error("시간 초과")),
  }));
}
const voyage = (path, body) => { if (!keys.v) throw new Error("⚙ 설정에서 Voyage 키를 먼저 넣어주세요."); return gmJSON("https://api.voyageai.com/v1/" + path, body, keys.v).catch(e => { throw new Error("Voyage " + e.message); }); };
const JEV_URL = { openrouter: "https://openrouter.ai/api/alpha/decisions", typesafe: "https://api.typesafe.ai/v1/systemone" };
const JEV_DEFAULT_MODEL = { openrouter: "~typesafe/jev-latest", typesafe: "jev-latest", custom: "jev-latest" };
async function jev(stateText, questions) {
  const url = ai.jprov === "custom" ? ai.jurl.trim() : JEV_URL[ai.jprov];
  if (!url) throw new Error("Jev 주소를 입력하세요.");
  if (!keys.j) throw new Error("⚙ 설정에서 Jev 키를 먼저 넣어주세요.");
  const j = await gmJSON(url, { model: ai.jmodel.trim() || JEV_DEFAULT_MODEL[ai.jprov], state: stateText, questions }, keys.j).catch(e => { throw new Error("Jev " + e.message); });
  if (!j.answers) throw new Error("Jev 응답에 answers가 없어요: " + JSON.stringify(j).slice(0, 200));
  return j.answers;
}
const normv = v => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; return Float32Array.from(v, x => x / n); };
const docText = g => [...new Set([g.t, g.first, ...g.ps.slice(1, 5).filter(p => !p.tu).map(p => p.t)].filter(Boolean))].join(" / ")
  + ` [${g.ty} · ${g.pl || "기타"}${g.f.length ? " · " + g.f.join(" ") : ""}]` + (g.body ? " " + g.body.slice(0, 300).replace(/\s+/g, " ") : "");

/* ---------- 임베딩 저장소 (IndexedDB, 모델별) ---------- */
function edb() {
  return edb.p || (edb.p = new Promise((res, rej) => {
    const r = indexedDB.open("arca-search-emb", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("e");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
async function embLoad() {
  S.emb = new Map(); S.embModel = ai.vmodel;
  try {
    const d = await edb(), pre = ai.vmodel + "\u0001";
    await new Promise(r => {
      const q = d.transaction("e").objectStore("e").openCursor(IDBKeyRange.bound(pre, pre + "￿"));
      q.onsuccess = () => { const c = q.result; if (!c) return r(); S.emb.set(c.key.slice(pre.length), c.value); c.continue(); };
      q.onerror = r;
    });
  } catch {}
}
async function embPut(entries) {
  try {
    const d = await edb();
    await new Promise(r => { const t = d.transaction("e", "readwrite"), st = t.objectStore("e"); for (const [k, v] of entries) st.put(v, ai.vmodel + "\u0001" + k); t.oncomplete = t.onerror = r; });
  } catch {}
}
async function embClear() {
  try { const d = await edb(); await new Promise(r => { const t = d.transaction("e", "readwrite"); t.objectStore("e").clear(); t.oncomplete = t.onerror = r; }); } catch {}
  S.emb = new Map(); S.semScores = null;
}
let embBusy = false;
async function embBuild() {   // 아직 임베딩 없는 자료만 (기본: 자료 탭 글만)
  if (embBusy) return; embBusy = true;
  try {
    if (S.embModel !== ai.vmodel) await embLoad();
    const todo = [...new Map(groups().filter(g => (ai.embAll || g.res) && !S.emb.has(g.sk)).map(g => [g.sk, g])).values()];
    for (let i = 0; i < todo.length; i += 128) {
      const part = todo.slice(i, i + 128);
      embMsg(`임베딩 만드는 중… ${Math.min(i + 128, todo.length)}/${todo.length}`);
      const j = await voyage("embeddings", { model: ai.vmodel, input: part.map(docText), input_type: "document", output_dimension: 512 });
      const ent = j.data.map((d, k) => [part[d.index ?? k].sk, normv(d.embedding)]);
      ent.forEach(([k, v]) => S.emb.set(k, v));
      await embPut(ent);
    }
    embMsg(todo.length ? `완료 · ${todo.length}개 새로 만듦` : "새로 만들 자료가 없어요 (이미 다 있음)");
  } catch (e) { embMsg("⚠ " + e.message, true); }
  embBusy = false; render();
}
function embExport() {
  const ks = [...S.emb.keys()], bin = new Int8Array(ks.length * 512);
  ks.forEach((k, i) => { const v = S.emb.get(k); for (let d = 0; d < 512; d++) bin[i * 512 + d] = Math.max(-127, Math.min(127, Math.round(v[d] * 127 * 8))); });
  let s = ""; const u = new Uint8Array(bin.buffer); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  const blob = new Blob([JSON.stringify({ model: ai.vmodel, dim: 512, scale: 127 * 8, keys: ks, data: btoa(s) })], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `arca-emb-${ai.vmodel}-${ks.length}.json`; a.click();
}
async function embImport(file) {
  try {
    const J = JSON.parse(await file.text());
    const raw = atob(J.data), u = new Int8Array(raw.length); for (let i = 0; i < raw.length; i++) u[i] = (raw.charCodeAt(i) << 24) >> 24;
    ai.vmodel = J.model; saveAi(); await embLoad();
    const ent = J.keys.map((k, i) => [k, normv(Array.from(u.subarray(i * 512, i * 512 + 512), x => x / J.scale))]);
    ent.forEach(([k, v]) => S.emb.set(k, v)); await embPut(ent);
    embMsg(`가져오기 완료 · ${ent.length}개 (${J.model})`); render();
  } catch (e) { embMsg("⚠ 가져오기 실패: " + e.message, true); }
}
const qCache = new Map();
async function queryVec(text) {
  const k = ai.vmodel + "|" + text;
  if (!qCache.has(k)) { const j = await voyage("embeddings", { model: ai.vmodel, input: [text], input_type: "query", output_dimension: 512 }); qCache.set(k, normv(j.data[0].embedding)); }
  return qCache.get(k);
}
let seq = 0;
async function semantic(quiet) {   // quiet: AI 검색 중간 단계일 때 안내 생략
  const q = ui.q.trim(), text = S.override?.q === q ? S.override.sem : parseQuery(q).semText;
  const say = m => { if (!quiet) aiOut(m); return false; };
  if (!q) return say(`검색어를 입력하세요.`);
  if (!text) return say(`의미 검색할 단어가 없어요. (필터·빼기만 있으면 키워드 결과 그대로예요)`);
  if (!S.emb.size) return say(`아직 임베딩이 없어요. ⚙ 설정 → <b>의미 검색 준비</b>를 눌러 주세요.`);
  if (!keys.v) return say(`의미 검색은 검색어를 Voyage로 바꿔야 해서 <b>Voyage 키</b>가 필요해요 (⚙ 설정).`);
  const my = ++seq;
  try {
    if (!quiet) aiOut("의미 검색 중…");
    const v = await queryVec(text);
    if (my !== seq) return false;
    const m = new Map(); for (const [k, e] of S.emb) m.set(k, dot(e, v));
    S.semScores = m; S.semFor = q;
    if (!(S.override?.q === q)) S.order = null;
    if (ai.rerank && !(S.override?.q === q)) {
      const top = results().slice(0, 60);
      if (top.length) {
        const j = await voyage("rerank", { model: "rerank-2.5", query: text, documents: top.map(docText), top_k: top.length });
        if (my !== seq) return false;
        S.order = { q, map: new Map(j.data.map((d, i) => [top[d.index].sk, i])) };
      }
    }
    if (!quiet) aiOut(`<b>의미 검색</b> · 뜻이 비슷한 자료까지 ${ai.rerank ? "(재정렬 적용)" : ""}`);
    shown = cfg.pageSize; render();
    return true;
  } catch (e) { say(`⚠ ${esc(e.message)}`); return false; }
}

/* ---------- AI 검색 (Jev): 문장 → 분류 고르기 → 검색 → 후보 순서 매기기 ---------- */
const ANY = "상관없음";
const DESC = {
  "Risu": "RisuAI(리스)용 자료", "Risu 포크": "포켓리스·로컬리스 등 리스 포크 클라이언트용", "NAI": "NovelAI 이미지 생성(그림체 등)", "실리": "SillyTavern용",
  "SD": "Stable Diffusion/ComfyUI", "플러그인": "리스 플러그인(.js)", "모듈": "리스 모듈(.risum), 상태창 등", "정규식": "정규식 스크립트",
  "로어북": "로어북", "프리셋": "모델/프롬프트 프리셋, 탈옥", "프롬프트/지침": "프롬프트·지시문", "CSS/테마": "화면 꾸미기 CSS·테마",
  "그림체/이미지 프롬프트": "이미지 생성용 그림체·태그", "에셋/이미지": "캐릭터 이미지·에셋 파일", "봇/DLC": "캐릭터 봇, 봇 확장 DLC",
  "툴/앱/사이트": "별도 프로그램·웹사이트·확장 프로그램", "가이드/팁": "설명·강좌", "Risu 포크(클라이언트)": "포크 클라이언트 프로그램 자체",
};
const STOP = new Set("찾아줘 찾아 줘 추천 추천해줘 알려줘 있어 있나 있음 좀 그 거 것 같은 좋은 쓸 쓸만한 할 하는 해주는 되는 수 있는 나 내가 어떤 뭐 뭔가 혹시 그런 이런 저런 자료 만한".split(" "));
const sentenceKeywords = q => [...new Set(q.toLowerCase().replace(/[?!.,~]/g, " ").split(/\s+/)
  .map(w => w.replace(/(에서|으로|해줘|하는|해주는|이랑|랑|을|를|이|가|은|는|에|로|도|만|의)$/, "")).filter(w => w.length >= 2 && !STOP.has(w)))];
function choiceQ(instructions, values) {
  const criteria = { [ANY]: "요청에서 특정하지 않았거나 확실하지 않음" };
  for (const v of values) if (v && v !== "기타") criteria[v] = DESC[v] || null;
  return { type: "choice", instructions, criteria };
}
const pct = p => { const v = (p || 0) * 100; return (v > 0 && v < 1 ? "<1" : Math.round(v)) + "%"; };
let aiSeq = 0;
async function aiSearch() {
  const q = ui.q.trim();
  if (!q) return aiOut(`찾고 싶은 걸 문장으로 입력하세요. 예: "리스에서 쓸 장기기억 플러그인 추천"`);
  const P = parseQuery(q), sent = P.semText;
  if (!sent) { aiOut(`문장 없이 연산자·필터만 있어서 키워드 결과 그대로예요.`); return render(); }
  const kws = sentenceKeywords(sent);
  const ov = S.override = { q, toks: kws.length ? kws : P.toks, sem: sent };
  const my = ++aiSeq, stale = () => my !== aiSeq || S.override !== ov || ui.q.trim() !== q;
  S.order = null; S.jev = null; shown = cfg.pageSize;
  const ALL_PLAT = PLATS.map(p => p[0]), ALL_TYPE = TYPES.map(t => t[0]), ALL_FEAT = FEATS.map(f => f[0]);
  if (!keys.j) {
    render();
    const semOk = S.emb.size && keys.v ? await semantic(true) : false;
    if (stale()) return;
    return aiOut(`AI 검색은 <b>Jev 키</b>가 필요해요 (⚙ 설정). 지금은 문장에서 뽑은 검색어(<b>${esc(ov.toks.join(", "))}</b>)${semOk ? "와 의미 검색" : ""}으로만 찾았어요.`);
  }
  aiOut(`1/3 Jev가 문장 해석 중…`);
  try {
    const a = await jev(sent, {
      platform: choiceQ("이 검색 요청이 찾는 자료는 어느 플랫폼용인가? 사용자가 말하거나 강하게 암시한 경우만 고르고, 아니면 상관없음.", ALL_PLAT),
      type: choiceQ("이 검색 요청이 찾는 자료의 종류는? 사용자가 말하거나 강하게 암시한 경우만 고르고, 아니면 상관없음.", ALL_TYPE),
      feature: choiceQ("이 검색 요청이 원하는 핵심 기능은? 해당하는 게 없으면 상관없음.", ALL_FEAT),
      date: { type: "choice", instructions: "요청이 원하는 자료 시기는?", criteria: { [ANY]: "시기 언급 없음", v3: "최신 플러그인(플러그인 API v3, 2026년 이후)을 원함", q: "최근 3개월 자료를 원함", h: "최근 6개월 자료를 원함" } },
    });
    if (stale()) return;
    const pick = (ans, allowed) => { if (!ans || !ans.choice || ans.choice === ANY) return ""; const p = ans.probabilities?.[ans.choice] ?? ans.confidence ?? 0; return p >= .5 && allowed.includes(ans.choice) ? ans.choice : ""; };
    ui.pl = pick(a.platform, ALL_PLAT); ui.ty = pick(a.type, ALL_TYPE); ui.feat = pick(a.feature, ALL_FEAT); ui.period = pick(a.date, ["v3", "q", "h"]) || "all";
    const why = ["platform", "type", "feature", "date"].map(k => a[k]?.choice && a[k].choice !== ANY ? `${k === "date" ? PERIOD_L[a[k].choice] || a[k].choice : a[k].choice} ${pct(a[k].probabilities?.[a[k].choice])}` : "").filter(Boolean).join(" · ");
    render();
    aiOut(`2/3 ${S.emb.size && keys.v ? "키워드 + 의미 검색 중…" : "키워드로 찾는 중… (임베딩이 없어서 의미 검색은 건너뜀)"}`);
    if (S.emb.size && keys.v) await semantic(true);
    if (stale()) return;
    let cand = results();
    if (cand.length < 3 && (ui.ty || ui.feat)) { ui.ty = ""; ui.feat = ""; cand = results(); }
    const top = cand.slice(0, 120);
    if (!top.length) return aiOut(`맞는 자료를 못 찾았어요. 다르게 표현해 보세요. <small>Jev 판단: ${esc(why)}</small>`);
    aiOut(`3/3 Jev가 후보 ${top.length}개를 순서 매기는 중…`);
    const criteria = { "없음": "후보 중 요청에 맞는 자료가 없음" };
    top.forEach(g => { criteria["#" + g.id] = `${g.t}${g.first ? " / 첫 글: " + g.first : ""} [${g.ty} · ${g.pl || "기타"}${g.f.length ? " · " + g.f.join(" ") : ""}]`; });
    const b = await jev(sent, { best: { type: "choice", instructions: "사용자의 검색 요청에 가장 잘 맞는 자료는? 제목과 분류만 보고 판단.", criteria } });
    if (stale()) return;
    const probs = b.best?.probabilities || {};
    const order = top.map((g, i) => ({ g, i, p: probs["#" + g.id] || 0 })).sort((x, y) => (y.p - x.p) || (x.i - y.i));
    S.order = { q, map: new Map(order.map((x, i) => [x.g.sk, i])) };
    S.jev = { q, map: new Map(order.map(x => [x.g.sk, x.p])) };
    ui.sort = "rel"; shown = cfg.pageSize; saveUi(); render(); $("#list").scrollTop = 0;
    const none = probs["없음"] || 0;
    aiOut(`<b>AI 검색</b> · 후보 ${top.length}개를 Jev 확률순으로 정렬 (카드의 % = Jev가 고른 확률)${none >= .3 ? ` · <span class="err">"맞는 자료 없음" ${pct(none)}</span>` : ""}<br><small>Jev 판단: ${esc(why || "-")} · 검색어: ${esc(ov.toks.join(", "))}</small>`);
  } catch (e) { if (!stale()) aiOut(`⚠ ${esc(e.message)}`); }
}
async function runSearch(mode) {
  ui.smode = mode; saveUi();
  aiSeq++; S.simTo = null; shown = cfg.pageSize;
  if (mode === "kw") { S.override = null; S.semFor = ""; S.order = null; S.jev = null; aiOut(""); render(); }
  else if (mode === "sem") { S.override = null; S.order = null; S.jev = null; render(); await semantic(false); }
  else await aiSearch();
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
.pn{position:relative;background:var(--bg);width:min(860px,100%);height:min(94vh,100%);border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.3)}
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
.b.new{background:#e5484d;color:#fff;font-weight:700;letter-spacing:.3px}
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
.set{padding:6px 14px 20px;max-width:760px;margin:0 auto}
.set h3{font-size:13px;color:var(--tx2);margin:18px 0 8px;font-weight:600}
.sg{background:var(--sf);border:1px solid var(--bd);border-radius:12px;overflow:hidden}
.si{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-bottom:1px solid var(--bd);font-size:13.5px}
.si:last-child{border-bottom:0}
.si small{display:block;color:var(--tx3);font-size:11.5px}
.si input[type=number]{width:80px;padding:5px 8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);text-align:right}
.si input[type=text],.si input[type=password]{width:100%;padding:6px 8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);margin-top:6px}
.si.col{display:block}
.sa{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sa .btn{font-size:13px}
.btn.dng{color:#c0392b}
textarea{width:100%;height:200px;margin-top:8px;font:11px monospace;border:1px solid var(--bd);border-radius:8px;background:var(--sf);color:var(--tx);padding:8px}

/* 검색 방식 · 도움말 */
.sm3{display:inline-flex;border:1px solid var(--bd);border-radius:10px;overflow:hidden;flex:none;background:var(--sf)}
.sm3 button{border:0;background:transparent;padding:7px 12px;font-size:13px;color:var(--tx2)}
.sm3 button+button{border-left:1px solid var(--bd)}
.sm3 button.on{background:var(--acb);color:var(--ac);font-weight:600}
@media(max-width:700px){.sr{flex-wrap:wrap;gap:6px}.qw{flex:1 1 0;min-width:0}.ib{padding:4px 6px}.sm3{order:3;width:100%}.sm3 button{flex:1;padding:6px}#vsw [data-view=tile]{display:none}}
.help{position:absolute;z-index:5;left:12px;right:12px;top:56px;max-width:620px;max-height:70vh;overflow:auto;background:var(--sf);border:1px solid var(--bd);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:14px 16px;font-size:13px}
.help h3{margin:0 0 8px;font-size:15px}.help h4{margin:14px 0 6px;font-size:13px;color:var(--tx2)}
.help table{border-collapse:collapse;width:100%}.help td{padding:5px 6px;border-bottom:1px solid var(--bd);vertical-align:top}
.help td:first-child{white-space:nowrap;width:1%}
@media(max-width:700px){.help table,.help tbody,.help tr,.help td{display:block;width:auto!important}.help td{border:0;padding:2px 0}.help tr{border-bottom:1px solid var(--bd);padding:6px 0}}
.ex{border:1px solid var(--bd);background:var(--bg);border-radius:6px;padding:2px 8px;font:12.5px monospace;color:var(--ac)}
.vals{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
code{background:var(--sf2);border-radius:4px;padding:0 4px;font-size:12px}
.aio{margin:8px 10px 0;padding:10px 32px 10px 12px;background:var(--acb);border-radius:10px;font-size:13px;position:relative;line-height:1.5}
.aio small{color:var(--tx2)}
.aio .x{position:absolute;right:6px;top:6px;border:0;background:transparent;color:var(--tx2);font-size:14px}
.err{color:#c0392b}
.b.jev{background:#ece5ff;color:#5b3fc4;font-weight:600}
.w.dark .b.jev{background:#2d2353;color:#c9b8ff}
.quick{display:flex;flex-wrap:wrap;gap:6px;padding:4px 14px 6px}
.quick .chip{font-size:12.5px}
.first,.vers{margin-top:4px;font-size:12px;color:var(--tx3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.first a{color:var(--tx2)}
.simb{border:0;background:transparent;color:var(--ac);font-size:12px;padding:0}
.totop{position:absolute;right:16px;bottom:60px;z-index:4;border:1px solid var(--bd);background:var(--sf);border-radius:999px;padding:8px 12px;box-shadow:0 4px 12px rgba(0,0,0,.18);font-size:13px}
.vsw{display:inline-flex;border:1px solid var(--bd);border-radius:999px;overflow:hidden;flex:none}
.vsw button{border:0;background:var(--sf);padding:5px 10px;font-size:13px;color:var(--tx2)}
.vsw button.on{background:var(--acb);color:var(--ac)}
/* 한 줄 보기 */
.list.compact .it{margin:0;border-radius:0;border-width:0 0 1px;padding:8px 12px;display:flex;align-items:center;gap:8px}
.list.compact .it .top{flex:1;min-width:0;align-items:center}
.list.compact .tt{-webkit-line-clamp:1;font-weight:500;font-size:13.5px}
.list.compact .tags,.list.compact .pv,.list.compact .first,.list.compact .vers,.list.compact .sbtn,.list.compact .ser{display:none}
.list.compact .mt{margin:0;flex:none;gap:8px}
.list.compact .mt .au,.list.compact .mt .x2,.list.compact .simb{display:none}
.list.compact .cty{display:inline}
.cty{display:none;flex:none;font-size:11.5px;color:var(--tx3)}
.list.compact .top{display:contents}.list.compact .tt{flex:1;min-width:0}.list.compact .mt{order:3}.list.compact .fav{order:9}
@media(max-width:700px){.list.compact .cty{display:none}.list.compact .it{gap:6px;padding:9px 10px}}
/* 타일 보기 */
.list.tile{display:grid;align-content:start;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;padding:10px}
.list.tile .it{margin:0;display:flex;flex-direction:column}
.list.tile .pv{-webkit-line-clamp:3}
.list.tile .more,.list.tile .quick,.list.tile .rh,.list.tile .empty,.list.tile .aio{grid-column:1/-1}
/* 본문 영역: 모바일 = 세로, PC = 왼쪽 사이드바 */
.mainw{flex:1;display:flex;flex-direction:column;min-height:0;position:relative}
.side{background:var(--sf);border-bottom:1px solid var(--bd);padding:10px 12px 12px;max-height:48vh;overflow:auto}
.pcbar{display:none}
@media(min-width:1000px){
  .pn{width:min(1320px,96vw);height:92vh}
  .mainw{flex-direction:row}
  .pn .side[hidden]{display:block!important}
  .side{width:260px;flex:none;max-height:none;border-bottom:0;border-right:1px solid var(--bd);padding:12px 14px}
  #filt{display:none}
  .chips{gap:5px}
  .side .chip{font-size:12.5px}
  .bar .pcbar{display:inline-flex}
}

/* 튜토리얼 */
.tut{position:fixed;inset:0;z-index:2147483647}
.tut .hole{position:fixed;border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.6);transition:all .25s ease;pointer-events:none;outline:2px solid #fff}
.tut .bub{position:fixed;width:min(340px,calc(100vw - 24px));background:var(--sf);color:var(--tx);border-radius:14px;padding:16px 16px 12px;box-shadow:0 12px 40px rgba(0,0,0,.35);transition:top .25s ease,left .25s ease}
.tut .bub h4{margin:0 0 6px;font-size:15px}
.tut .bub p{margin:0;font-size:13.5px;line-height:1.6;color:var(--tx2)}
.tut .bub p b{color:var(--tx)}
.tut .nav2{display:flex;align-items:center;gap:8px;margin-top:14px}
.tut .dots{flex:1;display:flex;gap:4px}
.tut .dots i{width:6px;height:6px;border-radius:50%;background:var(--bd)}
.tut .dots i.on{background:var(--ac);width:16px;border-radius:3px}
.tut .skip{border:0;background:transparent;color:var(--tx3);font-size:13px;padding:6px}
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
          <div class="sm3" id="smode"><button data-smode="kw" title="입력하는 대로 바로 찾기">검색</button><button data-smode="sem" title="뜻이 비슷한 것까지 (Voyage 키)">의미</button><button data-smode="ai" title="문장으로 찾기 (Jev 키)">AI</button></div>
          <button class="ib" id="helpBtn" title="검색 팁 (?)">ⓘ</button>
          <button class="ib" id="close" title="닫기 (Esc)">✕</button>
        </div>
        <div class="help" id="help" hidden></div>
        <div class="bar">
          <button class="pill" id="filt">필터</button>
          <select class="pill" id="sort"></select>
          <select class="pill" id="period"></select>
          <span class="sep"></span>
          <button class="pill" id="resOnly" title="자료성 말머리 글만 (끄면 잡담도 보임)">📦 자료만</button>
          <button class="pill" id="bestOnly" title="추천 많은 글(개념글)만">🏅 개념글</button>
          <button class="pill" id="dlOnly" title="파일·다운로드 링크 있는 글만">📎 다운로드</button>
          <button class="pill" id="favOnly">★ 즐겨찾기</button>
          <span class="vsw" id="vsw"><button data-view="card" title="카드">☰</button><button data-view="compact" title="한 줄">≡</button><button data-view="tile" title="타일">▦</button></span>
        </div>
      </div>
      <div class="mainw" id="mainw">
        <aside class="side" id="fsheet" hidden>
          <div class="fg"><h4>종류</h4><div class="chips" id="ty"></div></div>
          <div class="fg"><h4>플랫폼</h4><div class="chips" id="pl"></div></div>
          <div class="fg"><h4>기능</h4><div class="chips" id="ft"></div></div>
          <div class="fg"><h4>키워드 <span style="font-weight:400;color:var(--tx3)">· 누르면 검색어에 추가</span></h4><div class="chips" id="kw"></div></div>
          <div class="fsf">
            <label class="tg"><input type="checkbox" id="group"> 버전·회차 글 묶어 보기</label>
            <button class="lnk" id="freset">필터 초기화</button>
          </div>
        </aside>
        <div class="bd list" id="list"></div>
        <button class="totop" id="totop" hidden>↑ 맨 위로</button>
      </div>
      <div class="bd" id="settings" hidden>
        <div class="set">
          <h2 style="font-size:17px;margin:14px 0 0">⚙ 설정</h2>
          <h3>업데이트</h3>
          <div class="sg">
            <div class="si"><span>들어오면 바로 분석<small>1=켬, 0=끔 · 지난번 마크한 글까지만 읽어요</small></span><input type="number" data-cfg="autoStart"></div>
            <div class="si"><span>다시 분석까지 최소 간격 (분)<small>글을 연달아 열 때 매번 분석하지 않게 (차단 방지)</small></span><input type="number" data-cfg="autoGap"></div>
            <div class="si"><span>머무는 동안 자동 업데이트 간격 (분)<small>0이면 끔</small></span><input type="number" data-cfg="autoMin"></div>
            <div class="si"><span>추천·댓글 수 다시 읽을 기간 (일)<small>0이면 마크까지만 (가장 빠름)</small></span><input type="number" data-cfg="refreshDays"></div>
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
          <h3>의미 검색 · AI 검색 <span style="font-weight:400;color:var(--tx3)">(선택 · 키 없어도 키워드 검색은 다 돼요)</span></h3>
          <div class="sg">
            <div class="si col"><span>Voyage API 키<small>의미 검색·비슷한 자료·재정렬용 (api.voyageai.com)</small></span><input type="password" data-key="v" autocomplete="off"></div>
            <div class="si col"><span>Voyage 임베딩 모델</span><input type="text" data-ai="vmodel" list="vmodels"><datalist id="vmodels"><option value="voyage-4-large"><option value="voyage-4"><option value="voyage-4-lite"><option value="voyage-3.5"></datalist></div>
            <div class="si"><span>Voyage 재정렬(rerank) 사용<small>의미 검색 상위 60개를 한 번 더 정렬</small></span><input type="checkbox" data-ai="rerank"></div>
            <div class="si"><span>잡담 글까지 임베딩<small>끄면 자료 탭 글만 (비용 절약)</small></span><input type="checkbox" data-ai="embAll"></div>
            <div class="si col"><span>임베딩 <small id="embState"></small></span>
              <div class="sa" style="margin-top:8px"><button class="btn pri" id="embBuild">의미 검색 준비 (임베딩 만들기)</button><button class="btn" id="embClear">임베딩 지우기</button>
              <button class="btn" id="embExport">임베딩 내보내기</button><button class="btn" id="embImportBtn">임베딩 가져오기</button></div>
              <input type="file" id="embImport" accept=".json" hidden></div>
            <div class="si"><span>Jev 제공처<small>문장 해석·후보 고르기</small></span><select data-ai="jprov" class="btn"><option value="openrouter">OpenRouter</option><option value="typesafe">TypeSafe 직접</option><option value="custom">직접 입력</option></select></div>
            <div class="si col"><span>Jev API 키</span><input type="password" data-key="j" autocomplete="off"></div>
            <div class="si col"><span>Jev 모델<small>비우면 기본값</small></span><input type="text" data-ai="jmodel" list="jmodels" placeholder="~typesafe/jev-latest"><datalist id="jmodels"><option value="~typesafe/jev-latest"><option value="typesafe/jev-1.13"><option value="jev-latest"><option value="jev-1.13.0"></datalist></div>
            <div class="si col" id="jurlRow"><span>Jev 주소 (직접 입력일 때)</span><input type="text" data-ai="jurl" placeholder="https://.../v1/systemone"></div>
            <div class="si"><span>이 브라우저에 키 저장<small>끄면 창을 닫을 때 잊어요. 키는 Voyage·Jev로만 전송돼요</small></span><input type="checkbox" data-ai="remember"></div>
          </div>
          <h3>데이터</h3>
          <div class="sa">
            <button class="btn pri" id="full">전체 수집 (이어서)</button>
            <button class="btn" id="stop">수집 멈추기</button>
            <button class="btn" id="export">JSON 내보내기</button>
            <button class="btn" id="diag">🩺 진단 정보 복사</button>
            <button class="btn" id="tutAgain">📖 튜토리얼 다시 보기</button>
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
  <div class="tut" id="tut" hidden><div class="hole" id="thole"></div><div class="bub" id="tbub"></div></div>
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
  el.textContent = statusMsg || (n ? `글 ${n.toLocaleString()}개 · 개념글 ${Object.values(posts).filter(isBest).length}개 · 본문 ${bodies.size}개 · ${meta.last ? ago(meta.last) + " 업데이트" : ""}${meta.mark ? ` · 마크 #${meta.mark}` : ""}` : "");
}
function chips(el, key, all, counts) {   // 결과가 있는 항목만 (선택된 건 항상), 많은 순
  el.innerHTML = all.filter(v => counts[v] || ui[key] === v).sort((a, b) => (counts[b] || 0) - (counts[a] || 0)).map(v =>
    `<button class="chip${ui[key] === v ? " on" : ""}" data-k="${key}" data-v="${esc(v)}">${esc(v)}<span class="n">${counts[v] || 0}</span></button>`).join("") || `<span style="font-size:12px;color:var(--tx3)">해당 없음</span>`;
}
const PERIOD_L = { all: "전체 기간", w: "최근 1주", m: "최근 1달", q: "최근 3달", h: "최근 6달", y: "최근 1년", v3: "플러그인 API v3 이후" };
const QUICK = ["장기기억 플러그인", "상태창 모듈", "CSS 테마", "번역", "TTS", "삽화 이미지 생성", "NAI 그림체", "정규식", "로어북", "프리셋", "포켓리스", "캐시 비용 절약"];
const isPC = () => matchMedia("(min-width:1000px)").matches;
let aiHtml = "";
function aiOut(h) { aiHtml = h || ""; const el = $("#aio"); if (el) { el.hidden = !aiHtml; el.querySelector("span").innerHTML = aiHtml; } }
function card(g, ws, hot) {
  const jp = S.jev && S.jev.q === ui.q.trim() && S.jev.map.get(g.sk) >= .005 ? `<span class="b jev" title="Jev가 이 자료를 고른 확률">Jev ${pct(S.jev.map.get(g.sk))}</span>` : "";
  return `<div class="it">
      <div class="top">
        <a class="tt" href="${url(g.id)}" target="_blank" rel="noopener">${hl(g.t, ws)}</a>
        <span class="cty">${esc(g.ty)}</span>
        <button class="fav${favs.has(g.id) ? " on" : ""}" data-fav="${g.id}" title="즐겨찾기">${favs.has(g.id) ? "★" : "☆"}</button>
      </div>
      <div class="tags">${jp}${g.nw ? `<span class="b new" title="지난번 분석 이후 올라온 글">NEW</span>` : ""}${g.best ? `<span class="b best">🏅 개념글</span>` : ""}${g.gone ? `<span class="b gone">삭제됨</span>` : ""}${g.pl ? `<span class="b pl">${esc(g.pl)}</span>` : ""}<span class="b">${esc(g.ty)}</span>${g.dl.length ? `<span class="b dl" title="${esc(g.dl.join(", "))}">📎 ${esc(g.dl.join(" · "))}</span>` : ""}${g.f.slice(0, 4).map(f => `<span class="b f">#${esc(f)}</span>`).join("")}</div>
      ${g.first ? `<div class="first">첫 글 <a href="${url(g.firstId)}" target="_blank" rel="noopener">${hl(g.first, ws)}</a></div>` : ""}
      ${g.vers.length ? `<div class="vers" title="${esc(g.vers.join(" → "))}">버전 ${esc(g.vers.length > 6 ? g.vers.slice(0, 2).join(" → ") + " → … → " + g.vers.slice(-2).join(" → ") : g.vers.join(" → "))}</div>` : ""}
      <div class="mt">
        <span class="${hot === "r" ? "hot" : ""}">👍 ${g.r}</span>${g.v || g.cm ? `<span class="x2 ${hot === "cm" ? "hot" : ""}">💬 ${g.cm}</span><span class="x2 ${hot === "v" ? "hot" : ""}">👁 ${g.v.toLocaleString()}</span>` : ""}
        ${g.a ? `<span class="au">${esc(g.a.split("#")[0])}</span>` : ""}<span>${ago(g.ts)}</span>
        ${S.emb.has(g.sk) ? `<button class="simb" data-sim="${esc(g.sk)}" title="이 자료와 비슷한 자료 (키 필요 없음)">≈ 비슷한</button>` : ""}
      </div>
      ${g.body ? `<div class="pv">${snippet(g.body, ws)}</div>` : ""}
      ${g.ps.length > 1 ? `<button class="sbtn" data-series="${esc(g.k)}">📚 <b>시리즈 ${g.ps.length}편</b>${g.ps.some(p => p.read) ? ` · ${g.ps.filter(p => p.read).length}편 읽음` : ""} <span style="float:right">${openSeries.has(g.k) ? "접기 ▴" : "펼치기 ▾"}</span></button>${openSeries.has(g.k) ? seriesList(g.ps, ws) : ""}` : ""}
    </div>`;
}
let lastRs = [];
function render() {
  if ($("#ov").hidden) return;
  W.classList.toggle("dark", ui.theme === "dark" || (ui.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches));
  const q = ui.q.trim(), rs = lastRs = results();
  const cntOf = (k, list, multi) => list.reduce((m, g) => { for (const v of multi ? g[k] : [g[k]]) if (v) m[v] = (m[v] || 0) + 1; return m; }, {});
  // 종류·플랫폼·기능 개수는 그 항목 필터를 뺀 결과 기준 (다른 항목으로 바로 바꿔 볼 수 있게)
  if (!$("#fsheet").hidden || isPC()) {
    chips($("#ty"), "ty", [...TYPES.map(t => t[0]), "기타"], cntOf("ty", ui.ty ? results({ ty: "" }) : rs));
    chips($("#pl"), "pl", PLATS.map(p => p[0]), cntOf("pl", ui.pl ? results({ pl: "" }) : rs));
    chips($("#ft"), "feat", FEATS.map(f => f[0]), cntOf("f", ui.feat ? results({ feat: "" }) : rs, true));
    const qw = ui.q.toLowerCase().split(/\s+/);
    $("#kw").innerHTML = KEYWORDS.map(k => `<button class="chip${qw.includes(k.toLowerCase()) ? " on" : ""}" data-kw="${esc(k)}">${esc(k)}</button>`).join("");
    $("#group").checked = ui.group;
  }
  const nf = (ui.ty ? 1 : 0) + (ui.pl ? 1 : 0) + (ui.feat ? 1 : 0);
  $("#filt").innerHTML = `필터${nf ? `<span class="n">${nf}</span>` : ""} ${$("#fsheet").hidden ? "▾" : "▴"}`;
  $("#filt").classList.toggle("on", !!nf);
  const effSort = ui.sort === "rel" && !relAvailable(q) ? "new" : ui.sort;
  $("#sort").innerHTML = Object.entries(SORTS).map(([v, l]) => `<option value="${v}"${effSort === v ? " selected" : ""}${v === "rel" && !relAvailable(q) ? " disabled" : ""}>${l}</option>`).join("");
  $("#period").innerHTML = Object.entries(PERIOD_L).map(([v, l]) => `<option value="${v}"${ui.period === v ? " selected" : ""}>${l}</option>`).join("");
  $("#period").classList.toggle("on", ui.period !== "all");
  for (const k of ["favOnly", "bestOnly", "dlOnly", "resOnly"]) $("#" + k).classList.toggle("on", ui[k]);
  root.querySelectorAll("#smode button").forEach(b => b.classList.toggle("on", b.dataset.smode === ui.smode));
  root.querySelectorAll("#vsw button").forEach(b => b.classList.toggle("on", b.dataset.view === ui.view));
  $("#q").placeholder = { kw: "자료 검색 (예: 상태창 리스 -질문)", sem: "뜻으로 찾기 (예: 대화를 오래 기억하게) · Enter", ai: "문장으로 찾기 (예: 리스용 장기기억 플러그인 추천) · Enter" }[ui.smode];
  $("#qc").hidden = !ui.q;
  paintStatus();
  const P = parseQuery(q), ws = S.override?.q === q ? S.override.toks : P.toks;
  const L = $("#list");
  L.className = "bd list" + (ui.view === "tile" ? " tile" : ui.view === "compact" ? " compact" : "");
  const aio = `<div class="aio" id="aio"${aiHtml ? "" : " hidden"}><span>${aiHtml}</span><button class="x" data-act="aiclose">✕</button></div>`;
  if (!Object.keys(posts).length) {
    L.innerHTML = `<div class="empty">아직 모은 글이 없어요.<br><br><button class="btn pri" data-act="sync">최근 글 가져오기</button> <button class="btn" data-act="full">전체 수집</button><br><small>전체 수집은 시간이 걸려요. 창을 닫아도 다음에 이어서 합니다.</small></div>`;
    return;
  }
  // 걸려 있는 조건 요약 (눌러서 해제)
  const act = [];
  if (ui.ty) act.push(["ty", ui.ty]); if (ui.pl) act.push(["pl", ui.pl]); if (ui.feat) act.push(["feat", "#" + ui.feat]);
  if (S.simTo) act.push(["sim", "≈ " + ((groups().find(g => g.sk === S.simTo)?.t || "").slice(0, 22)) + "… 와 비슷한"]);
  const mode = S.simTo ? "비슷한 자료" : !q ? "" : S.override?.q === q ? (S.jev?.q === q ? "AI 검색" : "AI(키 없음) 검색어") : (S.semFor === q && S.semScores ? (S.order?.q === q ? "의미+재정렬" : "의미 검색") : "키워드") + (P.ops ? " · 연산자" : "") + (P.bad.length ? ` · 날짜 형식 확인: ${P.bad.join(", ")}` : "");
  const enterHint = q && ui.smode !== "kw" && !(S.semFor === q || S.override?.q === q) ? ` <span style="color:var(--ac)">· Enter로 ${ui.smode === "sem" ? "의미" : "AI"} 검색</span>` : "";
  const head = `<div class="rh"><span><b>${rs.length.toLocaleString()}</b>개${mode ? ` · ${esc(mode)}` : ""}${enterHint}</span>${act.map(([k, v]) => `<button class="ac" data-unpill="${k}">${esc(v)} <i>✕</i></button>`).join("")}${act.length > 1 ? `<button class="lnk" data-unpill="all">모두 해제</button>` : ""}</div>`;
  const quick = !q && !S.simTo ? `<div class="quick">${QUICK.map(x => `<button class="chip" data-quick="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : "";
  if (!rs.length) {
    const tips = [ui.resOnly && "📦 자료만", ui.bestOnly && "🏅 개념글", ui.dlOnly && "📎 다운로드", ui.favOnly && "★ 즐겨찾기", ui.period !== "all" && PERIOD_L[ui.period], ...act.map(a => a[1])].filter(Boolean);
    L.innerHTML = aio + head + `<div class="empty">결과가 없어요.${tips.length ? `<br><small>켜져 있는 조건: ${tips.map(esc).join(", ")}</small>` : ""}<br><br><button class="btn" data-act="clear">조건 모두 풀기</button></div>`;
    return;
  }
  const hot = { rate: "r", cm: "cm", view: "v" }[effSort] || "";
  L.innerHTML = aio + head + quick + rs.slice(0, shown).map(g => card(g, ws, hot)).join("") +
    (rs.length > shown ? `<button class="more" data-act="more">더 보기 · ${(rs.length - shown).toLocaleString()}개 남음</button>` : "");
}

/* ---------- 도움말 ---------- */
const exBtn = s => `<button class="ex" data-ex="${esc(s)}">${esc(s)}</button>`;
const fieldVal = (k, v) => `${k}:${/\s/.test(v) ? `"${v}"` : v}`;
function renderHelp() {
  const vals = (k, arr) => `<div class="vals">${arr.filter(v => v !== "기타").map(v => exBtn(fieldVal(k, v))).join("")}</div>`;
  $("#help").innerHTML = `<button class="ib" data-help-close style="float:right">✕</button><h3>검색 팁</h3>
  <table>
    <tr><td>${exBtn("장기기억 플러그인")}</td><td>띄어쓰기: 단어 중 <b>하나라도</b> 맞으면 나오고, 많이 맞을수록 위로</td></tr>
    <tr><td>${exBtn('"상태창 모듈"')}</td><td><b>따옴표</b>: 그 글자가 붙어서 그대로 있어야 함</td></tr>
    <tr><td>${exBtn("그림체 -남캐")}</td><td><b>-빼기</b>: 이 단어가 들어간 건 제외</td></tr>
    <tr><td>${exBtn("+hypa 장기기억")}</td><td><b>+필수</b>: 이 단어는 무조건 있어야 함</td></tr>
    <tr><td>${exBtn("TTS OR 음성")}</td><td><b>OR</b> (또는 <code>TTS|음성</code>): 둘 중 하나는 있어야 함</td></tr>
    <tr><td>${exBtn("종류:플러그인 번역")}</td><td><b>종류: 플랫폼: 기능:</b> 분류로 거르기 (일부만 써도 됨: <code>종류:css</code>)</td></tr>
    <tr><td>${exBtn("after:2026-01-06 플러그인")}</td><td><b>after: / before:</b> 최신 글 날짜로 거르기 (<code>2026</code>, <code>2026-01</code>도 됨)</td></tr>
  </table>
  <h4>섞어 쓰기</h4><div class="vals">${exBtn('"상태창" 종류:모듈 -얼헌')}${exBtn("삽화 OR 이미지 기능:장기기억")}${exBtn("테마 플랫폼:포크 after:2026")}</div>
  <h4>검색 방식</h4>
  <table>
    <tr><td><b>검색</b></td><td>키워드 검색. 입력하는 대로 바로 바뀌어요. 키 필요 없음</td></tr>
    <tr><td><b>의미</b></td><td>뜻이 비슷한 것까지 (예: "기억" → memory, hypa). <b>Voyage 키</b>와 임베딩 필요 · Enter</td></tr>
    <tr><td><b>AI</b></td><td>문장으로 쓰면 Jev가 분류를 고르고 검색한 뒤 순서를 매겨요. <b>Jev 키</b> 필요 · Enter</td></tr>
  </table>
  <p style="color:var(--tx3);font-size:12px">연산자는 의미/AI 검색에서도 그대로 적용돼요 · 카드의 <b>≈ 비슷한</b>은 임베딩만 있으면 키 없이 돼요 · 단축키 <code>/</code> 검색창, <code>?</code> 이 도움말, <code>Alt+S</code> 열기/닫기 · <button class="lnk" data-act="tut">📖 튜토리얼 다시 보기</button></p>
  <h4>분류 값 (눌러서 넣기)</h4>
  <div><small>종류</small> ${vals("종류", TYPES.map(t => t[0]))}</div>
  <div style="margin-top:6px"><small>플랫폼</small> ${vals("플랫폼", PLATS.map(p => p[0]))}</div>
  <div style="margin-top:6px"><small>기능</small> ${vals("기능", FEATS.map(f => f[0]))}</div>`;
}
function toggleHelp(open) { const h = $("#help"), show = open ?? h.hidden; if (show && !h.innerHTML) renderHelp(); h.hidden = !show; }
function embMsg(m, err) { const el = $("#embState"); if (el) { el.textContent = m; el.style.color = err ? "#c0392b" : ""; } if (err) logErr(m); }
const embInfo = () => embMsg(S.emb.size ? `${S.emb.size.toLocaleString()}개 있음 (${S.embModel}) · ≈ 비슷한 자료는 키 없이 돼요` : "아직 없음 · Voyage 키를 넣고 아래 버튼을 누르세요");
function setQuery(v, run) {
  ui.q = v; $("#q").value = v; S.simTo = null; aiOut(""); shown = cfg.pageSize;
  if (v && ui.sort === "new") ui.sort = "rel"; if (!v && ui.sort === "rel") ui.sort = "new";
  saveUi(); render(); $("#list").scrollTop = 0;
  if (run && v && ui.smode === "sem") runSearch("sem");
}

/* ---------- 튜토리얼 (처음 열 때 한 번) ---------- */
const TUT = [
  { t: "👋 아카 자료 검색기", d: "AI채팅 채널의 <b>자료 글 1만여 개</b>를 바로 검색할 수 있어요. 핵심만 30초 안에 알려 드릴게요." },
  { el: "#q", t: "🔍 검색", d: "치는 대로 바로 찾아요. <b>-빼기</b>, <b>\"붙은 말\"</b>, <b>종류:모듈</b> 같은 문법도 돼요. 자세한 건 오른쪽 <b>ⓘ</b>." },
  { el: "#smode", t: "🧠 검색 방식", d: "<b>검색</b>은 키워드, <b>의미</b>는 뜻이 비슷한 것까지, <b>AI</b>는 문장으로 물어보기. 의미·AI는 ⚙ 설정에 키를 넣으면 쓸 수 있어요 (없어도 검색은 다 돼요)." },
  { el: "#resOnly", grow: "#favOnly", t: "📦 빠른 거르기", d: "<b>자료만</b>(기본 켜짐)은 잡담을 숨겨요. <b>🏅 개념글</b>, <b>📎 다운로드</b> 링크 있는 글, <b>★ 즐겨찾기</b>도 한 번에." },
  { el: () => isPC() ? "#fsheet" : "#filt", t: "🗂 필터", d: () => isPC() ? "왼쪽에서 <b>종류·플랫폼·기능</b>으로 좁혀요. 숫자는 지금 조건에서 나오는 개수예요." : "<b>필터</b>를 누르면 <b>종류·플랫폼·기능</b>으로 좁힐 수 있어요." },
  { el: "#list .it", t: "📄 결과 카드", d: "제목을 누르면 글이 새 탭에 열려요. <b>☆</b> 즐겨찾기, <b>📚 시리즈</b>는 회차별 글 목록, <b>≈ 비슷한</b>은 비슷한 자료 찾기." },
  { el: "#sync", grow: "#menu", t: "↻ 자동 업데이트 · ⚙ 설정", d: "들어올 때마다 새 글을 알아서 가져와요. 설정에서 업데이트 간격, 개념글 기준, AI 키를 바꿀 수 있어요." },
  { t: "✨ 아카에서도", d: "게시판 목록에선 <b>자료 탭 개념글이 노란 테두리로 반짝</b>이고, 시리즈 글을 열면 아래에 <b>◀ 이전편 · 다음편 ▶</b>이 떠요. <b>Alt+S</b>나 🔎 버튼으로 언제든 열 수 있어요." },
];
let tutI = -1;
function tutShow(i) {
  tutI = i; const st = TUT[i], tut = $("#tut"), hole = $("#thole"), bub = $("#tbub");
  if (!st) return tutEnd();
  tut.hidden = false;
  const sel = typeof st.el === "function" ? st.el() : st.el;
  const el = sel && root.querySelector(sel);
  bub.innerHTML = `<h4>${st.t}</h4><p>${typeof st.d === "function" ? st.d() : st.d}</p>
    <div class="nav2"><div class="dots">${TUT.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}</div>
    ${i < TUT.length - 1 ? `<button class="skip" data-tut="end">건너뛰기</button>` : ""}
    ${i ? `<button class="btn" data-tut="prev">이전</button>` : ""}<button class="btn pri" data-tut="next">${i < TUT.length - 1 ? "다음" : "시작하기"}</button></div>`;
  const W0 = innerWidth, H0 = innerHeight, bw = Math.min(340, W0 - 24);
  if (el) {
    el.scrollIntoView({ block: "nearest" });
    let r = el.getBoundingClientRect();
    if (st.grow) { const r2 = root.querySelector(st.grow)?.getBoundingClientRect(); if (r2) r = { left: Math.min(r.left, r2.left), top: Math.min(r.top, r2.top), right: Math.max(r.right, r2.right), bottom: Math.max(r.bottom, r2.bottom) }; }
    const pad = 6, top = Math.max(4, r.top - pad), bottom = Math.min(H0 - 4, r.bottom + pad);
    Object.assign(hole.style, { left: Math.max(4, r.left - pad) + "px", top: top + "px", width: (Math.min(W0 - 4, r.right + pad) - Math.max(4, r.left - pad)) + "px", height: (bottom - top) + "px", display: "" });
    const bh = bub.offsetHeight || 180, below = bottom + 12 + bh < H0, above = top - 12 - bh > 0;
    if (!below && !above && r.right + 16 + bw < W0) {   // 키 큰 요소(PC 사이드바 등)는 오른쪽에
      bub.style.left = (r.right + 16) + "px"; bub.style.top = Math.max(12, Math.min(top, H0 - bh - 12)) + "px";
    } else {
      bub.style.top = (below ? bottom + 12 : Math.max(12, top - 12 - bh)) + "px";
      bub.style.left = Math.min(Math.max(12, (r.left + r.right) / 2 - bw / 2), W0 - bw - 12) + "px";
    }
  } else {
    Object.assign(hole.style, { left: W0 / 2 + "px", top: H0 / 2 + "px", width: "0px", height: "0px" });
    bub.style.left = (W0 - bw) / 2 + "px";
    bub.style.top = Math.max(12, (H0 - (bub.offsetHeight || 200)) / 2) + "px";
  }
}
function tutEnd() { $("#tut").hidden = true; tutI = -1; ui.tut = 1; saveUi(); }
function tutStart() { if (!$("#settings").hidden) $("#menu").click(); $("#fsheet").hidden = true; toggleHelp(false); render(); setTimeout(() => tutShow(0), 50); }
$("#tut").addEventListener("click", e => {
  const b = e.target.closest("[data-tut]"); if (!b) return;
  const a = b.dataset.tut; a === "end" ? tutEnd() : tutShow(tutI + (a === "next" ? 1 : -1));
});
addEventListener("resize", () => { if (tutI >= 0) tutShow(tutI); });

/* ---------- 이벤트 ---------- */
const open = () => { $("#ov").hidden = false; shown = cfg.pageSize; if (!ui.tut) setTimeout(tutStart, 300); if (S.embModel !== ai.vmodel) embLoad().then(render); render(); if (isPC()) setTimeout(() => $("#q").focus(), 0); };
const close = () => { $("#ov").hidden = true; toggleHelp(false); };
$("#fab").onclick = open;
$("#close").onclick = close;
$("#ov").addEventListener("click", e => { if (e.target.id === "ov") close(); });
let qT;
$("#q").value = ui.q;
$("#q").addEventListener("input", () => {
  $("#qc").hidden = !$("#q").value;
  clearTimeout(qT);
  qT = setTimeout(() => {   // 입력할 땐 키워드만 바로 (의미/AI는 Enter·버튼으로만 → API 낭비 없음)
    ui.q = $("#q").value; S.simTo = null;
    if (ui.q.trim() && ui.sort === "new") ui.sort = "rel"; if (!ui.q.trim() && ui.sort === "rel") ui.sort = "new";
    shown = cfg.pageSize; saveUi(); render();
  }, 150);
});
$("#q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); clearTimeout(qT); ui.q = $("#q").value; runSearch(ui.smode); if (!isPC()) $("#q").blur(); } });
root.querySelectorAll("#smode button").forEach(b => b.onclick = () => { ui.q = $("#q").value; runSearch(b.dataset.smode); });
root.querySelectorAll("#vsw button").forEach(b => b.onclick = () => { ui.view = b.dataset.view; saveUi(); render(); });
$("#helpBtn").onclick = e => { e.stopPropagation(); toggleHelp(); };
$("#help").addEventListener("click", e => {
  if (e.target.closest("[data-help-close]")) return toggleHelp(false);
  const b = e.target.closest("[data-ex]"); if (!b) return;
  const ex = b.dataset.ex, cur = ui.q.trim();
  toggleHelp(false);
  setQuery(/^(종류|플랫폼|기능):/.test(ex) && b.closest(".vals") && cur ? cur + " " + ex : ex, true);
});
$("#sort").onchange = e => { ui.sort = e.target.value; saveUi(); render(); };
$("#period").onchange = e => { ui.period = e.target.value; shown = cfg.pageSize; saveUi(); render(); };
$("#filt").onclick = () => { $("#fsheet").hidden = !$("#fsheet").hidden; render(); };
$("#qc").onclick = () => { S.override = null; S.order = null; S.jev = null; setQuery(""); $("#q").focus(); };
$("#freset").onclick = () => { ui.ty = ""; ui.pl = ""; ui.feat = ""; S.simTo = null; setQuery(""); };
const themeLabel = () => { $("#theme").textContent = { auto: "시스템 따라감", dark: "다크", light: "라이트" }[ui.theme]; };
$("#group").onclick = () => { ui.group = !ui.group; saveUi(); render(); };
for (const k of ["favOnly", "bestOnly", "dlOnly", "resOnly"]) $("#" + k).onclick = () => { ui[k] = !ui[k]; shown = cfg.pageSize; saveUi(); render(); };
$("#sync").onclick = () => sync("auto");
function fillSettings() {
  root.querySelectorAll("[data-cfg]").forEach(i => { i.value = cfg[i.dataset.cfg]; });
  root.querySelectorAll("[data-ai]").forEach(i => { i.type === "checkbox" ? (i.checked = !!ai[i.dataset.ai]) : (i.value = ai[i.dataset.ai] || ""); });
  root.querySelectorAll("[data-key]").forEach(i => { i.value = keys[i.dataset.key] || ""; });
  $("#jurlRow").hidden = ai.jprov !== "custom";
  themeLabel(); embInfo();
}
$("#menu").onclick = () => {
  const s = $("#settings"); s.hidden = !s.hidden;
  $("#mainw").hidden = !s.hidden; $("#hd").hidden = !s.hidden;
  $("#menu").textContent = s.hidden ? "⚙ 설정" : "← 돌아가기";
  if (!s.hidden) fillSettings(); else render();
};
root.querySelectorAll("[data-cfg]").forEach(i => i.addEventListener("change", () => {
  cfg[i.dataset.cfg] = i.type === "text" ? i.value.trim() : Math.max(0, num(i.value)); _rs = null; dataVer++; save(K.cfg, cfg); schedule(); markPage();
}));
root.querySelectorAll("[data-ai]").forEach(i => i.addEventListener("change", async () => {
  const k = i.dataset.ai; ai[k] = i.type === "checkbox" ? i.checked : i.value.trim(); saveAi();
  if (k === "vmodel") { await embLoad(); S.semScores = null; embInfo(); }
  $("#jurlRow").hidden = ai.jprov !== "custom";
}));
root.querySelectorAll("[data-key]").forEach(i => i.addEventListener("change", () => { keys[i.dataset.key] = i.value.trim(); saveAi(); }));
$("#embBuild").onclick = () => embBuild();
$("#tutAgain").onclick = () => tutStart();
$("#embClear").onclick = async () => { if (confirm("만들어 둔 임베딩을 모두 지울까요?")) { await embClear(); embInfo(); } };
$("#embExport").onclick = () => S.emb.size ? embExport() : embMsg("내보낼 임베딩이 없어요", true);
$("#embImportBtn").onclick = () => $("#embImport").click();
$("#embImport").onchange = e => { const f = e.target.files[0]; if (f) embImport(f).then(embInfo); e.target.value = ""; };
$("#full").onclick = () => sync("full");
$("#stop").onclick = () => { stopReq = true; };
$("#theme").onclick = () => { ui.theme = { auto: "dark", dark: "light", light: "auto" }[ui.theme]; saveUi(); themeLabel(); W.classList.toggle("dark", ui.theme === "dark" || (ui.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches)); };
$("#export").onclick = () => {
  const blob = new Blob([JSON.stringify({ built: new Date().toISOString(), posts: Object.values(posts) })], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `arca-${BOARD}-${new Date().toISOString().slice(0, 10)}.json`; a.click();
};
// 무한 스크롤 + 맨 위로
$("#list").addEventListener("scroll", () => {
  const L = $("#list");
  $("#totop").hidden = L.scrollTop < 800;
  if (L.scrollTop + L.clientHeight > L.scrollHeight - 600 && lastRs.length > shown) { shown += cfg.pageSize; render(); }
}, { passive: true });
$("#totop").onclick = () => $("#list").scrollTo({ top: 0, behavior: "smooth" });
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
    sec("웹소켓 (아카 페이지가 연 것, 최근 40개)", `감싼 방식: ${wsHook}\n` + (wsLog.length ? wsLog.map(w => `${new Date(w.t).toISOString().slice(11, 19)} ${w.k} ${w.u} ${w.m}`).join("\n") : "기록 없음 (이 페이지에서 아카가 웹소켓을 열지 않음)")),
    sec("최근 에러", errLog.join("\n") || "없음"),
  ].join("\n");
  const o = $("#diagOut"); o.hidden = false; o.value = txt; o.select();
  try { await navigator.clipboard.writeText(txt); setStatus("진단 정보를 복사했어요. 그대로 붙여 주세요"); } catch { setStatus("아래 칸을 길게 눌러 전체 복사해 주세요"); }
};
$("#reset").onclick = () => {
  if (!confirm("모은 글 데이터를 전부 지울까요? (즐겨찾기·임베딩은 유지)")) return;
  posts = {}; meta = { last: 0, fullPage: 0, fullDone: false }; save(K.posts, posts); save(K.meta, meta); dataVer++;
};
root.addEventListener("click", e => {
  const kb = e.target.closest("[data-kw]");
  if (kb) {   // 키워드 칩: 검색어에 넣었다 뺐다
    const k = kb.dataset.kw, ws = ui.q.split(/\s+/).filter(Boolean), i = ws.findIndex(w => w.toLowerCase() === k.toLowerCase());
    i >= 0 ? ws.splice(i, 1) : ws.push(k);
    return setQuery(ws.join(" "));
  }
  const qb = e.target.closest("[data-quick]"); if (qb) return setQuery(ui.q.trim() === qb.dataset.quick ? "" : qb.dataset.quick, true);
  const sb = e.target.closest("[data-series]");
  if (sb) { const k = sb.dataset.series; openSeries.has(k) ? openSeries.delete(k) : openSeries.add(k); render(); return; }
  const sim = e.target.closest("[data-sim]");
  if (sim) { S.simTo = sim.dataset.sim; S.override = null; S.order = null; ui.q = ""; $("#q").value = ""; aiOut(""); ui.ty = ui.pl = ui.feat = ""; shown = cfg.pageSize; render(); $("#list").scrollTop = 0; return; }
  const up = e.target.closest("[data-unpill]");
  if (up) { const k = up.dataset.unpill; if (k === "ty" || k === "all") ui.ty = ""; if (k === "pl" || k === "all") ui.pl = ""; if (k === "feat" || k === "all") ui.feat = ""; if (k === "sim" || k === "all") S.simTo = null; shown = cfg.pageSize; saveUi(); render(); return; }
  if (!e.target.closest("#help,#helpBtn")) toggleHelp(false);
  const t = e.target.closest("[data-k],[data-fav],[data-act]");
  if (!t) return;
  if (t.dataset.k) { ui[t.dataset.k] = ui[t.dataset.k] === t.dataset.v ? "" : t.dataset.v; }
  else if (t.dataset.fav) { const id = +t.dataset.fav; favs.has(id) ? favs.delete(id) : favs.add(id); save(K.fav, [...favs]); t.classList.toggle("on", favs.has(id)); t.textContent = favs.has(id) ? "★" : "☆"; return; }
  else if (t.dataset.act === "more") { shown += cfg.pageSize; render(); return; }
  else if (t.dataset.act === "full") return sync("full");
  else if (t.dataset.act === "sync") return sync("auto");
  else if (t.dataset.act === "aiclose") return aiOut("");
  else if (t.dataset.act === "tut") return tutStart();
  else if (t.dataset.act === "clear") { Object.assign(ui, { ty: "", pl: "", feat: "", q: "", period: "all", favOnly: false, bestOnly: false, dlOnly: false, resOnly: false }); S.simTo = null; $("#q").value = ""; if (ui.sort === "rel") ui.sort = "new"; }
  shown = cfg.pageSize; saveUi(); render();
});
document.addEventListener("keydown", e => {
  if (e.altKey && e.code === "KeyS") { e.preventDefault(); $("#ov").hidden ? open() : close(); return; }
  if ($("#ov").hidden) return;
  const typing = /INPUT|SELECT|TEXTAREA/.test((root.activeElement || document.activeElement)?.tagName || "");
  if (e.key === "Escape") { if (tutI >= 0) tutEnd(); else if (!$("#help").hidden) toggleHelp(false); else close(); }
  else if (e.key === "/" && !typing) { e.preventDefault(); $("#q").focus(); $("#q").select(); }
  else if (e.key === "?" && !typing) { e.preventDefault(); toggleHelp(); }
}, true);
try { GM_registerMenuCommand("자료 검색 열기", open); GM_registerMenuCommand("지금 업데이트", () => sync("auto")); } catch {}

/* ---------- 지금 보는 목록 페이지는 요청 없이 바로 반영 ---------- */
if (/^\/b\/characterai(\/\d+)?\/?$/.test(location.pathname)) {   // 목록 페이지 + 글 페이지 아래 목록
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

/* ---------- 아카 알림 웹소켓으로 새 글 받기 (요청 없음) ----------
   형식: n|{"link":"https://arca.live/b/<채널>/<글번호>[/<댓글ID>]","articleId":..,"articleTitle":"..","username":"..","datetime":"..","message":"<닉>님의 새 글 : <제목>"} */
let wsNew = 0;
onWsEvent = (ev, raw) => {
  if (ev.k !== "msg" || !raw.startsWith("n|")) return;
  let j; try { j = JSON.parse(raw.slice(2)); } catch { return; }
  const m = String(j.link || "").match(/\/b\/([^/?#]+)\/(\d+)(?:\/(\d+))?/);
  if (!m || decodeURIComponent(m[1]) !== BOARD) return;
  const id = +j.articleId || +m[2];
  if (m[3] || !/새 글/.test(j.message || "")) {           // 댓글·대댓글·아카콘 알림 → 댓글 수만 +1
    if (posts[id] && /댓글|아카콘/.test(j.message || "")) { posts[id].cm = (posts[id].cm || 0) + 1; save(K.posts, posts); dataVer++; }
    return;
  }
  if (!id || !j.articleTitle) return;
  const isNew = !posts[id];
  const dt = new Date(j.datetime || Date.now()), d = isNaN(dt) ? new Date().toISOString() : dt.toISOString();   // 날짜 형식을 몰라도 안전하게
  const base = { id, t: String(j.articleTitle).trim(), a: String(j.username || "").trim() || posts[id]?.a || "", d: posts[id]?.d || d };
  upsert([isNew ? { ...base, cm: 0, v: 0, r: 0 } : base]);   // 이미 있는 글은 추천·댓글·조회 수 유지
  save(K.posts, posts);
  if (isNew) { wsNew++; setStatus(`🔔 새 글 ${wsNew}개 (알림) · ${String(j.articleTitle).slice(0, 30)}`); }
  render(); markPage();
};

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
const lockedByOther = () => Date.now() - (+GM_getValue("lock_v1") || 0) < 3 * 6e4;
function schedule(first) {
  clearTimeout(timer);
  if (!cfg.autoMin && !first) return;
  if (first && cfg.autoStart !== 0) {   // 사이트에 들어오면 바로 분석 시작
    timer = setTimeout(async () => { meta = load(K.meta, meta); if (!busy && !lockedByOther() && Date.now() - (meta.last || 0) >= cfg.autoGap * 6e4) await sync("auto"); schedule(); }, 2500);
    return;
  }
  if (!cfg.autoMin) return;
  const wait = Math.max(0, meta.last + cfg.autoMin * 6e4 - Date.now());
  timer = setTimeout(async () => {
    meta = load(K.meta, meta);                         // 다른 탭이 이미 했으면 건너뜀
    if (Date.now() - meta.last >= cfg.autoMin * 6e4 && !lockedByOther()) await sync("auto");
    schedule();
  }, wait + 3000);
}
schedule(true);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", main, { once: true }); else main();
})();
