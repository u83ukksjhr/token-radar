// Launch Signal: one page over window.RADAR, written beside dashboard/ by main.ts.
// No framework, no network, no router: sort, filter, search, and a detail drawer on the same page.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D || !Array.isArray(D.rows) || D.rows.length === 0) {
    var fallback = document.getElementById('board-body');
    if (fallback) fallback.innerHTML = '<tr><td colspan="8" class="empty">No radar data was written beside this page.</td></tr>';
    return;
  }

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var int = new Intl.NumberFormat('en-US');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var state = { q: '', category: 'all', chain: 'all', sort: 'value', mode: 'pre', watchOnly: false, selected: null };
  var drawer = $('#detail');

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var abs = Math.abs(n);
    if (abs >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fullMoney(n) { return n === null || n === undefined || !isFinite(n) ? 'n/a' : usd.format(n); }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function changeClass(n) { return n === null || n === undefined ? 'muted' : n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }
  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yr';
    if (days >= 365) return '1 yr+';
    if (days >= 60) return Math.round(days / 30) + ' mo';
    return Math.max(0, Math.round(days)) + ' d';
  }
  function chainText(chains) {
    if (!chains || chains.length === 0) return 'unnamed chain';
    return chains.slice(0, 3).join(' · ') + (chains.length > 3 ? ' +' + (chains.length - 3) : '');
  }
  function shortDate(s) { return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(0, 7) : (s || '—'); }
  function pad(n) { return n < 10 ? '0' + n : String(n); }

  // A tiny DOM helper: attrs, text, classes, and children, with no innerHTML for data.
  function h(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var val = props[key];
        if (val === null || val === undefined || val === false) return;
        if (key === 'class') node.className = val;
        else if (key === 'text') node.textContent = val;
        else if (key === 'attrs') Object.keys(val).forEach(function (a) { node.setAttribute(a, val[a]); });
        else if (key.slice(0, 2) === 'on' && typeof val === 'function') node.addEventListener(key.slice(2).toLowerCase(), val);
        else node.setAttribute(key, val);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        child.forEach(function (c) { if (c !== null && c !== undefined && c !== false) node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
      } else {
        node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
      }
    }
    return node;
  }

  // The page recomputes a row from the same snapshot fields the model used, so the number in
  // board.json and the number on screen can be checked against each other in the detail view.
  function baseMultiple(tvl) {
    var m = D.model;
    var clamped = Math.min(m.tvl_high_usd, Math.max(m.tvl_low_usd, tvl));
    var span = Math.log10(m.tvl_high_usd / m.tvl_low_usd);
    var at = Math.log10(clamped / m.tvl_low_usd) / span;
    return m.base_multiple_high + (m.base_multiple_low - m.base_multiple_high) * at;
  }
  function growthMultiple(change) {
    var m = D.model;
    var raw = change === null || change === undefined || !isFinite(change) ? 0 : change;
    var applied = Math.min(m.growth_cap, Math.max(m.growth_floor, raw));
    return 1 + applied / m.growth_divisor;
  }
  function ageMultiple(days) {
    var m = D.model;
    var used = days === null || days === undefined ? m.unknown_age_days : days;
    var at = Math.min(1, Math.max(0, (used - m.age_floor_days) / (m.age_cap_days - m.age_floor_days)));
    return m.age_mult_low + (m.age_mult_high - m.age_mult_low) * at;
  }
  function recompute(row) {
    var category = (D.category_factors && D.category_factors[row.category]) || 1;
    return Math.max(1, Math.round(row.tvl_usd * baseMultiple(row.tvl_usd) * growthMultiple(row.change_7d) * ageMultiple(row.age_days) * category));
  }

  function searchHit(row) {
    if (!state.q) return true;
    var hay = [row.name, row.slug, row.category || '', (row.chains || []).join(' ')].join(' ').toLowerCase();
    return hay.indexOf(state.q) >= 0;
  }
  function rowMatches(row) {
    if (state.watchOnly && !row.watchlist) return false;
    if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
    if (state.chain !== 'all' && (row.chains || []).indexOf(state.chain) < 0) return false;
    return searchHit(row);
  }
  function sortRows(rows) {
    return rows.slice().sort(function (a, b) {
      if (state.sort === 'tvl') return b.tvl_usd - a.tvl_usd || a.rank - b.rank;
      if (state.sort === 'change') {
        var ac = a.change_7d === null || a.change_7d === undefined ? -Infinity : a.change_7d;
        var bc = b.change_7d === null || b.change_7d === undefined ? -Infinity : b.change_7d;
        return bc - ac || a.rank - b.rank;
      }
      if (state.sort === 'age') {
        var aa = a.age_days === null || a.age_days === undefined ? -1 : a.age_days;
        var ba = b.age_days === null || b.age_days === undefined ? -1 : b.age_days;
        return ba - aa || a.rank - b.rank;
      }
      if (state.sort === 'name') return a.name.localeCompare(b.name) || a.rank - b.rank;
      if (state.sort === 'category') return (a.category || 'Other').localeCompare(b.category || 'Other') || b.implied_value_usd - a.implied_value_usd;
      if (state.sort === 'rank') return a.rank - b.rank;
      return b.implied_value_usd - a.implied_value_usd || a.rank - b.rank;
    });
  }
  function visibleRows() { return sortRows(D.rows.filter(rowMatches)); }

  function rowNode(row, maxValue) {
    var bar = Math.max(1.5, Math.min(100, (row.implied_value_usd / maxValue) * 100));
    var tr = h('tr', {
      class: 'board-row' + (row.watchlist ? ' is-watch' : '') + (state.selected === row.slug ? ' is-selected' : ''),
      tabindex: '0',
      attrs: { 'data-slug': row.slug, 'aria-label': 'Open ' + row.name + ' detail' }
    },
      h('td', { class: 'col-rank' }, h('span', { class: 'rank-num', text: String(row.rank).padStart(3, '0') })),
      h('td', { class: 'col-proto' },
        h('div', { class: 'proto-line' }, h('span', { class: 'proto-name', text: row.name }), row.watchlist ? h('span', { class: 'badge watch', text: 'WATCH' }) : null),
        h('div', { class: 'proto-sub', text: chainText(row.chains) })),
      h('td', { class: 'col-category' }, h('span', { class: 'chip', text: row.category || 'Other' })),
      h('td', { class: 'col-num', attrs: { title: fullMoney(row.tvl_usd) } }, h('span', { text: money(row.tvl_usd) })),
      h('td', { class: 'col-num ' + changeClass(row.change_7d) }, h('span', { text: pct(row.change_7d) })),
      h('td', { class: 'col-age' }, h('span', { text: ageLabel(row.age_days) }), h('small', { text: row.listed_at ? 'listed ' + shortDate(row.listed_at) : 'no listing date' })),
      h('td', { class: 'col-num col-value' }, h('b', { text: money(row.implied_value_usd) }), h('small', { text: row.total_multiplier.toFixed(2) + '× TVL' })),
      h('td', { class: 'col-bar' }, h('div', { class: 'bar-wrap', attrs: { title: fullMoney(row.implied_value_usd) + ' vs top row ' + fullMoney(maxValue) } },
        h('div', { class: 'bar' }, h('i', { attrs: { style: 'width:' + bar.toFixed(1) + '%' } })),
        h('span', { class: 'bar-pct', text: Math.max(1, Math.round(bar)) + '%' })))
    );
    tr.addEventListener('click', function () { openDetail(row.slug); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(row.slug); }
    });
    return tr;
  }

  function renderBoard() {
    var list = visibleRows();
    var maxValue = D.max_value_usd || (D.rows[0] && D.rows[0].implied_value_usd) || 1;
    var body = $('#board-body');
    if (list.length === 0) {
      body.replaceChildren(h('tr', null, h('td', { colspan: '8', class: 'empty', text: 'No protocol matches these filters. Clear the search or switch category and chain.' })));
    } else {
      body.replaceChildren.apply(body, list.map(function (row) { return rowNode(row, maxValue); }));
    }
    $('#result-count').textContent = state.mode === 'all' && !state.watchOnly
      ? int.format(list.length) + ' ranked · ' + int.format(D.live_total) + ' live set aside'
      : int.format(list.length) + ' of ' + int.format(D.rows.length) + ' ranked';
    $('#foot-note').textContent = state.watchOnly
      ? 'Showing the watchlist floor only — all ' + D.watchlist_size + ' protocols are on the board.'
      : 'Ranks are the model’s claim; the table may be sorted differently.';
    updateSortButtons();
  }

  function renderLive() {
    var panel = $('#live-panel');
    var show = state.mode === 'all' && !state.watchOnly;
    panel.hidden = !show;
    if (!show) return;
    var rows = D.live.filter(function (row) {
      if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (row.chains || []).indexOf(state.chain) < 0) return false;
      return searchHit(row);
    });
    $('#live-count').textContent = int.format(rows.length) + ' shown · top ' + D.live_size + ' of ' + D.live_total + ' by market cap';
    var body = $('#live-body');
    if (rows.length === 0) {
      body.replaceChildren(h('tr', null, h('td', { colspan: '6', class: 'empty', text: 'No live-token protocol matches these filters.' })));
      return;
    }
    body.replaceChildren.apply(body, rows.map(function (row) {
      return h('tr', { class: 'live-row' },
        h('td', null, h('div', { class: 'proto-line' }, h('span', { class: 'proto-name', text: row.name })), h('div', { class: 'proto-sub', text: chainText(row.chains) })),
        h('td', null, h('span', { class: 'chip', text: row.category || 'Other' })),
        h('td', { class: 'col-num', attrs: { title: fullMoney(row.tvl_usd) } }, money(row.tvl_usd)),
        h('td', { class: 'col-num ' + changeClass(row.change_7d) }, pct(row.change_7d)),
        h('td', { class: 'col-num' }, money(row.mcap_usd)),
        h('td', null, h('span', { class: 'symbol', text: row.symbol || 'recorded' }))
      );
    }));
  }

  function updateSortButtons() {
    $$('.sort-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-sort') === state.sort;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function factorCard(label, figure, multiplier, detail) {
    return h('div', { class: 'factor-card' },
      h('span', { class: 'factor-label', text: label }),
      h('b', { class: 'factor-figure', text: figure }),
      h('em', { class: 'factor-mult', text: multiplier }),
      h('small', { text: detail })
    );
  }

  function splitStep(text) {
    var costAt = text.indexOf(' Cost: ');
    if (costAt < 0) return { action: text, cost: '', time: '' };
    var action = text.slice(0, costAt);
    var rest = text.slice(costAt + 7);
    var timeAt = rest.indexOf('. Time: ');
    if (timeAt < 0) return { action: action, cost: rest.replace(/\.$/, ''), time: '' };
    return { action: action, cost: rest.slice(0, timeAt), time: rest.slice(timeAt + 8).replace(/\.$/, '') };
  }

  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < D.rows.length; i++) { if (D.rows[i].slug === slug) { row = D.rows[i]; break; } }
    if (!row) return;
    state.selected = slug;
    $$('tr.is-selected').forEach(function (tr) { tr.classList.remove('is-selected'); });
    var selected = document.querySelector('tr[data-slug="' + slug + '"]');
    if (selected) selected.classList.add('is-selected');

    var recomputed = recompute(row);
    var categoryMult = (D.category_factors && D.category_factors[row.category]) || 1;
    var head = h('div', { class: 'drawer-head' },
      h('div', null,
        h('span', { class: 'eyebrow', text: 'Rank ' + String(row.rank).padStart(3, '0') + ' / pre-token' }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'drawer-sub', text: (row.category || 'Other') + ' · ' + (row.chains.length ? row.chains.join(', ') : 'unnamed chain') })
      ),
      h('button', { type: 'button', class: 'close-btn', text: 'Close', attrs: { 'aria-label': 'Close detail' }, onclick: function () { drawer.close(); } })
    );

    var valueHero = h('section', { class: 'value-hero' },
      h('span', { class: 'stat-label', text: 'Implied value' }),
      h('strong', { class: 'hero-value', text: fullMoney(row.implied_value_usd) }),
      h('div', { class: 'hero-facts' },
        h('span', null, h('b', { text: money(row.tvl_usd) }), ' TVL'),
        h('span', null, h('b', { class: changeClass(row.change_7d), text: pct(row.change_7d) }), ' 7d'),
        h('span', null, h('b', { text: ageLabel(row.age_days) }), ' with no token')
      ),
      h('p', { class: 'hero-note', text: 'This board’s comparative estimate from the snapshot record. Not a market price and not a promise that a token will ship.' })
    );

    var arithmetic = h('section', { class: 'detail-section' },
      h('h3', { text: 'The arithmetic' }),
      h('div', { class: 'factor-grid' },
        factorCard('TVL', money(row.tvl_usd), row.base_multiple.toFixed(3) + '× base', 'log curve: 1.600× at $5M to 0.220× at $10B'),
        factorCard('7d growth', pct(row.change_7d), row.growth_multiplier.toFixed(3) + '× growth', 'applied ' + pct(row.growth_pct) + ' after the −50…+150 clamp'),
        factorCard('Age with no token', ageLabel(row.age_days), row.age_multiplier.toFixed(3) + '× age', row.listed_at ? 'listed ' + row.listed_at : 'no listed_at; 365-day default'),
        factorCard('Category', row.category || 'Other', categoryMult.toFixed(3) + '× sector', 'the category table, not a protocol-name list')
      ),
      h('div', { class: 'factor-total' },
        h('div', null, h('span', { text: 'TVL × base × growth × age × category' }), h('b', { text: '× ' + row.total_multiplier.toFixed(3) + ' TVL' })),
        h('div', null, h('span', { text: 'Board value' }), h('b', { class: 'accent', text: fullMoney(row.implied_value_usd) })),
        h('div', null, h('span', { text: 'Page recomputed' }), h('b', { class: recomputed === row.implied_value_usd ? 'match' : 'mismatch', text: fullMoney(recomputed) }))
      ),
      h('p', { class: 'detail-foot', text: recomputed === row.implied_value_usd ? 'The page recomputes the same dollar value from the model parameters in data.js.' : 'The page recomputation differs by rounding; board.json carries the ranked value.' })
    );

    var facts = h('section', { class: 'detail-section' },
      h('h3', { text: 'Snapshot record' }),
      h('dl', { class: 'facts' },
        h('div', null, h('dt', { text: 'TVL' }), h('dd', { text: fullMoney(row.tvl_usd) })),
        h('div', null, h('dt', { text: '7d TVL change' }), h('dd', { class: changeClass(row.change_7d), text: pct(row.change_7d) })),
        h('div', null, h('dt', { text: 'Listed at' }), h('dd', { text: row.listed_at || 'not recorded' })),
        h('div', null, h('dt', { text: 'Age with no token' }), h('dd', { text: row.age_days === null ? 'unknown (365-day default)' : int.format(row.age_days) + ' days' })),
        h('div', null, h('dt', { text: 'Token record' }), h('dd', { text: 'no gecko_id and no symbol' })),
        h('div', null, h('dt', { text: 'Watchlist floor' }), h('dd', { text: row.watchlist ? 'yes — the house rule kept it' : 'no — found below the floor' })),
        h('div', null, h('dt', { text: 'Chains' }), h('dd', { text: row.chains.length ? row.chains.join(', ') : 'unnamed' }))
      )
    );

    var plan = h('section', { class: 'detail-section' },
      h('h3', { text: 'Farm plan' }),
      h('p', { class: 'section-lede', text: 'Cost and time are budgeted from this protocol’s TVL, chain, category and age. Confirm the app, the eligibility rules and the contract risk before moving funds.' }),
      h('ol', { class: 'steps' }, row.farm_steps.map(function (text, i) {
        var step = splitStep(text);
        return h('li', null,
          h('span', { class: 'step-num', text: pad(i + 1) }),
          h('div', { class: 'step-body' },
            h('p', { class: 'step-action', text: step.action }),
            h('p', { class: 'step-meta' },
              step.cost ? h('span', null, h('b', { text: 'Cost' }), ' ' + step.cost) : null,
              step.time ? h('span', null, h('b', { text: 'Time' }), ' ' + step.time) : null
            )
          )
        );
      }))
    );

    var caveat = h('p', { class: 'detail-caveat', text: '“No token on record” means DefiLlama carries no gecko_id or symbol for this protocol. It is not proof that no token exists. Implied value ranks the snapshot’s figures; it does not forecast a launch.' });

    drawer.replaceChildren(head, h('div', { class: 'drawer-scroll' }, valueHero, arithmetic, facts, plan, caveat));
    if (!drawer.open) drawer.showModal();
    writeHash(slug);
  }

  function writeHash(slug) {
    try {
      if (slug) window.history.replaceState(null, '', '#p=' + encodeURIComponent(slug));
      else window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch (e) { /* a file:// page may refuse history writes; the drawer still works */ }
  }
  function readHash() {
    var match = window.location.hash.match(/[#&]p=([^&]+)/);
    if (match) state.selected = decodeURIComponent(match[1]);
  }

  function fillFilters() {
    var cats = {};
    D.rows.concat(D.live).forEach(function (row) { cats[row.category || 'Other'] = true; });
    Object.keys(cats).sort().forEach(function (cat) {
      $('#category').appendChild(h('option', { value: cat, text: cat }));
    });
    var chains = {};
    D.rows.concat(D.live).forEach(function (row) { (row.chains || []).forEach(function (c) { chains[c] = true; }); });
    Object.keys(chains).sort().forEach(function (chain) {
      $('#chain').appendChild(h('option', { value: chain, text: chain }));
    });
  }

  function fillHeader() {
    var m = D.model;
    $('#as-of').textContent = D.as_of;
    $('#source').textContent = D.source.split(',')[0];
    $('#source').title = D.source;
    $('#stat-ranked').textContent = int.format(D.board_size);
    $('#stat-pretoken').textContent = int.format(D.pre_token_size);
    $('#stat-screened').textContent = int.format(D.screened_size);
    $('#stat-watch').textContent = int.format(D.watchlist_size);
    $('#stat-top').textContent = money(D.max_value_usd);
    $('#stat-top-name').textContent = D.rows[0] ? D.rows[0].name + ' · ' + (D.rows[0].category || 'Other') : '—';
    $('#stat-live').textContent = int.format(D.live_total);
    $('#board-sub').textContent = 'Watchlist floor: all ' + D.watchlist_size + ' protocols are present; ' + D.early_size + ' more launch candidates sit below the floor.';
    $('#model-version').textContent = D.model_version;
    $('#foot-date').textContent = D.as_of;
    $('#source-note').textContent = 'Source: ' + D.source + '. Every figure is the sealed snapshot, not live market data.';
    $('#formula').textContent = 'implied = TVL × logMultiple(' + m.base_multiple_low.toFixed(2) + '–' + m.base_multiple_high.toFixed(2) + ') × (1 + clamp(7d, ' + m.growth_floor + ', +' + m.growth_cap + ')/' + m.growth_divisor + ') × ageMultiple(' + m.age_mult_low.toFixed(2) + '→' + m.age_mult_high.toFixed(2) + ') × category';
  }

  function bind() {
    $('#q').addEventListener('input', function (e) { state.q = e.target.value.trim().toLowerCase(); renderBoard(); renderLive(); });
    $('#category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); renderLive(); });
    $('#chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); renderLive(); });
    $('#sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
    $('#watch-only').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); renderLive(); });
    $$('.sort-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.sort = btn.getAttribute('data-sort');
        $('#sort').value = state.sort;
        renderBoard();
      });
    });
    $$('[data-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.mode = btn.getAttribute('data-mode');
        $$('[data-mode]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
        renderBoard();
        renderLive();
      });
    });
    drawer.addEventListener('close', function () {
      state.selected = null;
      $$('tr.is-selected').forEach(function (tr) { tr.classList.remove('is-selected'); });
      writeHash(null);
    });
    drawer.addEventListener('click', function (e) { if (e.target === drawer) drawer.close(); });
    window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && drawer.open) drawer.close(); });
  }

  fillHeader();
  fillFilters();
  bind();
  readHash();
  renderBoard();
  renderLive();
  updateSortButtons();
  if (state.selected) openDetail(state.selected);
})();
