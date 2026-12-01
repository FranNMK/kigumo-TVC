/**
 * Kigumo TVC — Charter i18n + Audio Module
 *
 * Responsibilities:
 *  1. Read ?lang= from URL or localStorage; default to 'en'.
 *  2. Fetch the matching JSON dictionary (lazy — only the active language loads on start).
 *  3. Render the charter table, contacts block, and all static text from the dictionary.
 *  4. Provide an EN/SW toggle that:
 *       - Saves choice to localStorage.
 *       - Updates <html lang> and <section lang>.
 *       - Pauses any playing audio before swapping text.
 *  5. Render one play/pause button per category.
 *       - Only one track plays at a time (new play pauses the current one).
 *       - preload="none" on all <audio> elements — zero bytes until tapped.
 */

(function () {
  'use strict';

  /* ── constants ───────────────────────────────────────────── */
  var STORAGE_KEY = 'charter-lang';
  var SUPPORTED   = ['en', 'sw'];
  var I18N_BASE   = 'assets/i18n/';

  /* ── state ───────────────────────────────────────────────── */
  var currentLang = 'en';
  var dictCache   = {};          // { en: {...}, sw: {...} }
  var currentAudio = null;       // the currently playing HTMLAudioElement
  var currentBtn   = null;       // the currently playing button element

  /* ── boot ────────────────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', function () {
    currentLang = detectLang();
    loadDict(currentLang).then(function (dict) {
      render(dict);
      hookToggle();
    });
  });

  /* ── language detection ──────────────────────────────────── */
  function detectLang() {
    var fromUrl = new URLSearchParams(window.location.search).get('lang');
    if (fromUrl && SUPPORTED.indexOf(fromUrl) !== -1) {
      return fromUrl;
    }
    var fromStorage = localStorage.getItem(STORAGE_KEY);
    if (fromStorage && SUPPORTED.indexOf(fromStorage) !== -1) {
      return fromStorage;
    }
    return 'en';
  }

  /* ── dictionary fetch (cached) ───────────────────────────── */
  function loadDict(lang) {
    if (dictCache[lang]) {
      return Promise.resolve(dictCache[lang]);
    }
    return fetch(I18N_BASE + lang + '.json')
      .then(function (r) {
        if (!r.ok) throw new Error('Failed to load ' + lang + '.json');
        return r.json();
      })
      .then(function (data) {
        dictCache[lang] = data;
        return data;
      });
  }

  /* ── main render ─────────────────────────────────────────── */
  function render(dict) {
    var section = document.getElementById('charter');
    if (!section) return;

    /* update lang attributes */
    document.documentElement.lang = dict['_lang'] || currentLang;
    section.lang = dict['_lang'] || currentLang;

    /* section heading */
    setTextById('charterSectionTitle',    dict['charter.sectionTitle']);
    setTextById('charterSectionSubtitle', dict['charter.sectionSubtitle']);

    /* header block */
    setTextById('charterMinistry',   dict['charter.ministry']);
    setTextById('charterStateDept',  dict['charter.stateDept']);
    setTextById('charterCollege',    dict['charter.college']);
    setHtmlById('charterAddress',    dict['charter.address']);
    setTextById('charterTitleBar',   dict['charter.titleBar']);

    /* table column headers */
    setTextById('charterColSno',          dict['charter.col.sno']);
    setTextById('charterColService',      dict['charter.col.service']);
    setTextById('charterColRequirements', dict['charter.col.requirements']);
    setTextById('charterColCost',         dict['charter.col.cost']);
    setTextById('charterColTimeline',     dict['charter.col.timeline']);

    /* render tbody from categories array */
    var tbody = document.getElementById('charterTbody');
    if (tbody) {
      tbody.innerHTML = buildTbody(dict);
    }

    /* commitment + contacts */
    setTextById('charterCommitment',    dict['charter.commitment']);
    setHtmlById('charterCommitmentSub', dict['charter.commitmentSub']);
    setHtmlById('charterContactCollege', buildCollegeContact(dict));
    setHtmlById('charterContactCAJ',     buildCAJContact(dict));
    setTextById('charterQuality',       dict['charter.quality']);

    /* toggle button labels */
    var btnEn = document.getElementById('charterLangEn');
    var btnSw = document.getElementById('charterLangSw');
    if (btnEn) {
      btnEn.textContent   = dict['charter.toggle.en'] || 'English';
      btnEn.classList.toggle('active', currentLang === 'en');
      btnEn.setAttribute('aria-pressed', String(currentLang === 'en'));
    }
    if (btnSw) {
      btnSw.textContent   = dict['charter.toggle.sw'] || 'Kiswahili';
      btnSw.classList.toggle('active', currentLang === 'sw');
      btnSw.setAttribute('aria-pressed', String(currentLang === 'sw'));
    }

    /* wire audio buttons rendered inside buildTbody */
    wireAudioButtons(dict);
  }

  /* ── tbody builder ───────────────────────────────────────── */
  function buildTbody(dict) {
    var html = '';
    var categories = dict['charter.categories'] || [];

    categories.forEach(function (cat) {
      var catId    = esc(cat.id);
      var catLabel = esc(cat.label);
      var audioSrc = cat.audioSrc || '';

      /* category header row */
      html += '<tr class="category-row" data-category-id="' + catId + '">';
      html +=   '<td colspan="5">';
      html +=     '<span class="category-label">' + catLabel + '</span>';
      html +=     buildAudioBtn(catId, catLabel, audioSrc, dict);
      html +=   '</td>';
      html += '</tr>';

      /* data rows */
      (cat.rows || []).forEach(function (row) {
        /* split pipe-separated multi-line cells */
        var reqParts      = splitPipe(row.requirements);
        var costParts     = splitPipe(row.cost);
        var timelineParts = splitPipe(row.timeline);

        html += '<tr>';
        html +=   '<td class="sno">'           + esc(String(row.sno)) + '</td>';
        html +=   '<td>'                       + esc(row.service)     + '</td>';
        /* requirements — one line per pipe segment */
        html +=   '<td>'                       + joinLines(reqParts)  + '</td>';
        html +=   '<td class="cost-free">'     + joinLines(costParts) + '</td>';
        html +=   '<td class="timeline-cell">' + joinLines(timelineParts) + '</td>';
        html += '</tr>';
      });
    });

    return html;
  }

  /* ── audio button builder ────────────────────────────────── */
  function buildAudioBtn(catId, catLabel, audioSrc, dict) {
    var playLabel  = (dict['charter.audio.play']  || 'Play audio for {category}').replace('{category}', catLabel);
    var unavailMsg = dict['charter.audio.unavailable'] || 'Audio not yet available';

    var html = '';
    /* hidden audio element — preload=none until tapped */
    html += '<audio id="audio-' + catId + '" preload="none" aria-hidden="true">';
    if (audioSrc) {
      html += '<source src="' + esc(audioSrc) + '" type="audio/mpeg">';
    }
    html += '</audio>';

    /* play/pause button */
    html += '<button class="charter-audio-btn"'
         +  ' id="audiobtn-' + catId + '"'
         +  ' data-category-id="' + catId + '"'
         +  ' data-audio-label="' + esc(catLabel) + '"'
         +  ' aria-label="' + esc(playLabel) + '"'
         +  ' aria-pressed="false"'
         +  (audioSrc ? '' : ' disabled title="' + esc(unavailMsg) + '"')
         +  '>'
         +  '<span class="audio-icon" aria-hidden="true">&#9654;</span>'
         + '</button>';

    return html;
  }

  /* ── wire click handlers onto rendered audio buttons ─────── */
  function wireAudioButtons(dict) {
    var btns = document.querySelectorAll('.charter-audio-btn');
    btns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var catId     = btn.getAttribute('data-category-id');
        var catLabel  = btn.getAttribute('data-audio-label') || catId;
        var audioEl   = document.getElementById('audio-' + catId);
        if (!audioEl) return;

        var pauseLabel = (dict['charter.audio.pause'] || 'Pause audio for {category}').replace('{category}', catLabel);
        var playLabel  = (dict['charter.audio.play']  || 'Play audio for {category}').replace('{category}', catLabel);

        if (audioEl.paused) {
          /* pause any currently playing track */
          pauseCurrent();
          /* play this one */
          audioEl.play().catch(function () {});
          currentAudio = audioEl;
          currentBtn   = btn;
          btn.setAttribute('aria-pressed', 'true');
          btn.setAttribute('aria-label', pauseLabel);
          btn.querySelector('.audio-icon').innerHTML = '&#9646;&#9646;'; /* ⏸ */
        } else {
          audioEl.pause();
          btn.setAttribute('aria-pressed', 'false');
          btn.setAttribute('aria-label', playLabel);
          btn.querySelector('.audio-icon').innerHTML = '&#9654;'; /* ▶ */
          currentAudio = null;
          currentBtn   = null;
        }
      });

      /* reset button icon when track ends naturally */
      var catId   = btn.getAttribute('data-category-id');
      var audioEl = document.getElementById('audio-' + catId);
      if (audioEl) {
        audioEl.addEventListener('ended', function () {
          btn.setAttribute('aria-pressed', 'false');
          btn.querySelector('.audio-icon').innerHTML = '&#9654;';
          currentAudio = null;
          currentBtn   = null;
        });
      }
    });
  }

  /* ── pause the currently playing track (if any) ─────────── */
  function pauseCurrent() {
    if (currentAudio && !currentAudio.paused) {
      currentAudio.pause();
    }
    if (currentBtn) {
      currentBtn.setAttribute('aria-pressed', 'false');
      var icon = currentBtn.querySelector('.audio-icon');
      if (icon) icon.innerHTML = '&#9654;';
    }
    currentAudio = null;
    currentBtn   = null;
  }

  /* ── language toggle ─────────────────────────────────────── */
  function hookToggle() {
    ['charterLangEn', 'charterLangSw'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', function () {
        var lang = btn.getAttribute('data-lang');
        if (lang === currentLang) return;
        pauseCurrent();
        currentLang = lang;
        localStorage.setItem(STORAGE_KEY, lang);
        loadDict(lang).then(function (dict) {
          render(dict);
          wireAudioButtons(dict);
        });
      });
    });
  }

  /* ── contact block builders ──────────────────────────────── */
  function buildCollegeContact(dict) {
    return '<strong>' + esc(dict['charter.contacts.college.name']) + '</strong><br>'
         + esc(dict['charter.contacts.college.address']) + '<br>'
         + esc(dict['charter.contacts.college.tel']) + '<br>'
         + 'Email: <a href="mailto:kigumotvc@gmail.com">kigumotvc@gmail.com</a>';
  }

  function buildCAJContact(dict) {
    return '<strong>' + esc(dict['charter.contacts.caj.name']) + '</strong><br>'
         + esc(dict['charter.contacts.caj.line1']) + '<br>'
         + esc(dict['charter.contacts.caj.line2']) + '<br>'
         + esc(dict['charter.contacts.caj.line3']) + '<br>'
         + esc(dict['charter.contacts.caj.tel']) + '<br>'
         + 'Email: <a href="mailto:info@ombudsman.go.ke">info@ombudsman.go.ke</a>';
  }

  /* ── helpers ─────────────────────────────────────────────── */
  function splitPipe(str) {
    if (!str) return [''];
    return String(str).split('|');
  }

  function joinLines(parts) {
    if (!parts || parts.length === 0) return '';
    if (parts.length === 1) return esc(parts[0]);
    return parts.map(function (p) { return esc(p); }).join('<br>');
  }

  function esc(str) {
    if (str == null) return '';
    /* Only escape characters not already intentionally stored as &amp; in JSON */
    return String(str)
      .replace(/&(?!amp;|lt;|gt;|quot;|#\d+;)/g, '&amp;')
      .replace(/</g,  '&lt;')
      .replace(/>/g,  '&gt;')
      .replace(/"/g,  '&quot;');
  }

  function setTextById(id, text) {
    var el = document.getElementById(id);
    if (el && text != null) el.textContent = text;
  }

  function setHtmlById(id, html) {
    var el = document.getElementById(id);
    if (el && html != null) el.innerHTML = html;
  }

})();
