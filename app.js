'use strict';

/**
 * @typedef {Object} EventItem
 * @property {string} titolo
 * @property {string} data_iso
 * @property {string} [data_fine_iso]
 * @property {string} [ora]
 * @property {string} luogo
 * @property {string} [citta]
 * @property {string} categoria
 * @property {string} [ingresso]
 * @property {string} [prenotazione]
 * @property {string} [ambiente]
 * @property {string} descrizione
 * @property {string|null} [link]
 * @property {boolean} [link_verificato]
 * @property {string} [fonte_nome]
 * @property {string|null} [fonte_url]
 * @property {string} [verifica]
 * @property {number|null} [lat]
 * @property {number|null} [lon]
 * @property {number} [distanza]
 * @property {boolean} [fuoriRaggio]
 * @property {'interested'|'going'} [fav_status]
 * @property {string} [fav_note]
 */

let rawEventsData = [], visibleEvents = [], currentCity = '', currentView = 'cards';
let map = null, mapMarkers = [], userLocationMarker = null, cityCoords = null;
let mapRenderToken = 0, mapAbortController = null;
let activeSearchAbort = null, searchGeneration = 0;
let quickFilter = 'all', freeOnlyFilter = false;

const $ = id => document.getElementById(id);
const DEBUG_MODE = /(?:^|[?&])debug=1(?:&|$)/.test(location.search);

const CATEGORIES = [
  'Concerti', 'Teatro', 'Mostre', 'Sagre/Cibo', 'Mercatini',
  'Escursioni', 'Passeggiate', 'Ciclismo', 'Sport', 'Cultura',
  'Fiere', 'Conferenze', 'Altro'
];

const CATEGORY_ALIASES = [
  ['Concerti', /\b(concert\w*|music\w*|live|jazz|rock|band|dj|orchestr\w*|coro|canzon\w*)\b/],
  ['Teatro', /\b(teatr\w*|spettacol\w*|cabaret|commedi\w*|danz\w*|oper\w*|musical|ballett\w*|circo)\b/],
  ['Mostre', /\b(mostr\w*|esposizion\w*|muse\w*|galleri\w*|fotografi\w*|arte|pittur\w*|scultur\w*)\b/],
  ['Sagre/Cibo', /\b(sagr\w*|cibo|food|gastronomi\w*|enogastronomi\w*|degustazion\w*|vin\w*|birr\w*|cucin\w*|street\s*food|tartuf\w*)\b/],
  ['Mercatini', /\b(mercatin\w*|mercat\w*|antiquariat\w*|artigianat\w*|usato|vintage)\b/],
  ['Escursioni', /\b(escursion\w*|trekking|sentier\w*|montagn\w*|natura|hiking|ciaspolat\w*)\b/],
  ['Passeggiate', /\b(passeggiat\w*|camminat\w*|visit[ae]\s+guidat\w*|tour\s+guidat\w*|itinerar\w*)\b/],
  ['Ciclismo', /\b(ciclism\w*|bici\w*|mtb|pedalat\w*|cicloturism\w*|gravel)\b/],
  ['Sport', /\b(sport\w*|corsa|maraton\w*|torne\w*|calci\w*|basket|tennis|pallavol\w*|nuot\w*|yoga|fitness|podistic\w*)\b/],
  ['Fiere', /\b(fier\w*|festival|expo|salon\w*|rassegn\w*|festa\s+paesan\w*|festa\s+tradizional\w*)\b/],
  ['Conferenze', /\b(conferenz\w*|convegn\w*|incontr\w*|seminar\w*|talk|dibattit\w*|workshop|presentazion\w*)\b/],
  ['Cultura', /\b(cultur\w*|libr\w*|lettur\w*|cinema|film|laborator\w*|famigli\w*|bambin\w*|stori\w*|bibliotec\w*)\b/]
];

const CAT_STYLES = {
  'Concerti': { color: '#7c3aed', icon: '🎵' },
  'Teatro': { color: '#be185d', icon: '🎭' },
  'Mostre': { color: '#0284c7', icon: '🖼️' },
  'Sagre/Cibo': { color: '#d97706', icon: '🍷' },
  'Mercatini': { color: '#ca8a04', icon: '🛍️' },
  'Escursioni': { color: '#15803d', icon: '🥾' },
  'Passeggiate': { color: '#16a34a', icon: '🚶' },
  'Ciclismo': { color: '#0d9488', icon: '🚴' },
  'Sport': { color: '#ea580c', icon: '⚽' },
  'Cultura': { color: '#2563eb', icon: '📚' },
  'Fiere': { color: '#9333ea', icon: '🎪' },
  'Conferenze': { color: '#475569', icon: '🎤' },
  'Altro': { color: '#334155', icon: '📍' }
};

const CACHE_KEY = 'eventi_citta_cache_v2';
const ARCHIVE_KEY = 'eventi_citta_archive_v2';
const GEO_KEY = 'eventi_citta_geo_v1';
const SEARCH_CACHE_KEY = 'eventi_search_cache_v1';
const FAV_KEY = 'eventi_favs_v1';
const RECENT_CITIES_KEY = 'eventi_recent_cities_v1';
const PREFS_KEY = 'eventi_ui_prefs_v1';
const THEME_KEY = 'eventi_theme_v1';
const MODEL_PREF_KEY = 'eventi_gemini_model_preference_v1';
const MODEL_TRANSITION_KEY = 'eventi_gemini_25_transition_v1';
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];

const LIMITS = { titolo: 200, luogo: 200, descrizione: 600, citta: 100, note: 220 };

// --- Date & Storage ---
function dateISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDaysISO(iso, days) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return dateISO(d);
}
function todayKey() { return dateISO(new Date()); }

function readStoredJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v ?? fallback;
  } catch { return fallback; }
}
function readStoredString(key, fallback = '') {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    if (raw.startsWith('"') && raw.endsWith('"')) {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'string') return parsed;
      } catch {}
    }
    return raw;
  } catch { return fallback; }
}
function safeSetItem(key, value, notifyOnFail = false) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    // Se lo spazio è pieno, svuota prima le cache rigenerabili
    if (key !== SEARCH_CACHE_KEY && key !== GEO_KEY) {
      try {
        localStorage.removeItem(SEARCH_CACHE_KEY);
        localStorage.setItem(key, value);
        return true;
      } catch {}
    }
    console.warn(`Salvataggio localStorage fallito (${key})`, e);
    if (notifyOnFail) alert('Spazio di archiviazione del browser esaurito: prova a eliminare qualche vecchia ricerca dall’archivio.');
    return false;
  }
}
function getStoredApiKey() { return readStoredString('gemini_api_key', ''); }

function getPreferredGeminiModel() {
  try {
    let model = localStorage.getItem(MODEL_PREF_KEY);
    if (model === 'gemini-3.5-flash') {
      model = 'gemini-3.5-flash-lite';
      localStorage.setItem(MODEL_PREF_KEY, model);
    }
    return GEMINI_MODELS.includes(model) ? model : GEMINI_MODELS[0];
  } catch { return GEMINI_MODELS[0]; }
}
function setPreferredGeminiModel(model) {
  if (!GEMINI_MODELS.includes(model)) return false;
  return safeSetItem(MODEL_PREF_KEY, model);
}

// --- Preferenze filtri di ricerca ---
function saveSearchPrefs() {
  const prefs = {
    categoryFilter: $('categoryFilter')?.value || 'Tutti',
    searchMode: $('searchMode')?.value || 'standard',
    periodDays: $('periodDays')?.value || '14',
    maxResults: $('maxResults')?.value || '10'
  };
  safeSetItem(PREFS_KEY, JSON.stringify(prefs));
}
function loadSearchPrefs() {
  const p = readStoredJSON(PREFS_KEY, null);
  if (!p || typeof p !== 'object') return;
  const setIfValid = (id, val) => {
    const el = $(id);
    if (!el || val == null) return;
    if ([...el.options].some(o => o.value === String(val))) el.value = String(val);
  };
  setIfValid('categoryFilter', p.categoryFilter);
  setIfValid('searchMode', p.searchMode);
  setIfValid('periodDays', p.periodDays);
  setIfValid('maxResults', p.maxResults);
  onPeriodChange();
}

// --- Stato online/offline ---
function updateOfflineNotice() {
  const el = $('offlineNotice');
  if (el) el.classList.toggle('hidden', navigator.onLine !== false);
}

// --- Tema chiaro / scuro ---
function isDarkTheme() { return document.documentElement.dataset.theme === 'dark'; }
function applyTheme(dark, persist = false) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = $('themeColorMeta');
  if (meta) meta.setAttribute('content', dark ? '#0f172a' : '#2563eb');
  const btn = $('themeToggleBtn');
  if (btn) {
    btn.textContent = dark ? '☀️ Chiaro' : '🌙 Scuro';
    btn.title = dark ? 'Passa al tema chiaro' : 'Passa al tema scuro';
  }
  if (persist) safeSetItem(THEME_KEY, dark ? 'dark' : 'light');
}
function toggleTheme() { applyTheme(!isDarkTheme(), true); }

// --- Città recenti ---
function getRecentCities() {
  const v = readStoredJSON(RECENT_CITIES_KEY, []);
  return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim() && !importLabel(x)) : [];
}
function addRecentCity(city) {
  const clean = String(city || '').trim().slice(0, LIMITS.citta);
  if (!clean || importLabel(clean)) return;
  const list = getRecentCities().filter(x => x.toLocaleLowerCase('it') !== clean.toLocaleLowerCase('it'));
  list.unshift(clean);
  safeSetItem(RECENT_CITIES_KEY, JSON.stringify(list.slice(0, 5)));
  renderRecentCities();
}
function renderRecentCities() {
  const box = $('recentCities');
  if (!box) return;
  const list = getRecentCities();
  if (!list.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.innerHTML = '<span class="chips-label">Città recenti:</span>' +
    list.map(c => `<button type="button" class="chip" data-city="${escapeHTML(c)}" onclick="selectRecentCity(this.dataset.city)">${escapeHTML(c)}</button>`).join('');
  box.classList.remove('hidden');
}
function selectRecentCity(city) {
  $('city').value = city;
  safeSetItem('gemini_last_city', city);
}

// --- GPS città corrente ---
async function detectUserCity() {
  const btn = $('geoCityBtn');
  if (!navigator.geolocation) { alert('La geolocalizzazione non è supportata da questo browser.'); return; }
  if (!window.isSecureContext) { alert('La posizione GPS richiede che l’app sia aperta da un indirizzo HTTPS.'); return; }
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = '…';
  try {
    const pos = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 })
    );
    const { latitude, longitude } = pos.coords;
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}&zoom=10`;
    const res = await fetch(url, { headers: { 'Accept-Language': 'it' } });
    if (!res.ok) throw new Error('Servizio di localizzazione non disponibile.');
    const data = await res.json();
    const addr = data?.address || {};
    const found = addr.city || addr.town || addr.village || addr.municipality || addr.county || '';
    if (!found) throw new Error('Impossibile determinare il nome del comune.');
    $('city').value = found;
    safeSetItem('gemini_last_city', found);
    addRecentCity(found);
  } catch (err) {
    const msg = err?.code === 1
      ? 'Permesso posizione negato dal browser.'
      : err?.code === 3
        ? 'Tempo scaduto per il rilevamento della posizione.'
        : (err?.message || 'Impossibile rilevare la posizione.');
    alert(msg);
  } finally { btn.disabled = false; btn.textContent = orig; }
}

// --- Periodo e date personalizzate ---
function weekendRange() {
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const dow = a.getDay(); // 0=Dom, 5=Ven, 6=Sab
  const startD = new Date(a), endD = new Date(a);
  if (dow === 6) endD.setDate(a.getDate() + 1);
  else if (dow === 5) endD.setDate(a.getDate() + 2);
  else if (dow > 0 && dow < 5) {
    startD.setDate(a.getDate() + (5 - dow));
    endD.setDate(startD.getDate() + 2);
  }
  return { start: dateISO(startD), end: dateISO(endD) };
}
function syncCustomDateLimits() {
  const sEl = $('customStart'), eEl = $('customEnd');
  if (!sEl || !eEl) return;
  const today = todayKey();
  sEl.min = today;
  eEl.min = sEl.value && validISODate(sEl.value) ? sEl.value : today;
}
function onPeriodChange() {
  const val = ($('periodDays') || {}).value;
  const row = $('customDateRow');
  if (!row) return;
  const isCustom = val === 'custom';
  row.classList.toggle('hidden', !isCustom);
  if (isCustom) {
    if (!$('customStart').value) $('customStart').value = todayKey();
    if (!$('customEnd').value) $('customEnd').value = addDaysISO(todayKey(), 6);
    syncCustomDateLimits();
  }
  saveSearchPrefs();
}
function dateRange() {
  const val = ($('periodDays') || {}).value || '14';
  const today = todayKey();
  if (val === 'today') return { start: today, end: addDaysISO(today, 1), key: 'today', valid: true };
  if (val === 'weekend') { const w = weekendRange(); return { start: w.start, end: w.end, key: 'weekend', valid: true }; }
  if (val === 'custom') {
    const s = $('customStart')?.value || '';
    const e = $('customEnd')?.value || '';
    if (!validISODate(s) || !validISODate(e)) {
      return { start: today, end: addDaysISO(today, 6), key: 'custom', valid: false, error: 'Seleziona sia la data di inizio sia la data di fine.' };
    }
    if (e < s) {
      return { start: s, end: e, key: 'custom', valid: false, error: 'La data finale non può essere precedente alla data iniziale.' };
    }
    return { start: s, end: e, key: `custom:${s}:${e}`, valid: true };
  }
  const days = Math.max(1, Number(val) || 14);
  return { start: today, end: addDaysISO(today, days - 1), key: String(days), valid: true };
}

// --- Cache ricerche giornaliere ---
function searchCacheGet(k) {
  const all = readStoredJSON(SEARCH_CACHE_KEY, {});
  return all && typeof all === 'object' && !Array.isArray(all) ? all[k] || null : null;
}
function searchCacheSet(k, v) {
  const stored = readStoredJSON(SEARCH_CACHE_KEY, {});
  const all = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const t = todayKey();
  Object.keys(all).forEach(x => { if (!x.endsWith('|' + t)) delete all[x]; });
  all[k] = v;
  safeSetItem(SEARCH_CACHE_KEY, JSON.stringify(all));
}

function uniqueSources(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter(x => x?.url && !seen.has(x.url) && seen.add(x.url))
    .slice(0, 20)
    .map(x => ({ url: x.url, title: String(x.title || x.url).slice(0, 180) }));
}
function renderSources(list) {
  const box = $('sourcesBox'), container = $('sourcesList');
  if (!box || !container) return;
  if (!list || !list.length) { container.innerHTML = ''; box.classList.add('hidden'); return; }
  container.innerHTML = list.map(x => `<div><a href="${escapeHTML(x.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(x.title)}</a></div>`).join('');
  box.classList.remove('hidden');
}

// --- Chiavi eventi e Preferiti ---
function normKey(x) {
  return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it').replace(/[^a-z0-9]+/g, ' ').trim();
}
function legacyEventKey(e) {
  return (String(e.titolo || '') + '|' + String(e.data_iso || '')).toLowerCase();
}
function eventKey(e) {
  const place = normKey(e.luogo);
  const pPart = place && place !== 'luogo da verificare' ? '|' + place.slice(0, 60) : '';
  return legacyEventKey(e) + pPart;
}
function keyMatchesEvent(e, k) {
  return eventKey(e) === k || legacyEventKey(e) === k;
}

function getFavs() {
  const v = readStoredJSON(FAV_KEY, []);
  return Array.isArray(v) ? v : [];
}
function saveFavs(list) {
  return safeSetItem(FAV_KEY, JSON.stringify(list), true);
}
function findFav(k) { return getFavs().find(x => keyMatchesEvent(x, k)) || null; }
function findEventByKey(k) {
  return rawEventsData.find(x => keyMatchesEvent(x, k)) || getFavs().find(x => keyMatchesEvent(x, k)) || null;
}
function toggleFav(k) {
  const favs = getFavs();
  const i = favs.findIndex(x => keyMatchesEvent(x, k));
  if (i >= 0) {
    favs.splice(i, 1);
  } else {
    const e = rawEventsData.find(x => keyMatchesEvent(x, k));
    if (e) {
      const copy = JSON.parse(JSON.stringify(e));
      if (!copy.citta && currentCity && !importLabel(currentCity)) copy.citta = currentCity;
      copy.fav_status = copy.fav_status || 'interested';
      copy.fav_note = copy.fav_note || '';
      favs.unshift(copy);
    }
  }
  saveFavs(favs);
  renderCurrentView();
}
function setFavStatus(k, status) {
  const favs = getFavs();
  const item = favs.find(x => keyMatchesEvent(x, k));
  if (!item) return;
  item.fav_status = status === 'going' ? 'going' : 'interested';
  saveFavs(favs);
  renderCurrentView();
}
function setFavNote(k, note) {
  const favs = getFavs();
  const item = favs.find(x => keyMatchesEvent(x, k));
  if (!item) return;
  item.fav_note = String(note || '').trim().slice(0, LIMITS.note);
  saveFavs(favs);
}
function clearPastFavs() {
  const today = todayKey();
  const favs = getFavs();
  const active = favs.filter(e => !isEventPast(e, today));
  if (active.length === favs.length) return;
  if (!confirm(`Vuoi rimuovere ${favs.length - active.length} eventi conclusi dai preferiti?`)) return;
  saveFavs(active);
  renderCurrentView();
}

// --- Condivisione ---
function formatEventDateLabel(e, short = false) {
  const { start, end } = eventBounds(e);
  const startStr = new Date(start + 'T12:00:00').toLocaleDateString('it-IT', short ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  if (end > start) {
    const endStr = new Date(end + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
    const sShort = new Date(start + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
    return `dal ${sShort} al ${endStr}`;
  }
  return startStr;
}
function singleEventShareText(e) {
  const lines = [`🎉 ${e.titolo}`];
  lines.push(`📅 ${formatEventDateLabel(e)}${e.ora ? ' · ore ' + e.ora : ''}`);
  lines.push(`📍 ${e.luogo}${e.citta && !normKey(e.luogo).includes(normKey(e.citta)) ? ' (' + e.citta + ')' : ''}`);
  const extras = [e.ingresso, e.prenotazione ? `Prenotazione: ${e.prenotazione}` : '', e.ambiente].filter(Boolean);
  if (extras.length) lines.push(`ℹ️ ${extras.join(' · ')}`);
  if (e.descrizione) lines.push(e.descrizione);
  if (linkMatchesEvent(e)) lines.push(`🔗 ${e.link}`);
  return lines.join('\n');
}
function shareTextForList(events, headerLabel) {
  const by = {};
  events.forEach(e => (by[e.data_iso] ??= []).push(e));
  let t = `📍 ${headerLabel}\n`;
  Object.keys(by).sort().forEach(d => {
    t += `\n📅 ${new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}\n`;
    by[d].forEach(e => {
      const { start, end } = eventBounds(e);
      const range = end > start ? ` [fino al ${new Date(end + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}]` : '';
      t += `• ${e.ora ? e.ora + ' – ' : ''}${e.titolo}${range} (${e.luogo})${e.ingresso === 'Gratuito' ? ' [Gratuito]' : ''}\n`;
    });
  });
  return t.trim();
}
async function shareContent(title, text) {
  if (navigator.share) {
    try { await navigator.share({ title, text }); return; } catch (err) { if (err?.name === 'AbortError') return; }
  }
  let out = text;
  if (out.length > 3500) out = out.slice(0, 3450).replace(/\n[^\n]*$/, '') + '\n…';
  window.open('https://wa.me/?text=' + encodeURIComponent(out), '_blank', 'noopener');
}
function shareSingleEvent(k) {
  const e = findEventByKey(k);
  if (e) shareContent(e.titolo, singleEventShareText(e));
}
function shareNativeList() {
  if (!visibleEvents.length) return alert('Non ci sono eventi da condividere.');
  const label = importLabel(currentCity) || !currentCity ? 'Eventi in programma' : `Eventi a ${currentCity}`;
  shareContent(label, shareTextForList(visibleEvents, label));
}
function shareWhatsApp() {
  if (!visibleEvents.length) return alert('Non ci sono eventi da condividere.');
  const label = importLabel(currentCity) || !currentCity ? 'Eventi in programma' : `Eventi a ${currentCity}`;
  let t = shareTextForList(visibleEvents, label);
  if (t.length > 3500) t = t.slice(0, 3450).replace(/\n[^\n]*$/, '') + '\n…';
  window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank', 'noopener');
}
function shareFavs() {
  const favs = getFavs().filter(e => !isEventPast(e, todayKey()));
  const list = favs.length ? favs : getFavs();
  if (!list.length) return alert('Non ci sono preferiti da condividere.');
  shareContent('I miei eventi preferiti', shareTextForList(list, 'I miei eventi preferiti'));
}

// --- API Key dialog ---
function renderApiKeyState() {
  const button = $('apiKeyOpenBtn');
  if (!button) return;
  const saved = !!getStoredApiKey().trim();
  button.textContent = saved ? 'API Key ✓' : 'API Key';
  button.title = saved ? 'Chiave API salvata in questo browser' : 'Nessuna chiave API salvata';
  button.setAttribute('aria-label', button.title);
  button.classList.toggle('api-key-saved', saved);
}
function openApiDialog(event) {
  event?.preventDefault?.();
  const saved = getStoredApiKey();
  $('apiKey').value = saved;
  $('apiKeyStatus').textContent = saved ? 'Chiave API già salvata in questo browser.' : 'Nessuna chiave API salvata.';
  const d = $('apiDialog');
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
}
function saveApiKey() {
  const key = $('apiKey').value.trim(), status = $('apiKeyStatus');
  try {
    if (key) {
      localStorage.setItem('gemini_api_key', key);
      status.textContent = 'Chiave API salvata in questo browser.';
    } else {
      localStorage.removeItem('gemini_api_key');
      status.textContent = 'Chiave API rimossa dal browser.';
    }
    localStorage.removeItem(MODEL_TRANSITION_KEY);
    renderApiKeyState();
  } catch {
    status.textContent = 'Impossibile salvare la chiave in questo browser.';
    renderApiKeyState();
  }
}
function closeApiDialog() {
  $('apiKey').value = getStoredApiKey();
  const d = $('apiDialog');
  if (d.close) d.close(); else d.removeAttribute('open');
}

// --- Normalizzatori & Parsing ---
function escapeHTML(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hideModelIdentifiers(v) {
  return String(v ?? '').replace(/gemini-\d+(?:\.\d+)?-[a-z0-9-]+/gi, 'modello Gemini');
}
function safeURL(value) {
  try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function normalizeCategory(c) {
  const raw = String(c || '').trim();
  if (!raw) return 'Altro';
  const low = raw.toLowerCase();
  const exact = CATEGORIES.find(x => x.toLowerCase() === low);
  if (exact) return exact;
  const clean = normKey(raw);
  for (const [cat, re] of CATEGORY_ALIASES) {
    if (re.test(clean)) return cat;
  }
  return 'Altro';
}
function normalizeIngresso(v) {
  if (v === 0) return 'Gratuito';
  const s = String(v ?? '').trim().toLowerCase();
  if (!s || ['non noto', 'da verificare', 'sconosciuto', 'n/d', 'nd', '-'].includes(s)) return '';
  if (/\bnon\s+(gratuit\w*|gratis|liber\w*|free)\b/.test(s)) return 'A pagamento';
  if (/\bofferta\b/.test(s)) return 'Su offerta';
  if (/\b(gratis|gratuit\w*|free)\b|\bliber[oa]\b|(?:^|\D)0(?:[.,]0+)?\s*(?:€|euro\b)|^0$/.test(s)) return 'Gratuito';
  if (/pagament\w*|bigliett\w*|ticket|€|\beuro\b|\d/.test(s)) return 'A pagamento';
  return '';
}
function normalizePrenotazione(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s || ['non noto', 'da verificare', 'sconosciuto', 'n/d', 'nd', '-'].includes(s)) return '';
  if (/\bnon\s+(richiest\w*|obblig\w*|necessar\w*)|\b(nessun\w*|senza)\b|\bliber[oa]\b/.test(s)) return 'Libera';
  if (/\b(facoltativ\w*|consigliat\w*|opzional\w*)\b/.test(s)) return 'Consigliata';
  if (/\b(richiest\w*|obblig\w*|necessar\w*)\b|\bsu\s+prenotazione\b/.test(s)) return 'Richiesta';
  return '';
}
function normalizeAmbiente(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s || ['non noto', 'da verificare', 'sconosciuto', 'n/d', 'nd', '-'].includes(s)) return '';
  if (/mist\w*|entramb\w*/.test(s)) return 'Misto';
  if (/chius\w*|indoor|intern\w*/.test(s)) return 'Al chiuso';
  if (/apert\w*|outdoor|estern\w*/.test(s)) return 'All’aperto';
  return '';
}

function extractBalancedObjects(str) {
  const objs = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        try { objs.push(JSON.parse(str.slice(start, i + 1))); } catch {}
        start = -1;
      }
    }
  }
  return objs;
}

function parseModelJSON(text) {
  const raw = String(text || '').trim();
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(stripped); } catch {}
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) { try { return JSON.parse(fenced[1].trim()); } catch {} }
  const m = stripped.match(/\[\s*\{/);
  if (!m) {
    if (/\[\s*\]/.test(stripped)) return [];
    throw new Error('La risposta Gemini non contiene un array JSON valido.');
  }
  const tail = stripped.slice(m.index);
  const closeMatches = [...tail.matchAll(/\}\s*\]/g)];
  if (closeMatches.length) {
    const last = closeMatches[closeMatches.length - 1];
    try { return JSON.parse(tail.slice(0, last.index + last[0].length)); } catch {}
  }
  const objs = extractBalancedObjects(tail);
  if (objs.length) return objs;
  throw new Error('La risposta Gemini non contiene un array JSON valido.');
}

function collectGrounding(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const out = [];
  for (const c of chunks) {
    const w = c?.web;
    if (!w?.uri) continue;
    const url = safeURL(w.uri);
    if (!url) continue;
    let title = w.title;
    if (!title) { try { title = new URL(url).hostname; } catch { title = url; } }
    out.push({ url, title: String(title).slice(0, 180) });
  }
  return out;
}

function validISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
  const d = new Date(value + 'T00:00:00');
  return !Number.isNaN(d.getTime()) && dateISO(d) === value;
}
function parseEventDate(value) {
  if (!value) return null;
  const s = String(value).trim();
  let m = s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) { const d = `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`; return validISODate(d) ? d : null; }
  m = s.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})\b/);
  if (m) { const d = `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`; return validISODate(d) ? d : null; }
  const months = { gennaio: '01', febbraio: '02', marzo: '03', aprile: '04', maggio: '05', giugno: '06', luglio: '07', agosto: '08', settembre: '09', ottobre: '10', novembre: '11', dicembre: '12' };
  m = s.toLocaleLowerCase('it').match(/\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\s+(20\d{2})\b/);
  if (m) { const d = `${m[3]}-${months[m[2]]}-${String(m[1]).padStart(2, '0')}`; return validISODate(d) ? d : null; }
  const ref = new Date(); ref.setHours(0, 0, 0, 0);
  const guessYear = (mm, dd) => { let y = ref.getFullYear(); const t = new Date(y, mm - 1, dd); if (t < new Date(ref.getTime() - 60 * 86400000)) y++; return y; };
  m = s.toLocaleLowerCase('it').match(/\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/);
  if (m) { const mm = Number(months[m[2]]), dd = Number(m[1]), d = `${guessYear(mm, dd)}-${months[m[2]]}-${String(dd).padStart(2, '0')}`; return validISODate(d) ? d : null; }
  // Senza anno accetta solo '/' (gg/mm) per evitare falsi positivi come "2.5 km"
  m = s.match(/\b(\d{1,2})\/(\d{1,2})\b(?![\/.]\d)/);
  if (m) { const d = `${guessYear(Number(m[2]), Number(m[1]))}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`; return validISODate(d) ? d : null; }
  return null;
}

// --- Helper condivisi intervallo evento & deduplica ---
function eventBounds(e) {
  const start = String(e.data_iso || '');
  const end = e.data_fine_iso && e.data_fine_iso > start ? e.data_fine_iso : start;
  return { start, end };
}
function isEventPast(e, today = todayKey()) { return eventBounds(e).end < today; }
function eventMatchesDay(e, dayISO) {
  const { start, end } = eventBounds(e);
  return start <= dayISO && dayISO <= end;
}
function eventOverlapsRange(e, startISO, endISO) {
  const { start, end } = eventBounds(e);
  return end >= startISO && start <= endISO;
}

const STOPW = new Set(['il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'una', 'di', 'del', 'dello', 'della', 'dei', 'degli', 'delle', 'a', 'al', 'allo', 'alla', 'ai', 'agli', 'alle', 'da', 'dal', 'dalla', 'in', 'nel', 'nella', 'nei', 'con', 'su', 'per', 'tra', 'fra', 'e', 'ed', 'the', 'of', 'and', 'evento', 'serata', 'ore']);
const VENUE_GENERIC = new Set(['via', 'viale', 'corso', 'piazza', 'piazzale', 'largo', 'teatro', 'sala', 'parco', 'museo', 'chiesa', 'palazzo', 'palazzetto', 'centro', 'storico', 'biblioteca', 'auditorium', 'circolo', 'comune', 'sede', 'luogo', 'verificare', 'italia']);

function titleTokens(t) {
  return String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOPW.has(w));
}
function placeDistinctiveTokens(place) {
  const tokens = normKey(place).split(/\s+/).filter(Boolean);
  const strict = tokens.filter(w => !STOPW.has(w) && !VENUE_GENERIC.has(w));
  return strict.length ? strict : tokens.filter(w => !VENUE_GENERIC.has(w));
}
function placesConflict(la, lb) {
  const pa = normKey(la), pb = normKey(lb);
  if (!pa || !pb || pa === 'luogo da verificare' || pb === 'luogo da verificare') return false;
  if (pa === pb || pa.includes(pb) || pb.includes(pa)) return false;
  const ta = placeDistinctiveTokens(pa), tb = new Set(placeDistinctiveTokens(pb));
  if (!ta.length || !tb.size) return false;
  return !ta.some(w => tb.has(w));
}
function sameEvent(a, b) {
  if (a.data_iso !== b.data_iso) return false;
  if (placesConflict(a.luogo, b.luogo)) return false;
  const sa = new Set(titleTokens(a.titolo)), sb = new Set(titleTokens(b.titolo));
  if (!sa.size || !sb.size) return String(a.titolo).toLowerCase() === String(b.titolo).toLowerCase();
  let inter = 0; sa.forEach(w => { if (sb.has(w)) inter++; });
  const jac = inter / (sa.size + sb.size - inter), minSize = Math.min(sa.size, sb.size);
  return jac >= 0.6 || (inter === minSize && minSize >= 2);
}

function mergeEvent(target, incoming) {
  if ((incoming.link && incoming.link_verificato && !target.link_verificato) || (!target.link && incoming.link)) {
    target.link = incoming.link;
    target.fonte_url = incoming.fonte_url;
    target.fonte_nome = incoming.fonte_nome;
    target.link_verificato = incoming.link_verificato;
    target.verifica = incoming.verifica;
  }
  if ((incoming.descrizione || '').length > (target.descrizione || '').length) target.descrizione = incoming.descrizione || '';
  if (!target.ora && incoming.ora) target.ora = incoming.ora;
  if (!target.data_fine_iso && incoming.data_fine_iso) target.data_fine_iso = incoming.data_fine_iso;
  if (!target.ingresso && incoming.ingresso) target.ingresso = incoming.ingresso;
  if (!target.prenotazione && incoming.prenotazione) target.prenotazione = incoming.prenotazione;
  if (!target.ambiente && incoming.ambiente) target.ambiente = incoming.ambiente;
  if (target.lat == null && incoming.lat != null) { target.lat = incoming.lat; target.lon = incoming.lon; }
  if ((!target.luogo || target.luogo === 'Luogo da verificare') && incoming.luogo && incoming.luogo !== 'Luogo da verificare') {
    target.luogo = incoming.luogo;
  }
}

function normalizeEvents(items, grounding, cityHint = '') {
  const allowed = new Set((grounding || []).map(x => x.url));
  const out = [];
  for (const item of (items || [])) {
    if (!item || !(item.titolo || item.title)) continue;
    const rawTitle = String(item.titolo || item.title).trim().slice(0, LIMITS.titolo);
    const rawDesc = String(item.descrizione || item.description || '').trim().slice(0, LIMITS.descrizione);
    const date = parseEventDate(item.data_iso) || parseEventDate(item.data) || parseEventDate(item.date) || parseEventDate(rawTitle + ' ' + rawDesc);
    if (!date) continue;
    const rawEnd = parseEventDate(item.data_fine_iso) || parseEventDate(item.end_date);
    const endDate = rawEnd && rawEnd > date ? rawEnd : '';
    const place = String(item.luogo || item.place || 'Luogo da verificare').trim().slice(0, LIMITS.luogo);
    const requested = safeURL(item.link) || safeURL(item.fonte_url) || safeURL(item.source_url);
    const source = requested ? (grounding || []).find(x => x.url === requested) : null;
    const titleSet = new Set(titleTokens(rawTitle)), sourceSet = new Set(titleTokens(source?.title || ''));
    let titleOverlap = 0; titleSet.forEach(w => { if (sourceSet.has(w)) titleOverlap++; });
    const titleSimilarity = titleOverlap / (titleSet.size + sourceSet.size - titleOverlap || 1);
    const minTitleTokens = Math.min(titleSet.size, sourceSet.size);
    const verifiedURL = source && allowed.has(requested) && titleOverlap >= 2 && (titleSimilarity >= 0.35 || titleOverlap === minTitleTokens) ? requested : null;
    const rawTime = String(item.ora || item.time || item.data || '');
    const timeMatch = rawTime.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    const time = timeMatch ? `${String(timeMatch[1]).padStart(2, '0')}:${timeMatch[2]}` : '';
    const lat = Number.isFinite(Number(item.lat)) && item.lat !== null && item.lat !== '' ? Number(item.lat) : null;
    const lon = Number.isFinite(Number(item.lon)) && item.lon !== null && item.lon !== '' ? Number(item.lon) : null;
    const citta = String(item.citta || cityHint || '').trim().slice(0, LIMITS.citta);
    const ev = {
      titolo: rawTitle,
      data_iso: date,
      data_fine_iso: endDate,
      ora: time,
      luogo: place,
      citta: importLabel(citta) ? '' : citta,
      categoria: normalizeCategory(item.categoria || item.category),
      ingresso: normalizeIngresso(item.ingresso ?? item.price ?? item.costo),
      prenotazione: normalizePrenotazione(item.prenotazione ?? item.booking),
      ambiente: normalizeAmbiente(item.ambiente ?? item.indoor_outdoor),
      descrizione: rawDesc,
      link: requested,
      link_verificato: !!verifiedURL,
      fonte_nome: source?.title || '',
      fonte_url: requested,
      verifica: verifiedURL ? 'Fonte presente nei riferimenti Google Search' : 'Fonte specifica non associata con certezza',
      lat, lon
    };
    const dup = out.find(x => sameEvent(x, ev));
    if (dup) { mergeEvent(dup, ev); continue; }
    out.push(ev);
  }
  return out.sort((a, b) => (a.data_iso + a.ora).localeCompare(b.data_iso + b.ora));
}

function selectBalancedEvents(groupBuckets, max) {
  const dedupedAll = [];
  const perGroup = groupBuckets.map(bucket => {
    const kept = [];
    for (const ev of bucket) {
      const existing = dedupedAll.find(x => sameEvent(x, ev));
      if (existing) { mergeEvent(existing, ev); continue; }
      dedupedAll.push(ev);
      kept.push(ev);
    }
    return kept;
  });
  if (!max || max <= 0 || dedupedAll.length <= max) {
    return dedupedAll.sort((a, b) => (a.data_iso + a.ora).localeCompare(b.data_iso + b.ora));
  }
  const selected = [];
  const indices = perGroup.map(() => 0);
  while (selected.length < max) {
    let added = false;
    for (let g = 0; g < perGroup.length && selected.length < max; g++) {
      if (indices[g] < perGroup[g].length) {
        selected.push(perGroup[g][indices[g]++]);
        added = true;
      }
    }
    if (!added) break;
  }
  return selected.sort((a, b) => (a.data_iso + a.ora).localeCompare(b.data_iso + b.ora));
}

// --- Fetch con retry, timeout e distinzione quota giornaliera/minuto ---
function isDailyQuotaMessage(msg) {
  const s = String(msg || '');
  if (/per\s*minute|perminute|\brpm\b|\btpm\b|requests per minute/i.test(s)) return false;
  return /requests per day|perday|daily quota|\brpd\b|quota exceeded|exceeded.{0,40}quota|quota.{0,40}exceeded/i.test(s);
}

function abortableDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createTimeoutController(parentSignal, timeoutMs) {
  const ctrl = new AbortController();
  let timedOut = false;
  const onParentAbort = () => ctrl.abort();
  if (parentSignal) {
    if (parentSignal.aborted) ctrl.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  return {
    signal: ctrl.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    }
  };
}

async function fetchRetry(url, opts, tries = 4, timeoutMs = 40000) {
  const parentSignal = opts?.signal;
  for (let i = 0; i < tries; i++) {
    if (parentSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const tc = createTimeoutController(parentSignal, timeoutMs);
    try {
      const r = await fetch(url, { ...opts, signal: tc.signal });
      let d = {};
      try { d = await r.json(); } catch { d = {}; }
      tc.cleanup();
      if (r.ok) return { r, d };
      const msg = d?.error?.message || '';
      const m = msg.match(/retry in ([\d.]+)s/i);
      const dailyQuota = isDailyQuotaMessage(msg);
      const retriable = !dailyQuota && (r.status === 503 || r.status === 429 || r.status === 502 || /high demand|retry in/i.test(msg));
      if (!retriable || i === tries - 1 || (m && Number(m[1]) > 60)) return { r, d };
      const wait = m ? Number(m[1]) * 1000 + 500 : 2000 * 2 ** i;
      await abortableDelay(wait, parentSignal);
    } catch (err) {
      tc.cleanup();
      if (parentSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const isTimeout = tc.wasTimedOut();
      const isNet = err instanceof TypeError || isTimeout;
      if (!isNet || i === tries - 1) {
        if (isTimeout) throw new Error('Tempo scaduto nella comunicazione con il servizio Gemini.');
        throw err;
      }
      await abortableDelay(1500 * 2 ** i, parentSignal);
    }
  }
}

function cancelActiveSearch() {
  if (activeSearchAbort) {
    activeSearchAbort.abort();
    activeSearchAbort = null;
  }
}
function renderSearchProgress(label, pct, sub = 'Se il servizio non è disponibile, ti chiederemo conferma prima di passare a un’alternativa.') {
  const val = Math.max(5, Math.min(100, Math.round(pct)));
  $('resultsContainer').innerHTML = `<div class="status"><div>${escapeHTML(label)}</div><div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${val}"><div class="progress-bar" style="width:${val}%"></div></div><small>${escapeHTML(sub)}</small><div class="actions" style="justify-content:center;margin-top:14px"><button type="button" class="secondary danger-text" onclick="cancelActiveSearch()">✕ Annulla ricerca</button></div></div>`;
}

// --- Ricerca principale (protetta da searchGeneration) ---
async function fetchEvents(force = false) {
  const apiKey = getStoredApiKey().trim();
  const city = $('city').value.trim();
  const category = $('categoryFilter').value;
  const radius = Number($('radius').value);
  const max = Number($('maxResults').value);
  if (!apiKey) { alert('Inserisci e salva prima una chiave API Gemini valida (pulsante "API Key").'); openApiDialog(); return; }
  if (!city) { alert('Inserisci il nome di una città.'); $('city').focus(); return; }
  if (navigator.onLine === false) { alert('Sei offline: la ricerca richiede una connessione Internet.'); return; }

  const range = dateRange();
  if (!range.valid) { alert(range.error || 'Intervallo di date non valido.'); return; }
  const { start, end } = range;
  const mode = ($('searchMode') || {}).value || 'standard';
  const ckey = [slug(city), mode, range.key, radius, category, max, todayKey()].join('|');

  if (!force) {
    const c = searchCacheGet(ckey);
    if (c && Array.isArray(c.events) && c.events.length) {
      rawEventsData = c.events; currentCity = city; cityCoords = null; window.__diag = c.diag || '';
      addRecentCity(city);
      safeSetItem(CACHE_KEY, JSON.stringify({ city: currentCity, events: rawEventsData, sources: c.sources || [], savedAt: c.savedAt }));
      showResults(); renderSources(c.sources);
      $('summary').textContent += ` · Risultati già cercati oggi alle ${new Date(c.savedAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}. Premi “Nuova ricerca” per rifare la ricerca.`;
      return;
    }
  }

  if (todayKey() >= '2026-12-01' && getPreferredGeminiModel() === 'gemini-2.5-flash') {
    const transitionDecision = readStoredString(MODEL_TRANSITION_KEY, '');
    if (transitionDecision === 'declined') {
      $('archivePanel').classList.add('hidden');
      $('resultsContainer').innerHTML = '<div class="status error">La ricerca è sospesa per evitare l’instradamento automatico a tariffe diverse. Apri <strong>API Key</strong> e premi “Salva API key” per visualizzare di nuovo la richiesta di conferma. Nessuna richiesta è stata inviata.</div>';
      return;
    }
    if (!confirm('Dal 1° dicembre 2026 Google instrada le richieste effettuate con il servizio attuale al suo sostituto e applica le relative tariffe. Vuoi consentire il passaggio una volta e salvarlo per le ricerche future su questo browser? Se scegli Annulla, la ricerca si ferma senza inviare richieste.')) {
      safeSetItem(MODEL_TRANSITION_KEY, 'declined');
      $('archivePanel').classList.add('hidden');
      $('resultsContainer').innerHTML = '<div class="status error">Ricerca annullata: nessuna richiesta è stata inviata. Per riprendere, apri <strong>API Key</strong>, premi “Salva API key” e valuta di nuovo il passaggio alla prossima ricerca.</div>';
      return;
    }
    if (!setPreferredGeminiModel('gemini-3.5-flash-lite')) {
      $('archivePanel').classList.add('hidden');
      $('resultsContainer').innerHTML = '<div class="status error">Impossibile salvare la scelta in questo browser. Apri <strong>API Key</strong> e abilita la memorizzazione locale nelle impostazioni del browser. Nessuna richiesta è stata inviata.</div>';
      return;
    }
  }

  const gen = ++searchGeneration;
  const isCurrent = () => gen === searchGeneration;

  try { window.umami?.track?.('search_started'); } catch {}
  cancelActiveSearch();
  const controller = new AbortController();
  activeSearchAbort = controller;

  const btn = $('searchBtn');
  btn.disabled = true; $('refreshBtn').disabled = true; btn.textContent = 'Ricerca in corso…';
  $('filterBar').classList.add('hidden');
  $('archivePanel').classList.add('hidden');
  $('summary').textContent = '';
  renderSources([]);

  const allGroups = [
    { name: 'Musica, spettacolo e arte', cats: 'concerti, musica dal vivo, teatro, cabaret, cinema, mostre, musei, visite guidate, presentazioni di libri' },
    { name: 'Gastronomia, mercati e territorio', cats: 'sagre, feste paesane, degustazioni, eventi enogastronomici, mercatini, fiere, mercati straordinari, feste tradizionali' },
    { name: 'Attività, sport e cultura', cats: 'escursioni, trekking, passeggiate, ciclismo, camminate, sport, iniziative per famiglie, conferenze, incontri culturali, laboratori' }
  ];
  const groups = mode === 'fast' ? [{ name: 'Tutti i tipi di evento', cats: allGroups.map(g => g.cats).join(', ') }] : allGroups;
  const categoryText = category === 'Tutti' ? '' : `Dai priorità alla categoria "${category}" ma includi anche altri eventi pertinenti del gruppo.`;
  const perGroupAsk = max > 0 ? max : 25;
  let stopReason = '';

  const requests = groups.map((group, idx) => async () => {
    if (!isCurrent()) throw new DOMException('Aborted', 'AbortError');
    renderSearchProgress(`Ricerca ${idx + 1} di ${groups.length} — ${group.name}…`, Math.round((idx / groups.length) * 85) + 8);
    const prompt = `Cerca sul web gli eventi reali in programma nella città di ${city} (e, se utile, nei comuni vicini entro circa ${radius} km) dal ${start} al ${end}. Tipologie da cercare: ${group.cats}. ${categoryText}
Restituisci fino a un massimo di ${perGroupAsk} eventi.
Fornisci la risposta ESCLUSIVAMENTE sotto forma di array JSON valido, senza testo introduttivo, spiegazioni o blocchi markdown. Se non trovi eventi pertinenti restituisci []. Ogni elemento deve contenere esattamente questi campi:
- "titolo": titolo dell'evento
- "data_iso": data di inizio in formato YYYY-MM-DD
- "data_fine_iso": data di fine in formato YYYY-MM-DD se dura più giorni, altrimenti ""
- "data": data e orario in testo (es. "15 novembre 2026 - ore 21:00")
- "ora": orario HH:MM oppure stringa vuota
- "luogo": sede e comune
- "categoria": una tra Concerti, Teatro, Mostre, Sagre/Cibo, Mercatini, Escursioni, Passeggiate, Ciclismo, Sport, Cultura, Fiere, Conferenze, Altro
- "ingresso": "Gratuito", "A pagamento", "Su offerta", oppure "" se non noto
- "prenotazione": "Richiesta", "Consigliata", "Libera", oppure "" se non noto
- "ambiente": "Al chiuso", "All'aperto", "Misto", oppure "" se non noto
- "descrizione": breve sintesi (max 2 frasi)
- "link": URL diretto di approfondimento o biglietti SOLO SE VERIFICATO E SICURO, altrimenti null
- "fonte_url": URL della pagina consultata se noto, altrimenti null`;

    let response, data;
    const models = GEMINI_MODELS;
    for (let modelIndex = models.indexOf(getPreferredGeminiModel()); modelIndex < models.length; modelIndex++) {
      const model = models[modelIndex];
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const result = await fetchRetry(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], tools: [{ googleSearch: {} }] })
      });
      response = result.r; data = result.d;
      if (response.ok) break;
      const errorText = data?.error?.message || '';
      if (isDailyQuotaMessage(errorText)) {
        stopReason = errorText || 'Quota Gemini giornaliera esaurita.';
        throw new Error(stopReason);
      }
      const modelUnavailable = response.status === 404 || /model.{0,100}(not found|not available|no longer available|unavailable|unsupported)|(not found|not available|no longer available|unavailable|unsupported).{0,100}model/i.test(errorText);
      if (modelUnavailable && modelIndex < models.length - 1) {
        const nextModel = models[modelIndex + 1];
        if (!confirm('Google segnala che il servizio configurato non è disponibile. Vuoi provare un’alternativa per questa e le prossime ricerche su questo browser? La scelta verrà salvata automaticamente.')) {
          stopReason = 'Passaggio annullato. Nessuna alternativa è stata usata.';
          throw new Error(stopReason);
        }
        if (!setPreferredGeminiModel(nextModel)) {
          stopReason = 'Impossibile salvare la preferenza in questo browser.';
          throw new Error(stopReason);
        }
        continue;
      }
      if (modelUnavailable) throw new Error('Il servizio non è disponibile al momento. Riprova più tardi.');
      throw new Error(errorText || `Errore API (${response.status}) nella ricerca ${group.name}.`);
    }
    if (!response?.ok) throw new Error(data?.error?.message || `Errore API (${response?.status}) nella ricerca ${group.name}.`);
    const candidate = data.candidates?.[0];
    const rawText = (candidate?.content?.parts || []).map(p => p.text || '').join('\n');
    if (!rawText) throw new Error(`Nessun testo restituito per ${group.name}.`);
    const parsed = parseModelJSON(rawText);
    if (!Array.isArray(parsed)) throw new Error(`Risposta non valida per ${group.name}.`);
    const slice = max > 0 ? parsed.slice(0, max) : parsed;
    return { events: slice, grounding: collectGrounding(candidate), group: group.name, rawCount: slice.length };
  });

  try {
    const settled = [];
    for (const run of requests) {
      if (!isCurrent() || controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        settled.push({ status: 'fulfilled', value: await run() });
      } catch (e) {
        if (e?.name === 'AbortError' || controller.signal.aborted || !isCurrent()) throw e;
        settled.push({ status: 'rejected', reason: e });
        if (stopReason) break;
      }
    }
    if (!isCurrent()) return;
    if (stopReason) throw new Error(stopReason);
    const successes = settled.filter(x => x.status === 'fulfilled').map(x => x.value);
    const failures = settled.filter(x => x.status === 'rejected').map(x => hideModelIdentifiers(x.reason?.message || 'Errore di ricerca'));
    if (!successes.length) throw new Error(failures.join(' · ') || 'Nessuna ricerca è andata a buon fine.');

    const allGrounding = [];
    successes.forEach(r => allGrounding.push(...r.grounding));
    const groupBuckets = successes.map(r => normalizeEvents(r.events, r.grounding, city).filter(e => eventOverlapsRange(e, start, end)));
    const totalRaw = successes.reduce((acc, r) => acc + r.rawCount, 0);
    const unique = selectBalancedEvents(groupBuckets, max);

    rawEventsData = unique;
    currentCity = city;
    addRecentCity(city);
    window.__diag = successes.map(r => `${r.group}: ${r.rawCount}`).join(' · ') + ` · selezionati: ${unique.length}/${totalRaw}`;

    renderSearchProgress('Preparazione risultati e coordinate città…', 94, 'Quasi pronto…');
    cityCoords = null;
    try { cityCoords = await geocode(currentCity + ', Italia', controller.signal); } catch { cityCoords = null; }
    if (!isCurrent() || controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const srcs = uniqueSources(allGrounding);
    renderSources(srcs);
    if (!failures.length && rawEventsData.length) {
      searchCacheSet(ckey, { events: rawEventsData, savedAt: new Date().toISOString(), diag: window.__diag, sources: srcs });
    }
    safeSetItem(CACHE_KEY, JSON.stringify({ city: currentCity, events: rawEventsData, sources: srcs, savedAt: new Date().toISOString() }));
    if (rawEventsData.length) saveArchive(srcs);
    showResults();
    const diagSuffix = DEBUG_MODE && window.__diag ? ` [${window.__diag}]` : '';
    if (failures.length) {
      $('summary').textContent += ` · Attenzione: ${failures.length} delle ${groups.length} ricerche non sono riuscite (${failures.join(' | ').slice(0, 260)}).${diagSuffix}`;
    } else {
      $('summary').textContent += ` · Ricerca completata (modalità ${mode === 'fast' ? 'veloce' : 'standard'}, ${start} → ${end}).${diagSuffix}`;
    }
  } catch (err) {
    if (!isCurrent()) return;
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      $('resultsContainer').innerHTML = '<div class="status">Ricerca annullata.<small>Nessuna ulteriore richiesta è stata inviata.</small></div>';
    } else {
      console.error(err);
      $('resultsContainer').innerHTML = `<div class="status error">Errore durante la ricerca: ${escapeHTML(hideModelIdentifiers(err.message))}<small>Controlla la connessione, la chiave API e i limiti del servizio Gemini.</small></div>`;
    }
  } finally {
    if (isCurrent()) {
      activeSearchAbort = null;
      btn.disabled = false; $('refreshBtn').disabled = false; btn.textContent = '🔎 Cerca eventi';
    }
  }
}

// --- Geocodifica Nominatim ---
let lastGeoAt = 0;
async function geocode(query, signal) {
  const stored = readStoredJSON(GEO_KEY, {});
  const cache = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const cacheKey = String(query).trim().toLocaleLowerCase('it');
  if (cache[cacheKey]) return cache[cacheKey];
  const wait = 1100 - (Date.now() - lastGeoAt);
  if (wait > 0) await abortableDelay(wait, signal);
  lastGeoAt = Date.now();
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(query);
  const res = await fetch(url, { headers: { 'Accept-Language': 'it' }, signal });
  if (!res.ok) throw new Error('Servizio di geocodifica momentaneamente non disponibile.');
  const arr = await res.json();
  if (!arr.length) return null;
  const point = { lat: Number(arr[0].lat), lon: Number(arr[0].lon) };
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
  cache[cacheKey] = point;
  const keys = Object.keys(cache);
  if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(k => delete cache[k]);
  safeSetItem(GEO_KEY, JSON.stringify(cache));
  return point;
}
function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180, dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// --- Archivio ---
function saveArchive(sources = []) {
  const stored = readStoredJSON(ARCHIVE_KEY, []);
  const archive = Array.isArray(stored) ? stored : [];
  archive.unshift({ id: Date.now(), city: currentCity, date: new Date().toISOString(), count: rawEventsData.length, events: rawEventsData, sources: uniqueSources(sources) });
  safeSetItem(ARCHIVE_KEY, JSON.stringify(archive.slice(0, 20)), true);
}

// --- Filtri e viste ---
function showResults() {
  if (importLabel(currentCity)) currentCity = 'Eventi importati';
  quickFilter = 'all'; freeOnlyFilter = false;
  syncQuickFilterUI();
  $('filterBar').classList.remove('hidden');
  $('archivePanel').classList.add('hidden');
  $('localSearch').value = '';
  populateFilters();
  $('localCategory').value = 'Tutti';
  $('dateFilter').value = 'Tutti';
  applyFilters();
  setView('cards');
}
function syncQuickFilterUI() {
  document.querySelectorAll('#quickFilterRow [data-qf]').forEach(b => {
    const active = b.dataset.qf === quickFilter;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  const fb = $('freeOnlyBtn');
  if (fb) { fb.classList.toggle('active', freeOnlyFilter); fb.setAttribute('aria-pressed', String(freeOnlyFilter)); }
}
function setQuickFilter(qf) {
  quickFilter = qf;
  if (qf !== 'all') $('dateFilter').value = 'Tutti';
  syncQuickFilterUI();
  applyFilters();
}
function toggleFreeOnly() {
  freeOnlyFilter = !freeOnlyFilter;
  syncQuickFilterUI();
  applyFilters();
}
function populateFilters() {
  const cats = ['Tutti', ...[...new Set(rawEventsData.map(e => e.categoria))].sort((a, b) => a.localeCompare(b, 'it'))];
  $('localCategory').innerHTML = cats.map(c => `<option value="${escapeHTML(c)}">${c === 'Tutti' ? 'Tutte le categorie' : escapeHTML(c)}</option>`).join('');
  const daySet = new Set();
  for (const e of rawEventsData) {
    const { start, end } = eventBounds(e);
    daySet.add(start);
    if (end > start) {
      let cur = start;
      for (let step = 0; step < 31 && cur < end; step++) {
        cur = addDaysISO(cur, 1);
        daySet.add(cur);
      }
    }
  }
  const days = [...daySet].sort();
  $('dateFilter').innerHTML = '<option value="Tutti">Tutti i giorni</option>' +
    days.map(d => `<option value="${escapeHTML(d)}">${new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}</option>`).join('');
}
function applyFilters() {
  const q = $('localSearch').value.trim().toLocaleLowerCase('it');
  const cat = $('localCategory').value;
  const day = $('dateFilter').value;
  const today = todayKey();
  const wk = weekendRange();
  visibleEvents = rawEventsData.filter(e => {
    if (cat !== 'Tutti' && e.categoria !== cat) return false;
    if (day !== 'Tutti' && !eventMatchesDay(e, day)) return false;
    if (quickFilter === 'today' && !eventMatchesDay(e, today)) return false;
    if (quickFilter === 'weekend' && !eventOverlapsRange(e, wk.start, wk.end)) return false;
    if (freeOnlyFilter && e.ingresso !== 'Gratuito') return false;
    if (q && ![e.titolo, e.descrizione, e.luogo, e.categoria, e.ingresso, e.ambiente].join(' ').toLocaleLowerCase('it').includes(q)) return false;
    return true;
  });
  $('summary').textContent = `${visibleEvents.length} eventi visualizzati su ${rawEventsData.length} trovati per ${currentCity || 'la ricerca corrente'}.${visibleEvents.length < rawEventsData.length ? ' (alcuni sono nascosti dai filtri attivi)' : ''}`;
  renderCurrentView();
}
function cleanupMapInstance() {
  mapRenderToken++;
  if (mapAbortController) { mapAbortController.abort(); mapAbortController = null; }
  if (map) { map.remove(); map = null; mapMarkers = []; userLocationMarker = null; }
}
function setView(view) {
  if (view !== 'map') cleanupMapInstance();
  currentView = view;
  $('archivePanel').classList.toggle('hidden', view !== 'archive');
  document.querySelectorAll('.tab').forEach(b => {
    const active = b.dataset.view === view;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  renderCurrentView();
}

function linkMatchesEvent(e) {
  if (e.link_verificato !== true || !safeURL(e.link)) return false;
  const a = new Set(titleTokens(e.titolo)), b = new Set(titleTokens(e.fonte_nome || ''));
  let n = 0; a.forEach(w => { if (b.has(w)) n++; });
  const min = Math.min(a.size, b.size), score = n / (a.size + b.size - n || 1);
  return n >= 2 && (score >= 0.35 || n === min);
}
function importLabel(s) { return /^(importazione json|eventi importati)$/i.test(String(s || '').trim()); }
function archiveCityLabel(a) { const fileLabel = String(a.label || '').trim(); return fileLabel || (importLabel(a.city) ? 'Eventi importati' : String(a.city || '')); }

function eventCityContext(e) {
  const c = String(e.citta || '').trim();
  if (c && !importLabel(c)) return c;
  const cur = String(currentCity || '').trim();
  if (cur && !importLabel(cur)) return cur;
  return '';
}
function eventMapsURL(e) {
  const place = String(e.luogo || '').trim();
  const city = eventCityContext(e);
  const parts = [place];
  if (city && !normKey(place).includes(normKey(city))) parts.push(city);
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(parts.filter(Boolean).join(', '));
}
function eventSearchURL(e) {
  const title = String(e.titolo || ''), place = String(e.luogo || ''), city = eventCityContext(e), cityKey = normKey(city);
  const parts = [title, place];
  if (cityKey && !normKey(place).includes(cityKey) && !normKey(title).includes(cityKey)) parts.push(city);
  return 'https://www.google.com/search?q=' + encodeURIComponent(parts.filter(Boolean).join(' '));
}
function googleCalendarURL(e) {
  const timed = /^\d{2}:\d{2}$/.test(e.ora || '');
  const { start, end } = eventBounds(e);
  let dates = '';
  if (timed) {
    const startDT = start.replace(/-/g, '') + 'T' + e.ora.replace(':', '') + '00';
    const [hh, mm] = e.ora.split(':').map(Number);
    const total = hh * 60 + mm + 120, offset = Math.floor(total / 1440);
    const endDate = addDaysISO(start, offset);
    const endDT = endDate.replace(/-/g, '') + 'T' + String(Math.floor((total % 1440) / 60)).padStart(2, '0') + String(total % 60).padStart(2, '0') + '00';
    dates = `${startDT}/${endDT}`;
  } else {
    dates = `${start.replace(/-/g, '')}/${addDaysISO(end, 1).replace(/-/g, '')}`;
  }
  const detailsParts = [e.descrizione || ''];
  if (linkMatchesEvent(e)) detailsParts.push(e.link);
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.titolo || '',
    dates,
    location: e.luogo || '',
    details: detailsParts.filter(Boolean).join('\n')
  });
  return 'https://calendar.google.com/calendar/render?' + p.toString();
}

// --- Componenti HTML scheda evento ---
function pillsHTML(e) {
  const pills = [];
  if (e.ingresso === 'Gratuito') pills.push('<span class="info-pill free">Gratuito</span>');
  else if (e.ingresso) pills.push(`<span class="info-pill paid">${escapeHTML(e.ingresso)}</span>`);
  if (e.prenotazione === 'Richiesta' || e.prenotazione === 'Consigliata') {
    pills.push(`<span class="info-pill book">Prenotazione ${escapeHTML(e.prenotazione.toLowerCase())}</span>`);
  } else if (e.prenotazione === 'Libera') {
    pills.push('<span class="info-pill free">Accesso libero</span>');
  }
  if (e.ambiente) pills.push(`<span class="info-pill env">${escapeHTML(e.ambiente)}</span>`);
  return pills.length ? `<div class="info-pills">${pills.join('')}</div>` : '';
}
function sourceHTML(e, verified, searchURL) {
  if (verified) return `<a class="official" href="${escapeHTML(e.link)}" target="_blank" rel="noopener noreferrer">Fonte verificata</a>`;
  if (e.link) return `<a href="${searchURL}" target="_blank" rel="noopener noreferrer">Cerca la fonte</a>`;
  return '';
}
function favControlsHTML(key, isGoing, favObj) {
  return `<div class="fav-org no-print">
    <div class="fav-status-row">
      <button type="button" class="secondary ${!isGoing ? 'active-int' : ''}" aria-pressed="${!isGoing}" data-k="${escapeHTML(key)}" onclick="setFavStatus(this.dataset.k,'interested')">Interessato</button>
      <button type="button" class="secondary ${isGoing ? 'active-going' : ''}" aria-pressed="${isGoing}" data-k="${escapeHTML(key)}" onclick="setFavStatus(this.dataset.k,'going')">✓ Ci vado</button>
    </div>
    <input type="text" class="fav-note-input" maxlength="${LIMITS.note}" aria-label="Nota personale per questo evento" placeholder="Nota personale (es. con chi vai, biglietti)…" value="${escapeHTML(favObj?.fav_note || '')}" data-k="${escapeHTML(key)}" onchange="setFavNote(this.dataset.k,this.value)">
  </div>`;
}

function buildFavLookup() {
  const byFull = new Map(), byLegacy = new Map();
  for (const f of getFavs()) {
    byFull.set(eventKey(f), f);
    byLegacy.set(legacyEventKey(f), f);
  }
  return e => byFull.get(eventKey(e)) || byLegacy.get(legacyEventKey(e)) || null;
}

function eventCard(e, opts = {}) {
  const key = eventKey(e);
  const favObj = opts.lookupFav ? opts.lookupFav(e) : findFav(key);
  const isFav = !!favObj;
  const isGoing = favObj?.fav_status === 'going';
  const dateLabel = formatEventDateLabel(e);
  const mapsURL = eventMapsURL(e);
  const searchURL = eventSearchURL(e);
  const gcalURL = googleCalendarURL(e);
  const verified = linkMatchesEvent(e);
  const past = isEventPast(e) ? ' · concluso' : '';
  const favLabel = isFav ? `Rimuovi ${e.titolo} dai preferiti` : `Salva ${e.titolo} nei preferiti`;

  return `<article class="event-card">
    <div class="card-top">
      <div class="card-badges">
        <span class="badge">${escapeHTML(e.categoria)}</span>
        ${isGoing ? '<span class="badge going">✓ Ci vado</span>' : ''}
      </div>
      <button type="button" class="fav no-print" data-k="${escapeHTML(key)}" aria-label="${escapeHTML(favLabel)}" aria-pressed="${isFav}" title="${isFav ? 'Rimuovi dai preferiti' : 'Salva nei preferiti'}" onclick="toggleFav(this.dataset.k)">${isFav ? '★' : '☆'}</button>
    </div>
    <h3>${escapeHTML(e.titolo)}</h3>
    <div class="meta">
      <span>📅 ${escapeHTML(dateLabel)}${e.ora ? ' · ore ' + escapeHTML(e.ora) : ''}${past}</span>
      <span>📍 ${escapeHTML(e.luogo)}</span>
      ${e.distanza != null ? `<span>↔ ${e.distanza.toFixed(1)} km dal centro${e.fuoriRaggio ? ' · oltre il raggio selezionato' : ''}</span>` : ''}
    </div>
    ${pillsHTML(e)}
    <p class="description">${escapeHTML(e.descrizione)}</p>
    ${opts.isFavView ? favControlsHTML(key, isGoing, favObj) : ''}
    <div class="verify ${verified ? 'ok' : 'partial'}">${verified ? '✓ Fonte associata al titolo nei risultati Google' : e.link ? 'ℹ Link non verificato: usa la ricerca web' : '! Fonte specifica da verificare'}</div>
    <div class="event-footer">
      <div class="footer-row">${sourceHTML(e, verified, searchURL)}<a href="${mapsURL}" target="_blank" rel="noopener noreferrer">Apri mappa</a><a href="${searchURL}" target="_blank" rel="noopener noreferrer">Altri dettagli</a></div>
      <div class="footer-row no-print">
        <a class="mini-action" href="${gcalURL}" target="_blank" rel="noopener noreferrer">📅 Google Cal</a>
        <button type="button" class="mini-action" data-k="${escapeHTML(key)}" onclick="exportSingleEventICS(this.dataset.k)">⬇ .ics</button>
        <button type="button" class="mini-action" data-k="${escapeHTML(key)}" onclick="shareSingleEvent(this.dataset.k)">📤 Condividi</button>
      </div>
    </div>
  </article>`;
}

function renderCurrentView() {
  const root = $('resultsContainer');
  if (currentView === 'archive') { renderArchive(); return; }
  if (currentView === 'favs') { renderFavs(); return; }
  if (currentView === 'map') { renderMap(); return; }
  if (!visibleEvents.length) {
    root.innerHTML = rawEventsData.length
      ? '<div class="status">Nessun evento corrisponde ai filtri selezionati.</div>'
      : '<div class="status">Inserisci una città e premi “Cerca eventi” per iniziare.</div>';
    return;
  }
  if (currentView === 'calendar') { renderCalendar(); return; }
  const lookupFav = buildFavLookup();
  root.innerHTML = `<div class="events-grid">${visibleEvents.map(e => eventCard(e, { lookupFav })).join('')}</div>`;
}

function renderFavs() {
  const root = $('resultsContainer');
  const favs = getFavs();
  if (!favs.length) {
    root.innerHTML = '<div class="status">Nessun preferito. Tocca la stella ☆ su un evento per salvarlo qui.</div>';
    return;
  }
  const today = todayKey();
  const lookupFav = buildFavLookup();
  const upcoming = favs.filter(e => !isEventPast(e, today)).sort((a, b) => (a.data_iso + a.ora).localeCompare(b.data_iso + b.ora));
  const past = favs.filter(e => isEventPast(e, today)).sort((a, b) => (b.data_iso + b.ora).localeCompare(a.data_iso + a.ora));
  const goingCount = upcoming.filter(e => e.fav_status === 'going').length;

  let html = `<div class="fav-toolbar no-print">
    <div class="small muted"><strong>${upcoming.length}</strong> in programma${goingCount ? ` (${goingCount} “Ci vado”)` : ''}${past.length ? ` · ${past.length} conclusi` : ''}</div>
    <div class="actions">
      <button type="button" class="secondary" onclick="shareFavs()">📤 Condividi</button>
      <button type="button" class="secondary" onclick="exportFavsICS()">📅 Esporta ICS</button>
      ${past.length ? '<button type="button" class="secondary danger-text" onclick="clearPastFavs()">🧹 Pulisci conclusi</button>' : ''}
    </div>
  </div>`;

  if (upcoming.length) {
    html += `<div class="events-grid">${upcoming.map(e => eventCard(e, { lookupFav, isFavView: true })).join('')}</div>`;
  } else {
    html += '<div class="status">Tutti gli eventi salvati nei preferiti risultano già conclusi.</div>';
  }
  if (past.length) {
    html += `<details class="past-favs"><summary>Eventi conclusi (${past.length})</summary><div class="events-grid">${past.map(e => eventCard(e, { lookupFav, isFavView: true })).join('')}</div></details>`;
  }
  root.innerHTML = html;
}

function renderCalendar() {
  const groups = {};
  const today = todayKey();
  visibleEvents.forEach(e => {
    const { start, end } = eventBounds(e);
    const spanDays = Math.round((new Date(end + 'T12:00:00') - new Date(start + 'T12:00:00')) / 86400000);
    if (spanDays > 0 && spanDays <= 6) {
      for (let i = 0; i <= spanDays; i++) (groups[addDaysISO(start, i)] ??= []).push(e);
    } else {
      const anchor = start < today && end >= today ? today : start;
      (groups[anchor] ??= []).push(e);
    }
  });
  $('resultsContainer').innerHTML = Object.keys(groups).sort().map(day => `
    <section class="calendar-day">
      <h3>${new Date(day + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h3>
      ${groups[day].map(e => {
        const { start, end } = eventBounds(e);
        const url = linkMatchesEvent(e) ? e.link : eventSearchURL(e);
        const multi = end > start ? ` · fino al ${new Date(end + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}` : '';
        const free = e.ingresso === 'Gratuito' ? ' · Gratuito' : '';
        return `<div class="calendar-event">
          <div class="calendar-time">${escapeHTML(e.ora || '—')}</div>
          <div>
            <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(e.titolo)}</a>
            <div class="small muted">${escapeHTML(e.categoria)} · ${escapeHTML(e.luogo)}${escapeHTML(multi)}${escapeHTML(free)}</div>
          </div>
        </div>`;
      }).join('')}
    </section>`).join('');
}

// --- Mappa interattiva (cleanup, annulla localizzazione, legenda, cerchio raggio) ---
function createCategoryIcon(categoria) {
  const st = CAT_STYLES[categoria] || CAT_STYLES['Altro'];
  return L.divIcon({
    className: '',
    html: `<div class="map-pin" style="background:${st.color}"><span>${st.icon}</span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -28]
  });
}
function cancelMapGeocoding() {
  if (mapAbortController) mapAbortController.abort();
}
function centerMapOnUser() {
  if (!map || !navigator.geolocation || !window.isSecureContext) {
    alert('Posizione GPS non disponibile in questo contesto.');
    return;
  }
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude, longitude } = pos.coords;
    if (!map) return;
    if (userLocationMarker) map.removeLayer(userLocationMarker);
    userLocationMarker = L.circleMarker([latitude, longitude], { radius: 8, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1 })
      .addTo(map).bindPopup('La tua posizione').openPopup();
    map.setView([latitude, longitude], 13);
  }, () => alert('Impossibile accedere alla posizione GPS.'), { timeout: 8000 });
}

async function renderMap() {
  cleanupMapInstance();
  const token = ++mapRenderToken;
  const ctrl = new AbortController();
  mapAbortController = ctrl;
  const root = $('resultsContainer');
  const lookupFav = buildFavLookup();

  if (location.protocol === 'file:') {
    root.innerHTML = '<div class="status">La mappa interattiva richiede che l’app sia aperta da un sito HTTPS. Intanto puoi aprire la mappa di ogni evento dalle schede qui sotto.</div>' +
      `<div class="events-grid">${visibleEvents.map(e => eventCard(e, { lookupFav })).join('')}</div>`;
    return;
  }
  if (!visibleEvents.length) {
    root.innerHTML = '<div class="status">Nessun evento da visualizzare sulla mappa.</div>';
    return;
  }
  if (!window.L) {
    root.innerHTML = '<div class="status error">Impossibile caricare Leaflet. Controlla la connessione.</div>';
    return;
  }

  const updateMapProgress = (done, total) => {
    if (token !== mapRenderToken || currentView !== 'map') return;
    const pct = total ? Math.max(8, Math.round((done / total) * 100)) : 10;
    root.innerHTML = `<div class="status"><div>Localizzazione eventi sulla mappa: ${done} di ${total}…</div><div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="progress-bar" style="width:${pct}%"></div></div><small>OpenStreetMap consente circa una posizione al secondo per gli indirizzi non ancora in cache.</small><div class="actions" style="justify-content:center;margin-top:12px"><button type="button" class="secondary danger-text" onclick="cancelMapGeocoding()">✕ Interrompi e mostra fin qui</button></div></div>`;
  };
  updateMapProgress(0, visibleEvents.length);

  try {
    const mapCity = importLabel(currentCity) ? '' : String(currentCity || '').trim();
    if (!mapCity) cityCoords = null;
    else if (!cityCoords) { try { cityCoords = await geocode(mapCity + ', Italia', ctrl.signal); } catch { cityCoords = null; } }
    if (token !== mapRenderToken || currentView !== 'map') return;

    const located = [], unlocated = [];
    for (let i = 0; i < visibleEvents.length; i++) {
      if (token !== mapRenderToken || currentView !== 'map') return;
      const e = visibleEvents[i];
      let p = e.lat != null && e.lon != null ? { lat: e.lat, lon: e.lon } : null;
      const place = String(e.luogo || '').trim();
      const evCity = eventCityContext(e) || mapCity;
      if (!p && !ctrl.signal.aborted && place && place !== 'Luogo da verificare') {
        const placeKey = normKey(place), cityKey = normKey(evCity);
        const query = [place, evCity && !placeKey.includes(cityKey) ? evCity : '', 'Italia'].filter(Boolean).join(', ');
        try { p = await geocode(query, ctrl.signal); if (p) { e.lat = p.lat; e.lon = p.lon; } } catch {}
      }
      if (token !== mapRenderToken || currentView !== 'map') return;
      if (p) {
        if (cityCoords) { e.distanza = distanceKm(cityCoords, p); e.fuoriRaggio = e.distanza > Number($('radius').value); }
        located.push({ event: e, point: p });
      } else {
        unlocated.push(e);
      }
      if (!ctrl.signal.aborted) updateMapProgress(i + 1, visibleEvents.length);
    }
    if (token !== mapRenderToken || currentView !== 'map') return;

    if (!located.length) {
      root.innerHTML = '<div class="status">Non sono riuscito a localizzare gli eventi sulla mappa, quindi evito di mostrare una cartina senza punti. Usa “Apri mappa” o “Altri dettagli” nelle schede qui sotto.</div>' +
        `<div class="events-grid">${visibleEvents.map(e => eventCard(e, { lookupFav })).join('')}</div>`;
      return;
    }

    const catsOnMap = [...new Set(located.map(x => x.event.categoria))];
    const legendHTML = `<div class="map-legend no-print" aria-label="Legenda categorie">${catsOnMap.map(cat => {
      const st = CAT_STYLES[cat] || CAT_STYLES['Altro'];
      return `<span class="legend-item"><span class="legend-dot" style="background:${st.color}"></span>${st.icon} ${escapeHTML(cat)}</span>`;
    }).join('')}</div>`;

    const unlocatedHTML = unlocated.length
      ? `<details class="unlocated-box" open><summary>Eventi non localizzati sulla mappa (${unlocated.length})</summary><div class="unlocated-list">${unlocated.map(e => `<div class="unlocated-item"><div><strong>${escapeHTML(e.titolo)}</strong><div class="small muted">${escapeHTML(formatEventDateLabel(e))} · ${escapeHTML(e.luogo)}</div></div><div class="actions"><a href="${eventMapsURL(e)}" target="_blank" rel="noopener noreferrer">Apri mappa ↗</a><a href="${eventSearchURL(e)}" target="_blank" rel="noopener noreferrer">Dettagli ↗</a></div></div>`).join('')}</div></details>`
      : '';

    root.innerHTML = `<div class="map-bar no-print"><span class="small muted">Visualizzati <strong>${located.length}</strong> di <strong>${visibleEvents.length}</strong> eventi sulla mappa.${ctrl.signal.aborted ? ' (localizzazione interrotta)' : ''}</span><button type="button" class="secondary" onclick="centerMapOnUser()">📍 La mia posizione</button></div>${legendHTML}<div id="map"></div><p class="map-note">I pin sono colorati per categoria. Il cerchio tratteggiato indica il raggio di ricerca selezionato (non esclude eventi).</p>${unlocatedHTML}`;

    const first = located[0].point;
    map = L.map('map').setView(cityCoords ? [cityCoords.lat, cityCoords.lon] : [first.lat, first.lon], cityCoords ? 10 : 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(map);

    if (cityCoords) {
      const rKm = Number($('radius').value) || 30;
      L.circle([cityCoords.lat, cityCoords.lon], {
        radius: rKm * 1000,
        color: '#2563eb',
        weight: 1.5,
        dashArray: '6 6',
        fillColor: '#2563eb',
        fillOpacity: 0.05
      }).addTo(map);
    }

    const bounds = [];
    for (const { event: e, point: p } of located) {
      const extra = e.ingresso ? `<br><em>${escapeHTML(e.ingresso)}</em>` : '';
      const marker = L.marker([p.lat, p.lon], { icon: createCategoryIcon(e.categoria) })
        .addTo(map)
        .bindPopup(`<strong>${escapeHTML(e.titolo)}</strong><br>${escapeHTML(e.luogo)}<br>${escapeHTML(formatEventDateLabel(e))}${e.ora ? ' · ' + escapeHTML(e.ora) : ''}${extra}<br><a target="_blank" rel="noopener noreferrer" href="${eventMapsURL(e)}">Indicazioni ↗</a>`);
      mapMarkers.push(marker);
      bounds.push([p.lat, p.lon]);
    }
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [28, 28] });
    else if (bounds.length === 1) map.setView(bounds[0], 13);
    setTimeout(() => { if (token === mapRenderToken) map?.invalidateSize(); }, 100);
  } catch (err) {
    if (token !== mapRenderToken || currentView !== 'map') return;
    root.innerHTML = `<div class="status error">Impossibile visualizzare la mappa: ${escapeHTML(err.message || 'errore inatteso')}<small>Puoi usare “Apri mappa” nelle schede degli eventi.</small></div>`;
  } finally {
    if (mapAbortController === ctrl) mapAbortController = null;
  }
}

// --- Archivio e Backup completo ---
function renderArchive() {
  const stored = readStoredJSON(ARCHIVE_KEY, []);
  const archive = Array.isArray(stored) ? stored : [];
  $('resultsContainer').innerHTML = '';
  const panel = $('archivePanel');
  panel.classList.remove('hidden');
  panel.innerHTML = '<h3>Ricerche salvate e backup</h3>' +
    '<p class="muted small">Le ultime 20 ricerche vengono conservate su questo dispositivo. Il backup completo salva preferiti, archivio e città recenti (senza la chiave API).</p>' +
    '<div class="actions" style="margin:12px 0">' +
      '<button type="button" class="secondary" onclick="triggerArchiveImport()">📥 Importa JSON / Backup</button>' +
      '<button type="button" class="secondary" onclick="exportBackupJSON()">💾 Esporta backup completo</button>' +
      '<input id="archiveJsonInput" type="file" accept=".json,application/json" class="hidden" onchange="importArchiveJSON(event)">' +
    '</div>' +
    (archive.length
      ? archive.map(a => `<div class="archive-item"><div><strong>${escapeHTML(archiveCityLabel(a))}</strong><div class="small muted">${new Date(a.date).toLocaleString('it-IT')} · ${Number(a.count) || 0} eventi</div></div><div class="actions"><button type="button" class="secondary" data-id="${Number(a.id)}" onclick="loadArchive(Number(this.dataset.id))">Apri</button><button type="button" class="secondary" data-id="${Number(a.id)}" onclick="deleteArchive(Number(this.dataset.id))">Elimina</button></div></div>`).join('')
      : '<p class="muted">Nessuna ricerca archiviata.</p>') +
    (archive.length ? '<div class="actions right" style="margin-top:12px"><button type="button" class="secondary danger-text" onclick="clearArchive()">Svuota archivio</button></div>' : '');
}
function triggerArchiveImport() { const input = $('archiveJsonInput'); if (input) input.click(); }

function exportBackupJSON() {
  const favs = getFavs();
  const stored = readStoredJSON(ARCHIVE_KEY, []);
  const archive = Array.isArray(stored) ? stored : [];
  const recentCities = getRecentCities();
  if (!favs.length && !archive.length && !recentCities.length) {
    return alert('Non ci sono preferiti, ricerche archiviate o città recenti da esportare.');
  }
  const payload = {
    app: 'eventi-in-citta',
    version: 2,
    exportedAt: new Date().toISOString(),
    favs,
    archive,
    recentCities
  };
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `eventi_in_citta_backup_${todayKey()}.json`);
}

async function importArchiveJSON(event) {
  const input = event.target, file = input.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());

    // Caso 1: Backup completo
    if (parsed && !Array.isArray(parsed) && (parsed.app === 'eventi-in-citta' || Array.isArray(parsed.favs) || Array.isArray(parsed.archive))) {
      let favAdded = 0, archAdded = 0, citiesAdded = 0;
      if (Array.isArray(parsed.favs)) {
        const curFavs = getFavs();
        const existingKeys = new Set(curFavs.flatMap(f => [eventKey(f), legacyEventKey(f)]));
        const normalized = normalizeEvents(parsed.favs, []);
        const origByKey = new Map();
        parsed.favs.forEach(x => { origByKey.set(eventKey(x), x); origByKey.set(legacyEventKey(x), x); });
        for (const ev of normalized) {
          const k = eventKey(ev);
          if (existingKeys.has(k) || existingKeys.has(legacyEventKey(ev))) continue;
          const orig = origByKey.get(k) || origByKey.get(legacyEventKey(ev));
          ev.fav_status = orig?.fav_status === 'going' ? 'going' : 'interested';
          ev.fav_note = String(orig?.fav_note || '').trim().slice(0, LIMITS.note);
          curFavs.push(ev);
          existingKeys.add(k);
          favAdded++;
        }
        saveFavs(curFavs);
      }
      if (Array.isArray(parsed.archive)) {
        const storedArch = readStoredJSON(ARCHIVE_KEY, []);
        const curArch = Array.isArray(storedArch) ? storedArch : [];
        const existingIds = new Set(curArch.map(x => x.id));
        const now = Date.now();
        const imported = [];
        parsed.archive.forEach((session, i) => {
          if (!session || !Array.isArray(session.events)) return;
          const events = normalizeEvents(session.events, [], session.city || '');
          if (!events.length) return;
          const id = existingIds.has(session.id) ? now + i : Number(session.id) || now + i;
          existingIds.add(id);
          const d = new Date(session.date || Date.now());
          imported.push({
            id,
            city: importLabel(session.city) ? 'Eventi importati' : String(session.city || 'Eventi importati').slice(0, LIMITS.citta),
            label: String(session.label || '').trim().slice(0, 120),
            date: Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
            count: events.length,
            events,
            sources: uniqueSources(session.sources)
          });
          archAdded++;
        });
        if (!safeSetItem(ARCHIVE_KEY, JSON.stringify([...imported, ...curArch].slice(0, 20)))) {
          throw new Error('Spazio browser insufficiente per salvare il backup.');
        }
      }
      if (Array.isArray(parsed.recentCities)) {
        const cur = getRecentCities();
        const lower = new Set(cur.map(x => x.toLocaleLowerCase('it')));
        for (const c of parsed.recentCities) {
          const clean = String(c || '').trim().slice(0, LIMITS.citta);
          if (clean && !importLabel(clean) && !lower.has(clean.toLocaleLowerCase('it'))) {
            cur.push(clean); lower.add(clean.toLocaleLowerCase('it')); citiesAdded++;
          }
        }
        safeSetItem(RECENT_CITIES_KEY, JSON.stringify(cur.slice(0, 5)));
        renderRecentCities();
      }
      renderArchive();
      alert(`Backup importato: ${favAdded} preferiti, ${archAdded} ricerche in archivio e ${citiesAdded} città recenti aggiunti.`);
      return;
    }

    // Caso 2: Esportazione eventi JSON o elenco di sessioni
    const fileLabel = String(file.name || '').replace(/\.json$/i, '').trim() || 'Importazione JSON';
    let sessions = [];
    if (Array.isArray(parsed) && parsed.length && parsed.every(x => x && Array.isArray(x.events))) sessions = parsed;
    else if (Array.isArray(parsed)) sessions = [{ city: 'Eventi importati', events: parsed }];
    else if (parsed && Array.isArray(parsed.events)) sessions = [parsed];
    else throw new Error('Il file deve contenere un elenco di eventi, un oggetto con "events" oppure un backup completo.');

    const now = Date.now(), imported = [];
    let eventCount = 0;
    sessions.forEach((session, i) => {
      const events = normalizeEvents(session.events, [], session.city || '');
      if (!events.length) return;
      const candidateDate = new Date(session.date || session.savedAt || Date.now());
      const date = Number.isNaN(candidateDate.getTime()) ? new Date().toISOString() : candidateDate.toISOString();
      const savedCity = String(session.city || '').trim();
      const eventPlace = events.find(e => e.luogo && e.luogo !== 'Luogo da verificare')?.luogo;
      const city = importLabel(savedCity) ? 'Eventi importati' : (savedCity || eventPlace || 'Eventi importati').slice(0, LIMITS.citta);
      const label = (sessions.length > 1 ? `${fileLabel} — ${city}` : fileLabel).slice(0, 120);
      imported.push({ id: now + i, city, label, date, count: events.length, events, sources: uniqueSources(session.sources) });
      eventCount += events.length;
    });
    if (!imported.length) throw new Error('Non ho trovato eventi con titolo e data validi nel file.');
    const stored = readStoredJSON(ARCHIVE_KEY, []), archive = Array.isArray(stored) ? stored : [];
    if (!safeSetItem(ARCHIVE_KEY, JSON.stringify([...imported, ...archive].slice(0, 20)))) {
      throw new Error('Spazio browser insufficiente per salvare i dati importati.');
    }
    renderArchive();
    alert(`Importazione completata: ${eventCount} eventi in ${imported.length} ricerche.`);
  } catch (err) {
    alert('Importazione JSON non riuscita: ' + err.message);
  } finally {
    input.value = '';
  }
}

function loadArchive(id) {
  const stored = readStoredJSON(ARCHIVE_KEY, []);
  const a = (Array.isArray(stored) ? stored : []).find(x => x.id === id);
  if (!a) return;
  rawEventsData = a.events;
  currentCity = importLabel(a.city) ? 'Eventi importati' : a.city;
  cityCoords = null;
  if (!importLabel(a.city) && a.city) {
    $('city').value = a.city;
    safeSetItem('gemini_last_city', a.city);
  }
  renderSources(Array.isArray(a.sources) ? a.sources : []);
  safeSetItem(CACHE_KEY, JSON.stringify({ city: currentCity, events: rawEventsData, sources: a.sources || [] }));
  $('archivePanel').classList.add('hidden');
  showResults();
}
function deleteArchive(id) {
  const stored = readStoredJSON(ARCHIVE_KEY, []), archive = Array.isArray(stored) ? stored : [];
  const target = archive.find(x => x.id === id);
  if (!target) return;
  if (!confirm(`Vuoi eliminare dall’archivio "${archiveCityLabel(target)}"?`)) return;
  safeSetItem(ARCHIVE_KEY, JSON.stringify(archive.filter(x => x.id !== id)));
  renderArchive();
}
function clearArchive() {
  if (confirm('Vuoi eliminare tutte le ricerche archiviate?')) {
    try { localStorage.removeItem(ARCHIVE_KEY); } catch {}
    renderArchive();
  }
}

// --- Export JSON e ICS (RFC 5545 folding + UID stabile) ---
function exportJSON() {
  if (!visibleEvents.length) return alert('Non ci sono eventi da esportare.');
  downloadBlob(new Blob([JSON.stringify(visibleEvents, null, 2)], { type: 'application/json' }), `eventi_${slug(currentCity)}.json`);
}
function slug(s) {
  return String(s || 'ricerca').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase() || 'ricerca';
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function stableEventUID(e) {
  const str = eventKey(e);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const compact = String(e.data_iso || '').replace(/-/g, '') || '00000000';
  return `ev-${(h >>> 0).toString(16)}-${compact}@eventiincitta`;
}
function foldICSLine(line) {
  const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const byteLen = ch => enc ? enc.encode(ch).length : (ch.charCodeAt(0) > 127 ? 3 : 1);
  if (line.length <= 75 && (!enc || enc.encode(line).length <= 75)) return line;
  const out = [];
  let cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const b = byteLen(ch);
    if (bytes + b > limit && cur) {
      out.push(cur);
      cur = ' ' + ch;
      bytes = 1 + b;
      limit = 75;
    } else {
      cur += ch;
      bytes += b;
    }
  }
  if (cur) out.push(cur);
  return out.join('\r\n');
}
function buildICS(events) {
  const esc = s => String(s || '').replace(/\r\n?/g, '\n').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const compactDate = iso => iso.replace(/-/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Eventi in Citta//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  events.forEach(e => {
    const { start, end } = eventBounds(e);
    const timed = /^\d{2}:\d{2}$/.test(e.ora || '');
    const base = ['BEGIN:VEVENT', `UID:${stableEventUID(e)}`, `DTSTAMP:${stamp(new Date())}`];
    if (timed) {
      const startDT = compactDate(start) + 'T' + e.ora.replace(':', '') + '00';
      const [hh, mm] = e.ora.split(':').map(Number);
      const total = hh * 60 + mm + 120, offset = Math.floor(total / 1440);
      const endDate = addDaysISO(start, offset);
      const endDT = compactDate(endDate) + 'T' + String(Math.floor((total % 1440) / 60)).padStart(2, '0') + String(total % 60).padStart(2, '0') + '00';
      base.push(`DTSTART:${startDT}`, `DTEND:${endDT}`);
    } else {
      base.push(`DTSTART;VALUE=DATE:${compactDate(start)}`, `DTEND;VALUE=DATE:${compactDate(addDaysISO(end, 1))}`);
    }
    const descParts = [e.descrizione || ''];
    if (timed && end > start) descParts.push(`In programma fino al ${end}`);
    const info = [e.ingresso, e.prenotazione ? `Prenotazione: ${e.prenotazione}` : '', e.ambiente].filter(Boolean);
    if (info.length) descParts.push(info.join(' · '));
    if (e.fav_note) descParts.push(`Nota: ${e.fav_note}`);
    if (linkMatchesEvent(e)) descParts.push(e.link);
    lines.push(...base, `SUMMARY:${esc(e.titolo)}`, `LOCATION:${esc(e.luogo)}`, `DESCRIPTION:${esc(descParts.filter(Boolean).join('\n'))}`, 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.map(foldICSLine).join('\r\n');
}
function exportICS() {
  if (!visibleEvents.length) return alert('Non ci sono eventi da esportare.');
  downloadBlob(new Blob([buildICS(visibleEvents)], { type: 'text/calendar;charset=utf-8' }), `eventi_${slug(currentCity)}.ics`);
}
function exportSingleEventICS(k) {
  const e = findEventByKey(k);
  if (e) downloadBlob(new Blob([buildICS([e])], { type: 'text/calendar;charset=utf-8' }), `${slug(e.titolo).slice(0, 40)}.ics`);
}
function exportFavsICS() {
  const favs = getFavs().filter(e => !isEventPast(e, todayKey()));
  const list = favs.length ? favs : getFavs();
  if (!list.length) return alert('Non ci sono preferiti da esportare.');
  downloadBlob(new Blob([buildICS(list)], { type: 'text/calendar;charset=utf-8' }), `eventi_preferiti_${todayKey()}.ics`);
}

// --- Stampa da vista Mappa (evita PDF vuoto) ---
window.addEventListener('beforeprint', () => {
  const fb = $('printFallback');
  if (!fb) return;
  if (currentView === 'map' && visibleEvents.length) {
    const lookupFav = buildFavLookup();
    fb.innerHTML = `<div class="events-grid">${visibleEvents.map(e => eventCard(e, { lookupFav })).join('')}</div>`;
  } else {
    fb.innerHTML = '';
  }
});
window.addEventListener('afterprint', () => {
  const fb = $('printFallback');
  if (fb) fb.innerHTML = '';
});

// --- PWA ---
let deferredInstallPrompt = null, pwaRegistration = null, reloadAfterPwaUpdate = false;
function showUpdateNotice() { const n = $('updateNotice'); if (n) n.classList.remove('hidden'); }
function initPWA() {
  const installBtn = $('installBtn');
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  installBtn.classList.add('hidden');
  if (!standalone) window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstallPrompt = e; installBtn.classList.remove('hidden'); });
  window.addEventListener('appinstalled', () => { installBtn.classList.add('hidden'); deferredInstallPrompt = null; });
  installBtn.addEventListener('click', async () => { if (!deferredInstallPrompt) return; const prompt = deferredInstallPrompt; deferredInstallPrompt = null; installBtn.classList.add('hidden'); await prompt.prompt(); await prompt.userChoice; });
  $('updateLaterBtn').addEventListener('click', () => $('updateNotice').classList.add('hidden'));
  $('updateNowBtn').addEventListener('click', () => { if (pwaRegistration?.waiting) { reloadAfterPwaUpdate = true; pwaRegistration.waiting.postMessage({ type: 'SKIP_WAITING' }); } });
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloadAfterPwaUpdate) window.location.reload(); });
  navigator.serviceWorker.register('./service-worker.js', { scope: './' }).then(reg => {
    pwaRegistration = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateNotice();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateNotice();
      });
    });
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    setInterval(check, 60 * 60 * 1000);
  }).catch(err => console.warn('Service worker non disponibile', err));
}

// --- Avvio pagina ---
document.addEventListener('DOMContentLoaded', () => {
  applyTheme(isDarkTheme(), false);
  updateOfflineNotice();
  window.addEventListener('online', updateOfflineNotice);
  window.addEventListener('offline', updateOfflineNotice);

  $('apiKey').value = getStoredApiKey();
  renderApiKeyState();
  if (navigator.share) $('nativeShareBtn')?.classList.remove('hidden');

  const storedCity = readStoredString('gemini_last_city', '');
  const storedRadius = readStoredString('eventi_radius', '30') || '30';
  $('city').value = importLabel(storedCity) ? '' : storedCity;
  if (['10', '20', '30', '50'].includes(storedRadius)) $('radius').value = storedRadius;
  loadSearchPrefs();

  $('city').addEventListener('input', e => safeSetItem('gemini_last_city', e.target.value.trim()));
  $('city').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fetchEvents(false); } });
  $('apiKey').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveApiKey(); } });
  $('apiDialog').addEventListener('cancel', () => { $('apiKey').value = getStoredApiKey(); });
  $('radius').addEventListener('change', e => safeSetItem('eventi_radius', e.target.value));
  ['categoryFilter', 'searchMode', 'maxResults'].forEach(id => $(id)?.addEventListener('change', saveSearchPrefs));
  $('customStart')?.addEventListener('change', syncCustomDateLimits);

  renderRecentCities();

  const cache = readStoredJSON(CACHE_KEY, null);
  if (Array.isArray(cache?.events) && cache.events.length) {
    rawEventsData = cache.events;
    currentCity = cache.city || $('city').value;
    if (importLabel(currentCity)) currentCity = 'Eventi importati';
    if (!$('city').value && currentCity && !importLabel(currentCity)) $('city').value = currentCity;
    if (Array.isArray(cache.sources) && cache.sources.length) renderSources(cache.sources);
    showResults();
  }

  initPWA();
});
