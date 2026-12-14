// ==UserScript==
// @name         Instagram Cleaner
// @namespace    instagram-cleaner
// @version      2.3.0
// @description  Zeigt nur Accounts, denen du folgst: Following-Feed, keine Werbung, keine Vorschläge, keine Explore-Seite
// @match        *://*.instagram.com/*
// @run-at       document-start
// @noframes
// @homepageURL  https://github.com/caerlii/insta-lean
// @updateURL    https://raw.githubusercontent.com/caerlii/insta-lean/main/insta-lean.user.js
// @downloadURL  https://raw.githubusercontent.com/caerlii/insta-lean/main/insta-lean.user.js
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // Schutz gegen doppelten Start (z. B. wenn das Script zweimal installiert ist)
  if (window.__igCleaner) return;
  window.__igCleaner = true;

  // ======================================================================
  // Einstellungen
  // ======================================================================
  const CONFIG = {
    followingOnly: true,    // Startseite immer als "Following"-Feed
    hideSponsored: true,    // Gesponserte Posts
    hideSuggested: true,    // "Vorgeschlagen für dich", vorgeschlagene Accounts/Posts/Story-Kreise
    hideReels: true,        // Reels-Tab (algorithmisch) + /reels -> Startseite
    hideReelsInFeed: false, // false = Reels von Accounts, denen du folgst, bleiben im Feed
    hideExplore: true,      // Explore-Tab, /explore -> Startseite
    hideAppBanner: true,    // Instagrams eigene "App öffnen"-Hinweise (Safaris Banner geht meist nicht)
    hideNotes: true,        // Notizen-Leiste oben im Nachrichten-Tab (sonst bleibt /direct/ unangetastet)
    feedLimit: 40,          // Feed-Ende: nach so vielen Posts "Du bist durch" statt Endlos-Scrollen (0 = aus)
    feedMaxAgeDays: 3,      // Feed-Ende: keine Posts, die älter als so viele Tage sind (0 = aus)
    debug: false,           // true = kleines Banner oben + Log in der Konsole
  };

  // Technische Grenzen (Guardrails)
  const LIMITS = {
    throttleMs: 300,             // höchstens ca. alle 300 ms ein Durchlauf
    postWindowMs: 5000,          // jeder Post wird nur in den ersten 5 s geprüft (Labels laden nach)
    appBannerWindowMs: 10000,    // App-Hinweise nur in den ersten 10 s nach dem Laden suchen
    breakerMinPosts: 20,         // Notbremse greift frühestens nach so vielen geprüften Posts ...
    breakerMaxRatio: 0.8,        // ... wenn mehr als 80 % davon ausgeblendet wurden
    redirectCooldownMs: 60000,   // je Redirect-Art höchstens einmal pro Minute
    maxPendingNodes: 100,        // darüber: einmal die ganze Seite prüfen statt vieler Einzelknoten
  };

  const T0 = Date.now();
  const stats = { feedChecked: 0, feedHidden: 0, hiddenTotal: 0, tripped: false, ads: 0, suggested: 0 };

  // Dauerhafte Summen über alle Besuche (nur im Browser-Speicher, nichts wird gesendet)
  const TOTALS_KEY = 'igc_totals';
  let totals = { ads: 0, suggested: 0, since: Date.now() };
  try {
    const raw = JSON.parse(localStorage.getItem(TOTALS_KEY) || 'null');
    if (raw && typeof raw.ads === 'number') totals = raw;
  } catch (_) { /* Speicher gesperrt: dann zählt nur dieser Besuch */ }
  function saveTotals() {
    try { localStorage.setItem(TOTALS_KEY, JSON.stringify(totals)); } catch (_) { /* egal */ }
  }
  const feedHiddenEls = new Set();
  const log = (...a) => CONFIG.debug && console.log('[IG Cleaner]', ...a);

  // ======================================================================
  // Redirect-Schutz: verhindert Endlosschleifen
  // ======================================================================
  function redirectOnce(url, key) {
    try {
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last < LIMITS.redirectCooldownMs) return false;
      sessionStorage.setItem(key, String(Date.now()));
    } catch (_) {
      return false; // Speicher gesperrt -> lieber nicht weiterleiten als in eine Schleife geraten
    }
    location.replace(url);
    return true;
  }

  // ======================================================================
  // 1) PWA-Parameter entfernen (Home-Bildschirm-Icon)
  // ======================================================================
  {
    const params = new URLSearchParams(location.search);
    if (params.has('__pwa') || params.get('utm_source') === 'pwa_homescreen') {
      params.delete('__pwa');
      if (params.get('utm_source') === 'pwa_homescreen') params.delete('utm_source');
      const qs = params.toString();
      if (redirectOnce(location.pathname + (qs ? '?' + qs : '') + location.hash, 'igc_pwa')) return;
    }
  }

  // ======================================================================
  // 2) CSS statt JavaScript für feste Elemente (kostet danach keine Rechenzeit)
  // ======================================================================
  (function injectCss() {
    const rules = [];
    // Die Regeln gelten nur, solange <html> die Klasse "igc-nav" hat (nicht im Nachrichten-Bereich)
    if (CONFIG.hideReels) rules.push('html.igc-nav a[href^="/reels"]{display:none!important}');
    if (CONFIG.hideExplore) rules.push('html.igc-nav a[href^="/explore"]{display:none!important}');
    if (!rules.length) return;
    const style = document.createElement('style');
    style.id = 'ig-cleaner-style';
    style.textContent = rules.join('\n');
    (document.head || document.documentElement).appendChild(style);
    document.documentElement.classList.toggle('igc-nav', !location.pathname.startsWith('/direct'));
  })();

  // ======================================================================
  // Label-Listen (kleingeschrieben, exakter Text)
  // ======================================================================
  const SPONSORED = new Set([
    'sponsored', 'gesponsert', 'anzeige', 'paid partnership', 'bezahlte partnerschaft',
  ]);
  const SUGGESTED = new Set([
    'suggested for you', 'suggested post', 'suggested posts', 'suggested',
    'vorgeschlagen für dich', 'vorgeschlagener beitrag', 'vorgeschlagene beiträge', 'vorgeschlagen',
    'follow', 'folgen', 'follow back', 'ebenfalls folgen', // Folgen-Button = Account, dem du nicht folgst
  ]);
  const SUGGESTED_HEADINGS = new Set([
    'suggested for you', 'vorgeschlagen für dich', 'you might like', 'das gefällt dir vielleicht',
    'suggested posts', 'vorgeschlagene beiträge',
  ]);
  const STORY_FLAGS = new Set(['suggested', 'vorgeschlagen', 'sponsored', 'gesponsert']);
  const APP_PROMPTS = new Set([
    'open in app', 'use the app', 'get the app', 'open instagram app',
    'in app öffnen', 'app öffnen', 'in der app öffnen', 'app verwenden', 'app laden', 'instagram-app öffnen',
  ]);

  // ======================================================================
  // Hilfsfunktionen
  // ======================================================================
  const isHome = () => location.pathname === '/';
  const inAppBannerWindow = () => Date.now() - T0 < LIMITS.appBannerWindowMs;

  // Alle Blatt-Elemente (ohne Kinder) in einem Teilbaum, die zum Selektor passen
  function leaves(root, selector) {
    const out = [];
    if (root.matches && root.matches(selector) && !root.children.length) out.push(root);
    if (root.querySelectorAll) {
      for (const el of root.querySelectorAll(selector)) if (!el.children.length) out.push(el);
    }
    return out;
  }

  const textOf = (el) => (el.textContent || '').trim().toLowerCase();

  function hasAnyLabel(root, labels) {
    for (const el of leaves(root, 'span, div, a, h1, h2, h3')) {
      const t = textOf(el);
      if (t && labels.has(t)) return true;
    }
    return false;
  }

  // Statistik: Werbung vs. Vorschläge (ein Vorschlags-Block innerhalb eines Posts zählt nicht doppelt)
  function countBlocked(el, reason) {
    let kind = null;
    if (reason === 'sponsored') kind = 'ads';
    else if (reason === 'suggested' || reason === 'story-suggested') kind = 'suggested';
    else if (reason === 'suggestion-block' && !(el.parentElement && el.parentElement.closest('article'))) kind = 'suggested';
    if (!kind) return;
    stats[kind]++;
    totals[kind]++;
    saveTotals();
  }

  function hide(el, reason) {
    if (!el.dataset.igCleaned) {
      el.dataset.igCleaned = reason;
      stats.hiddenTotal++;
      countBlocked(el, reason);
      log('hidden:', reason);
    }
    if (el.style.display !== 'none') el.style.setProperty('display', 'none', 'important');
  }

  // ======================================================================
  // 3) Gates und Aufräumen
  // ======================================================================
  function removeAppMeta() {
    for (const m of document.querySelectorAll('meta[name="apple-itunes-app"]')) m.remove();
  }

  function scanAppBanner(root) {
    if (!CONFIG.hideAppBanner || !inAppBannerWindow()) return;
    for (const el of leaves(root, 'a, button, div[role="button"], span')) {
      if (el.dataset.igCleaned) continue;
      if (!APP_PROMPTS.has(textOf(el))) continue;
      let box = el.closest('[role="dialog"]');
      if (!box) {
        for (let p = el.parentElement, i = 0; p && i < 8; p = p.parentElement, i++) {
          const pos = getComputedStyle(p).position;
          if (pos === 'fixed' || pos === 'sticky') { box = p; break; }
        }
      }
      if (box && box.tagName !== 'BODY' && box.tagName !== 'MAIN') hide(box, 'app-banner');
    }
  }

  function ensureFollowing() {
    if (!CONFIG.followingOnly || !isHome()) return;
    const params = new URLSearchParams(location.search);
    if (params.get('variant') === 'following') return;
    params.set('variant', 'following');
    redirectOnce('/?' + params.toString(), 'igc_follow');
  }

  function guardRoutes() {
    const blocked = [];
    if (CONFIG.hideReels) blocked.push('/reels');
    if (CONFIG.hideExplore) blocked.push('/explore');
    if (blocked.some((p) => location.pathname.startsWith(p))) {
      redirectOnce('/?variant=following', 'igc_route');
    }
  }

  // ======================================================================
  // 4) Feed: nur auf der Startseite, mit Notbremse
  // ======================================================================
  function tripBreaker() {
    stats.tripped = true;
    for (const el of feedHiddenEls) {
      el.style.removeProperty('display');
      el.dataset.igCleaned = 'restored';
    }
    feedHiddenEls.clear();
    log('NOTBREMSE: zu viele Posts ausgeblendet, Feed-Regeln deaktiviert');
  }

  function cleanFeed() {
    if (!isHome() || stats.tripped) return;
    const now = Date.now();
    for (const post of document.querySelectorAll('article')) {
      const state = post.dataset.igCleaned;
      if (state) {
        // Instagram setzt Styles manchmal zurück -> erneut verstecken
        if (state !== 'restored' && post.style.display !== 'none') hide(post, state);
        continue;
      }
      if (!post.dataset.igSeen) {
        post.dataset.igSeen = String(now);
        stats.feedChecked++;
        // Nach Ablauf des Prüffensters noch einmal anstoßen (für das Feed-Ende)
        if (CONFIG.feedLimit || CONFIG.feedMaxAgeDays) setTimeout(schedule, LIMITS.postWindowMs + 150);
      } else if (now - Number(post.dataset.igSeen) > LIMITS.postWindowMs) {
        continue;
      }
      let reason = null;
      if (CONFIG.hideSponsored && hasAnyLabel(post, SPONSORED)) reason = 'sponsored';
      else if (CONFIG.hideSuggested && hasAnyLabel(post, SUGGESTED)) reason = 'suggested';
      else if (CONFIG.hideReelsInFeed && post.querySelector('a[href*="/reel/"]')) reason = 'reel';
      if (reason) {
        hide(post, reason);
        feedHiddenEls.add(post);
        stats.feedHidden++;
      }
    }
    if (
      stats.feedChecked >= LIMITS.breakerMinPosts &&
      stats.feedHidden / stats.feedChecked > LIMITS.breakerMaxRatio
    ) {
      tripBreaker();
    }
  }

  // Vorschlags-Blöcke (Accounts-Karussell etc.) - nur in neu hinzugekommenen Knoten
  function scanSuggestionBlocks(root) {
    if (!CONFIG.hideSuggested) return;
    for (const el of leaves(root, 'h2, h3, span, div')) {
      if (!SUGGESTED_HEADINGS.has(textOf(el))) continue;
      let box = el;
      for (let i = 0; i < 4 && box.parentElement; i++) {
        const next = box.parentElement;
        if (next.tagName === 'MAIN' || next.tagName === 'BODY' || next.querySelector('article')) break;
        box = next;
      }
      if (box !== el) hide(box, 'suggestion-block');
    }
  }

  // Story-Kreise: vorgeschlagene/gesponserte ausblenden (die normale Leiste zeigt nur gefolgte Accounts)
  function scanStories(root) {
    if (!CONFIG.hideSuggested) return;
    const lis = [];
    if (root.matches && root.matches('li')) lis.push(root);
    if (root.querySelectorAll) lis.push(...root.querySelectorAll('li'));
    for (const li of lis) {
      if (li.dataset.igCleaned) continue;
      if (leaves(li, 'span, div').some((el) => STORY_FLAGS.has(textOf(el)))) hide(li, 'story-suggested');
    }
  }

  // ======================================================================
  // 4b) Nachrichten-Bereich (/direct): nur die Notizen-Leiste ausblenden, sonst nichts anfassen
  // ======================================================================
  const NOTES_LABELS = new Set([
    'notes', 'your note', 'add a note', 'new note', 'note...',
    'notizen', 'deine notiz', 'notiz hinzufügen', 'neue notiz', 'notiz...',
  ]);

  // Überschriften des Posteingangs: der Notizen-Bereich darf diese nie enthalten
  const INBOX_HEADINGS = new Set(['nachrichten', 'messages', 'anfragen', 'requests', 'suchen', 'search']);

  function containsInboxParts(p) {
    // Suchfeld oder Chat-Link drin?
    if (p.querySelector('input, a[href*="/direct/t/"]')) return true;
    return leaves(p, 'span, div, h1, h2, h3').some((e) => INBOX_HEADINGS.has(textOf(e)));
  }

  // Vom Label nach oben: der größte Bereich, der noch keine Suche/Chat-Liste/Überschrift enthält.
  // Das funktioniert auch bei nur einer Notiz (dann scrollt nichts).
  function findNotesTray(el) {
    let best = null;
    let p = el.parentElement;
    for (let i = 0; p && i < 12; p = p.parentElement, i++) {
      if (p.tagName === 'BODY' || p.tagName === 'MAIN' || p.tagName === 'HTML') break;
      if (containsInboxParts(p)) break;
      best = p;
    }
    return best;
  }

  function scanNotes(root) {
    if (!CONFIG.hideNotes) return;
    for (const el of leaves(root, 'span, div, h1, h2, h3, a')) {
      if (el.dataset.igCleaned || !NOTES_LABELS.has(textOf(el))) continue;
      const tray = findNotesTray(el);
      if (tray) hide(tray, 'notes');
    }
  }

  // ======================================================================
  // 4c) Feed-Ende: nach N Posts oder bei zu alten Posts Schluss mit Scrollen
  // ======================================================================
  // anchor = letzter erlaubter Post (Zähl-Grenze), before = erster zu alter Post (Alters-Grenze)
  const feedEnd = { count: 0, anchor: null, before: null, card: null };

  // Kleinster Vorfahre, der alle Posts enthält (die Feed-Liste)
  function feedContainer(article) {
    const all = [...document.querySelectorAll('article')];
    for (let c = article.parentElement; c && c.tagName !== 'BODY'; c = c.parentElement) {
      if (all.every((a) => c.contains(a))) return c;
    }
    return null;
  }

  // Zeitstempel des Posts (ms) oder NaN, wenn Instagram keinen <time>-Tag liefert
  function postTime(article) {
    const t = article.querySelector('time[datetime]');
    return t ? Date.parse(t.getAttribute('datetime')) : NaN;
  }

  const isTooOld = (article) => {
    if (!CONFIG.feedMaxAgeDays) return false;
    const t = postTime(article);
    return !Number.isNaN(t) && Date.now() - t > CONFIG.feedMaxAgeDays * 86400000;
  };

  function endCard() {
    if (!feedEnd.card) {
      const c = document.createElement('div');
      c.id = 'ig-cleaner-end';
      c.style.cssText = 'padding:56px 24px;text-align:center;font:600 16px/1.5 -apple-system,sans-serif;opacity:.85';
      feedEnd.card = c;
    }
    const text = feedEnd.before
      ? `Du bist durch. Ältere Beiträge als ${CONFIG.feedMaxAgeDays} Tage zeige ich nicht an.`
      : `Du bist durch. Das waren die neuesten ${CONFIG.feedLimit} Beiträge von deinen Accounts.`;
    if (feedEnd.card.textContent !== text) feedEnd.card.textContent = text;
    return feedEnd.card;
  }

  function updateFeedEnd() {
    if ((!CONFIG.feedLimit && !CONFIG.feedMaxAgeDays) || !isHome() || stats.tripped) return;

    // 1) Posts prüfen: erst nach dem Prüffenster, und nur sichtbare (keine Werbung/Vorschläge)
    if (!feedEnd.anchor && !feedEnd.before) {
      const now = Date.now();
      for (const post of document.querySelectorAll('article')) {
        if (post.dataset.igCleaned || post.dataset.igCounted) continue;
        const seen = Number(post.dataset.igSeen || 0);
        if (!seen || now - seen < LIMITS.postWindowMs) continue;
        post.dataset.igCounted = '1';
        if (isTooOld(post)) { feedEnd.before = post; break; }
        feedEnd.count++;
        if (CONFIG.feedLimit && feedEnd.count >= CONFIG.feedLimit) { feedEnd.anchor = post; break; }
      }
      if (!feedEnd.anchor && !feedEnd.before) return;
    }

    // 2) Referenzpost bestimmen; hat Instagram ihn aus der Seite genommen, nehmen wir einen Ersatz
    let ref = feedEnd.before || feedEnd.anchor;
    if (!ref.isConnected) {
      const live = [...document.querySelectorAll('article')].filter((a) => !a.dataset.igCleaned);
      if (!live.length) return;
      if (feedEnd.before) {
        const old = live.find(isTooOld);
        if (!old) return;
        ref = feedEnd.before = old;
      } else {
        ref = feedEnd.anchor = live[live.length - 1];
      }
    }
    const container = feedContainer(ref);
    if (!container) return;
    let wrapper = ref;
    while (wrapper.parentElement && wrapper.parentElement !== container) wrapper = wrapper.parentElement;

    // 3) Alles ab hier ausblenden (inkl. Nachlade-Auslöser) und den Hinweis einfügen
    const card = endCard();
    if (feedEnd.before) {
      // Alters-Grenze: der alte Post selbst und alles danach fällt weg, Hinweis davor
      hide(wrapper, 'feed-end');
      for (let n = wrapper.nextElementSibling; n; n = n.nextElementSibling) {
        if (n !== card) hide(n, 'feed-end');
      }
      if (card.nextElementSibling !== wrapper) wrapper.before(card);
    } else {
      // Zähl-Grenze: der Post bleibt, alles danach fällt weg, Hinweis dahinter
      for (let n = wrapper.nextElementSibling; n; n = n.nextElementSibling) {
        if (n !== card) hide(n, 'feed-end');
      }
      if (card.previousElementSibling !== wrapper) wrapper.after(card);
    }
  }

  // Nur fürs Debug-Banner: ist der Feed wirklich "neueste zuerst"?
  function feedOrder() {
    const times = [...document.querySelectorAll('article')]
      .filter((a) => !a.dataset.igCleaned)
      .map(postTime)
      .filter((t) => !Number.isNaN(t));
    if (times.length < 2) return '?';
    return times.every((t, i) => i === 0 || t <= times[i - 1] + 60000) ? 'neueste zuerst' : 'GEMISCHT';
  }

  // ======================================================================
  // 5) Debug-Banner
  // ======================================================================
  let bannerEl = null;
  function banner() {
    if (!CONFIG.debug) return;
    if (!bannerEl) {
      bannerEl = document.createElement('div');
      bannerEl.id = 'ig-cleaner-banner';
      bannerEl.style.cssText =
        'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#0a7;color:#fff;' +
        'font:12px/1.5 -apple-system,sans-serif;text-align:center;padding:2px;pointer-events:none;white-space:pre-line';
      document.documentElement.appendChild(bannerEl);
    }
    const since = new Date(totals.since).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' });
    const text =
      `IG Cleaner v2.3 | geprüft: ${stats.feedChecked} | Reihenfolge: ${feedOrder()}` +
      `${stats.tripped ? ' | NOTBREMSE AKTIV' : ''}\n` +
      `Werbung: ${stats.ads} (gesamt ${totals.ads}) | Vorschläge: ${stats.suggested} (gesamt ${totals.suggested}) seit ${since}`;
    if (bannerEl.textContent !== text) bannerEl.textContent = text; // nur bei Änderung, sonst Endlosschleife
    bannerEl.style.background = stats.tripped ? '#c33' : '#0a7';
  }

  // ======================================================================
  // 6) Hauptschleife: gedrosselt, nur bei Änderungen, nur im sichtbaren Tab
  // ======================================================================
  let pending = [document.documentElement]; // erster Durchlauf: ganze Seite
  let timer = null;
  let wasDirect = location.pathname.startsWith('/direct');

  function run() {
    timer = null;
    if (document.hidden) return;
    try {
      let nodes = pending;
      pending = [];
      const direct = location.pathname.startsWith('/direct');
      document.documentElement.classList.toggle('igc-nav', !direct);
      // Bereichswechsel (z. B. Feed <-> Nachrichten): einmal die ganze Seite neu prüfen
      if (direct !== wasDirect) { wasDirect = direct; nodes = [document.documentElement]; }
      if (direct) {
        // Nachrichten: Reels/Beiträge, Likes per Doppeltipp usw. bleiben unangetastet
        for (const n of nodes) if (n.isConnected) scanNotes(n);
        banner();
        return;
      }
      guardRoutes();
      ensureFollowing();
      for (const n of nodes) {
        if (!n.isConnected) continue;
        scanAppBanner(n);
        if (isHome()) {
          scanSuggestionBlocks(n);
          scanStories(n);
        }
      }
      cleanFeed();
      updateFeedEnd();
      banner();
    } catch (e) {
      log('Fehler (Seite bleibt unverändert nutzbar):', e);
    }
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(run, LIMITS.throttleMs);
  }

  function start() {
    new MutationObserver((mutations) => {
      try {
        let relevant = false;
        for (const m of mutations) {
          if (bannerEl && bannerEl.contains(m.target)) continue; // eigene Änderungen ignorieren
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 && n !== bannerEl) { pending.push(n); relevant = true; }
          }
        }
        if (CONFIG.hideAppBanner && inAppBannerWindow()) removeAppMeta();
        if (pending.length > LIMITS.maxPendingNodes) pending = [document.documentElement];
        if (relevant) schedule();
      } catch (_) { /* Fehler im Observer dürfen die Seite nie stören */ }
    }).observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { pending = [document.documentElement]; schedule(); }
    });

    removeAppMeta();
    schedule();
  }

  start();
})();
