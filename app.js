/* LANA HOMES Investments — flips, holdings and the LLC expense ledger. Single-page app (no build step). */
(function () {
  'use strict';
  var CFG = window.FLIPS_CONFIG || {};
  var C = window.FlipCalc;
  var STATUSES = ['Estimate', 'Under Contract', 'In Escrow', 'Rehab', 'Active', 'Pending', 'Sold'];
  var HSTATUSES = ['Owned', 'Rehab', 'Rented', 'Airbnb', 'Vacant', 'For Sale', 'Sold'];
  function isHolding(f) { return f && f.kind === 'holding'; }
  function verAtLeast(v, want) {
    var a = String(v || '0').split('.').map(function (n) { return parseInt(n, 10) || 0; });
    var b = String(want).split('.').map(function (n) { return parseInt(n, 10) || 0; });
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0, y = b[i] || 0; if (x !== y) return x > y;
    }
    return true;
  }
  function statusesOf(f) {
    if (isHolding(f)) {
      var held = (S.holdingStatuses && S.holdingStatuses.length) ? S.holdingStatuses : [];
      var out = [];
      HSTATUSES.forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); });
      held.forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); });
      return out;
    }
    var list = (S.statuses && S.statuses.length) ? S.statuses : STATUSES;
    // Under Contract is accepted by backend 1.4.3+; hide it until then so a status change cannot be rejected.
    if (!verAtLeast(S.version, '1.4.3')) {
      list = list.filter(function (st) { return st !== 'Under Contract' || (f && f.status === 'Under Contract'); });
    }
    return list;
  }
  var S = { token: sessionStorage.getItem('fl_token') || '', user: null, flips: null };
  var $app = document.getElementById('app');

  /* ---------- utils ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(v, dec) { var x = Number(v) || 0; var s = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: dec === 0 ? 0 : 2, maximumFractionDigits: dec === 0 ? 0 : 2 }); return (x < 0 ? '−$' : '$') + s; }
  function pct(v, d) { if (v == null || !isFinite(v)) return '—'; return (v * 100).toFixed(d == null ? 1 : d) + '%'; }
  function signed(html, v) { return v > 0 ? '<span class="pos">' + html + '</span>' : (v < 0 ? '<span class="neg">' + html + '</span>' : '<span>' + html + '</span>'); }
  function sMoney(v, dec) { return signed(money(v, dec), v); }
  function sPct(v) { return v == null ? '—' : signed(pct(v), v); }
  // Display-only: compound annualized explodes on short holds; show it only at 90+ days, and never a non-finite or >1000% figure.
  function annualizedDisplay(x) {
    if (!x || x.simpleAnnual == null || !isFinite(x.simpleAnnual)) return { title: 'Annualized (Simple)', html: '<span class="pill warn">Needs Date</span>', text: '—' };
    var simple = sPct(x.simpleAnnual), days = x.daysHeld || 0;
    var c = x.compoundAnnual, showC = days >= 90 && c != null && isFinite(c) && Math.abs(c) <= 10;
    return { title: showC ? 'Annualized (Simple / Compound)' : 'Annualized (Simple)', html: showC ? simple + ' <span class="meta">/ ' + pct(c) + '</span>' : simple, text: showC ? simple + ' / ' + pct(c) : simple };
  }
  function depositsHeld(f) { var fromUnits = C.depositsOf ? C.depositsOf(f) : 0; if (fromUnits) return fromUnits; var m = /Security deposits held: \$([\d,]+(?:\.\d+)?)/i.exec(f && f.notes || ''); return m ? Number(m[1].replace(/,/g, '')) : 0; }
  function soldYear(f) { var m = /Sold (\d{4})\b/.exec(f && f.datesNote || ''); return m ? m[1] : ''; }
  function soldCell(f) { return fmtDate(f.saleDate) || ((soldYear(f) ? soldYear(f) + ' ' : '') + '<span class="pill warn">Needs Date</span>'); }
  function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
  function normDate(d) { return C.normDate(d); }
  function fmtDate(d) { return C.fmtDate(d); }
  function purchasedText(f) { return C.fmtDate(C.purchaseDateOf(f) || (f && f.purchaseDate)) || '<span class="pill warn">Needs Date</span>'; }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function toast(msg, err) { var t = document.getElementById('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 3800); }
  function isOwner() { return S.user && S.user.role === 'owner'; }
  // Flips | Holdings mode. Only the owner (super-admin) ever gets Holdings; everyone else is always in Flips.
  function mode() { return isOwner() && localStorage.getItem('lh_mode') === 'holdings' ? 'holdings' : 'flips'; }
  function setMode(m) { if (!isOwner()) return; var was = mode(); localStorage.setItem('lh_mode', m === 'holdings' ? 'holdings' : 'flips'); if (was !== mode()) renderChrome(); }
  function inMode(f) { return mode() === 'holdings' ? isHolding(f) : !isHolding(f); }
  function firstName(s) { return String(s || '').trim().split(/\s+/)[0].toLowerCase(); }
  function devKey(email) { return 'fl_dev_' + String(email || '').toLowerCase(); }

  function api(action, body) {
    if (!CFG.API_URL) return Promise.reject(Object.assign(new Error('The Investments service is not connected yet.'), { code: 'NO_API' }));
    body = Object.assign({ action: action, token: S.token }, body || {});
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow', credentials: 'omit', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) {
          if (j.code === 'AUTH' && action !== 'deviceLogin') { signOutLocal(); route(); }
          var e = new Error(j.error || 'Something went wrong.'); e.code = j.code; throw e;
        }
        return j.data;
      });
  }
  function fail(e) { toast(e && e.message || 'Something went wrong.', true); }

  /* ---------- donut ---------- */
  function donut(value, max, center, label, tone, size) {
    size = size || 132; var sw = 10, r = (size - sw) / 2, c = 2 * Math.PI * r;
    var frac = max > 0 ? Math.max(0, Math.min(1, Math.abs(value) / max)) : 0;
    var id = 'g' + Math.random().toString(36).slice(2, 8);
    var stops = tone === 'good' ? ['#1FA855', '#0B6B34'] : tone === 'bad' ? ['#EF0207', '#9A0007'] : ['#EAD59E', '#D5BE87'];
    return '<div class="donut"><svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(label + ' ' + center) + '">' +
      '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="' + stops[0] + '"/><stop offset="1" stop-color="' + stops[1] + '"/></linearGradient></defs>' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="#EEEEF0" stroke-width="' + sw + '"/>' +
      '<circle class="arc" cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="url(#' + id + ')" stroke-width="' + sw + '" stroke-linecap="round" ' +
      'stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + c.toFixed(2) + '" data-off="' + (c * (1 - frac)).toFixed(2) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>' +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-family="Inter,Helvetica,Arial,sans-serif" font-weight="700" font-size="' + (size > 120 ? 20 : 16) + '" fill="#000007">' + esc(center) + '</text></svg>' +
      '<div class="dl">' + esc(label) + '</div></div>';
  }
  function multiDonut(parts, center, label, size) {
    size = size || 150; var sw = 10, r = (size - sw) / 2, c = 2 * Math.PI * r, total = parts.reduce(function (s, p) { return s + Math.max(0, p.v); }, 0);
    var off = 0, segs = '';
    parts.forEach(function (p) {
      if (!(p.v > 0) || !total) return;
      var len = c * p.v / total;
      segs += '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + p.color + '" stroke-width="' + sw + '" stroke-dasharray="' + Math.max(0, len - 3).toFixed(2) + ' ' + (c - Math.max(0, len - 3)).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>';
      off += len;
    });
    return '<div class="donut"><svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '"><circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="#EEEEF0" stroke-width="' + sw + '"/>' + segs +
      '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" font-family="Inter,Helvetica,Arial,sans-serif" font-weight="700" font-size="20" fill="#000007">' + esc(center) + '</text></svg><div class="dl">' + esc(label) + '</div></div>';
  }
  function animate() { requestAnimationFrame(function () { requestAnimationFrame(function () {
    document.querySelectorAll('circle.arc').forEach(function (a) { a.style.strokeDashoffset = a.getAttribute('data-off'); });
    document.querySelectorAll('.hbar .tr i[data-w]').forEach(function (i) { i.style.width = i.getAttribute('data-w'); });
    document.querySelectorAll('.vbars').forEach(function (v) { v.classList.add('on'); });
  }); }); }
  // Horizontal bars: [{label, value, display, tone}] scaled to the largest |value|.
  function hbars(items) {
    var mx = items.reduce(function (m, i) { return Math.max(m, Math.abs(i.value || 0)); }, 0) || 1;
    return '<div class="hbars">' + items.map(function (i) {
      return '<div class="hbar"><div class="hl"><span>' + esc(i.label) + '</span><span class="num"><b>' + i.display + '</b></span></div><div class="tr"><i class="' + (i.tone || '') + '" data-w="' + (Math.abs(i.value || 0) / mx * 100).toFixed(1) + '%"></i></div></div>';
    }).join('') + '</div>';
  }
  // Grouped vertical bars: groups [{label, a, b}] with series names/colors.
  function vbars(groups, sa, sb) {
    var W = 560, H = 220, P = { l: 46, r: 8, t: 12, b: 30 }, iw = W - P.l - P.r, ih = H - P.t - P.b;
    var vals = []; groups.forEach(function (g) { vals.push(g.a, g.b); });
    var mx = Math.max.apply(null, vals.concat([1])), mn = Math.min.apply(null, vals.concat([0]));
    var span = mx - mn || 1, y = function (v) { return P.t + ih * (mx - v) / span; }, y0 = y(0);
    var gw = iw / Math.max(1, groups.length), bw = Math.min(30, gw * 0.28);
    var ticks = '', k; for (k = 0; k <= 4; k++) { var tv = mn + span * k / 4, ty = y(tv); ticks += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + ty.toFixed(1) + '" y2="' + ty.toFixed(1) + '" stroke="#EEEEF0" stroke-dasharray="3 4"/><text x="' + (P.l - 8) + '" y="' + (ty + 3.5).toFixed(1) + '" text-anchor="end">' + (Math.abs(tv) >= 1000 ? (tv < 0 ? '−' : '') + '$' + Math.round(Math.abs(tv) / 1000) + 'K' : '$' + Math.round(tv)) + '</text>'; }
    var bars = groups.map(function (g, i) {
      var cx = P.l + gw * i + gw / 2, out = '';
      [[g.a, sa, -1], [g.b, sb, 1]].forEach(function (s) {
        var v = s[0], top = Math.min(y(v), y0), h = Math.max(2, Math.abs(y(v) - y0)), x = cx + (s[2] < 0 ? -bw - 3 : 3);
        var fill = s[1].neg && v < 0 ? 'url(#vbR)' : 'url(#' + s[1].id + ')';
        out += '<rect class="bar-r" x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="5" fill="' + fill + '"><title>' + esc(g.label + ' · ' + s[1].name + ': ' + money(v, 0)) + '</title></rect>';
      });
      return out + '<text x="' + cx.toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle">' + esc(g.label.length > 16 ? g.label.slice(0, 15) + '…' : g.label) + '</text>';
    }).join('');
    return '<div class="vbars"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(sa.name + ' and ' + sb.name) + '"><defs>' +
      '<linearGradient id="vbG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EAD59E"/><stop offset="1" stop-color="#D5BE87"/></linearGradient>' +
      '<linearGradient id="vbI" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3A3A3F"/><stop offset="1" stop-color="#000007"/></linearGradient>' +
      '<linearGradient id="vbE" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1FA855"/><stop offset="1" stop-color="#0B6B34"/></linearGradient>' +
      '<linearGradient id="vbR" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EF0207"/><stop offset="1" stop-color="#9A0007"/></linearGradient></defs>' +
      ticks + '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y0.toFixed(1) + '" y2="' + y0.toFixed(1) + '" stroke="#D5D5DA"/>' + bars + '</svg>' +
      '<div class="keys"><span><i style="background:' + sa.key + '"></i>' + esc(sa.name) + '</span><span><i style="background:' + sb.key + '"></i>' + esc(sb.name) + '</span></div></div>';
  }
  var PALETTE = ['#D5BE87', '#000007', '#0B6B34', '#6B6B70', '#EAD59E', '#9A0007', '#3A3A3F', '#1FA855'];

  /* ---------- auth ---------- */
  function signOutLocal() { S.token = ''; S.user = null; S.flips = null; sessionStorage.removeItem('fl_token'); renderChrome(); }
  function applyMe(d) {
    S.user = d.user; S.version = d.version;
    if (d.statuses && d.statuses.length) S.statuses = d.statuses;
    if (d.holdingStatuses && d.holdingStatuses.length) S.holdingStatuses = d.holdingStatuses;
  }
  function boot() {
    if (S.token) return api('me').then(function (d) { applyMe(d); }).catch(function () { signOutLocal(); });
    var last = localStorage.getItem('fl_last_email'), dt = last && localStorage.getItem(devKey(last));
    if (last && dt) {
      return api('deviceLogin', { email: last, deviceToken: dt }).then(function (d) { S.token = d.token; applyMe(d); sessionStorage.setItem('fl_token', d.token); })
        .catch(function (e) { if (e.code === 'AUTH') localStorage.removeItem(devKey(last)); });
    }
    return Promise.resolve();
  }
  function renderLogin() {
    var qs = new URLSearchParams(location.search), pre = qs.get('email') || localStorage.getItem('fl_last_email') || '';
    document.body.classList.add('auth');
    var mark = '<span class="mk" aria-hidden="true">LH</span>';
    $app.innerHTML = '<div class="auth-split">' +
      '<section class="auth-brand" aria-hidden="true"><div class="ab-grid"></div><div class="ab-glow"></div>' +
        '<svg class="ab-rings" viewBox="0 0 400 400"><defs><linearGradient id="abg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EAD59E"/><stop offset="1" stop-color="#D5BE87"/></linearGradient></defs>' +
        '<circle cx="200" cy="200" r="170" fill="none" stroke="rgba(234,213,158,.10)" stroke-width="1"/><circle cx="200" cy="200" r="130" fill="none" stroke="rgba(234,213,158,.14)" stroke-width="1"/>' +
        '<circle class="ab-arc a1" cx="200" cy="200" r="170" fill="none" stroke="url(#abg)" stroke-width="3" stroke-linecap="round" stroke-dasharray="300 769"/>' +
        '<circle class="ab-arc a2" cx="200" cy="200" r="130" fill="none" stroke="url(#abg)" stroke-width="3" stroke-linecap="round" stroke-dasharray="150 667"/>' +
        '<circle cx="200" cy="200" r="90" fill="none" stroke="rgba(234,213,158,.18)" stroke-width="1" stroke-dasharray="2 6"/></svg>' +
        '<div class="ab-top"><div class="brand light">' + mark + '<span class="tx"><span class="wm">LANA HOMES</span><span class="sub">INVESTMENTS</span></span></div></div>' +
        '<div class="ab-copy"><div class="ab-kicker">Private Investor Portal</div><h2>Every flip and holding,<br><span class="goldtxt">down to the dollar.</span></h2>' +
        '<p>Live returns, cash in, rehab spend and investor payouts, in one secure place.</p>' +
        '<div class="ab-stats"><div><b>Flips</b><span>Purchase To Payout</span></div><div><b>Holdings</b><span>Cash Flow &amp; NOI</span></div><div><b>Secure</b><span>Email Code Sign-In</span></div></div></div>' +
        '<div class="ab-foot">© LANA HOMES LLC</div></section>' +
      '<section class="auth-main"><div class="auth-mobile-brand">' + mark + '<span class="tx"><span class="wm">LANA HOMES</span><span class="sub">INVESTMENTS</span></span></div>' +
        '<div class="auth-card"><div class="steps"><span class="on" id="s1">1 · Email</span><i></i><span id="s2">2 · Code</span></div>' +
        (CFG.API_URL ? '' : '<p class="note bad">The Investments service is not connected yet.</p>') +
        '<form id="f1"><h1>Welcome back</h1><p class="lead">Enter your email and we’ll send you a one-time sign-in code.</p>' +
          '<div class="field ic"><label for="em">Email</label><div class="inwrap"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg><input id="em" type="email" autocomplete="email" placeholder="you@example.com" required value="' + esc(pre) + '"></div></div>' +
          '<button class="btn gold block" type="submit">Email Me A Code <span aria-hidden="true">→</span></button>' +
          '<p class="fine">Trusted devices sign in without a code for 30 days.</p></form>' +
        '<form id="f2" hidden><h1>Check your email</h1><p class="lead" id="sentto"></p>' +
          '<div class="field"><label for="cd">6-Digit Code</label><input id="cd" class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required></div>' +
          '<label class="check sw"><input type="checkbox" id="trust" checked><span class="swi" aria-hidden="true"></span> Trust This Device For 30 Days</label>' +
          '<button class="btn gold block" type="submit" style="margin-top:16px">Sign In <span aria-hidden="true">→</span></button>' +
          '<button class="btn ghost block" type="button" id="back">Use A Different Email</button></form>' +
        '</div><div class="auth-mfoot">© LANA HOMES LLC</div></section></div>';
    var f1 = document.getElementById('f1'), f2 = document.getElementById('f2'), em = document.getElementById('em');
    f1.onsubmit = function (ev) {
      ev.preventDefault(); var email = em.value.trim().toLowerCase(); var b = f1.querySelector('button'); b.disabled = true;
      var dt = localStorage.getItem(devKey(email));
      var p = dt ? api('deviceLogin', { email: email, deviceToken: dt }).then(function (d) { return finishLogin(email, d); }).catch(function () { localStorage.removeItem(devKey(email)); return null; }) : Promise.resolve(null);
      p.then(function (done) {
        if (done) return;
        return api('requestCode', { email: email }).then(function (d) {
          f1.hidden = true; f2.hidden = false; f2.dataset.email = email;
          document.getElementById('s1').className = 'done'; document.getElementById('s2').className = 'on';
          document.getElementById('sentto').textContent = d.message + ' (' + email + ')'; document.getElementById('cd').focus();
        });
      }).catch(fail).then(function () { b.disabled = false; });
    };
    document.getElementById('back').onclick = function () { f2.hidden = true; f1.hidden = false; document.getElementById('s1').className = 'on'; document.getElementById('s2').className = ''; em.focus(); };
    var cdi = document.getElementById('cd'); cdi.oninput = function () { cdi.value = cdi.value.replace(/\D/g, '').slice(0, 6); };
    f2.onsubmit = function (ev) {
      ev.preventDefault(); var b = f2.querySelector('button[type=submit]'); b.disabled = true;
      api('verifyCode', { email: f2.dataset.email, code: document.getElementById('cd').value, trust: document.getElementById('trust').checked })
        .then(function (d) { finishLogin(f2.dataset.email, d); }).catch(fail).then(function () { b.disabled = false; });
    };
  }
  function finishLogin(email, d) {
    S.token = d.token; applyMe(d); sessionStorage.setItem('fl_token', d.token);
    localStorage.setItem('fl_last_email', email);
    if (d.deviceToken) localStorage.setItem(devKey(email), d.deviceToken);
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    renderChrome(); location.hash = '#/'; route(); return true;
  }
  // Sign out right away on this device: drop the session and the 30-day trusted-device token
  // first, show the sign-in page, then tell the server in the background (keepalive survives navigation).
  function logout() {
    var tok = S.token, email = (S.user && S.user.email) || localStorage.getItem('fl_last_email') || '', dt = email && localStorage.getItem(devKey(email));
    if (email) localStorage.removeItem(devKey(email));
    try { sessionStorage.removeItem('fl_token'); } catch (e) {}
    signOutLocal(); location.hash = '#/'; route();
    if (CFG.API_URL && tok) {
      try { fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'logout', token: tok, deviceToken: dt || '', forget: true }), redirect: 'follow', credentials: 'omit', cache: 'no-store', keepalive: true }).catch(function () {}); } catch (e) {}
    }
  }

  /* ---------- chrome / routing ---------- */
  function renderChrome() {
    var tabs = document.getElementById('tabs'), who = document.getElementById('who');
    var mb = document.getElementById('modebar');
    document.body.classList.toggle('auth', !S.user);
    if (!S.user) { tabs.hidden = true; who.innerHTML = ''; mb.hidden = true; mb.innerHTML = ''; return; }
    var hm = mode() === 'holdings', items;
    if (hm) items = [['#/', 'Dashboard'], ['#/holdings', 'Holdings'], ['#/resources', 'Resources']];
    else {
      items = [['#/', 'Dashboard'], ['#/flips', 'Flips'], ['#/calculator', 'Calculator'], ['#/estimates', isOwner() ? 'All Estimates' : 'My Estimates'], ['#/archive', 'Archive'], ['#/resources', 'Resources']];
    }
    if (isOwner()) {
      mb.innerHTML = '<div class="toggle' + (hm ? ' h' : '') + '" role="tablist" aria-label="Flips or Holdings"><span class="knob"></span><button role="tab" data-m="flips" aria-selected="' + !hm + '" class="' + (hm ? '' : 'on') + '">Flips</button><button role="tab" data-m="holdings" aria-selected="' + hm + '" class="' + (hm ? 'on' : '') + '">Holdings</button></div>';
      mb.hidden = false;
      mb.querySelectorAll('button[data-m]').forEach(function (b) { b.onclick = function () { if (b.dataset.m === mode()) return; setMode(b.dataset.m); if (location.hash === '#/' || location.hash === '' || location.hash === '#') route(); else location.hash = '#/'; }; });
    } else { mb.hidden = true; mb.innerHTML = ''; }
    tabs.innerHTML = '<div class="nh">' + (hm ? 'Holdings' : 'Flips') + '</div>' + items.map(function (x) { return '<a href="' + x[0] + '" data-h="' + x[0] + '">' + (ICONS[x[1].split(' ').pop()] || '') + '<span>' + x[1] + '</span></a>'; }).join('');
    tabs.hidden = false;
    var nm = S.user.name || S.user.email, ini = nm.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join('');
    who.innerHTML = '<button class="avatar" id="av" aria-haspopup="menu" aria-expanded="false" aria-label="Account">' + esc(ini) + '</button>' +
      '<div class="menu" id="acct" role="menu" hidden><div class="mh"><b>' + esc(nm) + '</b><span>' + esc(S.user.email) + '</span><div><span class="pill' + (isOwner() ? ' admin' : '') + '">' + (isOwner() ? 'Owner' : 'Member') + '</span></div></div>' + (isOwner() ? '<button type="button" role="menuitem" id="mex">' + ICONS.Expenses + 'Expenses</button><button type="button" role="menuitem" id="adm">' + ICONS.Admin + 'Admin</button>' : '') + '<button type="button" role="menuitem" id="lo">Sign Out</button></div>';
    var av = document.getElementById('av'), mn = document.getElementById('acct');
    av.onclick = function (e) { e.stopPropagation(); mn.hidden = !mn.hidden; av.setAttribute('aria-expanded', String(!mn.hidden)); };
    if (!renderChrome.bound) {
      renderChrome.bound = true;
      var closeMenu = function (focus) { var m = document.getElementById('acct'), a = document.getElementById('av'); if (m && !m.hidden) { m.hidden = true; a.setAttribute('aria-expanded', 'false'); if (focus) a.focus(); } };
      document.addEventListener('click', function (e) { var m = document.getElementById('acct'); if (m && !m.contains(e.target)) closeMenu(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(true); });
      window.addEventListener('hashchange', function () { closeMenu(); });
    }
    requestAnimationFrame(function () { var t = document.querySelector('.top'); if (t) document.documentElement.style.setProperty('--toph', t.offsetHeight + 'px'); });
    var mex = document.getElementById('mex'); if (mex) mex.onclick = function () { mn.hidden = true; av.setAttribute('aria-expanded', 'false'); location.hash = '#/expenses'; };
    var adm = document.getElementById('adm'); if (adm) adm.onclick = function () { mn.hidden = true; av.setAttribute('aria-expanded', 'false'); setMode('flips'); location.hash = '#/admin'; };
    document.getElementById('lo').onclick = function (e) { e.preventDefault(); e.stopPropagation(); mn.hidden = true; logout(); };
  }
  function markTab(h) { document.querySelectorAll('#tabs a').forEach(function (a) { var on = a.dataset.h === h || (h.indexOf('#/flip/') === 0 && a.dataset.h === '#/flips') || (h.indexOf('#/estimate/') === 0 && a.dataset.h === '#/estimates'); a.classList.toggle('on', on); }); }
  function route() {
    TIPS = null;
    if (!S.user) { renderChrome(); return renderLogin(); }
    var h = location.hash || '#/';
    var m, base = h.split('?')[0];
    if (!isOwner() && (base === '#/holdings' || base === '#/expenses')) { location.hash = '#/'; return; }
    if (base === '#/holdings') setMode('holdings');
    else if (/^#\/(flips|archive|calculator|estimates|estimate\/|admin)/.test(base)) setMode('flips');
    markTab(base);
    if (h === '#/' || h === '#') return viewDashboard();
    if (h === '#/flips') return viewFlips(false);
    if (h === '#/archive') return viewFlips(true);
    if ((m = h.match(/^#\/flip\/([\w-]+)/))) return viewFlip(m[1]);
    if (h.indexOf('#/calculator') === 0) return viewCalculator(null);
    if (h === '#/estimates') return viewEstimates();
    if ((m = h.match(/^#\/estimate\/([\w-]+)/))) return viewEstimate(m[1]);
    if (h === '#/resources') return viewResources();
    if (h === '#/holdings') return viewHoldings();
    if (h === '#/expenses') return isOwner() ? viewExpenses() : (location.hash = '#/');
    if (h === '#/admin') return isOwner() ? viewAdmin() : (location.hash = '#/');
    location.hash = '#/';
  }
  window.addEventListener('hashchange', route);

  // Every number comes from the expense entries. Backend 1.4.0+ attaches each property's ledger; with an older backend
  // the owner (who can read expenses) builds the same ledger here from listExpenses.
  var EXQ = null;
  function expensesQ() { if (!EXQ) EXQ = api('listExpenses').catch(function (e) { EXQ = null; throw e; }); return EXQ; }
  function expensesChanged() { EXQ = null; S.flips = null; for (var k in PXC) delete PXC[k]; }
  function withLedgers(list) {
    // Owner Numbers always come from the current expense list, not a possibly stale getFlip ledger
    // (a warm Apps Script instance can keep an older in-memory ledger after another instance saved).
    var go = isOwner() ? expensesQ().then(function (r) {
      var L = C.ledgers(r.items);
      list.forEach(function (f) { f.ledger = L[f.id] || f.ledger || C.ledger([]); f._liveApplied = false; });
    }).catch(function () {}) : Promise.resolve();
    return go.then(function () { return list.map(function (f) { if (!f.ledger || f._liveApplied) return f; var g = C.live(f); g._liveApplied = true; return g; }); });
  }
  function loadFlips(force) { if (S.flips && !force) return Promise.resolve(S.flips); return api('listFlips').then(withLedgers).then(function (f) { S.flips = f; return f; }); }
  function getFlipLive(id) { return api('getFlip', { id: id }).then(function (f) { return withLedgers([f]).then(function (l) { return l[0]; }); }); }
  function serverVersion() { if (S.version) return Promise.resolve(S.version); return api('ping').then(function (d) { S.version = d.version; return d.version; }).catch(function () { return ''; }); }
  function verAtLeast(v, min) { var a = String(v || '0').split('.').map(Number), b = min.split('.').map(Number); for (var i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; } return true; }
  function loading() { $app.innerHTML = '<div class="loading">Loading…</div>'; }

  /* ---------- modal ---------- */
  function modal(html, onReady) { var m = document.getElementById('modal'); m.innerHTML = '<div class="box">' + html + '</div>'; m.hidden = false; m.onclick = function (e) { if (e.target === m) closeModal(); }; if (onReady) onReady(m); }
  function closeModal() { var m = document.getElementById('modal'); m.hidden = true; m.innerHTML = ''; }
  function confirmBox(title, body, okLabel, onOk, altLabel, onAlt) {
    modal('<h2>' + esc(title) + '</h2>' + body + '<div class="row" style="margin-top:16px"><button type="button" class="btn gold" id="m-ok">' + esc(okLabel) + '</button>' + (altLabel ? '<button type="button" class="btn" id="m-alt">' + esc(altLabel) + '</button>' : '') + '<button type="button" class="btn" id="m-cx">Cancel</button></div>', function (m) {
      m.querySelector('#m-ok').onclick = function () { closeModal(); onOk(); };
      var alt = m.querySelector('#m-alt'); if (alt) alt.onclick = function () { closeModal(); onAlt(); };
      m.querySelector('#m-cx').onclick = closeModal;
    });
  }

  /* ---------- dashboard ---------- */
  function myStake(f, x) {
    if (isOwner()) return null;
    var me = firstName(S.user.name);
    return x.investors.filter(function (i) { return firstName(i.name) === me; })[0] || null;
  }
  function viewDashboard() {
    if (mode() === 'holdings') return viewHoldingsDashboard();
    loading();
    loadFlips(true).then(function (all) {
      var today = todayISO();
      var flips = all.filter(function (f) { return !isHolding(f); });
      var rows = flips.map(function (f) { return { f: f, x: C.flip(f, today) }; });
      var sold = rows.filter(function (r) { return r.f.status === 'Sold'; }), open = rows.filter(function (r) { return r.f.status !== 'Sold'; });
      var sum = function (a, fn) { return a.reduce(function (s, r) { return s + fn(r); }, 0); };
      var capOpen = sum(open, function (r) { return Number(r.f.cashInvested) || 0; });
      var ifSoldProfit = function (r) { return r.x.ifSold ? r.x.ifSold.profit : r.x.profit; };
      var realized = sum(sold, function (r) { return r.x.profit; }), projected = sum(open, ifSoldProfit);
      var capSold = sum(sold, function (r) { return Number(r.f.cashInvested) || 0; });
      var roiSold = capSold ? realized / capSold : null, roiOpen = capOpen ? projected / capOpen : null;
      var stakes = rows.map(function (r) { return myStake(r.f, r.x); }).filter(Boolean);
      var ann = sold.filter(function (r) { return r.x.simpleAnnual != null; });
      var html = '<div class="spread"><div><h1>' + (isOwner() ? 'Flips Dashboard' : 'Your Flips') + '</h1><p class="lead">' + flips.length + ' flip' + (flips.length === 1 ? '' : 's') + ' · ' + open.length + ' open · ' + sold.length + ' sold</p></div>' +
        '<div class="row" style="margin-bottom:18px"><a class="btn gold" href="#/calculator">New Estimate</a></div></div>';
      html += '<div class="grid g4">' +
        kpi('Capital In Open Flips', money(capOpen, 0), 'Cash invested, excluding loans') +
        kpi('If Sold Profit (Open)', sMoney(projected, 0), 'Projection only, at each open flip’s projected sale price · ' + pct(roiOpen, 0) + ' on cash in open flips', projected < 0 ? 'bad' : 'good', { v: roiOpen, max: 1, tone: roiOpen < 0 ? 'bad' : 'good', label: pct(roiOpen, 0) }) +
        kpi('Realized Profit (Sold)', sMoney(realized, 0), sold.length + ' sold flip' + (sold.length === 1 ? '' : 's'), realized < 0 ? 'bad' : 'good') +
        kpi('Return On Cash (Sold)', sPct(roiSold), 'Profit ÷ cash invested', null, { v: roiSold, max: 1, tone: roiSold < 0 ? 'bad' : 'good', label: pct(roiSold, 0) }) + '</div>';
      if (stakes.length) {
        var yc = stakes.reduce(function (s, i) { return s + i.capital; }, 0), yp = stakes.reduce(function (s, i) { return s + i.profitShare; }, 0);
        html += '<div class="label">Your Share</div><div class="grid g3">' + kpi('Your Capital In', money(yc, 0), 'Across ' + stakes.length + ' flip' + (stakes.length === 1 ? '' : 's')) +
          kpi('Your Profit Share', sMoney(yp, 0), 'Sold flips only. Open flips split profit only after an actual sale.', yp < 0 ? 'bad' : 'good') + kpi('Your Total Payout', money(yc + yp, 0), 'Your cash in, plus your profit share on sold flips') + '</div>';
      }
      html += '<div class="grid g21" style="margin-top:16px"><div class="card rule"><h2>Cash In Vs Profit</h2><p class="meta">By flip · sold, and open flips if sold</p>' +
        vbars(rows.map(function (r) { return { label: r.f.address, a: Number(r.f.cashInvested) || 0, b: ifSoldProfit(r) }; }), { id: 'vbI', name: 'Cash In', key: '#000007' }, { id: 'vbE', name: 'Profit', key: '#1FA855', neg: true }) + '</div>' +
        '<div class="card rule"><h2>Annualized Return · Sold</h2><p class="meta">Simple annualized, purchase to close</p>' +
        (ann.length ? hbars(ann.map(function (r) { return { label: r.f.address + ' · ' + r.x.daysHeld + ' days', value: r.x.simpleAnnual, display: sPct(r.x.simpleAnnual), tone: r.x.simpleAnnual < 0 ? 'bad' : 'good' }; })) : '<p class="empty">No sold flips with both dates yet.</p>') +
        '<div class="statgrid"><div>Total Cash In' + lock('Sum of cash invested across flips — locked') + '<b>' + money(capOpen + capSold, 0) + '</b></div><div>Open<b>' + open.length + '</b></div><div>Sold<b>' + sold.length + '</b></div></div></div></div>';
      html += '<div class="label">Open Flips</div>' + flipCards(open) + '<div class="label">Recently Sold</div>' + flipCards(sold.slice(0, 4));
      $app.innerHTML = html; bindCards(); animate();
    }).catch(fail);
  }
  function viewHoldingsDashboard() {
    loading();
    loadFlips(true).then(function (all) {
      var list = all.filter(function (f) { return isHolding(f) && f.status !== 'Sold'; });
      var hx = list.map(function (f) { return { f: f, x: C.holding(f) }; });
      var hs = function (k) { return hx.reduce(function (t, r) { return t + (r.x[k] || 0); }, 0); };
      var known = hx.filter(function (r) { return r.x.hasIncome; }), cashKnown = known.reduce(function (t, r) { return t + (r.x.cashInvested || 0); }, 0);
      var noi = known.reduce(function (t, r) { return t + r.x.noi; }, 0), yearCf = known.reduce(function (t, r) { return t + r.x.annualCashFlow; }, 0), coc = cashKnown ? yearCf / cashKnown : null;
      var cash = hs('cashInvested'), eq = hs('equity'), eqGain = cash ? (eq - cash) / cash : null;
      var deps = list.reduce(function (t, f) { return t + depositsHeld(f); }, 0);
      var html = '<div class="spread"><div><h1>Holdings Dashboard</h1><p class="lead">' + list.length + ' propert' + (list.length === 1 ? 'y' : 'ies') + ' held · rent, cash flow and equity</p></div>' +
        '<div class="row" style="margin-bottom:18px"><a class="btn" href="#/holdings">All Holdings</a></div></div>';
      html += '<div class="grid g4">' +
        kpi('Monthly Cash Flow', known.length ? sMoney(hs('monthlyCashFlow'), 0) : '<span class="pill warn">Needs Data</span>', money(hs('rent'), 0) + ' rent − ' + money(hs('expenses'), 0) + ' expenses' + (hs('monthlyPayment') ? ' − ' + money(hs('monthlyPayment'), 0) + ' payment' : ''), 'good') +
        kpi('Annual NOI', known.length ? sMoney(noi, 0) : '—', '', 'good') +
        kpi('Cash-On-Cash', sPct(coc), '', null, { v: coc, max: 1, tone: coc < 0 ? 'bad' : 'good', label: pct(coc, 0) }) +
        kpi('Equity', sMoney(eq, 0), pct(eqGain, 0) + ' gain on cash in', eq < 0 ? 'bad' : 'good', { v: eqGain, max: 1, tone: eqGain < 0 ? 'bad' : 'good', label: pct(eqGain, 0) }) + '</div>';
      html += '<div class="grid g21" style="margin-top:16px"><div class="card rule"><h2>Rent Vs Expenses</h2><p class="meta">Monthly, by property</p>' +
        vbars(hx.map(function (r) { return { label: r.f.address, a: r.x.rent || 0, b: r.x.expenses || 0 }; }), { id: 'vbE', name: 'Rent', key: '#1FA855' }, { id: 'vbG', name: 'Expenses', key: '#D5BE87' }) + '</div>' +
        '<div class="card rule"><h2>Snapshot</h2><p class="meta">Across all holdings</p><div class="lines">' +
        '<div class="ln"><span>Holdings Value</span><span class="num">' + money(hs('value'), 0) + '</span></div>' +
        '<div class="ln"><span>Cash In</span><span class="num">' + money(cash, 0) + '</span></div>' +
        '<div class="ln"><span>Loan Balances</span><span class="num">' + money(hs('loanBalance'), 0) + '</span></div>' +
        '<div class="ln"><span>Monthly Rent</span><span class="num">' + money(hs('rent'), 0) + '</span></div>' +
        '<div class="ln"><span>Security Deposits</span><span class="num">' + money(deps, 0) + '</span></div>' +
        '<div class="ln tot"><span>Cash Flow / Year</span><span class="num">' + sMoney(hs('annualCashFlow'), 0) + '</span></div></div></div></div>';
      html += '<div class="label">Holdings</div>' + holdingCards(list);
      $app.innerHTML = html; bindCards(); animate();
    }).catch(fail);
  }
  // (i) details: explanations live behind a small icon (hover on desktop, tap on iPhone) so the page reads as label + number.
  // On a flip or holding page each (i) has a key (e.g. "ln:Rehab Spent"). The owner can add, edit, hide or reset any of them;
  // edits are stored on the property (backend 1.4.0+) and everyone who can see the property reads them.
  var TIPS = null;   // { f: property, edit: bool } while a property page is showing
  function plain(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(); }
  // Computed totals (Net, Total Cost, Cash To Purchase, ROI, etc.) are never typed; a lock mark shows they are derived.
  function lock(reason) {
    return ' <span class="lock" title="' + esc(reason || 'Calculated total — locked') + '" aria-label="Locked calculated total"><svg viewBox="0 0 12 13" width="11" height="12" aria-hidden="true"><rect x="2" y="6" width="8" height="6" rx="1.1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4 6V4.2a2 2 0 0 1 4 0V6" fill="none" stroke="currentColor" stroke-width="1.2"/></svg></span>';
  }
  function closeInfo(kind, label) {
    return ' <button type="button" class="info" aria-label="' + esc(label) + ' line items" data-close="' + esc(kind) + '" data-tip="Line items that add up to this total. Click to view' + (isOwner() ? ' or edit' : '') + '.">i</button>' + lock('Total of the line items behind (i) — locked');
  }
  function info(tip, key) {
    var t = tip || '', m = TIPS && TIPS.f && TIPS.f.tips || {};
    if (TIPS && key && Object.prototype.hasOwnProperty.call(m, key)) t = m[key];
    var canEd = !!(TIPS && key && isOwner());
    if (!t && !(canEd && TIPS.edit)) return '';
    return ' <button type="button" class="info' + (t ? '' : ' add') + '" aria-label="' + (t ? 'Details' : 'Add a note') + '" data-tip="' + esc(t) + '"' + (canEd ? ' data-key="' + esc(key) + '" data-def="' + esc(tip || '') + '"' : '') + '>' + (t ? 'i' : '+') + '</button>';
  }
  // Closed-by-default drop-down for a total row plus its breakdown (units, expense detail, payout lines).
  function breakDown(summaryHtml, innerHtml) {
    if (!innerHtml) return summaryHtml;
    return '<details class="breakdn"><summary>' + summaryHtml + '</summary><div class="breakdn-body">' + innerHtml + '</div></details>';
  }
  function tipEditor(key, def) {
    var f = TIPS && TIPS.f; if (!f || !isOwner()) return;
    var m = f.tips || {}, has = Object.prototype.hasOwnProperty.call(m, key), cur = has ? m[key] : def;
    modal('<h2>(i) Note</h2><p class="sub2">' + esc(key.replace(/^[a-z]+:/, '')) + ' · ' + esc(f.address) + '</p><div class="field"><textarea id="tipt" rows="4" placeholder="Leave empty to hide the (i)">' + esc(cur) + '</textarea></div>' +
      '<div class="row"><button type="button" class="btn gold" id="tip-ok">Save</button>' + (def && has ? '<button type="button" class="btn" id="tdef">Reset To Default</button>' : '') + '<button type="button" class="btn" id="tip-cx">Cancel</button></div>', function (m) {
      var done = function (r) { f.tips = r.tips || {}; closeModal(); toast('Saved.'); S.flips = null; viewFlip(f.id); };
      m.querySelector('#tip-cx').onclick = closeModal;
      m.querySelector('#tip-ok').onclick = function () { api('setTip', { flipId: f.id, key: key, text: m.querySelector('#tipt').value.trim() }).then(done).catch(function (e) { fail(e.code === 'BAD_REQUEST' && /Unknown action/i.test(e.message) ? new Error('Editing (i) notes turns on with the backend update (1.4.0).') : e); }); };
      var d = document.getElementById('tdef'); if (d) d.onclick = function () { api('setTip', { flipId: f.id, key: key, reset: true }).then(done).catch(fail); };
    });
  }
  // One Edit button for the owner (and flip admins who can change numbers). While it reads “Done Editing”,
  // (i) notes are editable and — on a flip or holding — the numbers form (with Remove Property) is open on the page.
  try { sessionStorage.removeItem('fl_tipedit'); } catch (e) {}
  var pageEdit = false;   // in-memory only: a reload leaves Edit off
  function tipToggle(opts) {
    opts = opts || {};
    var canNotes = isOwner(), canNums = !!opts.can;
    if (!canNotes && !canNums) return '';
    var on = !!(TIPS && TIPS.edit);
    var title = canNotes && canNums ? 'Edit numbers and (i) notes' : canNotes ? 'Add or edit the (i) notes on this page' : 'Edit numbers';
    return '<button type="button" class="btn" id="tipm" title="' + title + '">' + (on ? 'Done Editing' : 'Edit') + '</button>';
  }
  function bindTipToggle(f, opts) {
    opts = opts || {};
    var b = document.getElementById('tipm');
    if (b) b.onclick = function () { pageEdit = !(TIPS && TIPS.edit); viewFlip(f.id); };
    var panel = document.getElementById('edpanel');
    if (panel && TIPS && TIPS.edit && opts.can) editFlip(f, null, { host: panel });
  }
  function exitEditMode(f) {
    pageEdit = false;
    if (f && f.id) viewFlip(f.id);
  }
  function kpi(k, v, sub, tone, ring) {
    var body = '<div class="k">' + k + lock('Calculated total — locked') + info(sub, 'kpi:' + plain(k)) + '</div><div class="v">' + v + '</div>';
    if (!ring) return '<div class="card kpi' + (tone ? ' ' + tone : '') + '">' + body + '</div>';
    return '<div class="card kpi ringk' + (tone ? ' ' + tone : '') + '"><div class="mring">' + mring(ring.v, ring.max, ring.tone, ring.label) + '</div><div class="kb">' + body + '</div></div>';
  }
  function mring(value, max, tone, label) {
    var size = 54, sw = 6, r = (size - sw) / 2, c = 2 * Math.PI * r, frac = value == null || !(max > 0) ? 0 : Math.max(0, Math.min(1, Math.abs(value) / max));
    var id = 'm' + Math.random().toString(36).slice(2, 8), st = tone === 'good' ? ['#1FA855', '#0B6B34'] : tone === 'bad' ? ['#EF0207', '#9A0007'] : ['#EAD59E', '#D5BE87'];
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + st[0] + '"/><stop offset="1" stop-color="' + st[1] + '"/></linearGradient></defs>' +
      '<circle cx="27" cy="27" r="' + r + '" fill="none" stroke="#EEEEF0" stroke-width="' + sw + '"/><circle class="arc" cx="27" cy="27" r="' + r + '" fill="none" stroke="url(#' + id + ')" stroke-width="' + sw + '" stroke-linecap="round" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + c.toFixed(2) + '" data-off="' + (c * (1 - frac)).toFixed(2) + '" transform="rotate(-90 27 27)"/>' +
      '<text x="27" y="30.5" text-anchor="middle" font-family="Inter,sans-serif" font-size="10.5" font-weight="800" fill="#000007">' + esc(label || '') + '</text></svg>';
  }
  var ICO = function (d) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>'; };
  var ICONS = {
    Dashboard: ICO('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>'),
    Flips: ICO('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
    Holdings: ICO('<path d="M3 21h18"/><path d="M5 21V8l7-5 7 5v13"/><path d="M9 21v-5h6v5"/><path d="M9 10h.01M15 10h.01"/>'),
    Calculator: ICO('<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8"/>'),
    Estimates: ICO('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
    Archive: ICO('<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v12h14V8M10 12h4"/>'),
    Resources: ICO('<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-5-5.5"/>'),
    Expenses: ICO('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>'),
    Admin: ICO('<path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/>')
  };
  function flipCards(rows) {
    if (!rows.length) return '<p class="empty">Nothing here yet.</p>';
    return '<div class="grid g2">' + rows.map(function (r) {
      var f = r.f, x = r.x, open = f.status !== 'Sold', px = open && x.ifSold ? x.ifSold : x, roi = px.roiCash;
      return '<div class="card flipcard rule" data-id="' + esc(f.id) + '" tabindex="0"><div class="spread"><div><div class="addr">' + esc(f.address) + '</div><div class="meta">' + esc(f.city) + '</div></div>' +
        '<div class="row"><span class="pill s-' + esc(f.status.replace(/\s/g, '')) + '">' + esc(f.status) + '</span>' + (f.myRole === 'admin' ? '<span class="pill admin">Flip Admin</span>' : '') + '</div></div>' +
        '<div class="spread" style="margin-top:10px;align-items:center"><div class="mini" style="flex:1"><div>Purchase<b>' + money(f.purchasePrice, 0) + '</b></div><div>' + (f.status === 'Sold' ? 'Sold For' : 'Projected Sale') + '<b>' + money(f.salePrice, 0) + '</b></div><div>' + (f.status === 'Sold' ? 'Profit' : 'If Sold Profit') + '<b>' + sMoney(px.profit, 0) + '</b></div>' +
        '<div>Rehab Spent<b>' + money(f.rehabSpent, 0) + '</b></div><div>Cash In<b>' + money(f.cashInvested, 0) + '</b></div><div>Days Held<b>' + (x.needsSaleDate ? (soldYear(f) ? 'Sold ' + soldYear(f) + ' ' : '') + '<span class="pill warn">Needs Date</span>' : (x.daysHeld || '—')) + '</b></div></div>' +
        donut(roi || 0, 1, pct(roi, 0), open ? 'If Sold Return' : 'Return On Cash', roi == null ? 'gold' : (roi >= 0 ? 'good' : 'bad'), 96) + '</div></div>';
    }).join('') + '</div>';
  }
  function bindCards() { document.querySelectorAll('.flipcard').forEach(function (c) { c.onclick = function () { location.hash = '#/flip/' + c.dataset.id; }; c.onkeydown = function (e) { if (e.key === 'Enter') c.onclick(); }; }); }

  /* ---------- flips list / archive ---------- */
  function viewFlips(archive) {
    loading();
    loadFlips(true).then(function (flips) {
      var today = todayISO();
      var rows = flips.filter(function (f) { return !isHolding(f) && (archive ? f.status === 'Sold' : f.status !== 'Sold'); }).map(function (f) { return { f: f, x: C.flip(f, today) }; });
      var html = '<div class="spread"><div><h1>' + (archive ? 'Archive' : 'Flips') + '</h1><p class="lead">' + (archive ? 'Every sold flip, with final profit and return.' : 'Open flips by status. Sold flips move to the Archive.') + '</p></div>' +
        (isOwner() && !archive ? '<button class="btn gold" id="nf">New Flip</button>' : '') + '</div>';
      if (!archive) {
        STATUSES.filter(function (s) { return s !== 'Sold'; }).forEach(function (s) {
          var g = rows.filter(function (r) { return r.f.status === s; });
          if (g.length) html += '<div class="label">' + esc(s) + '</div>' + flipCards(g);
        });
        if (!rows.length) html += '<p class="empty">No open flips.</p>';
      } else {
        html += rows.length ? '<div class="card tblwrap"><table class="t"><thead><tr><th>Property</th><th>Purchased</th><th>Sold</th><th class="r">Purchase</th><th class="r">Sale</th><th class="r">Profit</th><th class="r">ROI On Cash</th><th class="r">Annualized</th></tr></thead><tbody>' +
          rows.map(function (r) { var f = r.f, x = r.x; return '<tr class="flipcard" data-id="' + esc(f.id) + '"><td><b>' + esc(f.address) + '</b><div class="meta">' + esc(f.city) + '</div></td><td>' + (purchasedText(f)) + '</td><td>' + soldCell(f) + '</td><td class="r num">' + money(f.purchasePrice, 0) + '</td><td class="r num">' + money(f.salePrice, 0) + '</td><td class="r num">' + sMoney(x.profit) + '</td><td class="r">' + sPct(x.roiCash) + '</td><td class="r">' + (x.simpleAnnual == null ? '—' : sPct(x.simpleAnnual)) + '</td></tr>'; }).join('') +
          '</tbody></table></div>' : '<p class="empty">No sold flips yet.</p>';
      }
      $app.innerHTML = html; bindCards(); animate();
      var nf = document.getElementById('nf'); if (nf) nf.onclick = function () { editFlip(null); };
    }).catch(fail);
  }

  /* ---------- flip detail ---------- */
  var afterFlipRender = null;
  function whenFlipRendered(fn) { afterFlipRender = fn; }
  function runAfterFlipRender(f) {
    var fn = afterFlipRender; afterFlipRender = null;
    if (fn) fn(f);
  }
  var flipViewSeq = 0, pendingFlipOverlay = null, shownFlip = null;
  function refreshFlipView(id, overlayOrFn, thenFn) {
    if (typeof overlayOrFn === 'function') { thenFn = overlayOrFn; overlayOrFn = null; }
    expensesChanged();
    if (thenFn) whenFlipRendered(thenFn);
    viewFlip(id, overlayOrFn, { quiet: !!(shownFlip && shownFlip.id === id) });
  }

  function sellingCostsPrompt(f, onSave, onCancel) {
    var lines = C.SALE_CLOSING_LINES.map(function (l) { return { key: l.key, label: l.label, pct: !!l.pct, pctVal: '', amount: '' }; });
    var misc = [];
    var loans = [f.loanAmount ? String(f.loanAmount) : ''];
    var recorded = C.n(f.sellingCosts);
    var escListener = null;
    var cancel = function () {
      if (escListener) document.removeEventListener('keydown', escListener);
      escListener = null;
      closeModal();
      if (onCancel) onCancel();
    };
    modal(
      '<div class="sellclose"><h2>Selling Costs</h2>' +
      '<div class="grid g2">' +
        '<div class="field"><label>Sale Price</label><input id="sc-sp" inputmode="decimal" value="' + esc(f.salePrice != null && f.salePrice !== '' ? m2(f.salePrice) : '') + '"></div>' +
        '<div class="field"><label>Close Date</label><input type="date" id="sc-sd" value="' + esc(f.saleDate || todayISO()) + '"></div>' +
      '</div>' +
      '<div class="label">Loan Payoff' + info('The amount paid off at closing. This updates the loan, not selling costs.', 'sc:LoanPayoff') + '</div>' +
      '<div id="sc-loans"></div><button type="button" class="btn sm" id="sc-addloan">Add Loan Payoff</button>' +
      '<div class="label">Selling Costs</div>' +
      '<div id="sc-lines"></div>' +
      '<div id="sc-misc"></div>' +
      '<button type="button" class="btn sm" id="sc-addmisc">Add Misc Item</button>' +
      '<div class="sctot" id="sc-tot"></div>' +
      '<div class="row" style="margin-top:16px"><button type="button" class="btn gold" id="sc-ok">Save And Mark Sold</button><button type="button" class="btn" id="sc-cx">Cancel</button></div></div>',
      function (m) {
        m.onclick = function (e) { if (e.target === m) cancel(); };
        function saleVal() {
          var raw = m.querySelector('#sc-sp').value;
          return raw === '' ? 0 : C.n(String(raw).replace('−', '-'));
        }
        function renderLoans() {
          var box = m.querySelector('#sc-loans');
          box.innerHTML = loans.map(function (v, i) {
            return '<div class="cline"><label>Loan Payoff' + (loans.length > 1 ? ' ' + (i + 1) : '') + '</label>' +
              '<input inputmode="decimal" data-loan="' + i + '" value="' + esc(v) + '" placeholder="0.00" aria-label="Loan payoff amount">' +
              (loans.length > 1 ? '<button type="button" class="btn sm" data-rmloan="' + i + '" aria-label="Remove loan payoff">Remove</button>' : '') +
              '</div>';
          }).join('');
          box.querySelectorAll('[data-loan]').forEach(function (el) {
            el.oninput = function () { loans[+el.getAttribute('data-loan')] = el.value; total(); };
          });
          box.querySelectorAll('[data-rmloan]').forEach(function (b) {
            b.onclick = function () { loans.splice(+b.getAttribute('data-rmloan'), 1); if (!loans.length) loans.push(''); renderLoans(); total(); };
          });
        }
        function renderLines() {
          var box = m.querySelector('#sc-lines');
          box.innerHTML = lines.map(function (l, i) {
            return '<div class="cline"><label>' + esc(l.label) + '</label>' +
              (l.pct ? '<input inputmode="decimal" class="scpct" data-pct="' + i + '" value="' + esc(l.pctVal) + '" placeholder="%" aria-label="' + esc(l.label) + ' percent">' : '') +
              '<input inputmode="decimal" data-amt="' + i + '" value="' + esc(l.amount) + '" placeholder="0.00" aria-label="' + esc(l.label) + ' amount"></div>';
          }).join('');
          box.querySelectorAll('[data-amt]').forEach(function (el) {
            el.oninput = function () { lines[+el.getAttribute('data-amt')].amount = el.value; total(); };
          });
          box.querySelectorAll('[data-pct]').forEach(function (el) {
            el.oninput = function () {
              var i = +el.getAttribute('data-pct');
              lines[i].pctVal = el.value;
              if (el.value !== '') {
                lines[i].amount = String(Math.round(saleVal() * C.n(el.value) / 100 * 100) / 100);
                var a = box.querySelector('[data-amt="' + i + '"]');
                if (a) a.value = lines[i].amount;
              }
              total();
            };
          });
        }
        function renderMisc() {
          var box = m.querySelector('#sc-misc');
          box.innerHTML = misc.map(function (l, i) {
            return '<div class="cline"><input type="text" data-mname="' + i + '" value="' + esc(l.label) + '" placeholder="Item name" aria-label="Misc item name">' +
              '<input inputmode="decimal" data-mamt="' + i + '" value="' + esc(l.amount) + '" placeholder="0.00" aria-label="Misc item amount">' +
              '<button type="button" class="btn sm" data-rmmisc="' + i + '" aria-label="Remove misc item">Remove</button></div>';
          }).join('');
          box.querySelectorAll('[data-mname]').forEach(function (el) {
            el.oninput = function () { misc[+el.getAttribute('data-mname')].label = el.value; };
          });
          box.querySelectorAll('[data-mamt]').forEach(function (el) {
            el.oninput = function () { misc[+el.getAttribute('data-mamt')].amount = el.value; total(); };
          });
          box.querySelectorAll('[data-rmmisc]').forEach(function (b) {
            b.onclick = function () { misc.splice(+b.getAttribute('data-rmmisc'), 1); renderMisc(); total(); };
          });
        }
        function readPrice() {
          var raw = m.querySelector('#sc-sp').value;
          if (raw === '') return null;
          return C.n(String(raw).replace('−', '-'));
        }
        function payload() {
          var price = readPrice();
          return C.saleClosingOf({
            salePrice: price == null ? '' : price,
            saleDate: m.querySelector('#sc-sd').value,
            lines: lines.concat(misc).map(function (l) { return { label: l.label, amount: l.amount }; }),
            loanPayoffs: loans.slice(),
            recordedSelling: recorded,
            loanAmount: f.loanAmount
          });
        }
        function total() {
          var p = payload();
          var html = '<div class="ln"><span>Selling Costs</span><span class="num">' + money(p.sellingTotal) + '</span></div>';
          if (p.recordedSelling) {
            html += '<div class="ln"><span>Already Recorded</span><span class="num">' + money(p.recordedSelling) + '</span></div>' +
              '<div class="ln tot"><span>Total Selling Costs</span><span class="num">' + money(p.sellingCombined) + '</span></div>';
          }
          html += '<div class="ln"><span>Loan Payoff</span><span class="num">' + money(p.loanPayoff) + '</span></div>';
          m.querySelector('#sc-tot').innerHTML = html;
        }
        m.querySelector('#sc-sp').oninput = function () {
          lines.forEach(function (l, i) {
            if (!l.pct || l.pctVal === '') return;
            l.amount = String(Math.round(saleVal() * C.n(l.pctVal) / 100 * 100) / 100);
            var a = m.querySelector('#sc-lines [data-amt="' + i + '"]');
            if (a) a.value = l.amount;
          });
          total();
        };
        m.querySelector('#sc-addloan').onclick = function () { loans.push(''); renderLoans(); };
        m.querySelector('#sc-addmisc').onclick = function () { misc.push({ label: '', amount: '' }); renderMisc(); };
        m.querySelector('#sc-cx').onclick = cancel;
        m.querySelector('#sc-ok').onclick = function () {
          var missing = misc.some(function (l) { return C.n(l.amount) && !String(l.label || '').trim(); });
          if (missing) { toast('Add a name for each misc item.', true); return; }
          var p = payload();
          p.salePrice = readPrice();
          if (escListener) document.removeEventListener('keydown', escListener);
          escListener = null;
          closeModal();
          onSave(p);
        };
        escListener = function (ev) { if (ev.key === 'Escape') cancel(); };
        document.addEventListener('keydown', escListener);
        renderLoans(); renderLines(); renderMisc(); total();
      }
    );
  }
  function saveSaleClosing(f, data, thenOk, thenErr) {
    var body = { id: f.id, saleDate: data.saleDate || '', costs: data.costs || [] };
    if (data.salePrice != null && data.salePrice !== '') body.salePrice = data.salePrice;
    if (data.hasLoanPayoff) body.loanAmount = data.loanPayoff;
    var overlay = { status: 'Sold' };
    if (data.saleDate) overlay.saleDate = C.normDate(data.saleDate) || data.saleDate;
    if (data.salePrice != null && data.salePrice !== '') overlay.salePrice = data.salePrice;
    if (data.hasLoanPayoff) overlay.loanAmount = data.loanPayoff;
    pendingFlipOverlay = { id: f.id, data: overlay };
    if (!shownFlip || shownFlip.id !== f.id) shownFlip = f;
    paintFlip(C.applyFlipOverlay(shownFlip, overlay));
    var finish = function () {
      toast('Status set to Sold. Moved to the Archive.');
      expensesChanged();
      viewFlip(f.id, overlay, { quiet: true });
      if (thenOk) thenOk();
    };
    var fallback = function () {
      var chain = Promise.resolve();
      (data.costs || []).forEach(function (c) {
        chain = chain.then(function () {
          return api('saveExpense', { expense: {
            date: data.saleDate || todayISO(), payee: c.payee, category: c.category || 'Closing Costs',
            amount: c.amount, method: 'Escrow', paidBy: 'Escrow (sale proceeds)', phase: 'Selling',
            atSale: true, linkType: 'flip', linkId: f.id
          } });
        });
      });
      var patch = { };
      if (data.salePrice != null && data.salePrice !== '') patch.salePrice = data.salePrice;
      if (data.hasLoanPayoff) patch.loanAmount = data.loanPayoff;
      return chain
        .then(function () { return Object.keys(patch).length ? api('updateFlip', { id: f.id, flip: patch }) : null; })
        .then(function () { return api('setStatus', { id: f.id, status: 'Sold', saleDate: data.saleDate || '' }); })
        .then(finish);
    };
    return api('closeEscrow', body).then(finish).catch(function (e) {
      if (e && e.code === 'BAD_REQUEST' && /Unknown action/i.test(e.message)) return fallback().catch(thenErr);
      if (thenErr) thenErr(e);
    });
  }

  function purchaseFiguresPrompt(f, onSave, onCancel) {
    var lines = C.PURCHASE_CLOSING_LINES.map(function (l) { return { key: l.key, label: l.label, pct: !!l.pct, credit: !!l.credit, pctVal: '', amount: '' }; });
    var misc = [];
    var recorded = C.n(f.buyClosingCosts);
    var escListener = null;
    var cancel = function () {
      if (escListener) document.removeEventListener('keydown', escListener);
      escListener = null;
      closeModal();
      if (onCancel) onCancel();
    };
    modal(
      '<div class="buyclose"><h2>Purchase Figures</h2>' +
      '<p class="sub2">Enter the purchase price, loan, and buying closing costs. Totals update as you type. These are saved as Buying expense lines.</p>' +
      '<div class="grid g2">' +
        '<div class="field"><label>Purchase Price</label><input id="pc-pp" inputmode="decimal" value="' + esc(f.purchasePrice != null && f.purchasePrice !== '' ? m2(f.purchasePrice) : '') + '"></div>' +
        '<div class="field"><label>Purchase Close Date</label><input type="date" id="pc-pd" value="' + esc(f.purchaseDate || todayISO()) + '"></div>' +
        '<div class="field"><label>Loan Amount</label><input id="pc-loan" inputmode="decimal" value="' + esc(f.loanAmount != null && f.loanAmount !== '' ? m2(f.loanAmount) : '') + '"></div>' +
        '<div class="field"><label>Lender</label><input id="pc-lender" type="text" value="' + esc(f.lender || '') + '"></div>' +
      '</div>' +
      '<div class="label">Buying Closing Costs</div>' +
      '<div id="pc-lines"></div>' +
      '<div id="pc-misc"></div>' +
      '<button type="button" class="btn sm" id="pc-addmisc">Add Misc Item</button>' +
      '<div class="sctot" id="pc-tot"></div>' +
      '<div class="row" style="margin-top:16px"><button type="button" class="btn gold" id="pc-ok">Save And Move To Rehab</button><button type="button" class="btn" id="pc-cx">Cancel</button></div></div>',
      function (m) {
        m.onclick = function (e) { if (e.target === m) cancel(); };
        function priceVal() {
          var raw = m.querySelector('#pc-pp').value;
          return raw === '' ? 0 : C.n(String(raw).replace('−', '-'));
        }
        function readNum(sel) {
          var raw = m.querySelector(sel).value;
          if (raw === '') return null;
          return C.n(String(raw).replace('−', '-'));
        }
        function renderLines() {
          var box = m.querySelector('#pc-lines');
          box.innerHTML = lines.map(function (l, i) {
            return '<div class="cline"><label>' + esc(l.label) + (l.credit ? ' <span class="meta">(credit)</span>' : '') + '</label>' +
              (l.pct ? '<input inputmode="decimal" class="scpct" data-pct="' + i + '" value="' + esc(l.pctVal) + '" placeholder="%" aria-label="' + esc(l.label) + ' percent">' : '') +
              '<input inputmode="decimal" data-amt="' + i + '" value="' + esc(l.amount) + '" placeholder="0.00" aria-label="' + esc(l.label) + ' amount"></div>';
          }).join('');
          box.querySelectorAll('[data-amt]').forEach(function (el) {
            el.oninput = function () { lines[+el.getAttribute('data-amt')].amount = el.value; total(); };
          });
          box.querySelectorAll('[data-pct]').forEach(function (el) {
            el.oninput = function () {
              var i = +el.getAttribute('data-pct');
              lines[i].pctVal = el.value;
              if (el.value !== '') {
                lines[i].amount = String(Math.round(priceVal() * C.n(el.value) / 100 * 100) / 100);
                var a = box.querySelector('[data-amt="' + i + '"]');
                if (a) a.value = lines[i].amount;
              }
              total();
            };
          });
        }
        function renderMisc() {
          var box = m.querySelector('#pc-misc');
          box.innerHTML = misc.map(function (l, i) {
            return '<div class="cline"><input type="text" data-mname="' + i + '" value="' + esc(l.label) + '" placeholder="Item name" aria-label="Misc item name">' +
              '<input inputmode="decimal" data-mamt="' + i + '" value="' + esc(l.amount) + '" placeholder="0.00" aria-label="Misc item amount">' +
              '<button type="button" class="btn sm" data-rmmisc="' + i + '" aria-label="Remove misc item">Remove</button></div>';
          }).join('');
          box.querySelectorAll('[data-mname]').forEach(function (el) {
            el.oninput = function () { misc[+el.getAttribute('data-mname')].label = el.value; };
          });
          box.querySelectorAll('[data-mamt]').forEach(function (el) {
            el.oninput = function () { misc[+el.getAttribute('data-mamt')].amount = el.value; total(); };
          });
          box.querySelectorAll('[data-rmmisc]').forEach(function (b) {
            b.onclick = function () { misc.splice(+b.getAttribute('data-rmmisc'), 1); renderMisc(); total(); };
          });
        }
        function payload() {
          return C.purchaseClosingOf({
            purchasePrice: readNum('#pc-pp') == null ? 0 : readNum('#pc-pp'),
            loanAmount: readNum('#pc-loan') == null ? 0 : readNum('#pc-loan'),
            lender: m.querySelector('#pc-lender').value,
            purchaseDate: m.querySelector('#pc-pd').value,
            lines: lines.concat(misc).map(function (l) { return { label: l.label, amount: l.amount, credit: !!l.credit }; }),
            recordedBuying: recorded
          });
        }
        function total() {
          var p = payload();
          var html = '<div class="ln"><span>Buying Closing Costs</span><span class="num">' + money(p.buyingTotal) + '</span></div>';
          if (p.recordedBuying) {
            html += '<div class="ln"><span>Already Recorded</span><span class="num">' + money(p.recordedBuying) + '</span></div>' +
              '<div class="ln tot"><span>Total Buying Costs</span><span class="num">' + money(p.buyingCombined) + '</span></div>';
          }
          html += '<div class="ln"><span>Loan Amount</span><span class="num">' + money(p.loanAmount) + '</span></div>' +
            '<div class="ln tot"><span>Cash To Close</span><span class="num">' + money(p.cashToClose) + '</span></div>';
          m.querySelector('#pc-tot').innerHTML = html;
        }
        m.querySelector('#pc-pp').oninput = function () {
          lines.forEach(function (l, i) {
            if (!l.pct || l.pctVal === '') return;
            l.amount = String(Math.round(priceVal() * C.n(l.pctVal) / 100 * 100) / 100);
            var a = m.querySelector('#pc-lines [data-amt="' + i + '"]');
            if (a) a.value = l.amount;
          });
          total();
        };
        m.querySelector('#pc-loan').oninput = total;
        m.querySelector('#pc-addmisc').onclick = function () { misc.push({ label: '', amount: '' }); renderMisc(); };
        m.querySelector('#pc-cx').onclick = cancel;
        m.querySelector('#pc-ok').onclick = function () {
          var missing = misc.some(function (l) { return C.n(l.amount) && !String(l.label || '').trim(); });
          if (missing) { toast('Add a name for each misc item.', true); return; }
          var p = payload();
          p.purchasePrice = readNum('#pc-pp');
          p.loanAmount = readNum('#pc-loan');
          p.lender = m.querySelector('#pc-lender').value;
          p.purchaseDate = m.querySelector('#pc-pd').value;
          if (escListener) document.removeEventListener('keydown', escListener);
          escListener = null;
          closeModal();
          onSave(p);
        };
        escListener = function (ev) { if (ev.key === 'Escape') cancel(); };
        document.addEventListener('keydown', escListener);
        renderLines(); renderMisc(); total();
      }
    );
  }
  function savePurchaseClosing(f, data, thenOk, thenErr) {
    var body = { id: f.id, purchaseDate: data.purchaseDate || '', costs: data.costs || [], lender: data.lender || '' };
    if (data.purchasePrice != null && data.purchasePrice !== '') body.purchasePrice = data.purchasePrice;
    if (data.loanAmount != null && data.loanAmount !== '') body.loanAmount = data.loanAmount;
    var overlay = { status: 'Rehab' };
    var closeDate = C.normDate(data.purchaseDate) || data.purchaseDate || '';
    if (closeDate) overlay.purchaseDate = closeDate;
    if (data.purchasePrice != null && data.purchasePrice !== '') overlay.purchasePrice = data.purchasePrice;
    if (data.loanAmount != null && data.loanAmount !== '') overlay.loanAmount = data.loanAmount;
    if (data.lender != null) overlay.lender = data.lender;
    pendingFlipOverlay = { id: f.id, data: overlay };
    if (!shownFlip || shownFlip.id !== f.id) shownFlip = f;
    paintFlip(C.applyFlipOverlay(shownFlip, overlay));
    var finish = function (saved) {
      if (saved) {
        var savedDate = C.normDate(saved.purchaseDate);
        if (savedDate) overlay.purchaseDate = savedDate;
        if (saved.purchasePrice != null && saved.purchasePrice !== '') overlay.purchasePrice = saved.purchasePrice;
        if (saved.loanAmount != null && saved.loanAmount !== '') overlay.loanAmount = saved.loanAmount;
        if (saved.lender != null && saved.lender !== '') overlay.lender = saved.lender;
        if (saved.status) overlay.status = saved.status;
        if (saved.investors && saved.investors.length) overlay.investors = saved.investors;
      }
      toast('Status set to Rehab. Purchase figures saved.');
      expensesChanged();
      viewFlip(f.id, overlay, { quiet: true });
      if (thenOk) thenOk();
    };
    var fallback = function () {
      var chain = Promise.resolve();
      (data.costs || []).forEach(function (c) {
        chain = chain.then(function () {
          return api('saveExpense', { expense: {
            date: data.purchaseDate || todayISO(), payee: c.payee, category: c.category || 'Closing Costs',
            amount: c.amount, method: 'Escrow', paidBy: 'Escrow (at purchase)', phase: 'Buying',
            atSale: false, linkType: 'flip', linkId: f.id
          } });
        });
      });
      var patch = {};
      if (data.purchasePrice != null && data.purchasePrice !== '') patch.purchasePrice = data.purchasePrice;
      if (data.loanAmount != null && data.loanAmount !== '') patch.loanAmount = data.loanAmount;
      if (data.lender != null) patch.lender = data.lender;
      if (data.purchaseDate) patch.purchaseDate = data.purchaseDate;
      return chain
        .then(function () { return Object.keys(patch).length ? api('updateFlip', { id: f.id, flip: patch }) : null; })
        .then(function () { return api('setStatus', { id: f.id, status: 'Rehab' }); })
        .then(finish);
    };
    return api('closePurchase', body).then(finish).catch(function (e) {
      if (e && e.code === 'BAD_REQUEST' && /Unknown action/i.test(e.message)) return fallback().catch(thenErr);
      if (thenErr) thenErr(e);
    });
  }

  function paintFlip(f) {
    shownFlip = f;
    if (isHolding(f)) { setMode('holdings'); return renderHolding(f); }
    setMode('flips');
      TIPS = { f: f, edit: !!pageEdit && (isOwner() || f.canManage) };
      var x = C.flip(f, todayISO()), sold = f.status === 'Sold', can = f.canManage, own = isOwner();
      markTab(sold ? '#/archive' : '#/flips');
      var ln = function (k, v, cls, opts) {
        opts = opts || {};
        var icon = opts.close ? closeInfo(opts.close, k) : ((opts.lock ? lock(opts.lock) : '') + info(opts.tip || '', 'ln:' + plain(k)));
        return '<div class="ln' + (cls ? ' ' + cls : '') + '"><span>' + k + icon + '</span><span class="num">' + v + '</span></div>';
      };
      var budgetPct = f.rehabBudget ? Math.min(1.5, f.rehabSpent / f.rehabBudget) : 0;
      var html = '<p class="meta"><a href="#/' + (sold ? 'archive' : 'flips') + '">← ' + (sold ? 'Archive' : 'Flips') + '</a></p>' +
        '<div class="spread"><div><h1>' + esc(f.address) + '</h1><p class="lead">' + esc(f.city) + info(f.partners || '', 'h:Partners') + '</p></div><div class="row">' +
        (can ? '<select id="st" class="btn" aria-label="Status">' + STATUSES.map(function (s) { return '<option' + (s === f.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>' : '<span class="pill s-' + esc(f.status.replace(/\s/g, '')) + '">' + esc(f.status) + '</span>') +
        tipToggle({ can: can }) + '<button class="btn" id="pdf" type="button">PDF Report</button>' + (can ? '<button class="btn" id="invs">Investors</button>' : '') + (can ? '<button class="btn gold" id="inv">Invite User</button>' : '') + '</div></div>';
      if (TIPS && TIPS.edit && can) html += '<div id="edpanel" class="card rule" style="margin-top:18px"></div>';
      var ifs = sold ? null : x.ifSold, acc = sold ? null : x.accrued;
      if (!sold) html += '<div class="grid g4" style="margin-top:4px">' +
        kpi('Cash In', money(f.cashInvested, 0), 'Partners’ cash put in so far') +
        kpi('Owed To Partners Today', money(x.owedToPartners, 0), 'Each partner’s cash in, paid back first. Profit is split only after an actual sale.') +
        (acc ? kpi('Loan Payoff Today', money(acc.payoff, 0), money(acc.loan, 0) + ' loan + ' + money(acc.interest) + ' interest accrued') : kpi('Total Cost To Date', money(x.totalCost, 0), 'Price plus costs paid so far')) +
        kpi('Days Held So Far', x.daysHeld || '—', 'Since ' + (C.fmtDate(C.purchaseDateOf(f) || f.purchaseDate) || 'purchase')) + '</div>';
      else html += '<div class="grid g4" style="margin-top:4px">' +
        kpi(sold ? 'Profit' : 'Projected Profit', sMoney(x.profit, 0), sold ? '' : 'At a ' + money(f.salePrice, 0) + ' sale', x.profit < 0 ? 'bad' : 'good') +
        kpi('Return On Cash', sPct(x.roiCash), 'On ' + money(f.cashInvested, 0) + ' cash in') +
        kpi('Return On Total Cost', sPct(x.roiCost), 'On ' + money(x.totalCost, 0) + ' all-in') +
        kpi(sold ? annualizedDisplay(x).title : 'Days Held So Far', sold ? annualizedDisplay(x).html : (x.daysHeld || '—'),
          sold ? (x.daysHeld ? x.daysHeld + ' days, purchase to sale' : 'Add the sale close date') : 'Since ' + (C.fmtDate(C.purchaseDateOf(f) || f.purchaseDate) || 'purchase')) + '</div>';
      var nums = C.numbersDisplayOf(f, x);
      if (!sold) {
        var cst = x.costs || {};
        html += '<div class="grid g2" style="margin-top:22px"><div class="card rule"><h2>The Numbers' + info('Actual to date: only money already paid, plus lender interest accrued through today. Projected sale figures are under If Sold.', 'h:Actual') + '</h2><div class="lines">' +
          ln('Purchase Price', money(f.purchasePrice)) + ln('Loan' + (f.lender ? ' · ' + esc(f.lender) : ''), money(nums.loan)) + (f.interestRate ? ln('Interest Rate', (Number(f.interestRate) || 0).toFixed(3).replace(/\.?0+$/, '') + '%') : '') +
          (acc ? ln('Interest Starts', C.fmtDate(acc.start) || acc.start) + ln('Interest Accrued · ' + acc.days + ' Days', money(acc.interest), '', { lock: 'Loan × rate × days ÷ 365, through today (' + money(acc.perDay) + ' a day) — locked' }) + ln('Loan Payoff Today', money(acc.payoff), '', { lock: 'Loan plus interest accrued through today — locked' }) : '') +
          (x.loanPayMode === 'monthly' && C.n(f.monthlyPayment) > 0 ? ln('Monthly Payment', money(f.monthlyPayment)) : '') +
          ln('Buying Closing Costs', money(cst.buying), '', { close: 'Buying' }) + ln('Rehab Spent', money(cst.rehab), '', { lock: 'Total of this property’s Rehab expense entries — locked' }) + ln('Holding Costs', money(cst.holding), '', { lock: 'Holding expense entries already paid — locked' }) +
          (cst.selling ? ln('Selling Costs Paid', money(cst.selling), '', { lock: 'Selling expense entries already paid (not the projected sale costs) — locked' }) : '') +
          (cst.after ? ln(esc(f.otherCostsLabel || 'Other Costs'), money(cst.after), '', { lock: 'After-Sale expense entries already paid — locked' }) : '') +
          (nums.purchaseCredits ? ln('Purchase Credits', '<span class="pos">' + money(nums.purchaseCredits) + '</span>', '', { tip: 'Purchase-side credits (for example escrow credits at purchase). They reduce total cost and cash in.' }) : '') +
          ln('Total Cost To Date', money(x.totalCost), 'tot', { lock: 'Price plus costs paid' + (acc ? ' plus interest accrued to today' : '') + ', minus purchase credits — locked' }) + '</div></div>';
      } else
      html += '<div class="grid g2" style="margin-top:22px"><div class="card rule"><h2>The Numbers' + info(f.notes || '', 'h:Notes') + '</h2><div class="lines">' +
        ln('Purchase Price', money(f.purchasePrice)) + ln('Loan' + (f.lender ? ' · ' + esc(f.lender) : ''), money(nums.loan)) + (f.interestRate ? ln('Interest Rate', (Number(f.interestRate) || 0).toFixed(3).replace(/\.?0+$/, '') + '%') : '') +
        (!sold && x.loanPayMode === 'monthly' && C.n(f.monthlyPayment) > 0 ? ln('Monthly Payment', money(f.monthlyPayment)) : '') +
        (!sold && (x.loanPayMode === 'monthly' || x.loanPayMode === 'closing') && f.estimatedSaleDate ? ln('Estimated Sell Date', C.fmtDate(f.estimatedSaleDate) || f.estimatedSaleDate) : '') +
        ln('Buying Closing Costs', money(f.buyClosingCosts), '', { close: 'Buying' }) + ln('Rehab Spent', money(f.rehabSpent), '', { lock: 'Total of this property’s Rehab expense entries — locked' }) + ln('Holding Costs', money(f.holdingCosts), '', { lock: 'Total of this property’s Holding expense entries — locked' }) +
        (x.estLoanPayments ? ln(x.estLoanLabel || (x.loanPayMode === 'closing' ? 'Loan Interest' : 'Est. Loan Payments'), money(x.estLoanPayments), '', { lock: 'From the loan payment option and the estimated sell date — locked' }) : '') +
        ln('Selling Costs', money(f.sellingCosts), '', { close: 'Selling' }) + (f.otherCosts ? ln(esc(f.otherCostsLabel || 'Other Costs'), money(f.otherCosts), '', { lock: 'Total of After-Sale expense entries — locked' }) : '') +
        (nums.adjustments ? ln(esc(nums.adjustmentsLabel || 'Credits'), '<span class="pos">' + money(nums.adjustments) + '</span>') : '') +
        (nums.purchaseCredits ? ln('Purchase Credits', '<span class="pos">' + money(nums.purchaseCredits) + '</span>', '', { tip: 'Purchase-side credits (for example escrow credits at purchase). They reduce total cost and cash in. They are not added to sale Net Proceeds.' }) : '') +
        ln('Total Cost', money(x.totalCost), 'tot', { lock: 'Sum of price and costs minus credits — locked' }) + ln(sold ? 'Sale Price' : 'Projected Sale Price', money(f.salePrice), 'tot') + ln(sold ? 'Profit' : 'Projected Profit', sMoney(x.profit), 'tot', { lock: 'Sale price minus total cost — locked' }) + '</div></div>';
      html += '<div class="card rule"><h2>Rehab Budget Vs Spent</h2><p class="meta">' + money(f.rehabSpent, 0) + ' of ' + money(f.rehabBudget, 0) + '</p><div class="bar" style="margin:10px 0 6px"><i class="' + (budgetPct > 1 ? 'over' : '') + '" style="width:' + Math.min(100, budgetPct * 100).toFixed(1) + '%"></i></div>' +
        '<p class="sub2">' + (x.rehabVariance > 0 ? '<span class="neg">' + money(x.rehabVariance) + '</span> over budget' : x.rehabVariance < 0 ? '<span class="pos">' + money(-x.rehabVariance) + '</span> under budget' : 'On budget') + '</p>' +
        '<hr class="sep"><h2>Partners</h2>' +
        (!x.investors.length ? '<p class="empty">No partners listed.</p>' : !sold ?
          '<table class="t"><thead><tr><th>Partner</th><th class="r">Cash In</th><th class="r">Split</th><th class="r">Owed Back Today' + info('Each partner’s own cash in. Profit or loss is split only when the property actually sells (see If Sold).', 'h:OwedBack') + '</th></tr></thead><tbody>' + x.investors.map(function (i) { return '<tr><td>' + esc(i.name) + '</td><td class="r num">' + money(i.capital) + '</td><td class="r">' + pct(i.split, 1) + (i.splitMode === 'manual' ? info('Manual split: an agreed percentage, not the cash share') : '') + '</td><td class="r num"><b>' + money(i.distribution) + '</b></td></tr>'; }).join('') + '<tr class="tot"><td><b>Total</b></td><td class="r num"><b>' + money(f.cashInvested) + '</b></td><td></td><td class="r num"><b>' + money(x.owedToPartners) + '</b></td></tr></tbody></table>' :
          '<table class="t"><thead><tr><th>Partner</th><th class="r">Capital</th><th class="r">Split</th><th class="r">Profit Share</th><th class="r">Payout</th></tr></thead><tbody>' + x.investors.map(function (i) { return '<tr><td>' + esc(i.name) + '</td><td class="r num">' + money(i.capital, 0) + '</td><td class="r">' + pct(i.split, 1) + (i.splitMode === 'manual' ? info('Manual split: an agreed percentage, not the cash share') : '') + '</td><td class="r num">' + sMoney(i.profitShare, 0) + '</td><td class="r num"><b>' + money(i.distribution, 0) + '</b></td></tr>'; }).join('') + '</tbody></table>') +
        '<hr class="sep"><div class="mini"><div>Purchased' + info(f.datesNote || '', 'h:Dates') + '<b>' + (purchasedText(f)) + '</b></div><div>Sold<b>' + (sold ? soldCell(f) : '—') + '</b></div><div>Cash In' + lock('Sum of each partner’s purchase cash and the expenses they paid — locked') + '<b>' + money(f.cashInvested, 0) + '</b></div></div></div></div>';
      if (x.payout) html += payoutCard(x.payout);
      if (ifs) {
        var ic = ifs.costs || {};
        html += '<div class="label">If Sold' + info(f.notes || 'Projection only, at the projected sale price. Not actual numbers.', 'h:Notes') + '</div><div class="grid g2"><div class="card rule"><h2>If Sold At ' + money(f.salePrice, 0) + '</h2><p class="meta">Projection only · not actual</p><div class="lines">' +
          ln('Projected Sale Price', money(f.salePrice)) + ln('Buying Closing Costs', money(ic.buying)) + ln('Rehab Spent', money(ic.rehab)) + (ic.holding ? ln('Holding Costs', money(ic.holding)) : '') +
          (ifs.estLoanPayments ? ln((ifs.estLoanLabel || 'Loan Interest') + (ifs.interestThrough ? ' Through ' + (C.fmtDate(ifs.interestThrough) || ifs.interestThrough) : ''), money(ifs.estLoanPayments), '', { lock: f.estimatedSaleDate ? 'Interest accrued to the estimated sell date — locked' : 'Interest accrued to today; add an Estimated Sell Date to project further — locked' }) : '') +
          ln('Projected Selling Costs', money(ic.selling), '', { close: 'Selling' }) + (ic.after ? ln(esc(f.otherCostsLabel || 'Other Costs'), money(ic.after)) : '') +
          (nums.adjustments ? ln(esc(nums.adjustmentsLabel || 'Credits'), '<span class="pos">' + money(nums.adjustments) + '</span>') : '') +
          (nums.purchaseCredits ? ln('Purchase Credits', '<span class="pos">' + money(nums.purchaseCredits) + '</span>') : '') +
          ln('Total Cost If Sold', money(ifs.totalCost), 'tot', { lock: 'Sum of price and costs minus credits — locked' }) + ln('Profit If Sold', sMoney(ifs.profit), 'tot', { lock: 'Projected sale price minus total cost — locked' }) +
          ln('Return On Cash If Sold', sPct(ifs.roiCash), 'tot') + '</div></div>' +
          '<div class="card rule"><h2>Partners If Sold</h2><p class="meta">Projection only · cash back first, then the split</p>' +
          (ifs.investors.length ? '<table class="t"><thead><tr><th>Partner</th><th class="r">Cash In</th><th class="r">Profit Share</th><th class="r">Payout If Sold</th></tr></thead><tbody>' + ifs.investors.map(function (i) { return '<tr><td>' + esc(i.name) + '</td><td class="r num">' + money(i.capital, 0) + '</td><td class="r num">' + sMoney(i.profitShare, 0) + '</td><td class="r num"><b>' + money(i.distribution, 0) + '</b></td></tr>'; }).join('') + '</tbody></table>' : '<p class="empty">No partners listed.</p>') +
          '</div></div>';
        if (ifs.payout) html += '<details class="breakdn ifsold"><summary>If Sold · Purchase To Payout</summary>' + payoutCard(ifs.payout) + '</details>';
      }
      if (own) html += '<div class="label">Expenses</div><div id="proex"></div>';
      html += '<div class="label">Inventory Needs List</div><div id="invlist"></div>';
      html += '<div class="label">Documents' + info('PDF, JPG or PNG, under 10 MB. Click the name to open.', 'h:Documents') + '</div><div id="tdocs"></div>';
      html += '<div class="label">Internal Notes' + info('Internal only. Not included in PDF reports.', 'h:InternalNotes') + '</div><div id="tnotes"></div>';
      if (f.access) {
        html += '<div class="label">Who Can See This Flip</div><div class="card tblwrap"><table class="t"><thead><tr><th>User</th><th>Role</th><th>Invited</th><th>Last Sign-In</th><th></th></tr></thead><tbody>' +
          (f.access.length ? f.access.map(function (a) {
            return '<tr><td><b>' + esc(a.name || a.email) + '</b><div class="meta">' + esc(a.email) + '</div></td><td>' + (own ? '<div class="seg" data-u="' + esc(a.userId) + '"><button data-r="member" class="' + (a.role === 'member' ? 'on' : '') + '">Member</button><button data-r="admin" class="' + (a.role === 'admin' ? 'on' : '') + '">Admin</button></div>' : '<span class="pill' + (a.role === 'admin' ? ' admin' : '') + '">' + (a.role === 'admin' ? 'Admin' : 'Member') + '</span>') + '</td>' +
              '<td class="meta">' + (a.invitedAt ? new Date(a.invitedAt).toLocaleDateString() : 'Not emailed') + '</td><td class="meta">' + (a.lastLogin ? new Date(a.lastLogin).toLocaleDateString() : 'Never') + '</td>' +
              '<td class="r"><div class="row" style="justify-content:flex-end"><button class="btn sm" data-resend="' + esc(a.userId) + '">Resend Invite</button>' + (own || a.role !== 'admin' ? '<button class="btn sm danger" data-rm="' + esc(a.userId) + '">Remove</button>' : '') + '</div></td></tr>';
          }).join('') : '<tr><td colspan="5" class="empty">Only you. Use Invite User to add someone.</td></tr>') + '</tbody></table></div>';
      }
      if (f.estimates && f.estimates.length) html += '<div class="label">Estimates Tied To This Flip</div>' + estTable(f.estimates);
      $app.innerHTML = html; animate();
      renderInventory('flip', f.id, f.inventory || [], can); propExpenses(f); renderDocuments(f); renderTNotes(f);
      var st = document.getElementById('st');
      if (st) st.onchange = function () {
        var s = st.value;
        if (s === f.status) return;
        var revert = function () { st.disabled = false; st.value = f.status; };
        st.disabled = true;
        var go = function (saleDate, salePrice, extra) {
          var overlay = Object.assign({ status: s }, extra || {});
          if (saleDate) overlay.saleDate = C.normDate(saleDate) || saleDate;
          if (s === 'Sold' && salePrice != null && salePrice !== '') overlay.salePrice = salePrice;
          pendingFlipOverlay = { id: f.id, data: overlay };
          paintFlip(C.applyFlipOverlay(f, overlay));
          var p = api('setStatus', { id: f.id, status: s, saleDate: saleDate || '' });
          if (s === 'Sold' && salePrice != null && salePrice !== '') p = p.then(function () { return api('updateFlip', { id: f.id, flip: { salePrice: salePrice } }); });
          p.then(function () { toast('Status set to ' + s + (s === 'Sold' ? '. Moved to the Archive.' : '.')); expensesChanged(); viewFlip(f.id, overlay, { quiet: true }); }).catch(function (e) { fail(e); revert(); });
        };
        if (s === 'In Escrow' && can) {
          partnersPrompt(f, 'Who Are The Partners?', 'Save And Move To In Escrow', function (ov) { go(null, null, ov); }, revert);
        } else if (s === 'Rehab' && can) {
          purchaseFiguresPrompt(f, function (data) {
            savePurchaseClosing(f, data, null, function (e) { fail(e); revert(); });
          }, revert);
        } else if (s === 'Sold' && can) {
          sellingCostsPrompt(f, function (data) {
            saveSaleClosing(f, data, null, function (e) { fail(e); revert(); });
          }, revert);
        } else go();
      };
            bindPdf(function () { return pdfPropData(f, x); }, 'flip', 'Flip Report', f.address); bindTipToggle(f, { can: can });
      bindInvestors(f);
      var inv = document.getElementById('inv'); if (inv) inv.onclick = function () { inviteModal(f); };
      document.querySelectorAll('.seg[data-u]').forEach(function (sg) { sg.querySelectorAll('button').forEach(function (b) { b.onclick = function () { api('setAccessRole', { flipId: f.id, userId: sg.dataset.u, role: b.dataset.r }).then(function () { toast('Role updated.'); viewFlip(f.id); }).catch(fail); }; }); });
      document.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { confirmBox('Remove Access', '<p>This user will no longer see ' + esc(f.address) + '.</p>', 'Remove', function () { api('removeAccess', { flipId: f.id, userId: b.dataset.rm }).then(function () { toast('Access removed.'); viewFlip(f.id); }).catch(fail); }); }; });
      document.querySelectorAll('[data-resend]').forEach(function (b) { b.onclick = function () { b.disabled = true; api('resendInvite', { flipId: f.id, userId: b.dataset.resend }).then(function () { toast('Invite emailed.'); }).catch(fail).then(function () { b.disabled = false; }); }; });
      bindEstRows();
      runAfterFlipRender(f);
  }

  function viewFlip(id, overlay, opts) {
    opts = opts || {};
    if (overlay) pendingFlipOverlay = { id: id, data: overlay };
    var seq = ++flipViewSeq;
    var ov = overlay || (pendingFlipOverlay && pendingFlipOverlay.id === id ? pendingFlipOverlay.data : null);
    // Paint from the in-memory flip + overlay first so Purchased never waits on getFlip.
    if (shownFlip && shownFlip.id === id && ov) {
      paintFlip(C.applyFlipOverlay(shownFlip, ov));
    } else if (C.shouldShowLoading(opts, shownFlip, id, ov)) {
      loading();
    }
    getFlipLive(id).then(function (f) {
      if (seq !== flipViewSeq) return;
      var ov2 = overlay || (pendingFlipOverlay && pendingFlipOverlay.id === id ? pendingFlipOverlay.data : null);
      var serverDate = C.purchaseDateOf(f), serverStatus = f.status;
      if (ov2) {
        f = C.applyFlipOverlay(f, ov2);
        var caught = true;
        if (C.purchaseDateOf(ov2) && serverDate !== C.purchaseDateOf(ov2)) caught = false;
        if (ov2.status && serverStatus !== ov2.status) caught = false;
        if (caught && pendingFlipOverlay && pendingFlipOverlay.id === id) pendingFlipOverlay = null;
      }
      paintFlip(f);
    }).catch(function (e) {
      afterFlipRender = null;
      // A failed or slow getFlip must not replace a Purchased date we already painted.
      if (shownFlip && shownFlip.id === id && C.purchaseDateOf(shownFlip)) { toast(e.message, true); return; }
      $app.innerHTML = '<p class="empty">' + esc(e.message) + '</p>';
    });
  }


  function renderDocuments(f, editingId) {
    var host = document.getElementById('tdocs'); if (!host) return;
    if (!Array.isArray(f.documents)) { host.innerHTML = '<div class="card"><p class="empty">Documents turn on with the backend update (1.5.0).</p></div>'; return; }
    var list = f.documents.slice().sort(function (a, b) { return String(a.uploadedAt || '') < String(b.uploadedAt || '') ? 1 : -1; });
    var rows = list.length ? list.map(function (d) {
      var when = d.uploadedAt ? new Date(d.uploadedAt).toLocaleString() : '';
      var who = d.uploadedByName || 'User';
      var editing = editingId && editingId === d.id;
      var title = d.url
        ? '<a class="doclink" href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(d.name || 'Document') + '</a>'
        : esc(d.name || 'Document');
      var meta = editing
        ? '<div class="docrename"><input id="docname" class="docnamein" type="text" maxlength="160" value="' + esc(d.name || '') + '" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Document name"><div class="docrenacts"><button type="button" class="btn sm gold" id="docsave">Save</button><button type="button" class="btn sm" id="doccancel">Cancel</button></div></div>'
        : '<div class="doctitle">' + title + '</div><div class="meta mnote">' + esc(who) + (when ? ' · ' + esc(when) : '') + '</div>';
      return '<div class="docrow' + (editing ? ' editing' : '') + '">' +
        '<div class="docmeta">' + meta + '</div>' +
        '<div class="docacts">' +
          (!editing && d.canDelete ? '<button type="button" class="btn sm" data-de="' + esc(d.id) + '">Edit</button>' : '') +
          (d.downloadUrl ? '<a class="btn sm" href="' + esc(d.downloadUrl) + '" target="_blank" rel="noopener" download>Download</a>' : '') +
          (d.canDelete ? '<button type="button" class="btn sm danger" data-dd="' + esc(d.id) + '">Delete</button>' : '') +
        '</div></div>';
    }).join('') : '<p class="empty">No documents yet. Upload a PDF, JPG or PNG.</p>';
    host.innerHTML = '<div class="card">' + rows +
      '<div class="row" style="margin-top:12px"><button type="button" class="btn sm gold" id="docadd">Upload Document</button>' +
      '<input type="file" id="docfile" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" hidden></div>' +
      '</div>';
    var reload = function () { api('getFlip', { id: f.id }).then(function (g) { f.documents = g.documents; renderDocuments(f); }).catch(fail); };
    var pick = document.getElementById('docfile');
    document.getElementById('docadd').onclick = function () { pick.click(); };
    pick.onchange = function () {
      var file = pick.files && pick.files[0]; pick.value = '';
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) { fail(new Error('Documents must be under 10 MB.')); return; }
      var mime = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : (/\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg'));
      readB64(file).then(function (d) { return api('uploadDocument', { flipId: f.id, name: file.name, mime: mime, data: d }); })
        .then(function () { toast('Document uploaded.'); reload(); }).catch(fail);
    };
    host.querySelectorAll('[data-de]').forEach(function (b) {
      b.onclick = function () { renderDocuments(f, b.dataset.de); };
    });
    var cancel = document.getElementById('doccancel');
    if (cancel) cancel.onclick = function () { renderDocuments(f); };
    var input = document.getElementById('docname');
    var save = document.getElementById('docsave');
    if (input && save) {
      input.focus();
      if (input.select) input.select();
      var saving = false;
      var doSave = function () {
        if (saving) return;
        var name = (input.value || '').replace(/^\s+|\s+$/g, '');
        if (!name) { fail(new Error('Enter a name.')); return; }
        saving = true; save.disabled = true;
        api('renameDocument', { id: editingId, name: name })
          .then(function () { toast('Document renamed.'); reload(); })
          .catch(function (e) { saving = false; save.disabled = false; fail(e); });
      };
      save.onclick = doSave;
      input.onkeydown = function (e) {
        if (e.key === 'Enter') { e.preventDefault(); doSave(); }
        if (e.key === 'Escape') { e.preventDefault(); renderDocuments(f); }
      };
    }
    host.querySelectorAll('[data-dd]').forEach(function (b) {
      b.onclick = function () {
        confirmBox('Delete Document', '<p>Remove this document from the list? The file stays in Drive.</p>', 'Delete', function () {
          api('deleteDocument', { id: b.dataset.dd }).then(function () { toast('Document removed.'); reload(); }).catch(fail);
        });
      };
    });
  }

  // Internal notes: anyone who can see the property can add notes; only the author or the owner edits or deletes. Never in PDFs.
  function renderTNotes(f) {
    var host = document.getElementById('tnotes'); if (!host) return;
    if (!Array.isArray(f.comments)) { host.innerHTML = '<div class="card"><p class="empty">Notes turn on with the backend update (1.4.0).</p></div>'; return; }
    var list = f.comments.slice().sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
    host.innerHTML = '<div class="card"><div class="field"><textarea id="tnew" rows="2" placeholder="Add a note for this property."></textarea></div><div class="row"><button class="btn sm gold" id="tadd">Add Note</button></div>' +
      (list.length ? '<div style="margin-top:12px">' + list.map(function (c) {
        return '<div class="tnote" data-id="' + esc(c.id) + '"><div class="tt">' + esc(c.text) + '</div><div class="tm"><span class="meta mnote">' + esc(c.name || 'User') + ' · ' + new Date(c.updatedAt || c.createdAt).toLocaleString() + (c.updatedAt && c.updatedAt !== c.createdAt ? ' (edited)' : '') + '</span>' +
          (c.canEdit ? '<button data-te="' + esc(c.id) + '">Edit</button><button data-td="' + esc(c.id) + '">Delete</button>' : '') + '</div></div>';
      }).join('') + '</div>' : '') + '</div>';
    var reload = function () { api('getFlip', { id: f.id }).then(function (g) { f.comments = g.comments; renderTNotes(f); }).catch(fail); };
    document.getElementById('tadd').onclick = function () {
      var t = document.getElementById('tnew').value.trim(), b = this; if (!t) return;
      b.disabled = true; api('addComment', { flipId: f.id, text: t }).then(function () { toast('Note added.'); reload(); }).catch(fail).then(function () { b.disabled = false; });
    };
    host.querySelectorAll('[data-te]').forEach(function (b) { b.onclick = function () {
      var c = list.filter(function (x) { return x.id === b.dataset.te; })[0];
      modal('<h2>Edit Note</h2><div class="field"><textarea id="tedit" rows="4">' + esc(c.text) + '</textarea></div><div class="row"><button type="button" class="btn gold" id="tnote-ok">Save</button><button type="button" class="btn" id="tnote-cx">Cancel</button></div>', function (m) {
        m.querySelector('#tnote-cx').onclick = closeModal;
        m.querySelector('#tnote-ok').onclick = function () { api('updateComment', { id: c.id, text: m.querySelector('#tedit').value }).then(function () { closeModal(); toast('Saved.'); reload(); }).catch(fail); };
      });
    }; });
    host.querySelectorAll('[data-td]').forEach(function (b) { b.onclick = function () { confirmBox('Delete Note', '<p>Remove this note?</p>', 'Delete', function () { api('deleteComment', { id: b.dataset.td }).then(function () { toast('Deleted.'); reload(); }).catch(fail); }); }; });
  }

  // Purchase To Payout: cash put in at purchase, who funded what, what the sale closing paid off, and who got paid.
  function payoutCard(p) {
    var ln = function (r, cls, tip) {
      var name = String(r[0] || '');
      var lk = cls === 'tot' || /^(Cash To Purchase|Total Cash Invested|Total To Partners|Net Proceeds|Buying Closing Costs)\b/i.test(name);
      var note = tip || r[2];
      return '<div class="ln' + (cls ? ' ' + cls : '') + (lk ? ' locked' : '') + '"><span class="lnl">' + esc(name) + (lk ? lock('Calculated total — locked') : '') + info(note, 'po:' + plain(name)) + '</span><span class="num">' + (r[1] < 0 ? '<span class="neg">−' + money(-r[1]) + '</span>' : money(r[1])) + '</span></div>';
    };
    var block = function (title, rows, tot, note) {
      if (!rows || !rows.length) return '';
      var body = rows.map(function (r) { return ln(r); }).join('');
      return '<div class="label" style="margin:14px 0 4px">' + esc(title) + '</div><div class="lines">' +
        (body ? '<details class="breakdn"><summary>Breakdown</summary><div class="breakdn-body">' + body + '</div></details>' : '') +
        (tot ? ln(tot, 'tot', note) : '') + '</div>';
    };
    return '<div class="label">' + esc(p.title || 'Purchase To Payout') + info(p.source ? 'Source: ' + p.source : '', 'po:Title') + '</div><div class="grid g2"><div class="card rule"><h2>Invested</h2>' +
      block('At Purchase', p.purchase, p.purchaseTotal) + block('Cash Invested By Partner', p.capital, p.capitalTotal) + '</div>' +
      '<div class="card rule"><h2>' + esc(p.saleTitle || 'Paid Out') + '</h2>' +
      block(p.saleLabel || 'At Sale Closing', p.sale, p.saleNet, p.saleNote) + block(p.paidLabel || 'Paid Out To', p.paid, p.paidTotal) + '</div></div>' +
      '';
  }

  function inviteModal(f) {
    modal('<h2>Invite User To ' + esc(f.address) + '</h2><p class="sub2">They’ll get an email invite and sign in with a one-time code. They only see the properties they’re invited to.</p>' +
      '<div class="field"><label>Email</label><input type="email" id="iem" required></div><div class="field"><label>Name (Optional)</label><input id="inm"></div>' +
      (isOwner() ? '<div class="field"><label>Role On This Flip</label><select id="irl"><option value="member">Member — View Only</option><option value="admin">Admin — Status, Numbers, Invites On This Property</option></select></div>' : '') +
      '<div class="row"><button type="button" class="btn gold" id="invite-ok">Send Invite</button><button type="button" class="btn" id="invite-cx">Cancel</button></div>', function (m) {
      m.querySelector('#invite-cx').onclick = closeModal;
      m.querySelector('#invite-ok').onclick = function () {
        var b = this; b.disabled = true; var rl = document.getElementById('irl');
        api('inviteUser', { flipId: f.id, email: document.getElementById('iem').value, name: document.getElementById('inm').value, role: rl ? rl.value : 'member' })
          .then(function () { closeModal(); toast('Invite sent.'); viewFlip(f.id); }).catch(fail).then(function () { b.disabled = false; });
      };
    });
  }

  var FLIP_FIELDS = [['address', 'Property Address', 'text'], ['city', 'City, State Zip', 'text'], ['purchaseDate', 'Purchase Close Date', 'date'], ['saleDate', 'Sale Close Date', 'date'],
    ['purchasePrice', 'Purchase Price', 'num'], ['loanAmount', 'Loan Amount', 'num'], ['lender', 'Lender', 'text'], ['interestRate', 'Interest Rate (% / year)', 'num'], ['loanStartDate', 'Interest Starts', 'date'], ['loanPayMode', 'Payment', 'paymode'], ['monthlyPayment', 'Monthly Payment', 'num'], ['closingInterest', 'Amount', 'num'], ['estimatedSaleDate', 'Estimated Sell Date', 'date'], ['buyClosingCosts', 'Buying Closing Costs', 'num'],
    ['rehabBudget', 'Rehab Budget', 'num'], ['rehabSpent', 'Rehab Spent', 'num'], ['holdingCosts', 'Holding Costs', 'num'], ['sellingCosts', 'Selling Costs', 'num'],
    ['adjustments', 'Credits', 'num'], ['adjustmentsLabel', 'Credits Label', 'text'],
    ['purchaseCredits', 'Purchase Credits', 'num'],
    ['salePrice', 'Sale Price', 'num'], ['datesNote', 'Date Notes', 'text'], ['notes', 'Property Notes', 'area']];
  var HOLD_FIELDS = [['address', 'Property Address', 'text'], ['city', 'City, State Zip', 'text'], ['purchaseDate', 'Purchase Close Date', 'date'], ['rentalStart', 'Rented Since', 'date'], ['saleDate', 'Sale Close Date', 'date'],
    ['purchasePrice', 'Purchase Price', 'num'], ['buyClosingCosts', 'Closing Costs', 'num'], ['loanAmount', 'Original Loan', 'num'], ['lender', 'Lender', 'text'], ['interestRate', 'Interest Rate (% / year)', 'num'], ['loanBalance', 'Current Loan Balance', 'num'],
    ['rehabBudget', 'Improvements Budget', 'num'], ['rehabSpent', 'Improvements Spent', 'num'], ['currentValue', 'Current Value', 'num'],
    ['monthlyIncome', 'Monthly Income', 'num'], ['monthlyExpenses', 'Monthly Expenses', 'num'], ['monthlyPayment', 'Monthly Payment', 'num'], ['salePrice', 'Sale Price', 'num'], ['datesNote', 'Date Notes', 'text'], ['notes', 'Property Notes', 'area']];
  // Cost-bucket totals come from expense entries (or from (i) line items for closing costs) and are locked on existing deals.
  // On a brand-new property, a typed starting total is saved as one unitemized expense line — existing deals are never rewritten that way.
  var DERIVED = { buyClosingCosts: 'Buying', rehabSpent: 'Rehab', holdingCosts: 'Holding', sellingCosts: 'Selling', otherCosts: 'After Sale' };
  var DERIVED_LABEL = { Buying: 'Buying Closing Costs', Rehab: 'Rehab', Holding: 'Holding Costs', Selling: 'Selling Costs', 'After Sale': 'After-Sale Costs' };
  var DERIVED_CAT = { Buying: 'Closing Costs', Rehab: 'Rehab', Holding: 'Loan Interest', Selling: 'Closing Costs', 'After Sale': 'After Sale' };
  function m2(v) { return money(v); }

  /* ---------- Partners: one row per partner (Name, Profit/Loss % auto or Override, optional note) ---------- */
  function pctTxt(v) { return (Math.round(v * 10000) / 100).toFixed(2) + '%'; }
  function partnerRowsOf(f) { return (f.investors || []).filter(function (i) { return i && !i.payout && !i.meta; }); }
  function showPartnerError(root, err) {
    var el = root && root.querySelector('[data-perr]');
    if (el) { el.hidden = !err; el.textContent = err || ''; }
    if (err) toast(err, true);
    return !!err;
  }
  function partnersHtml(rows, opts) {
    opts = opts || {};
    return '<div class="prt" data-names-only="' + (opts.namesOnly ? '1' : '') + '"><div class="prows"></div>' +
      '<p class="perr" data-perr hidden></p><div class="prt-foot"><button type="button" class="btn sm" data-padd>+ Add Partner</button><div class="prt-tot"><span>Total Cash In' + lock('Sum of each partner’s purchase cash and the expenses they paid — locked') + '</span><b class="num" data-ptot>$0.00</b><span>Split' + lock('Total of the split percentages — must equal 100%') + '</span><b class="num" data-psplit>0.00%</b></div></div></div>';
  }
  // Binds the rows editor inside host. ledger = the property's live ledger (expenses each partner paid). Returns { read() }.
  function bindPartners(host, rows, ledger, opts) {
    opts = opts || {};
    var own = isOwner(), namesOnly = !!opts.namesOnly, list = host.querySelector('.prows');
    // Capital comes only from the expense entries (Purchase Cash entries + the expenses each partner paid), the same
    // numbers the breakdown shows. Older data without Purchase Cash entries falls back to the stored purchase cash.
    var L0 = ledger || {}, fromEntries = !!(L0.purchasePaid && Object.keys(L0.purchasePaid).length);
    var capOf = function (s) { return Math.round((C.ledgerSum(L0.paid, s.name) + (fromEntries ? C.ledgerSum(L0.purchasePaid, s.name) : Number(s.storedPc) || 0)) * 100) / 100; };
    var state = rows.map(function (r) { return { name: r.name || '', storedPc: Number(r.purchaseCash) || 0, split: Number(r.split) || 0, auto: r.splitMode === 'auto', note: r.note || '', orig: r }; });
    // Leave an empty list empty: a blank placeholder row looked like a 100% partner and could confuse a save.
    function calc() {
      var rs = state.map(function (s) { return { name: s.name, capital: capOf(s), split: s.split, splitMode: s.auto ? 'auto' : 'manual' }; });
      return C.splitsOf(rs);
    }
    function draw() {
      var live = calc();
      list.innerHTML = state.map(function (s, i) {
        var lv = live[i];
        return '<div class="prow" data-i="' + i + '">' +
          '<label class="pf pn"><span>Name</span><input data-f="name" value="' + esc(s.name) + '" placeholder="Partner name" autocomplete="off"></label>' +
          '<label class="pf"><span>Profit/Loss %' + (s.auto ? info('Automatic: this partner’s share of the partners’ total cash in (their Purchase Cash and expense entries)') : info('Manual split: an agreed percentage typed in, not the cash share')) + '</span>' +
            '<input data-f="split" inputmode="decimal" ' + (s.auto || !own ? 'readonly tabindex="-1" class="ro" ' : '') + 'value="' + esc(pctTxt(lv.split)) + '"></label>' +
          '<div class="pacts">' + (own ? '<label class="ovr"><input type="checkbox" data-f="ovr"' + (s.auto ? '' : ' checked') + '> Override</label>' : '') +
            (namesOnly ? '' : '<button type="button" class="pnb' + (s.note ? '' : ' add') + '" data-pnote aria-label="' + (s.note ? 'Edit note' : 'Add note') + '">' + (s.note ? 'i' : '+') + '</button>') +
            '<button type="button" class="prm" data-prm aria-label="Remove partner">×</button></div>' +
          '<textarea class="pnote" data-f="note" rows="2" placeholder="Optional note (shows behind an (i))" hidden>' + esc(s.note) + '</textarea></div>';
      }).join('');
      var tot = live.reduce(function (t, r) { return t + r.capital; }, 0), sp = live.reduce(function (t, r) { return t + r.split; }, 0);
      host.querySelector('[data-ptot]').textContent = m2(tot);
      var ps = host.querySelector('[data-psplit]'); ps.textContent = pctTxt(sp); ps.classList.toggle('neg', Math.abs(sp - 1) > 0.00005);
    }
    host.addEventListener('input', function (e) {
      var row = e.target.closest('.prow'); if (!row) return; var s = state[+row.dataset.i], k = e.target.dataset.f;
      if (k === 'name') s.name = e.target.value; else if (k === 'note') s.note = e.target.value;
      else if (k === 'split') s.split = C.n(e.target.value) / 100;
      if (k === 'note') return;
      // refresh the computed boxes without stealing focus
      var live = calc();
      host.querySelectorAll('.prow').forEach(function (r, i) {
        var caps = r.querySelectorAll('input.ro'); var lv = live[i];
        caps.forEach(function (el) { if (el.dataset.f === 'split' && state[i].auto) el.value = pctTxt(lv.split); });
      });
      var tot = live.reduce(function (t, r) { return t + r.capital; }, 0), sp = live.reduce(function (t, r) { return t + r.split; }, 0);
      host.querySelector('[data-ptot]').textContent = m2(tot); var ps = host.querySelector('[data-psplit]'); ps.textContent = pctTxt(sp); ps.classList.toggle('neg', Math.abs(sp - 1) > 0.00005);
    });
    host.addEventListener('change', function (e) {
      var row = e.target.closest('.prow'); if (!row) return; var s = state[+row.dataset.i];
      if (e.target.dataset.f === 'ovr') { if (e.target.checked) { s.split = calc()[+row.dataset.i].split; s.auto = false; } else s.auto = true; draw(); }
    });
    host.addEventListener('click', function (e) {
      if (e.target.closest('[data-padd]')) { state.push({ name: '', storedPc: 0, split: 0, auto: true, note: '' }); draw(); var ins = host.querySelectorAll('.prow input[data-f=name]'); ins[ins.length - 1].focus(); return; }
      var rm = e.target.closest('[data-prm]'); if (rm) { state.splice(+rm.closest('.prow').dataset.i, 1); draw(); return; }
      var nb = e.target.closest('[data-pnote]'); if (nb) { e.stopPropagation(); var ta = nb.closest('.prow').querySelector('.pnote'); ta.hidden = !ta.hidden; if (!ta.hidden) ta.focus(); }
    }, true);
    draw();
    return {
      // Rows to store, or an error. Unchanged rows keep their exact stored split (e.g. 1/3), so the math doesn't move.
      read: function () {
        var live = calc(), out = [], sp = 0;
        for (var i = 0; i < state.length; i++) {
          var s = state[i]; if (!s.name.trim()) continue;
          // purchaseCash is sent unchanged only so backend 1.4.0 keeps working until 1.4.2 is deployed (1.4.2 reads entries).
          var o = { name: s.name.trim(), purchaseCash: Math.round((Number(s.storedPc) || 0) * 100) / 100, split: live[i].split, note: s.note.trim(), capital: Math.round(live[i].capital * 100) / 100 };
          if (!s.auto && s.orig && s.orig.splitMode !== 'auto' && Math.abs(pctTxtN(s.orig.split) - pctTxtN(s.split)) < 1e-9) o.split = Number(s.orig.split);
          if (s.auto) o.splitMode = 'auto';
          sp += o.split; out.push(o);
        }
        if (!out.length) return { rows: [] };
        if (Math.abs(sp - 1) > 0.0001) return { error: 'The profit/loss splits add up to ' + pctTxt(sp) + '. They must total 100%.' };
        return { rows: out };
      }
    };
  }
  function pctTxtN(v) { return Math.round(Number(v) * 10000) / 100; }
  function sameRows(a, b) {
    var k = function (r) { return r.map(function (x) { return [x.name, Math.round(Number(x.purchaseCash != null ? x.purchaseCash : x.capital) * 100), x.splitMode === 'auto' ? 'a' : pctTxtN(x.split), x.note || ''].join('|'); }).join('\n'); };
    return k(a) === k(b);
  }
  function withMeta(f, rows) { var pm = (f.investors || []).filter(function (i) { return i && i.payout; })[0]; return pm ? rows.concat([{ payout: { source: pm.payout.source || '' } }]) : rows; }
  /** Required partners popup (moving a flip to In Escrow, or turning an estimate into a flip). Names first; % auto. */
  function partnersPrompt(f, title, okLabel, onDone, onCancel) {
    var rows = partnerRowsOf(f);
    modal('<h2>' + esc(title) + '</h2><p class="sub2">' + esc(f.address || '') + '</p><div class="field"><label>Partners</label>' + partnersHtml(rows, { namesOnly: true }) + '</div>' +
      '<div class="row"><button type="button" class="btn gold" id="ppr-ok">' + esc(okLabel) + '</button>' + (onCancel ? '<button type="button" class="btn" id="ppr-cx">Cancel</button>' : '') + '</div>', function (m) {
      m.onclick = null;   // required: tapping outside does not close it
      var P = bindPartners(m.querySelector('.prt'), rows, f.ledger, { namesOnly: true });
      var cx = m.querySelector('#ppr-cx'); if (cx) cx.onclick = function () { closeModal(); onCancel(); };
      m.querySelector('#ppr-ok').onclick = function () {
        var r = P.read(); if (showPartnerError(m, r.error)) return;
        var b = this; b.disabled = true;
        var savedRows = withMeta(f, r.rows);
        var send = sameRows(rows, r.rows) ? Promise.resolve(null) : api('updateFlip', { id: f.id, flip: { investors: savedRows } });
        send.then(function (saved) {
          closeModal();
          expensesChanged();
          var investors = (saved && saved.investors && saved.investors.length) ? saved.investors : savedRows;
          if (onDone) onDone({ investors: investors });
        }).catch(function (e) { fail(e); b.disabled = false; });
      };
    });
  }

  function investorsPrompt(f) {
    var g = f.ledger ? C.live(f) : f;
    var rows = partnerRowsOf(g);
    modal('<h2>Investors</h2><p class="sub2">' + esc(f.address || '') + '. Add or remove partners and set each split. The percentages must add up to 100%.</p>' +
      '<div class="field"><label>Partners / Investors</label>' + partnersHtml(rows) + '</div>' +
      '<div class="row"><button type="button" class="btn gold" id="invs-ok">Save</button><button type="button" class="btn" id="invs-cx">Cancel</button></div>', function (m) {
      var P = bindPartners(m.querySelector('.prt'), rows, g.ledger);
      m.querySelector('#invs-cx').onclick = closeModal;
      m.querySelector('#invs-ok').onclick = function () {
        var pr = P.read(); if (showPartnerError(m, pr.error)) return;
        if (sameRows(rows, pr.rows)) { closeModal(); toast('No changes.'); return; }
        var btn = this; btn.disabled = true;
        var savedRows = withMeta(f, pr.rows);
        api('updateFlip', { id: f.id, flip: { investors: savedRows } })
          .then(function (saved) { expensesChanged(); closeModal(); toast('Investors saved.'); viewFlip(f.id, { investors: (saved && saved.investors) || savedRows }); })
          .catch(fail).then(function () { btn.disabled = false; });
      };
    });
  }
  function bindInvestors(f) {
    var b = document.getElementById('invs'); if (b) b.onclick = function () { investorsPrompt(f); };
  }
  function closingItemsOf(f, kind) {
    return (PXC[f.id] || []).filter(function (e) { return C.phaseOf(e) === kind; });
  }
  function openClosingItems(f, kind) {
    var label = kind === 'Selling' ? 'Selling Closing Costs' : (isHolding(f) ? 'Closing Costs' : 'Buying Closing Costs');
    var own = isOwner();
    var load = function (reopen) {
      Promise.all([expensesQ(), loadFlips()]).then(function (res) {
        EX.cats = res[0].categories || EX.cats || [];
        EX.props = res[1] || EX.props || [];
        PXC[f.id] = res[0].items.filter(function (e) { return e.linkId === f.id; });
        var items = closingItemsOf(f, kind);
        var tot = items.reduce(function (s, e) { return s + e.amount; }, 0);
        modal('<h2>' + esc(label) + '</h2><p class="sub2">' + esc(f.address) + '. These line items add up to the locked total. Add, edit or remove them here.</p>' +
          '<div class="card tblwrap"><table class="t"><thead><tr><th>Date</th><th>Payee</th><th>Category</th><th class="r">Amount</th>' + (own ? '<th></th>' : '') + '</tr></thead><tbody>' +
          (items.length ? items.map(function (e) {
            return '<tr><td>' + (fmtDate(e.date) || '—') + '</td><td><b>' + esc(e.payee) + '</b>' + (notesOf(e) ? '<div class="meta">' + esc(notesOf(e)) + '</div>' : '') + '</td><td>' + esc(e.category) + '</td><td class="r num">' + money(e.amount) + '</td>' +
              (own ? '<td class="r"><button type="button" class="btn sm" data-ce="' + esc(e.id) + '">Edit</button> <button type="button" class="btn sm danger" data-cd="' + esc(e.id) + '">Remove</button></td>' : '') + '</tr>';
          }).join('') : '<tr><td colspan="' + (own ? 5 : 4) + '" class="empty">No line items yet. The total stays $0.00 until you add one.</td></tr>') +
          '</tbody></table></div>' +
          '<div class="spread" style="margin-top:12px;align-items:center"><div><span class="meta">Total</span>' + lock('Sum of the line items — locked') + ' <b class="num">' + money(tot) + '</b></div>' +
          (own ? '<div class="row"><button type="button" class="btn gold" id="cadd">Add Line Item</button><button type="button" class="btn" id="close-done">Done</button></div>' : '<button type="button" class="btn" id="close-done">Close</button>') + '</div>', function (m) {
          m.querySelector('#close-done').onclick = function () { closeModal(); refreshFlipView(f.id); };
          var add = m.querySelector('#cadd');
          if (add) add.onclick = function () { closeModal(); editExpense({ date: todayISO(), payee: '', category: 'Closing Costs', amount: '', method: '', phase: kind, linkType: 'flip', linkId: f.id }, f, { phase: kind, after: function () { refreshFlipView(f.id, function () { openClosingItems(f, kind); }); } }); };
          m.querySelectorAll('[data-ce]').forEach(function (b) { b.onclick = function () { var row = items.filter(function (e) { return e.id === b.dataset.ce; })[0]; closeModal(); editExpense(row, f, { after: function () { refreshFlipView(f.id, function () { openClosingItems(f, kind); }); } }); }; });
          m.querySelectorAll('[data-cd]').forEach(function (b) { b.onclick = function () { confirmBox('Remove Line Item', '<p>Remove this line from ' + esc(label) + '? The locked total will update right away.</p>', 'Remove', function () { api('deleteExpense', { id: b.dataset.cd }).then(function () { toast('Removed.'); refreshFlipView(f.id, function () { openClosingItems(f, kind); }); }).catch(fail); }); }; });
        });
      }).catch(fail);
    };
    load();
  }


  function unitsHtml() {
    return '<div class="uedit" id="ed-units"><div class="urows"></div><button type="button" class="btn sm" data-uadd>+ Add Unit</button></div>';
  }
  function bindUnits(host, units) {
    units = (units || []).map(function (u) { return { name: u.name || '', rent: u.rent, rentalStart: u.rentalStart || '', deposit: u.deposit }; });
    if (!units.length) units = [{ name: '', rent: '', rentalStart: '', deposit: '' }];
    var box = host.querySelector('.urows');
    function draw() {
      box.innerHTML = units.map(function (u, i) {
        return '<div class="urow" data-ui="' + i + '">' +
          '<label>Unit<input type="text" data-uf="name" value="' + esc(u.name) + '" placeholder="Unit A"></label>' +
          '<label>Monthly Rent<input type="text" inputmode="decimal" data-uf="rent" value="' + esc(u.rent === 0 || u.rent ? String(u.rent) : '') + '" placeholder="0.00"></label>' +
          '<label>Rented Since<input type="date" data-uf="rentalStart" value="' + esc(u.rentalStart || '') + '"></label>' +
          '<label>Deposit<input type="text" inputmode="decimal" data-uf="deposit" value="' + esc(u.deposit === 0 || u.deposit ? String(u.deposit) : '') + '" placeholder="Optional"></label>' +
          '<button type="button" class="btn sm" data-udel aria-label="Remove unit">Remove</button>' +
          '</div>';
      }).join('');
      box.querySelectorAll('.urow').forEach(function (row) {
        var i = +row.getAttribute('data-ui');
        row.querySelectorAll('[data-uf]').forEach(function (el) {
          el.oninput = el.onchange = function () { units[i][el.getAttribute('data-uf')] = el.value; syncDerived(); };
        });
        var rm = row.querySelector('[data-udel]');
        if (rm) rm.onclick = function () { units.splice(i, 1); if (!units.length) units.push({ name: '', rent: '', rentalStart: '', deposit: '' }); draw(); syncDerived(); };
      });
    }
    function read() {
      return units.map(function (u) {
        var o = { name: String(u.name || '').trim(), rent: C.n(u.rent), rentalStart: String(u.rentalStart || '').slice(0, 10) };
        if (u.deposit !== '' && u.deposit != null) o.deposit = C.n(u.deposit);
        return o;
      }).filter(function (u) { return u.name || u.rent || u.rentalStart; });
    }
    function syncDerived() {
      var rows = read(), inc = 0, starts = [];
      rows.forEach(function (u) { inc += u.rent; if (u.rentalStart) starts.push(u.rentalStart); });
      starts.sort();
      var root = host.closest('#edpanel') || host.closest('.modal') || document;
      var incEl = root.querySelector('[data-k="monthlyIncome"]');
      var startEl = root.querySelector('[data-k="rentalStart"]');
      if (rows.length) {
        if (incEl) { incEl.value = money(inc); incEl.readOnly = true; incEl.classList.add('ro'); incEl.tabIndex = -1; }
        if (startEl) { startEl.value = starts[0] || ''; startEl.readOnly = true; startEl.classList.add('ro'); startEl.tabIndex = -1; }
      } else {
        if (incEl) { incEl.readOnly = false; incEl.classList.remove('ro'); incEl.tabIndex = 0; }
        if (startEl) { startEl.readOnly = false; startEl.classList.remove('ro'); startEl.tabIndex = 0; }
      }
    }
    var add = host.querySelector('[data-uadd]');
    if (add) add.onclick = function () { units.push({ name: '', rent: '', rentalStart: '', deposit: '' }); draw(); };
    draw();
    syncDerived();
    return { read: read };
  }

  function editFlip(f, kind, opts) {
    opts = opts || {};
    var isNew = !f; f = f || { investors: [], kind: kind || 'flip' };
    var hold = isHolding(f), FIELDS = hold ? HOLD_FIELDS : FLIP_FIELDS, SL = statusesOf(f);
    var own = isOwner(), led = !isNew && !!f.ledger;
    var g = led ? C.live(f) : f;
    var rows = partnerRowsOf(g);
    var cashIn = led ? g.cashInvested : null;
    var host = opts.host;
    var html = '<h2>' + (isNew ? (hold ? 'New Holding' : 'New Flip') : 'Edit') + '</h2><p class="sub2">' + (led ? 'Type the base inputs (price, loan, rate, sale, rent, budget, dates). Cost totals are locked and come from expenses or the (i) line items on the Numbers card. Click an (i) on this page to add or edit its note. Remove Property is at the bottom.' : 'Enter the property, loan and dates. You can type a starting cost total; it is saved as one unitemized expense line you can break out later.') + '</p><div class="calcgrid">' + FIELDS.map(function (x) {
      var k = x[0], typ = x[2], der = DERIVED[k], ro = led && der, v = (led && der) ? g[k] : f[k];
      var unitLocked = hold && !isNew && C.unitsOf && C.unitsOf(f).length && (k === 'monthlyIncome' || k === 'rentalStart');
      if (unitLocked) ro = true;
      if (typ === 'num' && v !== '' && v != null) v = (k === 'interestRate') ? String(v) : m2(v);
      var closeK = (!isNew && led && k === 'buyClosingCosts') ? 'Buying' : (!isNew && led && k === 'sellingCosts') ? 'Selling' : '';
      var lab = x[1] + (closeK ? closeInfo(closeK, x[1]) : (der ? lock('Total of this property’s expense entries — locked. Edit them via the (i) on Buying/Selling Closing Costs, or in Expenses.') + info(led ? 'Locked total of this property’s expense entries. Use (i) on the Numbers card for closing-cost line items, or Expenses for rehab, holding and other costs.' : 'On a new property, a typed total is saved as one unitemized expense line you can break out later.') : (unitLocked ? lock(k === 'monthlyIncome' ? 'Sum of unit rents — locked' : 'Earliest unit rented-since date — locked') : '')));
      var loanK = (k === 'loanPayMode' || k === 'monthlyPayment' || k === 'closingInterest' || k === 'estimatedSaleDate');
      var box = loanK ? 'field" data-loan-field="' + k : 'field';
      if (typ === 'area') return '<div class="field" style="grid-column:1/-1"><label>' + lab + '</label><textarea data-k="' + k + '" rows="2">' + esc(v == null ? '' : v) + '</textarea></div>';
      if (typ === 'paymode') {
        var mode = String(v || '');
        return '<div class="' + box + '"><label>' + lab + '</label><select data-k="loanPayMode"><option value=""' + (mode ? '' : ' selected') + '></option><option value="monthly"' + (mode === 'monthly' ? ' selected' : '') + '>Monthly</option><option value="closing"' + (mode === 'closing' ? ' selected' : '') + '>At Closing</option></select></div>';
      }
      return '<div class="' + box + '"><label>' + lab + '</label><input data-k="' + k + '" type="' + (typ === 'date' ? 'date' : 'text') + '" ' + (typ === 'num' ? 'inputmode="decimal"' : '') + (ro ? ' readonly tabindex="-1" class="ro"' : '') + ' value="' + esc(v == null ? '' : v) + '"></div>';
    }).join('') + (!hold ? '<div class="field" data-loan-field="est"><label><span id="ed-estloan-lab">Est. Loan Payments</span>' + lock('From the payment, rate, or amount and the estimated sell date — locked') + '</label><input id="ed-estloan" class="ro" readonly tabindex="-1" value=""></div>' : '') + (led ? '<div class="field"><label>Cash Invested' + lock('Each partner’s purchase cash plus the expenses they paid, live from the expense entries — locked') + info('Each partner’s purchase cash plus the expenses they paid, live from the expense entries') + '</label><input class="ro" readonly tabindex="-1" value="' + esc(m2(cashIn)) + '"></div>' : '') + '</div>' +
      (hold ? '<div class="field" style="grid-column:1/-1"><label>Units</label>' + unitsHtml() + '</div>' : '') +
      (isNew ? '<div class="field"><label>Status</label><select id="ed-status">' + SL.map(function (st) { return '<option' + (st === (hold ? 'Owned' : 'Active') ? ' selected' : '') + '>' + st + '</option>'; }).join('') + '</select></div>' : '') +
      '<div class="field"><label>Partners</label>' + partnersHtml(rows) + '</div>' +
      '<div class="row"><button type="button" class="btn gold" id="ed-save">Save</button>' + (host ? '' : '<button type="button" class="btn" id="ed-cancel">Cancel</button>') + '</div>' +
      (!isNew && own ? '<p class="meta" style="margin-top:16px"><button type="button" class="btn sm danger" id="ed-rmprop">Remove Property</button> Soft-deletes this ' + (hold ? 'holding' : 'flip') + '. Expense rows stay in the ledger unless you delete them separately.</p>' : '');
    var bind = function (root) {
      var P = bindPartners(root.querySelector('.prt'), rows, g.ledger);
      var U = hold ? bindUnits(root.querySelector('#ed-units') || root, C.unitsOf ? C.unitsOf(f) : (f.units || [])) : null;
      var syncLoanPay = function () {
        var aEl = root.querySelector('[data-k="loanAmount"]'), bEl = root.querySelector('[data-k="loanBalance"]');
        var on = C.n(aEl ? aEl.value : f.loanAmount) > 0 || C.n(bEl ? bEl.value : f.loanBalance) > 0;
        var modeEl = root.querySelector('[data-k="loanPayMode"]');
        var mode = modeEl ? modeEl.value : (hold ? 'monthly' : '');
        var sold = f.status === 'Sold';
        root.querySelectorAll('[data-loan-field]').forEach(function (el) {
          var k = el.getAttribute('data-loan-field'), show = on;
          if (hold) show = on && k === 'monthlyPayment';
          else if (k === 'monthlyPayment') show = on && mode === 'monthly' && !sold;
          else if (k === 'closingInterest') show = on && mode === 'closing' && !sold;
          else if (k === 'estimatedSaleDate' || k === 'est') show = on && (mode === 'monthly' || mode === 'closing') && !sold;
          else if (k === 'loanPayMode') show = on && !sold;
          el.style.display = show ? '' : 'none';
        });
        var estEl = root.querySelector('#ed-estloan'), labEl = root.querySelector('#ed-estloan-lab');
        if (labEl) labEl.textContent = mode === 'closing' ? 'Loan Interest' : 'Est. Loan Payments';
        if (estEl && C.estimatedLoanCostOf) {
          var draft = {};
          Object.keys(f).forEach(function (k) { draft[k] = f[k]; });
          root.querySelectorAll('[data-k]').forEach(function (el) { draft[el.dataset.k] = el.value; });
          var est = C.estimatedLoanCostOf(draft, todayISO());
          estEl.value = est ? m2(est) : '';
        }
      };
      ['loanAmount', 'loanBalance', 'loanPayMode', 'monthlyPayment', 'closingInterest', 'estimatedSaleDate', 'interestRate', 'purchaseDate'].forEach(function (k) {
        var el = root.querySelector('[data-k="' + k + '"]');
        if (el) { el.addEventListener('input', syncLoanPay); el.addEventListener('change', syncLoanPay); }
      });
      syncLoanPay();
      var cx = root.querySelector('#ed-cancel');
      if (cx) cx.onclick = function () { if (host) exitEditMode(f); else closeModal(); };
      var rm = root.querySelector('#ed-rmprop');
      if (rm) rm.onclick = function () {
        modal('<h2>Remove Property</h2><p class="sub2">Soft-delete <b>' + esc(f.address) + '</b>? It will disappear from Flips and Holdings. This does not edit other deals.</p>' +
          '<label class="check" style="margin:12px 0"><input type="checkbox" id="rm-exps"> Also soft-delete this property’s expense entries (off by default)</label>' +
          '<div class="row"><button type="button" class="btn gold danger" id="rm-ok">Remove</button><button type="button" class="btn" id="rm-cx">Cancel</button></div>', function (m) {
          m.querySelector('#rm-cx').onclick = closeModal;
          m.querySelector('#rm-ok').onclick = function () {
            var alsoEx = !!(m.querySelector('#rm-exps') && m.querySelector('#rm-exps').checked);
            closeModal();
            var dest = hold ? '#/holdings' : (f.status === 'Sold' ? '#/archive' : '#/flips');
            var done = function (nEx) {
              pageEdit = false; expensesChanged(); toast(nEx ? 'Removed, including ' + nEx + ' expense entr' + (nEx === 1 ? 'y' : 'ies') + '.' : 'Removed.');
              if (location.hash === dest) { if (hold) viewHoldings(); else viewFlips(f.status === 'Sold'); }
              else location.hash = dest;
            };
            api('deleteFlip', { id: f.id }).then(function () {
              if (!alsoEx) return done(0);
              return expensesQ().then(function (res) {
                var rows = (res.items || []).filter(function (e) { return e.linkId === f.id && String(e.deleted) !== '1'; });
                return rows.reduce(function (p0, e) { return p0.then(function () { return api('deleteExpense', { id: e.id }); }); }, Promise.resolve()).then(function () { return done(rows.length); });
              });
            }).catch(fail);
          };
        });
      };
      root.querySelector('#ed-save').onclick = function () {
        var btn = this, body = {}; root.querySelectorAll('[data-k]').forEach(function (el) { if (!el.readOnly) body[el.dataset.k] = el.value; });
        Object.keys(body).forEach(function (k) { if (/^\$|^−\$|^-\$/.test(body[k])) body[k] = String(C.n(String(body[k]).replace('−', '-'))); });
        var bootstrap = {};
        if (isNew) {
          Object.keys(DERIVED).forEach(function (k) {
            if (body.hasOwnProperty(k) && Math.abs(C.n(body[k])) >= 0.01) bootstrap[k] = C.n(body[k]);
          });
        }
        Object.keys(DERIVED).forEach(function (k) { delete body[k]; });
        delete body.cashInvested;
        var pr = P.read(); if (showPartnerError(root, pr.error)) return;
        if (isNew || !sameRows(rows, pr.rows)) body.investors = withMeta(f, pr.rows);
        if (U) {
          var unitRows = U.read();
          body.units = unitRows;
          if (unitRows.length) {
            body.monthlyIncome = unitRows.reduce(function (s, u) { return s + C.n(u.rent); }, 0);
            var starts = unitRows.map(function (u) { return u.rentalStart; }).filter(Boolean).sort();
            if (starts.length) body.rentalStart = starts[0];
          }
        }
        var nst = root.querySelector('#ed-status'); if (nst) body.status = nst.value;
        if (isNew) body.kind = hold ? 'holding' : 'flip';
        btn.disabled = true;
        (isNew ? api('createFlip', { flip: body }) : api('updateFlip', { id: f.id, flip: body })).then(function (r) {
          var keys = Object.keys(bootstrap);
          if (!keys.length) return r;
          return keys.reduce(function (p0, k) {
            return p0.then(function () {
              var phase = DERIVED[k], e = { date: body.purchaseDate || todayISO(), payee: DERIVED_LABEL[phase] + ' (unitemized)', category: DERIVED_CAT[phase],
                amount: bootstrap[k], method: '', paidBy: '', phase: phase, atSale: '0', notes: 'Entered as a starting total when the property was created', linkType: 'flip', linkId: r.id };
              e.notes = tagNotes(e.paidBy, e.phase, false, e.notes);
              return api('saveExpense', { expense: e });
            });
          }, Promise.resolve()).then(function () { return r; });
        }).then(function (r) {
          expensesChanged();
          if (!host) closeModal();
          toast(Object.keys(bootstrap).length ? 'Saved. Starting cost totals were added as expense line items you can break out later.' : 'Saved.');
          var ov = {};
          if (body.investors) ov.investors = body.investors;
          if (r && r.investors && r.investors.length) ov.investors = r.investors;
          if (!hold && isNew && (r.status === 'Rehab' || r.status === 'Sold' || r.status === 'In Escrow')) {
            whenFlipRendered(function (shown) {
              if (r.status === 'In Escrow') partnersPrompt(shown, 'Who Are The Partners?', 'Save And Move To In Escrow', function (pov) { expensesChanged(); viewFlip(shown.id, pov); }, function () {});
              else if (r.status === 'Rehab') purchaseFiguresPrompt(shown, function (data) { savePurchaseClosing(shown, data, null, fail); }, function () {});
              else if (r.status === 'Sold') sellingCostsPrompt(shown, function (data) { saveSaleClosing(shown, data, null, fail); }, function () {});
            });
          }
          location.hash = '#/flip/' + r.id;
          viewFlip(r.id, Object.keys(ov).length ? ov : null);
        }).catch(fail).then(function () { btn.disabled = false; });
      };
    };
    if (host) { host.innerHTML = html; bind(host); }
    else modal(html, function (m) { bind(m); });
  }


  /* ---------- inventory ---------- */
  function renderInventory(type, pid, items, can) {
    var box = document.getElementById('invlist'); if (!box) return;
    var total = items.reduce(function (s, i) { return s + i.quantity * i.unitPrice; }, 0);
    box.innerHTML = '<div class="card">' + (items.length ? '<div class="tblwrap"><table class="t"><thead><tr><th>Material</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Total</th><th>Item #</th><th>Notes</th>' + (can ? '<th></th>' : '') + '</tr></thead><tbody>' +
      items.map(function (i) { return '<tr><td>' + (i.link ? '<a href="' + esc(i.link) + '" target="_blank" rel="noopener">' + esc(i.material) + '</a>' : esc(i.material)) + '</td><td class="r num">' + i.quantity + '</td><td class="r num">' + money(i.unitPrice) + '</td><td class="r num">' + money(i.quantity * i.unitPrice) + '</td><td class="meta">' + esc(i.sku) + '</td><td class="meta">' + esc([i.status, i.notes].filter(Boolean).join(' · ')) + '</td>' +
        (can ? '<td class="r"><button class="btn sm" data-ie="' + esc(i.id) + '">Edit</button> <button class="btn sm danger" data-id2="' + esc(i.id) + '">Delete</button></td>' : '') + '</tr>'; }).join('') +
      '</tbody></table></div><p class="sub2" style="margin:10px 0 0">Total <b class="num">' + money(total) + '</b></p>' : '<p class="empty">No items yet.</p>') +
      (can ? '<div class="row" style="margin-top:12px"><button class="btn gold" id="addinv">Add Inventory Needs List Item</button></div>' : '') + '</div>';
    var edit = function (item) {
      item = item || {};
      modal('<h2>' + (item.id ? 'Edit Item' : 'Add Inventory Needs List Item') + '</h2><div class="calcgrid">' +
        [['material', 'Material'], ['quantity', 'Quantity'], ['unitPrice', 'Price Per Unit'], ['sku', 'Item / Internet #'], ['link', 'Link (https://…)'], ['status', 'Status (e.g. Purchased)']].map(function (x) { return '<div class="field"><label>' + x[1] + '</label><input data-k="' + x[0] + '" value="' + esc(item[x[0]] == null ? '' : item[x[0]]) + '"></div>'; }).join('') +
        '</div><div class="field"><label>Notes</label><input data-k="notes" value="' + esc(item.notes || '') + '"></div><div class="row"><button type="button" class="btn gold" id="inv-ok">Save</button><button type="button" class="btn" id="inv-cx">Cancel</button></div>', function (m) {
        m.querySelector('#inv-cx').onclick = closeModal;
        m.querySelector('#inv-ok').onclick = function () {
          var b = { id: item.id || '', parentType: type, parentId: pid }; document.querySelectorAll('#modal [data-k]').forEach(function (el) { b[el.dataset.k] = el.value; });
          api('saveInventory', { item: b }).then(function () { closeModal(); return api('listInventory', { parentType: type, parentId: pid }); }).then(function (list) { renderInventory(type, pid, list, can); toast('Saved.'); }).catch(fail);
        };
      });
    };
    var add = document.getElementById('addinv'); if (add) add.onclick = function () { edit(null); };
    box.querySelectorAll('[data-ie]').forEach(function (b) { b.onclick = function () { edit(items.filter(function (i) { return i.id === b.dataset.ie; })[0]); }; });
    box.querySelectorAll('[data-id2]').forEach(function (b) { b.onclick = function () { api('deleteInventory', { id: b.dataset.id2 }).then(function () { return api('listInventory', { parentType: type, parentId: pid }); }).then(function (list) { renderInventory(type, pid, list, can); }).catch(fail); }; });
  }

  /* ---------- calculator ---------- */
  var CALC_FIELDS = [
    ['Property', [['address', 'Property Address', 'text']]],
    ['Financing & Dates', [['loanAmount', 'Loan Amount ($)'], ['interestRate', 'Interest Rate (%/yr)'], ['pointsPct', 'Points (%)'], ['originationFee', 'Origination / Lender Fees ($)'], ['lender', 'Lender', 'text'], ['fundingDate', 'Purchase / Close Date', 'date'], ['holdMonths', 'Hold (Months)'], ['payoffDate', 'Projected Sale Date', 'date', 'Auto'], ['daysHeld', 'Or Days Held']]],
    ['Buying Closing Costs', [['buyEscrowPct', 'Escrow Fee (% Of Price)', '', '', 'pp'], ['buyTitlePct', 'Title / Lender Policy (% Of Price)', '', '', 'pp'], ['buyLoanDocs', 'Loan Docs / Processing ($)'], ['buyRecording', 'Recording ($)'], ['buyCourier', 'Courier ($)'], ['buyNotary', 'Notary ($)'], ['wireFees', 'Wire Fees ($)'], ['buyClosing', 'Other Buying Costs ($)'], ['insurancePrepaid', 'Prepaid Insurance, 12 Mo ($)', '', 'Auto'], ['taxProration', 'Tax Proration At Purchase ($)', '', 'Auto'], ['taxIsCredit', 'Typed Purchase Proration Is A Credit', 'bool'], ['hoaAtPurchase', 'HOA At Purchase ($)'], ['purchaseRefund', 'Escrow Refund After Close ($)']]],
    ['Rehab', [['rehabBudget', 'Rehab Budget ($)'], ['contingencyPct', 'Contingency (%)']]],
    ['Holding Costs', [['taxRatePct', 'Property Tax Rate (%/yr)'], ['insuranceAnnual', 'Insurance ($/yr)'], ['utilitiesMonthly', 'Utilities ($/mo)'], ['propertyTaxes', 'Property Taxes Override ($)', '', 'Auto'], ['insuranceHold', 'Insurance Override ($)', '', 'Auto'], ['utilities', 'Utilities Override ($)', '', 'Auto'], ['hoaHold', 'HOA During Hold ($)'], ['otherHold', 'Other Holding ($)'], ['interestOutOfPocket', 'Interest Paid Monthly Out Of Pocket', 'bool']]],
    ['Selling Costs', [['listingPct', 'Listing Commission (%)', '', '', 'sp'], ['buyerPct', 'Buyer Commission (%)', '', '', 'sp'], ['sellEscrowPct', 'Escrow Fee (% Of Sale)', '', '', 'sp'], ['sellTitlePct', 'Owner’s Title Policy (% Of Sale)', '', '', 'sp'], ['sellRecording', 'Recording ($)'], ['nhd', 'NHD Report ($)'], ['homeWarranty', 'Home Warranty ($)'], ['sellNotary', 'Notary ($)'], ['countyTTper1k', 'County Transfer Tax ($ Per $1,000)', '', '', 'tt'], ['cityTTper1k', 'City Transfer Tax ($ Per $1,000)', '', '', 'tt'], ['sellWire', 'Wire Fees ($)'], ['sellEscrow', 'Other Selling Closing ($)'], ['buyerCredits', 'Buyer Credits ($)'], ['miscSelling', 'Marketing / Misc ($)'], ['sellTaxProration', 'Tax Proration At Sale ($, Negative = Credit)', '', 'Auto']]]
  ];
  // The two numbers that drive a deal sit on top of the calculator; everything else is grouped below.
  var CALC_TOP = [['purchasePrice', 'Purchase Price'], ['salePrice', 'ARV Sales Price']];
  // Holding defaults: tax 1.2%/yr of price; insurance $2,382/yr (Argonne's Bamboo policy, 4/10/2026 statement); utilities $150/mo (Argonne SCE ~$136 + water).
  var CALC_DEFAULTS = { interestRate: 8, pointsPct: 1.5, taxIsCredit: true, autoProrations: true, holdMonths: 6, contingencyPct: 10, listingPct: 0, buyerPct: 2, taxRatePct: 1.2, insuranceAnnual: 2382, utilitiesMonthly: 150 };
  // Itemized closing-cost defaults from Enrique's deals. Buying: Argonne buyer final statement (4/10/2026, $845,000):
  // escrow $2,462.50 (0.29%), lender policy + binder $372 (0.044%), loan docs + processing $500, recording $106, courier $120, Zina's wires $60.
  // Selling: Argonne Safeguard estimate (11/20/2026, $1,050,000): escrow $360 (0.034%), title $8,550.50 (0.814%), recording $100, NHD $150,
  // warranty $710, notary $250, buyer commission 2%. County transfer tax $1.10 per $1,000 (LA / San Bernardino).
  var ITEM_DEFAULTS = { buyEscrowPct: 0.29, buyTitlePct: 0.044, buyLoanDocs: 500, buyRecording: 106, buyCourier: 120, buyNotary: 0, wireFees: 60,
    sellEscrowPct: 0.034, sellTitlePct: 0.814, sellRecording: 100, nhd: 150, homeWarranty: 710, sellNotary: 250, countyTTper1k: 1.1, cityTTper1k: 0, sellWire: 0 };
  function viewCalculator(est) {
    var legacy = est && est.inputs && !('buyEscrowPct' in est.inputs), zero = {};
    if (legacy) Object.keys(ITEM_DEFAULTS).forEach(function (k) { zero[k] = k === 'homeWarranty' ? (est.inputs.homeWarranty || 0) : 0; });
    // Estimates saved before auto prorations keep their old math (no auto prorations, prepaid insurance or hold months).
    if (est && est.inputs && !('autoProrations' in est.inputs)) { zero.autoProrations = false; zero.holdMonths = ''; }
    var inputs = Object.assign({}, CALC_DEFAULTS, legacy ? zero : ITEM_DEFAULTS, est ? est.inputs : {});
    if (est) { inputs.address = est.address || est.name; }
    var html = '<div class="spread"><div><h1>' + (est ? esc(est.address || est.name || 'Estimate') : 'Flip Calculator') + '</h1><p class="lead">' + (est ? savedLine(est) + (est.owner && !est.mine && est.savedBy && est.savedBy.id && est.savedBy.id !== est.owner.id ? ' · Created by ' + esc(est.owner.name || est.owner.email) : '') : 'Estimates you save are kept for 90 days, then deleted automatically.') + '</p></div>' +
      (est ? '<a class="btn" href="#/estimates">← Estimates</a>' : '') + '</div>' +
      '<form id="ctop" class="card rule calchero" onsubmit="return false"><div class="ch-in">' + CALC_TOP.map(function (x) {
        return '<div class="field big"><label>' + x[1] + '</label><div class="dollar"><span>$</span><input data-k="' + x[0] + '" inputmode="decimal" placeholder="0" value="' + esc(inputs[x[0]] == null ? '' : inputs[x[0]]) + '"></div>' + (x[0] === 'purchasePrice' ? '<div class="sughint" id="maxhint"></div>' : '<div class="sughint">&nbsp;</div>') + '</div>';
      }).join('') + '</div><div class="ch-kpis" id="ckpi"></div></form>' +
      '<div class="grid g2" style="align-items:start;margin-top:22px"><div class="card rule"><form id="cf" onsubmit="return false">';
    CALC_FIELDS.forEach(function (sec) {
      html += '<div class="label" style="margin-top:6px">' + sec[0] + '</div><div class="calcgrid">' + sec[1].map(function (x) {
        var k = x[0], v = inputs[k] == null ? '' : inputs[k];
        if (x[2] === 'bool') return '<label class="check" style="margin-bottom:12px"><input type="checkbox" data-k="' + k + '"' + (v === true || v === 'true' ? ' checked' : '') + '> ' + x[1] + '</label>';
        return '<div class="field"><label>' + x[1] + (x[4] ? ' <em class="amt" data-amt="' + k + '"></em>' : '') + '</label><input data-k="' + k + '" type="' + (x[2] === 'date' ? 'date' : 'text') + '"' + (x[2] ? '' : ' inputmode="decimal"') + (x[3] ? ' placeholder="' + esc(x[3]) + '" data-auto="' + k + '"' : '') + ' value="' + esc(v) + '"></div>';
      }).join('') + '</div>';
    });
    html += '<input type="hidden" data-k="autoProrations" value="' + esc(String(inputs.autoProrations)) + '"><p class="meta" id="taxnote" style="margin-top:4px"></p></form></div><div><div class="card rule" id="cres"></div><div class="row" style="margin-top:16px">' +
      '<button class="btn gold" id="save">' + (est ? 'Save Changes' : 'Save Estimate') + '</button><button class="btn" id="pdf" type="button">PDF Report</button>' +
      (est ? '<button class="btn" id="addi">Add Inventory Needs List</button>' : '') +
      (est && isOwner() && !est.convertedFlipId ? '<button class="btn dark" id="conv">Turn Into Active Flip</button>' : '') +
      (est && est.convertedFlipId ? '<a class="btn" href="#/flip/' + esc(est.convertedFlipId) + '">Open Flip</a>' : '') +
      (est ? '<button class="btn danger" id="del">Delete</button>' : '') + '</div>' +
      (est && !isOwner() ? '<p class="meta" style="margin-top:10px">Only the owner can turn an estimate into an active flip.</p>' : '') + '</div></div>' +
      (est ? '<div class="label">Inventory Needs List</div><div id="invlist"></div>' : '');
    $app.innerHTML = html;
    var read = function () { var o = {}; document.querySelectorAll('#ctop [data-k], #cf [data-k]').forEach(function (el) { o[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; }); return o; };
    var paint = function () {
      var i = read(), r = C.estimate(i), ln = function (k, v, cls) { var lk = cls === 'tot' || /^(Cash To Close|Holding Costs \(Total\)|Selling Costs|Total Cost|Profit|Cash Invested|Return On Cash|Return On Total Cost|Annualized|Buying Costs)/.test(k); return '<div class="ln' + (cls ? ' ' + cls : '') + '"><span>' + k + (lk ? lock('Calculated total — locked') : '') + '</span><span class="num">' + v + '</span></div>'; };
      var tone = r.rating === 'green' ? 'good' : r.rating === 'red' ? 'bad' : 'gold';
      var loss = r.profit < 0;
      document.getElementById('cres').innerHTML = '<div class="pl-hero' + (loss ? ' loss' : '') + '"><div class="k">' + (loss ? 'Estimated Loss' : 'Estimated Profit') + '</div><div class="v num">' + (loss ? '−' : '') + money(Math.abs(r.profit), 0) + '</div>' +
        '<div class="s">' + (C.n(i.salePrice) ? 'At a ' + money(C.n(i.salePrice), 0) + ' sale · ' + sPctTxt(r.roiCash) + ' on cash' : 'Add the ARV Sales Price') + '</div></div>' +
        '<h2 style="margin-top:18px">Results</h2><p class="meta">' + (r.daysHeld ? r.daysHeld + ' days held (' + r.monthsHeld + ' mo) · interest, taxes, insurance and utilities prorated by days / 365' : 'Add dates or days held to compute interest, holding costs and annualized return') + '</p>' +
        '<div class="row" style="justify-content:space-around;margin:12px 0">' + donut(r.roiCash || 0, 1, pct(r.roiCash, 0), 'Return On Cash', tone, 120) + donut(r.simpleAnnual || 0, 1, r.simpleAnnual == null ? '—' : pct(r.simpleAnnual, 0), 'Annualized (Simple)', tone, 120) + '</div>' +
        '<div class="lines">' + ln('Loan / LTV', money(r.loanAmount, 0) + ' · ' + pct(r.ltv)) + ln('Cash To Close', money(r.cashToClose)) + ln('Buying Costs (Net, With Points)', money(r.buyingCosts)) + ln('Rehab (With Contingency)', money(r.rehabUsed)) +
        ln('Loan Interest', money(r.interest)) + ln('Property Taxes' + (i.propertyTaxes === '' ? ' (Auto)' : ''), money(r.taxHold)) + ln('Insurance' + (i.insuranceHold === '' ? ' (Auto)' : ''), money(r.insuranceHold)) + ln('Utilities' + (i.utilities === '' ? ' (Auto)' : ''), money(r.utilitiesHold)) + ln('Holding Costs (Total)', money(r.holdingCosts)) + ln('Selling Costs', money(r.sellingCosts)) + ln('Total Cost', money(r.totalCost), 'tot') +
        ln('Profit', sMoney(r.profit), 'tot') + ln('Cash Invested', money(r.cashInvested)) + ln('Return On Cash', sPct(r.roiCash)) + ln('Return On Total Cost', sPct(r.roiCost)) +
        ln(annualizedDisplay(r).title, r.simpleAnnual == null ? '—' : annualizedDisplay(r).html) + '</div>' +
        (r.over80 ? '<p class="note bad" style="margin-top:12px">Purchase price is over 80% of the sale price.</p>' : '');
      var bi = r.items.buying, si = r.items.selling, byName = function (list, nm) { return (list.filter(function (x) { return x[0] === nm; })[0] || [0, 0])[1]; };
      var amap = { buyEscrowPct: byName(bi, 'Escrow Fee'), buyTitlePct: byName(bi, 'Title / Lender Policy'), listingPct: byName(si, 'Listing Commission'), buyerPct: byName(si, 'Buyer Commission'), sellEscrowPct: byName(si, 'Escrow Fee'), sellTitlePct: byName(si, 'Owner’s Title Policy'), countyTTper1k: byName(si, 'County Transfer Tax'), cityTTper1k: byName(si, 'City Transfer Tax') };
      document.querySelectorAll('#cf [data-amt]').forEach(function (el) { el.textContent = '= ' + money(amap[el.dataset.amt] || 0); });
      var brk = function (title, list, tot) { var rows = list.filter(function (x) { return x[1]; }); return '<details class="brk" open><summary>' + title + ' <span class="num">' + money(tot) + '</span></summary><div class="lines">' + rows.map(function (x) { return ln(esc(x[0]), money(x[1])); }).join('') + '</div></details>'; };
      document.getElementById('cres').insertAdjacentHTML('beforeend', brk('Buying Costs At Purchase (Itemized)', bi, r.buyClosingAll) + brk('Selling Costs (Itemized)', si, r.sellingCosts));
      var t = r.items.tax, auto = i.autoProrations === 'true' || i.autoProrations === true;
      var dn = function (iso) { return iso ? fmtDate(iso) : '—'; };
      document.getElementById('taxnote').innerHTML = !auto ? '' : t ? 'Taxes: ' + esc(i.taxRatePct) + '% of the purchase price = ' + money(t.annual) + '/yr, California fiscal year Jul 1–Jun 30, installments due Nov 1 and Feb 1, prorated over a 365-day year. ' +
        'At purchase (' + dn(t.close) + ') ' + (t.buyPaid ? 'the seller has paid this half, so you reimburse ' + t.buyDays + ' days.' : 'the seller has not paid this half, so the seller credits you ' + t.buyDays + ' days.') + ' ' +
        'At sale (' + dn(t.sale) + ') ' + (t.sellPaid ? 'you have paid this half, so the buyer credits you ' + t.sellDays + ' days.' : 'you have not paid this half, so you credit the buyer ' + t.sellDays + ' days.') + ' ' +
        (t.count ? 'Holding taxes are the ' + t.count + ' installment' + (t.count === 1 ? '' : 's') + ' (' + money(t.annual / 2) + ' each) due while you own it' : 'No installment comes due while you own it, so holding taxes are $0') + ', so nothing is counted twice. Prepaid insurance covers the first 12 months; holding insurance only counts time past that.'
        : 'Add a purchase / close date to auto-calculate tax prorations. Until then holding taxes are ' + esc(i.taxRatePct) + '% a year for the days held. Prepaid insurance covers the first 12 months; holding insurance only counts time past that.';
      var ph = { propertyTaxes: r.taxHold, insuranceHold: r.insuranceHold, utilities: r.utilitiesHold, insurancePrepaid: r.insurancePrepaid, taxProration: r.taxProrationBuy, sellTaxProration: r.taxProrationSell, payoffDate: r.saleDate }; document.querySelectorAll('#cf [data-auto]').forEach(function (el) { var k = el.dataset.auto; if (k === 'payoffDate') { el.title = ph.payoffDate ? 'Auto: ' + fmtDate(ph.payoffDate) : ''; return; } var v = ph[k] || 0; el.placeholder = 'Auto: ' + (k === 'taxProration' || k === 'sellTaxProration' ? money(Math.abs(v)) + (v < 0 ? ' credit to you' : v > 0 ? ' you pay' : '') : money(v)); });
      var kp = function (k, v, cls) { return '<div class="ck' + (cls ? ' ' + cls : '') + '"><div class="k">' + k + '</div><div class="v num">' + v + '</div></div>'; };
      var ratio = C.n(i.salePrice) && C.n(i.purchasePrice) ? C.n(i.purchasePrice) / C.n(i.salePrice) : null;
      document.getElementById('ckpi').innerHTML = kp('Projected Profit', sMoney(r.profit, 0), r.profit < 0 ? 'bad' : 'good') + kp('Return On Cash', sPct(r.roiCash)) +
        kp('Purchase / ARV', ratio == null ? '—' : pct(ratio, 1), r.over80 ? 'bad' : '') + kp('Total Cost', money(r.totalCost, 0));
      // Max offer (80% of ARV − rehab) lives in the Purchase Price field as a grayed suggestion, updated live.
      var sug = C.n(i.salePrice) ? 'Suggested max: ' + money(r.maxOffer, 0) + ' (80% ARV − Rehab)' : 'Suggested max: add the ARV (80% ARV − Rehab)';
      document.getElementById('maxhint').textContent = sug;
      animate(); return { i: i, r: r };
    };
    ['ctop', 'cf'].forEach(function (id) { var fm = document.getElementById(id); fm.addEventListener('input', paint); fm.addEventListener('change', paint); }); paint();
    bindPdf(function () {
      var x = paint(), tn = document.getElementById('taxnote');
      return Promise.resolve({ inputs: x.i, results: x.r, items: x.r.items, taxNote: tn ? tn.textContent : '', savedLine: est ? (document.querySelector('.lead') || {}).textContent : 'Unsaved estimate', who: (S.user || {}).name || '' });
    }, 'estimate', 'Estimate Report', function () { return (document.querySelector('#cf [data-k=address]') || {}).value || (est && est.address) || 'Estimate'; });
    document.getElementById('save').onclick = function () {
      var b = this, x = paint(), i = x.i; b.disabled = true;
      var inputs2 = Object.assign({}, i); delete inputs2.name; delete inputs2.address; delete inputs2.flipId;
      if (!String(i.address || '').trim()) { b.disabled = false; toast('Add the property address.'); return; }
      api('saveEstimate', { estimate: { id: est ? est.id : '', name: i.address, address: i.address, flipId: est ? est.flipId || '' : '', inputs: inputs2, results: x.r } })
        .then(function (e) { toast('Saved by ' + esc(saverOf(e).name || 'you') + ' · ' + fmtStamp(e.savedAt || e.updatedAt) + '. Auto-deletes ' + new Date(e.expiresAt).toLocaleDateString() + '.'); location.hash = '#/estimate/' + e.id; if (est) viewEstimate(e.id); }).catch(fail).then(function () { b.disabled = false; });
    };
    if (est) {
      renderInventory('estimate', est.id, est.inventory || [], true);
      document.getElementById('addi').onclick = function () { var a = document.getElementById('addinv'); if (a) { a.scrollIntoView({ behavior: 'smooth' }); a.click(); } };
      document.getElementById('del').onclick = function () { confirmBox('Delete Estimate', '<p>This deletes the estimate and its inventory needs list.</p>', 'Delete', function () { api('deleteEstimate', { id: est.id }).then(function () { toast('Deleted.'); location.hash = '#/estimates'; }).catch(fail); }); };
      var cv = document.getElementById('conv');
      if (cv) cv.onclick = function () { confirmBox('Turn Into Active Flip', '<p>This creates a new Active flip from this estimate (with its inventory needs list). The person who made the estimate is added as a Member.</p>', 'Create Flip', function () { api('convertEstimate', { id: est.id }).then(function (f) {
          S.flips = null; f.ledger = f.ledger || C.ledger([]);
          partnersPrompt(f, 'Who Are The Partners?', 'Save Partners', function (ov) { toast('Flip created.'); expensesChanged(); location.hash = '#/flip/' + f.id; viewFlip(f.id, ov); });
        }).catch(fail); }); };
    }
  }
  function sPctTxt(v) { return v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(1) + '%'; }
  function viewEstimate(id) { loading(); api('getEstimate', { id: id }).then(viewCalculator).catch(function (e) { $app.innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; }); }
  /* ---------- PDF reports (branded, built in the browser from what this user can already see) ---------- */
  var PXC = {};
  function pdfPropData(f, x) {
    var base = { f: f, x: x, who: (S.user || {}).name || '' };
    if (!isOwner()) return Promise.resolve(base); // expenses are owner-only, same as on screen
    var rows = PXC[f.id] ? Promise.resolve(PXC[f.id]) : expensesQ().then(function (r) { return (PXC[f.id] = r.items.filter(function (e) { return e.linkId === f.id; })); });
    return rows.then(function (list) {
      base.expenses = list.slice().sort(function (a, b) { return (a.date || '9') < (b.date || '9') ? -1 : 1; }).map(function (e) {
        var nt = notesOf(e).replace(/\s*·?\s*Source:.*$/, ''); return { date: e.date, atSale: C.atSaleOf(e), purchase: C.phaseOf(e) === 'Purchase Cash', payee: e.payee, category: e.category, payer: payerOf(e), method: e.method, amount: e.amount, notes: e.notes, note: nt.length > 140 ? nt.slice(0, 137) + '...' : nt };
      });
      base.taxYears = C.holdingTaxYears(f, list, todayISO());
      return base;
    });
  }
  function bindPdf(getData, kind, label, addr) {
    var b = document.getElementById('pdf'); if (!b || !window.LanaPDF) return;
    LanaPDF.load(); // fetch the PDF tools now so the tap can open the share sheet right away
    b.onclick = function () {
      var old = b.textContent; b.disabled = true; b.textContent = 'Building PDF…';
      LanaPDF.loadPdfjs();
      Promise.all([LanaPDF.load(), getData()]).then(function (res) {
        var name = LanaPDF.fileName(label, typeof addr === 'function' ? addr() : addr);
        LanaPDF.preview(LanaPDF[kind](res[1]), name, label);
      }).catch(fail).then(function () { b.disabled = false; b.textContent = old; });
    };
  }
  // Who saved an estimate last (backend v1.3.0 sends savedBy; older backends only know the creator).
  function saverOf(e) { return e.savedBy && (e.savedBy.name || e.savedBy.email) ? e.savedBy : (e.owner || {}); }
  function fmtStamp(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function savedLine(e) { var s = saverOf(e); return 'Saved by ' + esc(s.name || s.email || 'Unknown') + ' · ' + fmtStamp(e.savedAt || e.updatedAt || e.createdAt) + ' · Auto-deletes ' + new Date(e.expiresAt).toLocaleDateString() + ' (90 days)'; }
  function estTable(list) {
    return '<div class="card tblwrap"><table class="t"><thead><tr><th>Property</th><th>Saved By</th><th class="r">Purchase</th><th class="r">Sale / ARV</th><th class="r">Profit</th><th class="r">ROI On Cash</th><th>Expires</th><th></th></tr></thead><tbody>' +
      list.map(function (e) {
        var r = e.results || {};
        return '<tr class="estrow" data-id="' + esc(e.id) + '" style="cursor:pointer"><td><b>' + esc(e.address || e.name || 'Untitled') + '</b>' + (e.name && e.address && e.name !== e.address ? '<div class="meta">' + esc(e.name) + '</div>' : '') + '</td><td>' + esc(saverOf(e).name || saverOf(e).email) + (saverOf(e).id && saverOf(e).id === (S.user || {}).id ? ' <span class="meta">(You)</span>' : '') + '<div class="meta">' + fmtStamp(e.savedAt || e.updatedAt || e.createdAt) + '</div></td>' +
          '<td class="r num">' + money(e.inputs.purchasePrice, 0) + '</td><td class="r num">' + money(e.inputs.salePrice, 0) + '</td><td class="r num">' + sMoney(r.profit || 0, 0) + '</td><td class="r">' + sPct(r.roiCash) + '</td><td class="meta">' + new Date(e.expiresAt).toLocaleDateString() + '</td><td>' + (e.convertedFlipId ? '<span class="pill s-Active">Flip</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function bindEstRows() { document.querySelectorAll('.estrow').forEach(function (r) { r.onclick = function () { location.hash = '#/estimate/' + r.dataset.id; }; }); }
  function viewEstimates() {
    loading();
    api('listEstimates').then(function (list) {
      $app.innerHTML = '<div class="spread"><div><h1>' + (isOwner() ? 'All Estimates' : 'My Estimates') + '</h1><p class="lead">' + (isOwner() ? 'Every estimate from every user, with who created it.' : 'Only you can see your estimates.') + ' Estimates auto-delete 90 days after they’re saved.</p></div><a class="btn gold" href="#/calculator">New Estimate</a></div>' +
        (list.length ? estTable(list) : '<p class="empty">No saved estimates.</p>');
      bindEstRows();
    }).catch(fail);
  }

  /* ---------- resources ---------- */
  function viewResources() {
    loading();
    api('listResources').then(function (list) {
      var groups = [['contractor', 'Contractors & Handymen'], ['lender', 'Hard Money Lenders'], ['supplier', 'Suppliers']];
      var html = '<div class="spread"><div><h1>Resources</h1><p class="lead">Contractors, hard money lenders and suppliers we’ve used.</p></div>' + (isOwner() ? '<button class="btn gold" id="addr">Add Resource</button>' : '') + '</div>';
      groups.forEach(function (g) {
        var items = list.filter(function (r) { return r.type === g[0]; });
        html += '<div class="label">' + g[1] + '</div>' + (items.length ? '<div class="card tblwrap"><table class="t"><thead><tr><th>Name</th><th>Phone</th><th>' + (g[0] === 'lender' ? 'Email' : 'Company') + '</th><th>' + (g[0] === 'supplier' ? 'Address' : 'Licensed') + '</th><th>Details</th>' + (isOwner() ? '<th></th>' : '') + '</tr></thead><tbody>' +
          items.map(function (r) { return '<tr><td><b>' + esc(r.name) + '</b>' + (r.kind ? '<div class="meta">' + esc(r.kind) + '</div>' : '') + '</td><td><a href="tel:' + esc(String(r.phone).split('/')[0].replace(/[^\d+]/g, '')) + '">' + esc(r.phone) + '</a></td><td>' + (g[0] === 'lender' ? (r.email ? '<a href="mailto:' + esc(r.email) + '">' + esc(r.email) + '</a>' : '') : esc(r.company)) + '</td><td class="meta">' + esc(g[0] === 'supplier' ? r.address : r.license) + '</td><td class="sub2">' + esc(r.details) + '</td>' +
            (isOwner() ? '<td class="r"><button class="btn sm" data-re="' + esc(r.id) + '">Edit</button></td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>' : '<p class="empty">None yet.</p>');
      });
      $app.innerHTML = html;
      var edit = function (r) {
        r = r || { type: 'contractor' };
        modal('<h2>' + (r.id ? 'Edit Resource' : 'Add Resource') + '</h2><div class="field"><label>Type</label><select data-k="type">' + groups.map(function (g) { return '<option value="' + g[0] + '"' + (r.type === g[0] ? ' selected' : '') + '>' + g[1] + '</option>'; }).join('') + '</select></div><div class="calcgrid">' +
          [['name', 'Name'], ['phone', 'Phone'], ['email', 'Email'], ['company', 'Company'], ['license', 'License'], ['kind', 'Contractor / Handyman'], ['address', 'Address']].map(function (x) { return '<div class="field"><label>' + x[1] + '</label><input data-k="' + x[0] + '" value="' + esc(r[x[0]] || '') + '"></div>'; }).join('') +
          '</div><div class="field"><label>Details</label><textarea data-k="details" rows="2">' + esc(r.details || '') + '</textarea></div><div class="row"><button type="button" class="btn gold" id="res-ok">Save</button>' + (r.id ? '<button type="button" class="btn danger" id="dl">Delete</button>' : '') + '<button type="button" class="btn" id="res-cx">Cancel</button></div>', function (m) {
          m.querySelector('#res-cx').onclick = closeModal;
          m.querySelector('#res-ok').onclick = function () { var b = { id: r.id || '' }; m.querySelectorAll('[data-k]').forEach(function (el) { b[el.dataset.k] = el.value; }); api('saveResource', { resource: b }).then(function () { closeModal(); viewResources(); }).catch(fail); };
          var dl = document.getElementById('dl'); if (dl) dl.onclick = function () { api('deleteResource', { id: r.id }).then(function () { closeModal(); viewResources(); }).catch(fail); };
        });
      };
      var ad = document.getElementById('addr'); if (ad) ad.onclick = function () { edit(null); };
      document.querySelectorAll('[data-re]').forEach(function (b) { b.onclick = function () { edit(list.filter(function (r) { return r.id === b.dataset.re; })[0]); }; });
    }).catch(fail);
  }

  /* ---------- holdings ---------- */
  function holdingCards(list) {
    if (!list.length) return '<p class="empty">No holdings yet.</p>';
    return '<div class="grid g2">' + list.map(function (f) {
      var x = C.holding(f);
      return '<div class="card flipcard rule" data-id="' + esc(f.id) + '" tabindex="0"><div class="spread"><div><div class="addr">' + esc(f.address) + '</div><div class="meta">' + esc(f.city) + '</div></div>' +
        '<div class="row"><span class="pill s-' + esc(f.status.replace(/\s/g, '')) + '">' + esc(f.status) + '</span>' + (f.myRole === 'admin' ? '<span class="pill admin">Property Admin</span>' : '') + '</div></div>' +
        '<div class="spread" style="margin-top:10px;align-items:center"><div class="mini" style="flex:1"><div>Value<b>' + (x.value ? money(x.value, 0) : '<span class="pill warn">Needs Value</span>') + '</b></div><div>Equity<b>' + sMoney(x.equity, 0) + '</b></div>' +
        '<div>Rent / Mo<b>' + (x.rent ? money(x.rent, 0) : '<span class="pill warn">Needs Data</span>') + '</b></div><div>Cash Flow / Mo<b>' + (x.hasIncome ? sMoney(x.monthlyCashFlow, 0) : '<span class="pill warn">Needs Data</span>') + '</b></div><div>Cash In<b>' + money(x.cashInvested, 0) + '</b></div><div>Loan Balance<b>' + money(x.loanBalance, 0) + '</b></div><div>Purchased<b>' + (purchasedText(f)) + '</b></div></div>' +
        donut(x.totalRoi || 0, 1, pct(x.totalRoi, 0), 'Total Return', x.totalRoi == null ? 'gold' : (x.totalRoi >= 0 ? 'good' : 'bad'), 96) + '</div></div>';
    }).join('') + '</div>';
  }
  function viewHoldings() {
    loading();
    loadFlips(true).then(function (all) {
      var list = all.filter(isHolding), open = list.filter(function (f) { return f.status !== 'Sold'; }), sold = list.filter(function (f) { return f.status === 'Sold'; });
      var html = '<div class="spread"><div><h1>Holdings</h1><p class="lead">Properties LANA HOMES keeps: value, equity, cash flow and return.</p></div>' + (isOwner() ? '<button class="btn gold" id="nh">New Holding</button>' : '') + '</div>';
      html += holdingCards(open) + (sold.length ? '<div class="label">Sold Holdings</div>' + holdingCards(sold) : '');
      $app.innerHTML = html; bindCards(); animate();
      var nh = document.getElementById('nh'); if (nh) nh.onclick = function () { editFlip(null, 'holding'); };
    }).catch(fail);
  }
  function accessBlock(f, noun) {
    if (!f.access) return '';
    var own = isOwner();
    return '<div class="label">Who Can See This ' + noun + '</div><div class="card tblwrap"><table class="t"><thead><tr><th>User</th><th>Role</th><th>Invited</th><th>Last Sign-In</th><th></th></tr></thead><tbody>' +
      (f.access.length ? f.access.map(function (a) {
        return '<tr><td><b>' + esc(a.name || a.email) + '</b><div class="meta">' + esc(a.email) + '</div></td><td>' + (own ? '<div class="seg" data-u="' + esc(a.userId) + '"><button data-r="member" class="' + (a.role === 'member' ? 'on' : '') + '">Member</button><button data-r="admin" class="' + (a.role === 'admin' ? 'on' : '') + '">Admin</button></div>' : '<span class="pill' + (a.role === 'admin' ? ' admin' : '') + '">' + (a.role === 'admin' ? 'Admin' : 'Member') + '</span>') + '</td>' +
          '<td class="meta">' + (a.invitedAt ? new Date(a.invitedAt).toLocaleDateString() : 'Not emailed') + '</td><td class="meta">' + (a.lastLogin ? new Date(a.lastLogin).toLocaleDateString() : 'Never') + '</td>' +
          '<td class="r"><div class="row" style="justify-content:flex-end"><button class="btn sm" data-resend="' + esc(a.userId) + '">Resend Invite</button>' + (own || a.role !== 'admin' ? '<button class="btn sm danger" data-rm="' + esc(a.userId) + '">Remove</button>' : '') + '</div></td></tr>';
      }).join('') : '<tr><td colspan="5" class="empty">Only you. Use Invite User to add someone.</td></tr>') + '</tbody></table></div>';
  }
  function bindAccess(f) {
    document.querySelectorAll('.seg[data-u]').forEach(function (sg) { sg.querySelectorAll('button').forEach(function (b) { b.onclick = function () { api('setAccessRole', { flipId: f.id, userId: sg.dataset.u, role: b.dataset.r }).then(function () { toast('Role updated.'); viewFlip(f.id); }).catch(fail); }; }); });
    document.querySelectorAll('[data-rm]').forEach(function (b) { b.onclick = function () { confirmBox('Remove Access', '<p>This user will no longer see ' + esc(f.address) + '.</p>', 'Remove', function () { api('removeAccess', { flipId: f.id, userId: b.dataset.rm }).then(function () { toast('Access removed.'); viewFlip(f.id); }).catch(fail); }); }; });
    document.querySelectorAll('[data-resend]').forEach(function (b) { b.onclick = function () { b.disabled = true; api('resendInvite', { flipId: f.id, userId: b.dataset.resend }).then(function () { toast('Invite emailed.'); }).catch(fail).then(function () { b.disabled = false; }); }; });
  }
  function catLines(map) {
    return Object.keys(map || {}).sort().map(function (k) { return [k, map[k]]; });
  }

  function unitRentLines(rows) {
    if (!rows || !rows.length) return '';
    return rows.map(function (u) {
      var lab = esc(u.name || 'Unit') + (u.monthsRented != null ? ' · ' + u.monthsRented + ' mo' : '') + (u.rentalStart ? ' · since ' + (fmtDate(u.rentalStart) || u.rentalStart) : '');
      return '<div class="ln sub"><span class="lnl">' + lab + '</span><span class="num">' + money(u.rentToDate != null ? u.rentToDate : u.rent) + '</span></div>';
    }).join('');
  }
  function holdingGroupLines(yearRec) {
    var html = '', groups = [
      ['Recurring Holding Expenses', yearRec.recurring, yearRec.recurringByCategory],
      ['Non-Recurring Holding Expenses', yearRec.nonRecurring, yearRec.nonRecurringByCategory]
    ];
    groups.forEach(function (g) {
      if (!g[1]) return;
      html += '<div class="ln sub"><span class="lnl">' + esc(g[0]) + '</span><span class="num">' + money(g[1]) + '</span></div>';
      catLines(g[2]).forEach(function (c) {
        html += '<div class="ln sub deep"><span class="lnl">' + esc(c[0]) + '</span><span class="num">' + money(c[1]) + '</span></div>';
      });
    });
    return html;
  }
  function exportTaxYearCsv(f, yearRec, deposits) {
    var y = yearRec.year, lines = [], row = function (a) { return a.map(csvCell).join(','); };
    lines.push(row(['Property', f.address || '']));
    lines.push(row(['Tax Year', y + (yearRec.closed ? '' : ' YTD')]));
    lines.push(row(['Period', (yearRec.from || '') + ' to ' + (yearRec.to || '')]));
    lines.push(row(['Months Rented (from earliest rented-since)', String(yearRec.monthsRented)]));
    lines.push(row(['Rent Collected', Number(yearRec.rent || 0).toFixed(2)]));
    lines.push(row(['Rental Expenses (Operating + Holding)', Number(yearRec.expenses || 0).toFixed(2)]));
    lines.push(row(['Recurring Holding Expenses', Number(yearRec.recurring || 0).toFixed(2)]));
    lines.push(row(['Non-Recurring Holding Expenses', Number(yearRec.nonRecurring || 0).toFixed(2)]));
    lines.push(row(['Net Cash Flow', Number(yearRec.net || 0).toFixed(2)]));
    if (deposits) lines.push(row(['Security Deposits', Number(deposits).toFixed(2)]));
    lines.push(row(['Purchase & Improvements', Number(yearRec.capital || 0).toFixed(2)]));
    if ((yearRec.units || []).length) {
      lines.push('');
      lines.push(row(['Rent By Unit']));
      lines.push(row(['Unit', 'Rented Since', 'Months', 'Monthly Rent', 'Rent Collected', 'Deposit']));
      yearRec.units.forEach(function (u) {
        lines.push(row([u.name || 'Unit', u.rentalStart || '', String(u.monthsRented || 0), Number(u.rent || 0).toFixed(2), Number(u.rentToDate || 0).toFixed(2), u.deposit != null && u.deposit !== '' ? Number(u.deposit).toFixed(2) : '']));
      });
    }
    lines.push('');
    lines.push(row(['Rental Expenses']));
    lines.push(row(['Date', 'Payee', 'Category', 'Class', 'Amount', 'Paid By', 'Method', 'Counts As', 'Notes']));
    (yearRec.rows || []).forEach(function (e) {
      var klass = C.holdingClassOf(e) === 'recurring' ? 'Recurring Holding' : 'Non-Recurring Holding';
      lines.push(row([e.date || '', e.payee || '', e.category || '', klass, Number(e.amount || 0).toFixed(2), payerOf(e), e.method || '', C.phaseOf(e), notesOf(e)]));
    });
    if ((yearRec.capitalRows || []).length) {
      lines.push('');
      lines.push(row(['Purchase & Improvements']));
      lines.push(row(['Date', 'Payee', 'Category', 'Amount', 'Paid By', 'Method', 'Counts As', 'Notes']));
      yearRec.capitalRows.forEach(function (e) {
        lines.push(row([e.date || '', e.payee || '', e.category || '', Number(e.amount || 0).toFixed(2), payerOf(e), e.method || '', C.phaseOf(e), notesOf(e)]));
      });
    }
    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (f.address || 'Holding').replace(/[\\/:*?"<>|]+/g, ' ').trim() + ' ' + y + (yearRec.closed ? ' Tax Year' : ' YTD') + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function fillRentTax(f, x, ln) {
    var host = document.getElementById('renttax'); if (!host) return;
    var go = function (list) {
      var tax = C.holdingTaxYears(f, list || [], todayISO());
      var ytd = tax.ytd, hist = tax.history || [], dep = depositsHeld(f);
      var html = '';
      var capTip = 'One-time purchase and improvement costs not counted in Net Cash Flow.';
      if (ytd) {
        html += '<div class="label">' + esc(ytd.year) + ' YTD' + info((fmtDate(ytd.from) || ytd.from) + ' – ' + (fmtDate(ytd.to) || ytd.to) + '. Rent collected from the rented-since date; expenses from dated Operating and Holding entries in ' + ytd.year + '.', 'ytd') + '</div><div class="lines">';
        html += ln('Months Rented', String(ytd.monthsRented), '', { lock: 'Payment months from the earliest unit rented-since date (or January 1) through today. Rent due on that day each month is counted, so 8/1–11/25 is 4 months (Aug–Nov) — locked' });
        html += breakDown(ln('Rent Collected', money(ytd.rent), '', { lock: 'Sum of each unit’s monthly rent × payment months in ' + ytd.year + ' (rent due on that unit’s rented-since day) — locked' }), unitRentLines(ytd.units));
        html += breakDown(ln('Expenses Paid', money(ytd.expenses), '', { lock: 'Operating and Holding expense entries dated in ' + ytd.year + ' — locked' }), holdingGroupLines(ytd));
        html += ln('Net Cash Flow', sMoney(ytd.net), 'tot', { lock: 'Rent collected minus dated Operating and Holding expenses in ' + ytd.year + ' — locked' });
        if (ytd.capital) html += ln('Purchase & Improvements', money(ytd.capital), '', { lock: 'Buying and Rehab entries dated in ' + ytd.year + ' — locked', tip: capTip });
        html += '</div><div class="row" style="margin:8px 0 4px"><button type="button" class="btn sm" id="ytcsv">Export ' + esc(ytd.year) + ' YTD CSV</button></div>';
      }
      var sr = tax.sinceRented;
      var rentStart = tax.rentStart || x.rentalStart || f.rentalStart;
      var startYear = rentStart ? +String(rentStart).slice(0, 4) : 0;
      // Hide when it would repeat YTD (rented-since is in the current year). Reappears once a prior year exists.
      if (sr && x.hasIncome && startYear && startYear < +tax.currentYear) {
        html += '<div class="label">Since Rented' + info('Lifetime from the rented-since date, using monthly rent and monthly expenses. Dated expenses are in the YTD and tax-year figures above.', 'sinceRented') + '</div><div class="lines">';
        html += ln('Months Rented', x.monthsRented == null ? '—' : String(x.monthsRented), '', { lock: 'Payment months from the earliest unit rented-since date — locked' });
        html += breakDown(ln('Rent Collected', money(x.rentToDate), '', { lock: 'Sum of each unit’s monthly rent × that unit’s payment months since it was rented — locked' }), unitRentLines(x.units));
        html += ln('Cash Flow', sMoney(x.cashFlowToDate), 'tot', { lock: x.monthlyPayment ? 'Rent collected minus monthly expenses and the monthly payment × property months rented (from the earliest unit start) — locked' : 'Rent collected minus monthly expenses × property months rented (from the earliest unit start) — locked' });
        html += '</div>';
      }
      if (hist.length) {
        html += '<div class="label">Tax Year History</div>';
        html += hist.map(function (yr) {
          return '<details class="taxyear"><summary><span>' + esc(yr.year) + ' · ' + (fmtDate(yr.from) || yr.from) + ' – ' + (fmtDate(yr.to) || yr.to) + '</span><span class="num">' + sMoney(yr.net) + ' net</span></summary><div class="lines">' +
            ln('Months Rented', String(yr.monthsRented)) +
            breakDown(ln('Rent Collected', money(yr.rent)), unitRentLines(yr.units)) +
            breakDown(ln('Expenses Paid', money(yr.expenses)), holdingGroupLines(yr)) +
            ln('Net Cash Flow', sMoney(yr.net), 'tot') +
            (yr.capital ? ln('Purchase & Improvements', money(yr.capital), '', { tip: capTip }) : '') +
            '</div><div class="row" style="margin:8px 0 4px"><button type="button" class="btn sm" data-taxcsv="' + esc(yr.year) + '">Export ' + esc(yr.year) + ' CSV</button></div></details>';
        }).join('');
      }
      host.innerHTML = html || '';
      var yb = document.getElementById('ytcsv');
      if (yb && ytd) yb.onclick = function () { exportTaxYearCsv(f, ytd, dep); };
      host.querySelectorAll('[data-taxcsv]').forEach(function (b) {
        b.onclick = function () {
          var yr = hist.filter(function (h) { return h.year === b.getAttribute('data-taxcsv'); })[0];
          if (yr) exportTaxYearCsv(f, yr, dep);
        };
      });
    };
    if (isOwner()) {
      var rows = PXC[f.id] ? Promise.resolve(PXC[f.id]) : expensesQ().then(function (r) { return (PXC[f.id] = r.items.filter(function (e) { return e.linkId === f.id; })); });
      rows.then(go).catch(function () { host.innerHTML = '<p class="sub2">Year-to-date figures need the expense list. Refresh and try again.</p>'; });
    } else {
      go([]);
    }
  }
  function renderHolding(f) {
    markTab('#/holdings');
    TIPS = { f: f, edit: !!pageEdit && (isOwner() || f.canManage) };
    var x = C.holding(f), can = f.canManage;
    var ln = function (k, v, cls, opts) {
      opts = opts || {};
      var icon = opts.close ? closeInfo(opts.close, k) : ((opts.lock ? lock(opts.lock) : '') + info(opts.tip || '', 'ln:' + plain(k)));
      return '<div class="ln' + (cls ? ' ' + cls : '') + '"><span>' + k + icon + '</span><span class="num">' + v + '</span></div>';
    };
    var html = '<p class="meta"><a href="#/holdings">← Holdings</a></p><div class="spread"><div><h1>' + esc(f.address) + '</h1><p class="lead">' + esc(f.city) + info(f.partners || '', 'h:Partners') + '</p></div><div class="row">' +
      (can ? '<select id="st" class="btn" aria-label="Status">' + statusesOf(f).map(function (s) { return '<option' + (s === f.status ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>' : '<span class="pill s-' + esc(f.status.replace(/\s/g, '')) + '">' + esc(f.status) + '</span>') +
      tipToggle({ can: can }) + '<button class="btn" id="pdf" type="button">PDF Report</button>' + (can ? '<button class="btn" id="invs">Investors</button>' : '') + '</div></div>';
    if (TIPS && TIPS.edit && can) html += '<div id="edpanel" class="card rule" style="margin-top:18px"></div>';
    html += '<div class="grid g4" style="margin-top:4px">' +
      kpi('Equity', sMoney(x.equity, 0), (x.value ? money(x.value, 0) + ' value' : 'Needs value') + ' − ' + money(x.loanBalance, 0) + ' loan', x.equity < 0 ? 'bad' : 'good') +
      kpi('Monthly Cash Flow', x.hasIncome ? sMoney(x.monthlyCashFlow, 0) : '<span class="pill warn">Needs Data</span>', x.hasIncome ? '' : (x.rent ? 'Add monthly expenses' : 'Add rent and monthly expenses')) +
      kpi('Cash-On-Cash', x.hasIncome ? sPct(x.cashOnCash) : '—', '') +
      kpi('Total Return', sPct(x.totalRoi), 'Equity gain plus a year of cash flow') + '</div>';
    html += '<div class="grid g2" style="margin-top:22px"><div class="card rule"><h2>The Numbers' + info(f.notes || '', 'h:Notes') + '</h2><div class="lines">' +
      ln('Purchase Price', money(f.purchasePrice)) + ln('Closing Costs', money(f.buyClosingCosts), '', { close: 'Buying' }) + ln('Improvements Spent', money(f.rehabSpent), '', { lock: 'Total of this property’s improvement expense entries — locked' }) +
      (C.n(f.holdingCosts) ? ln('Holding Costs', money(f.holdingCosts), '', { lock: 'Total of this property’s Holding expense entries — locked' }) : '') +
      (C.n(f.sellingCosts) ? ln('Selling Costs', money(f.sellingCosts), '', { close: 'Selling' }) : '') +
      (C.n(f.otherCosts) ? ln(esc(f.otherCostsLabel || 'Other Costs'), money(f.otherCosts), '', { lock: 'Total of After-Sale expense entries — locked' }) : '') +
      ln('All-In Cost', money(x.allIn), 'tot', { lock: 'Sum of purchase, closing, improvements, and other cost lines — locked' }) +
      ln('Original Loan' + (f.lender ? ' · ' + esc(f.lender) : ''), money(f.loanAmount)) + (f.interestRate ? ln('Interest Rate', (Number(f.interestRate) || 0).toFixed(3).replace(/\.?0+$/, '') + '%') : '') + ln('Current Loan Balance', money(x.loanBalance)) + ln('Cash Invested', money(x.cashInvested), 'tot', { lock: 'Cash put into this property — locked' }) +
      ln('Current Value', x.value ? money(x.value) : '<span class="pill warn">Needs Value</span>') + ln('Equity', sMoney(x.equity), 'tot', { lock: 'Current value minus loan balance — locked' }) + '</div></div>' +
      '<div class="card rule"><h2>Return</h2><div style="display:flex;justify-content:center;gap:18px;margin-top:10px">' +
      donut(x.equityRoi || 0, 1, pct(x.equityRoi, 0), 'Equity Gain', x.equityRoi == null ? 'gold' : (x.equityRoi >= 0 ? 'good' : 'bad')) + donut(x.cashOnCash || 0, 0.2, x.hasIncome ? pct(x.cashOnCash, 1) : '—', 'Cash-On-Cash', 'gold') + '</div>' +
      '<hr class="sep"><div class="mini"><div>Purchased' + info(f.datesNote || '', 'h:Dates') + '<b>' + (purchasedText(f)) + '</b></div><div>Rented Since' + lock('Earliest unit rented-since date — locked') + '<b>' + (fmtDate(x.rentalStart || f.rentalStart) || C.fmtDate(C.purchaseDateOf(f) || f.purchaseDate) || '—') + '</b></div><div>Months Held' + lock('Calculated from the purchase date — locked') + '<b>' + (x.monthsHeld == null ? '—' : x.monthsHeld) + '</b></div><div>Value Vs All-In' + lock('Current value minus all-in cost — locked') + '<b>' + sMoney(x.value ? x.value - x.allIn : 0, 0) + '</b></div></div></div></div>';
    var unitRentRows = (x.units && x.units.length) ? x.units.map(function (u) { return '<div class="ln sub"><span class="lnl">' + esc(u.name || 'Unit') + (u.rentalStart ? ' · since ' + (fmtDate(u.rentalStart) || u.rentalStart) : '') + '</span><span class="num">' + money(u.rent) + '</span></div>'; }).join('') : '';
    html += '<div class="card rule rentcard" style="margin-top:16px"><h2>Rent And Cash Flow</h2><div class="lines">' +
      breakDown(ln('Monthly Rent', x.rent ? money(x.rent) : '<span class="pill warn">Needs Data</span>', '', { lock: (x.units && x.units.length) ? 'Sum of unit rents — locked' : 'Monthly rent — locked' }), unitRentRows) +
      ln('Monthly Expenses', x.expenses ? money(x.expenses) : '<span class="pill warn">Needs Data</span>') + (x.monthlyPayment ? ln('Monthly Payment', money(x.monthlyPayment)) : '') + ln('Monthly Cash Flow', x.hasIncome ? sMoney(x.monthlyCashFlow) : '<span class="pill warn">Needs Data</span>', 'tot', { lock: x.monthlyPayment ? 'Rent minus monthly expenses and the monthly payment — locked' : 'Rent minus monthly expenses — locked' }) + (x.hasIncome ? ln('Annual NOI', sMoney(x.noi), 'tot', { lock: 'Rent minus monthly expenses, × 12 — locked' }) : '') +
      '</div>' +
      '<div id="renttax" class="renttax"><p class="meta">Loading year-to-date…</p></div>' +
      (depositsHeld(f) ? '<div class="lines">' + ln('Security Deposits', money(depositsHeld(f))) + '</div>' : '') + '</div>';
    if (isOwner()) html += '<div class="label">Expenses</div><div id="proex"></div>';
    html += '<div class="label">Inventory Needs List</div><div id="invlist"></div>';
    html += '<div class="label">Documents' + info('PDF, JPG or PNG, under 10 MB. Click the name to open.', 'h:Documents') + '</div><div id="tdocs"></div>';
    html += '<div class="label">Internal Notes' + info('Internal only. Not included in PDF reports.', 'h:InternalNotes') + '</div><div id="tnotes"></div>';
    if (f.estimates && f.estimates.length) html += '<div class="label">Estimates Tied To This Holding</div>' + estTable(f.estimates);
    $app.innerHTML = html; animate();
    renderInventory('flip', f.id, f.inventory || [], can); propExpenses(f); renderDocuments(f); renderTNotes(f); fillRentTax(f, x, ln);
    var st = document.getElementById('st');
    if (st) st.onchange = function () { api('setStatus', { id: f.id, status: st.value }).then(function () { toast('Status set to ' + st.value + '.'); expensesChanged(); viewFlip(f.id, { status: st.value }); }).catch(function (e) { fail(e); st.value = f.status; }); };
    bindInvestors(f);
    bindPdf(function () { return pdfPropData(f, x); }, 'holding', 'Holding Report', f.address); bindTipToggle(f, { can: can });
    if (typeof bindEstRows === 'function') bindEstRows();
    runAfterFlipRender(f);
  }

  /* ---------- LANA HOMES Expenses (owner only) ---------- */
  var EX = { items: [], cats: [], f: { link: '', cat: '', from: '', to: '', q: '' } };
  function exLinkLabel(e) { return e.linkType === 'general' || !e.linkId ? 'General LLC' : (e.linkName || e.linkId); }
  function exFiltered() {
    var f = EX.f, q = f.q.toLowerCase();
    return EX.items.filter(function (e) {
      if (f.cat && e.category !== f.cat) return false;
      if (f.from && (!e.date || e.date < f.from)) return false;
      if (f.to && (!e.date || e.date > f.to)) return false;
      if (q && (e.payee + ' ' + e.notes + ' ' + e.method + ' ' + payerOf(e)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '0') < (a.date || '0') ? -1 : 1; });
  }
  var PB_RE = /^Paid by:\s*([^·]+?)\s*(?:·\s*|$)/;
  function payerOf(e) { if (e.paidBy) return e.paidBy; var m = PB_RE.exec(e.notes || ''); return m ? m[1] : ''; }
  var TAG_RE = /^(?:\s*(?:Buying|Rehab|Holding|Selling|After Sale|Operating|Excluded|Purchase Cash|Projected|At Sale)\s*(?:·\s*|$))+/;
  function notesOf(e) { return String(e.notes || '').replace(PB_RE, '').replace(TAG_RE, '').trim(); }
  // Notes keep the payer and phase in front ("Paid by: Zina · Selling · At Sale · …") so they survive any backend version.
  function tagNotes(payer, phase, atSale, text) {
    var t = String(text || '').replace(PB_RE, '').replace(TAG_RE, '').trim();
    // Purchase cash is partner capital, never a cost; the phrase keeps it out of the P&L on any backend version.
    if (phase === 'Purchase Cash' && !/Not in the deal P&L/i.test(t)) t = 'Not in the deal P&L (partner capital toward the price)' + (t ? ' · ' + t : '');
    return [payer ? 'Paid by: ' + payer : '', phase, atSale ? 'At Sale' : '', t].filter(Boolean).join(' · ');
  }
  function datePill(e) { return fmtDate(e.date) || '<span class="pill' + (C.atSaleOf(e) ? '' : ' warn') + '">' + (C.atSaleOf(e) ? 'At Sale' : 'Needs Date') + '</span>'; }
  function phasePill(e) { var p = C.phaseOf(e); return '<span class="pill ph' + (C.DEAL_PHASES.indexOf(p) < 0 ? ' off' : '') + '">' + esc(p) + (C.atSaleOf(e) && C.DEAL_PHASES.indexOf(p) >= 0 ? ' · At Sale' : '') + '</span>'; }
  function isGeneralExp(e) { return !e.linkId || !e.linkType || e.linkType === 'general' || e.linkType === 'llc'; }
  function viewExpenses() {
    loading();
    Promise.all([expensesQ(), loadFlips(true)]).then(function (res) {
      // The ledger page holds only General LLC (misc) expenses; property expenses live on each flip or holding.
      EX.items = res[0].items.filter(isGeneralExp);
      EX.cats = res[0].categories; EX.props = res[1]; EX.after = viewExpenses;
      drawExpenses();
    }).catch(fail);
  }
  function knownCategories(extra) {
    var seen = {}, out = [];
    function add(v) {
      v = String(v || '').trim();
      if (!v || /^other$/i.test(v) || /^office\s*&\s*software$/i.test(v) || seen[v]) return;
      seen[v] = 1; out.push(v);
    }
    CAT_FORM.forEach(add);
    (EX.cats || []).forEach(add);
    (EX.items || []).forEach(function (e) { add(e.category); });
    if (extra) add(extra);
    out.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    return out;
  }
  function expensesFilterOn() {
    var f = EX.f; return !!(f.cat || f.from || f.to || f.q);
  }
  function expensesFilterPrompt() {
    var f = EX.f;
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    var seen = {}, cats = [];
    (EX.items || []).forEach(function (e) {
      var c = String(e.category || '').trim();
      if (!c || /^other$/i.test(c) || /^office\s*&\s*software$/i.test(c) || seen[c]) return;
      seen[c] = 1; cats.push(c);
    });
    cats.sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    modal(
      '<h2>Filter</h2><div class="calcgrid">' +
        '<div class="field"><label>Category</label><select id="xf-c">' + opt('', 'All', f.cat) + cats.map(function (c) { return opt(c, c, f.cat); }).join('') + '</select></div>' +
        '<div class="field"><label>From</label><input type="date" id="xf-f" value="' + esc(f.from) + '"></div>' +
        '<div class="field"><label>To</label><input type="date" id="xf-t" value="' + esc(f.to) + '"></div>' +
        '<div class="field"><label>Search</label><input id="xf-q" value="' + esc(f.q) + '" placeholder="Payee, notes, method"></div>' +
      '</div><div class="row" style="margin-top:16px"><button type="button" class="btn gold" id="xf-ok">Apply</button><button type="button" class="btn" id="xf-clear">Clear</button><button type="button" class="btn" id="xf-cx">Cancel</button></div>',
      function (m) {
        m.querySelector('#xf-ok').onclick = function () {
          EX.f.cat = m.querySelector('#xf-c').value;
          EX.f.from = m.querySelector('#xf-f').value;
          EX.f.to = m.querySelector('#xf-t').value;
          EX.f.q = m.querySelector('#xf-q').value;
          closeModal();
          drawExpenses();
        };
        m.querySelector('#xf-clear').onclick = function () {
          EX.f = { link: '', cat: '', from: '', to: '', q: '' };
          closeModal();
          drawExpenses();
        };
        m.querySelector('#xf-cx').onclick = closeModal;
      }
    );
  }
  function expenseRowsTable(list) {
    return '<div class="card tblwrap"><table class="t"><thead><tr><th>Date</th><th>Payee</th><th>Category</th><th>Paid By</th><th>Method</th><th class="r">Amount</th><th>Receipt</th><th></th></tr></thead><tbody>' +
      (list.length ? list.map(function (e) {
        return '<tr class="erow" data-xe="' + esc(e.id) + '"><td>' + datePill(e) + '</td><td><b>' + esc(e.payee) + '</b>' + info(notesOf(e)) + '</td><td>' + esc(e.category) + (e.linkId ? '<div>' + phasePill(e) + '</div>' : '') + '</td><td>' + (payerOf(e) ? esc(payerOf(e)) : '<span class="meta">—</span>') + '</td><td class="meta">' + esc(e.method) + '</td>' +
          '<td class="r num">' + money(e.amount) + '</td><td>' + (e.receiptUrl ? '<a href="' + esc(e.receiptUrl) + '" target="_blank" rel="noopener">View</a>' : '<span class="meta">—</span>') + '</td>' +
          '<td class="r"><button type="button" class="btn sm" data-xe="' + esc(e.id) + '">Edit</button> <button type="button" class="btn sm danger" data-xd="' + esc(e.id) + '">Delete</button></td></tr>';
      }).join('') : '<tr><td colspan="8" class="empty">No expenses match.</td></tr>') + '</tbody></table></div>';
  }
  function bindExpenseRows(scope, items) {
    var root = scope || document;
    root.querySelectorAll('tr.erow').forEach(function (tr) { tr.onclick = function (ev) { if (ev.target.closest('button,a,.info')) return; var row = items.filter(function (e) { return e.id === tr.getAttribute('data-xe'); })[0]; if (row) editExpense(row); }; });
    root.querySelectorAll('button[data-xe]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); editExpense(items.filter(function (e) { return e.id === b.dataset.xe; })[0]); }; });
    root.querySelectorAll('button[data-xd]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); confirmBox('Delete Expense', '<p>Remove this entry from the ledger? Its receipt stays in Drive.</p>', 'Delete', function () { api('deleteExpense', { id: b.dataset.xd }).then(function () { expensesChanged(); toast('Deleted.'); (EX.after || viewExpenses)(); }).catch(fail); }); }; });
  }
  function drawExpenses() {
    var rows = exFiltered();
    var year = todayISO().slice(0, 4);
    var t = C.expenseTotalsOf(rows, year);
    var filt = expensesFilterOn();
    var html = '<div class="spread"><div><h1>LLC Expenses</h1><p class="lead">General and misc LANA HOMES LLC expenses not tied to a flip or holding. Property expenses live on each property. Only you can see this.</p></div>' +
      '<div class="row"><button class="btn gold" id="nx" type="button">Add Expense</button><button class="btn' + (filt ? ' on' : '') + '" id="xf" type="button">Filter' + (filt ? ' · On' : '') + '</button><button class="btn" id="csv" type="button">Export CSV</button></div></div>';
    html += '<div class="grid g4" style="margin-top:22px">' + kpi('YTD Expenses', money(t.ytd), year) + '</div>';
    html += '<div class="card" style="margin-top:22px"><h2>Categories</h2><div class="lines">' +
      (t.catKeys.length ? t.catKeys.map(function (k) {
        var lab = k || 'Needs Category';
        return '<div class="ln"><span>' + esc(lab) + lock('Sum of this category’s entries — locked') + '</span><span class="num">' + money(t.byCat[k]) + '</span></div>';
      }).join('') : '<p class="empty">No expenses match.</p>') + '</div></div>';
    html += '<div class="label">Entries</div>';
    if (!rows.length) {
      html += '<p class="empty">No expenses match.</p>';
    } else {
      t.yearKeys.forEach(function (y) {
        var group = rows.filter(function (e) { return C.expenseYearKey(e) === y; });
        var open = y === year || (!y && !t.byYear[year] && y === t.yearKeys[0]);
        html += '<details class="exyear"' + (open ? ' open' : '') + '><summary><span>' + esc(y || 'Needs Date') + '</span><span class="num">' + money(t.byYear[y]) + lock('Sum of this year’s entries — locked') + '</span></summary>' + expenseRowsTable(group) + '</details>';
      });
    }
    $app.innerHTML = html;
    document.getElementById('nx').onclick = function () { editExpense(null); };
    document.getElementById('xf').onclick = expensesFilterPrompt;
    document.getElementById('csv').onclick = function () { exportCsv(rows); };
    bindExpenseRows($app, EX.items);
  }
  function csvCell(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  // Expenses tied to one flip or holding (owner only; the server rejects everyone else).
  var CAT_FORM = ['Repairs & Materials', 'Labor', 'Material', 'Contractor', 'Holding', 'Relocation', 'Utilities', 'Permits', 'Reports', 'Marketing', 'Closing Costs', 'Insurance', 'Property Taxes', 'Loan Interest', 'HOA', 'Purchase Cash', 'Lending Expenses', 'Office Supplies', 'Software'];
  var CAT_FORM_LABEL = { 'Repairs & Materials': 'Labor & Material' };
  var CAT_DISPLAY_ORDER = ['Labor & Material', 'Labor', 'Material', 'Contractor', 'Holding', 'Utilities', 'Permits', 'Reports', 'Marketing', 'Buying Closing Costs', 'Selling Closing Costs', 'Closing Costs', 'Insurance', 'Taxes', 'Financing/Interest'];
  function catDisplayOf(e) {
    var c = String(e.category || '').trim(), ph = C.phaseOf(e);
    if (c === 'Repairs & Materials' || c === 'Labor & Material') return 'Labor & Material';
    if (c === 'Labor') return 'Labor';
    if (c === 'Material' || c === 'Materials') return 'Material';
    if (c === 'Holding') return 'Holding';
    if (c === 'Utilities') return 'Utilities';
    if (c === 'Permits' || c === 'Dues, Licenses & Fees') return 'Permits';
    if (c === 'Reports') return 'Reports';
    if (c === 'Marketing' || c === 'Marketing & Gifts') return 'Marketing';
    if (c === 'Closing Costs' || c === 'Buying Closing Costs' || c === 'Selling Closing Costs') {
      if (ph === 'Buying') return 'Buying Closing Costs';
      if (ph === 'Selling') return 'Selling Closing Costs';
      return 'Closing Costs';
    }
    if (c === 'Insurance') return 'Insurance';
    if (c === 'Property Taxes' || c === 'Taxes') return 'Taxes';
    if (c === 'Loan Interest' || c === 'Financing/Interest' || c === 'Interest') return 'Financing/Interest';
    return c;
  }
  function expenseCatOptions(selected) {
    var seen = {}, out = [];
    function add(v) {
      v = String(v || '').trim();
      if (!v || seen[v] || /^other$/i.test(v) || /^office\s*&\s*software$/i.test(v)) return;
      seen[v] = 1;
      out.push('<option value="' + esc(v) + '"' + (v === selected ? ' selected' : '') + '>' + esc(CAT_FORM_LABEL[v] || v) + '</option>');
    }
    knownCategories(selected).forEach(add);
    if (selected) add(selected);
    return out.join('');
  }
  function expenseBreakdownLines(exp, f) {
    var lockTxt = 'Part of Total Expenses — locked';
    var partners = ((f && f.investors) || []).filter(function (x) { return x && x.name && !x.payout && !x.meta; }).map(function (x) { return x.name; });
    function payerKey(e) {
      var p = String(payerOf(e) || '').trim();
      if (!p) return { key: '__none__', label: 'Payer not recorded' };
      if (/escrow/i.test(p)) return { key: '__escrow__', label: 'Paid at closing (escrow)' };
      for (var i = 0; i < partners.length; i++) {
        if (C.payerMatches(p, partners[i])) return { key: 'p:' + partners[i].toLowerCase(), label: 'Expenses paid by ' + partners[i] };
      }
      return { key: 'o:' + p.toLowerCase(), label: 'Expenses paid by ' + p };
    }
    var byPay = {}, payOrder = [];
    exp.forEach(function (e) {
      var g = payerKey(e);
      if (!byPay[g.key]) { byPay[g.key] = { label: g.label, amt: 0, key: g.key }; payOrder.push(g.key); }
      byPay[g.key].amt += e.amount;
    });
    var rank = function (k) {
      if (k.indexOf('p:') === 0) {
        var name = byPay[k].label.replace(/^Expenses paid by /, '');
        var i = partners.indexOf(name); return i >= 0 ? i : 50;
      }
      if (k === '__escrow__') return 80;
      if (k === '__none__') return 99;
      return 90;
    };
    payOrder.sort(function (a, b) { return rank(a) - rank(b); });
    var byCat = {}, catKeys = [];
    exp.forEach(function (e) {
      var lab = catDisplayOf(e);
      if (byCat[lab] == null) { byCat[lab] = 0; catKeys.push(lab); }
      byCat[lab] += e.amount;
    });
    catKeys.sort(function (a, b) {
      var ia = CAT_DISPLAY_ORDER.indexOf(a), ib = CAT_DISPLAY_ORDER.indexOf(b);
      if (ia < 0 && a === 'Other') ia = 1000;
      if (ib < 0 && b === 'Other') ib = 1000;
      if (ia < 0) ia = 500;
      if (ib < 0) ib = 500;
      if (ia !== ib) return ia - ib;
      return a < b ? -1 : 1;
    });
    function line(label, amt) {
      if (!amt) return '';
      return '<div class="exline"><span>' + esc(label) + lock(lockTxt) + '</span><span class="num">' + money(amt) + '</span></div>';
    }
    var pays = payOrder.map(function (k) { return line(byPay[k].label, byPay[k].amt); }).join('');
    var cats = catKeys.map(function (k) { return line(k, byCat[k]); }).join('');
    return (pays ? '<div class="exbreak">' + pays + '</div>' : '') + (cats ? '<div class="exbreak"><div class="exh">Categories</div>' + cats + '</div>' : '');
  }
  function propExpenses(f) {
    var host = document.getElementById('proex'); if (!host || !isOwner()) return;
    host.innerHTML = '<div class="loading">Loading…</div>';
    Promise.all([expensesQ(), loadFlips()]).then(function (res) {
      EX.cats = res[0].categories; EX.props = res[1] || []; EX.after = function () { viewFlip(f.id); };
      var rows = res[0].items.filter(function (e) { return e.linkId === f.id; }).sort(function (a, b) { return (b.date || '0') < (a.date || '0') ? -1 : 1; });
      PXC[f.id] = rows;
      // Purchase Cash entries are partners' money toward the price (capital), so they are excluded from Total Expenses. They still appear as rows in the table.
      var isPc = function (e) { return C.phaseOf(e) === 'Purchase Cash'; };
      var exp = rows.filter(function (e) { return !isPc(e); });
      // Unsold flip: at-sale lines are projections (paid from a future sale), so they stay out of Total Expenses.
      var projAt = 0;
      if (!isHolding(f) && f.status !== 'Sold') {
        projAt = exp.filter(function (e) { return C.atSaleOf(e); }).reduce(function (t, e) { return t + e.amount; }, 0);
        exp = exp.filter(function (e) { return !C.atSaleOf(e); });
      }
      var total = exp.reduce(function (t, e) { return t + e.amount; }, 0);
      var off = exp.filter(function (e) { return C.DEAL_PHASES.indexOf(C.phaseOf(e)) < 0; }).reduce(function (t, e) { return t + e.amount; }, 0);
      host.innerHTML = '<div class="card tblwrap"><div class="exhead"><div class="kpi"><div class="k">Total Expenses' + lock('Sum of this property’s expense entries (not including Purchase Cash capital) — locked') + info(off ? money(off) + ' of these entries are marked Excluded or Operating, so they are not in the deal numbers' : '') + '</div><div class="v" style="font-size:24px;margin-top:6px">' + money(total) + '</div><div class="meta">' + exp.length + ' entr' + (exp.length === 1 ? 'y' : 'ies') + '</div></div>' +
        '<div class="row"><button type="button" class="btn sm" id="pxcsv">Export CSV</button><button type="button" class="btn sm gold" id="pxadd">Add Expense</button></div></div>' +
        (exp.length ? expenseBreakdownLines(exp, f) : '') +
        (projAt ? '<div class="exbreak"><div class="exline"><span>Projected At Sale · Not Paid' + info('Projected lines to be paid from a future sale through escrow. Not part of Total Expenses or the actual numbers; they are used only in If Sold.') + '</span><span class="num">' + money(projAt) + '</span></div></div>' : '') +
        (rows.length ? '<details class="exdetails"><summary><span class="exd-show">Show Expense Details</span><span class="exd-hide">Hide Expense Details</span></summary>' : '') +
        '<table class="t"><thead><tr><th>Date</th><th>Payee</th><th>Category</th><th>Paid By</th><th>Method</th><th class="r">Amount</th><th>Receipt</th><th></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (e) {
          return '<tr class="erow" data-xe="' + esc(e.id) + '"><td>' + datePill(e) + '</td><td><b>' + esc(e.payee) + '</b>' + info(notesOf(e)) + '</td><td>' + esc(e.category) + (e.linkId ? '<div>' + phasePill(e) + '</div>' : '') + '</td><td>' + (payerOf(e) ? esc(payerOf(e)) : '<span class="meta">—</span>') + '</td><td class="meta">' + esc(e.method) + '</td>' +
            '<td class="r num">' + money(e.amount) + '</td><td>' + (e.receiptUrl ? '<a href="' + esc(e.receiptUrl) + '" target="_blank" rel="noopener">View</a>' : '<span class="meta">—</span>') + '</td>' +
            '<td class="r"><button type="button" class="btn sm" data-xe="' + esc(e.id) + '">Edit</button> <button type="button" class="btn sm danger" data-xd="' + esc(e.id) + '">Delete</button></td></tr>';
        }).join('') : '<tr><td colspan="8" class="empty">No expenses on this property yet.</td></tr>') + '</tbody></table>' +
        (rows.length ? '</details>' : '') + '</div>';
      document.getElementById('pxadd').onclick = function () { editExpense(null, f); };
      document.getElementById('pxcsv').onclick = function () { exportCsv(rows); };
      host.querySelectorAll('tr.erow').forEach(function (tr) { tr.onclick = function (ev) { if (ev.target.closest('button,a,.info')) return; var row = rows.filter(function (e) { return e.id === tr.getAttribute('data-xe'); })[0]; if (row) editExpense(row, f); }; });
      host.querySelectorAll('button[data-xe]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); editExpense(rows.filter(function (e) { return e.id === b.dataset.xe; })[0], f); }; });
      host.querySelectorAll('button[data-xd]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); confirmBox('Delete Expense', '<p>Remove this entry from the ledger? Its receipt stays in Drive.</p>', 'Delete', function () { api('deleteExpense', { id: b.dataset.xd }).then(function () { expensesChanged(); toast('Deleted.'); viewFlip(f.id); }).catch(fail); }); }; });
    }).catch(function (e) { host.innerHTML = '<p class="empty">' + esc(e.message || 'Could not load expenses.') + '</p>'; });
  }
  function exportCsv(rows) {
    var head = ['Date', 'Payee', 'Category', 'Amount', 'Paid By', 'Method', 'Property', 'Notes', 'Receipt'];
    var lines = [head.join(',')].concat(rows.map(function (e) { return [e.date, e.payee, e.category, e.amount.toFixed(2), payerOf(e), e.method, exLinkLabel(e), notesOf(e), e.receiptUrl].map(csvCell).join(','); }));
    var blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'LANA HOMES Expenses ' + todayISO() + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function readB64(file) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = no; r.readAsDataURL(file); }); }
  function editExpense(e, prop, opts) {
    opts = opts || {};
    EX.cats = EX.cats && EX.cats.length ? EX.cats : CAT_FORM.slice();
    EX.props = EX.props || [];
    var isNew = !e || !e.id; e = e || { date: todayISO(), linkType: prop ? (isHolding(prop) ? 'holding' : 'flip') : 'general', linkId: prop ? prop.id : '', category: '', amount: '', method: 'LLC Card' };
    if (opts.phase && isNew) e.phase = opts.phase;
    var cur = e.linkType === 'general' || !e.linkId ? 'general' : e.linkId;
    var curPhase = isNew ? (opts.phase || e.phase || 'Rehab') : C.phaseOf(e), curAt = !isNew && C.atSaleOf(e);
    modal('<h2>' + (isNew ? 'Add Expense' : 'Edit Expense') + '</h2><div class="calcgrid">' +
      '<div class="field"><label>Date</label><input type="date" id="ed1" value="' + esc(e.date) + '"></div><div class="field"><label>Payee</label><input id="ed2" value="' + esc(e.payee || '') + '"></div>' +
      '<div class="field"><label>Category</label><select id="ed3">' + expenseCatOptions(e.category) + '<option value="__new__">+ New Category</option></select><div id="ed3new" hidden style="margin-top:8px"><input id="ed3n" placeholder="Category name" autocomplete="off"></div></div>' +
      '<div class="field"><label>Amount (Negative For A Refund)</label><input id="ed4" inputmode="decimal" value="' + esc(e.amount) + '"></div>' +
      '<div class="field"><label>Paid By</label><input id="ed9" list="ed9l" value="' + esc(payerOf(e)) + '" placeholder="Enrique, Zina, Aldo, Escrow"><datalist id="ed9l"><option>Enrique</option><option>Zina</option><option>Aldo</option><option>Escrow (at sale)</option><option>LANA HOMES LLC</option></datalist></div>' +
      '<div class="field"><label>Method</label><input id="ed5" value="' + esc(e.method || '') + '" placeholder="LLC Card, Zelle, Check"></div>' +
      '<div class="field"><label>Property</label><select id="ed6"><option value="general">General LLC</option>' + EX.props.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + (isHolding(p) ? 'Holding · ' : 'Flip · ') + esc(p.address) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="calcgrid"><div class="field"><label>Counts As</label><select id="edp">' + C.PHASES.map(function (p) { return '<option' + (p === curPhase ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>When</label><select id="eda"><option value="0">Paid now</option><option value="1"' + (curAt ? ' selected' : '') + '>At sale (escrow pays it from the proceeds)</option></select></div></div>' +
      '<div class="field"><label>Notes</label><textarea id="ed7" rows="2">' + esc(notesOf(e)) + '</textarea></div>' +
      '<div class="field"><label>Receipt (PDF Or Photo, Under 10 MB)' + (e.receiptUrl ? ' · <a href="' + esc(e.receiptUrl) + '" target="_blank" rel="noopener">Current</a>' : '') + '</label><input type="file" id="ed8" accept="application/pdf,image/jpeg,image/png,image/heic,image/webp"></div>' +
      '<div class="row"><button type="button" class="btn gold" id="exp-ok">Save</button><button type="button" class="btn" id="exp-cx">Cancel</button></div>', function (m) {
      var catSel = m.querySelector('#ed3'), catNew = m.querySelector('#ed3new');
      var syncCat = function () { catNew.hidden = catSel.value !== '__new__'; if (!catNew.hidden) { var n = m.querySelector('#ed3n'); if (n && !n.value) n.focus(); } };
      catSel.onchange = syncCat; syncCat();
      m.querySelector('#exp-cx').onclick = closeModal;
      m.querySelector('#exp-ok').onclick = function () {
        var b = this; b.disabled = true;
        var link = document.getElementById('ed6').value;
        var catPick = catSel.value, category = catPick === '__new__' ? String((m.querySelector('#ed3n').value || '')).trim() : catPick;
        if (!category || (catPick === '__new__' && !category)) { toast('Add a category name.', true); b.disabled = false; return; }
        if (/^other$/i.test(category) || /^office\s*&\s*software$/i.test(category)) { toast('Pick a category.', true); b.disabled = false; return; }
        var body = { id: e.id || '', date: document.getElementById('ed1').value, payee: document.getElementById('ed2').value, category: category,
          amount: C.n(document.getElementById('ed4').value), method: document.getElementById('ed5').value, paidBy: document.getElementById('ed9').value.trim(), notes: document.getElementById('ed7').value,
          linkType: link === 'general' ? 'general' : 'flip', linkId: link === 'general' ? '' : link };
        // Phase and At Sale are stored as fields (backend 1.4.0+) and as tags in front of the notes, so an edit never drops them.
        body.phase = document.getElementById('edp').value; body.atSale = document.getElementById('eda').value;
        body.notes = tagNotes(body.paidBy, link === 'general' ? '' : body.phase, link !== 'general' && body.atSale === '1', body.notes);
        var file = document.getElementById('ed8').files[0];
        var up = file ? (file.size > 10 * 1024 * 1024 ? Promise.reject(new Error('Receipts must be under 10 MB.')) : readB64(file).then(function (d) { return api('uploadReceipt', { name: file.name, mime: file.type, data: d }); })) : Promise.resolve(null);
        up.then(function (r) { if (r) { body.receiptId = r.receiptId; body.receiptName = r.receiptName; } return api('saveExpense', { expense: body }); })
          .then(function () { expensesChanged(); closeModal(); toast('Saved.'); (opts.after || EX.after || viewExpenses)(); }).catch(fail).then(function () { b.disabled = false; });
      };
    });
  }

  /* ---------- admin ---------- */
  function viewAdmin() {
    loading();
    Promise.all([api('listUsers'), loadFlips(true)]).then(function (res) {
      var users = res[0], flips = res[1].filter(function (f) { return !isHolding(f); });
      var html = '<div class="spread"><div><h1>Admin</h1><p class="lead">Invite people to specific flips. They only see what they’re invited to. Holdings stay private to you. Only you can grant Admin on a flip.</p></div><div class="row" style="margin-bottom:18px"><button class="btn gold" id="nf">New Flip</button><a class="btn" href="#/estimates">All Estimates</a></div></div>';
      html += '<div class="label">Invite Someone</div><div class="card rule"><div class="calcgrid"><div class="field"><label>Email</label><input id="aem" type="email"></div><div class="field"><label>Name (Optional)</label><input id="anm"></div>' +
        '<div class="field"><label>Flip</label><select id="afl">' + flips.map(function (f) { return '<option value="' + esc(f.id) + '">' + esc(f.address) + ' · ' + esc(f.status) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>Role</label><select id="arl"><option value="member">Member — View Only</option><option value="admin">Admin On This Flip</option></select></div></div><button class="btn gold" id="ainv">Send Invite</button></div>';
      html += '<div class="label">Users</div><div class="card tblwrap"><table class="t"><thead><tr><th>User</th><th>Flips</th><th class="r">Estimates</th><th>Last Sign-In</th><th></th></tr></thead><tbody>' +
        users.map(function (u) {
          return '<tr><td><b>' + esc(u.name || u.email) + '</b>' + (u.role === 'owner' ? ' <span class="pill admin">Owner</span>' : '') + (u.active ? '' : ' <span class="pill warn">Off</span>') + '<div class="meta">' + esc(u.email) + '</div></td>' +
            '<td>' + (u.role === 'owner' ? '<span class="meta">Everything</span>' : (u.flips.filter(function (f) { return f.kind !== 'holding'; }).length ? u.flips.filter(function (f) { return f.kind !== 'holding'; }).map(function (f) { return '<a class="pill' + (f.role === 'admin' ? ' admin' : '') + '" style="margin:2px;text-decoration:none" href="#/flip/' + esc(f.flipId) + '">' + esc(f.address) + (f.role === 'admin' ? ' · Admin' : '') + '</a>'; }).join('') : '<span class="meta">None</span>')) + '</td>' +
            '<td class="r num">' + u.estimates + '</td><td class="meta">' + (u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'Never') + '</td>' +
            '<td class="r">' + (u.role === 'owner' ? '' : '<button class="btn sm' + (u.active ? ' danger' : '') + '" data-act="' + esc(u.id) + '" data-on="' + (u.active ? '0' : '1') + '">' + (u.active ? 'Turn Off' : 'Turn On') + '</button>') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
      $app.innerHTML = html;
      document.getElementById('nf').onclick = function () { editFlip(null); };
      document.getElementById('ainv').onclick = function () {
        var b = this; b.disabled = true;
        api('inviteUser', { flipId: document.getElementById('afl').value, email: document.getElementById('aem').value, name: document.getElementById('anm').value, role: document.getElementById('arl').value })
          .then(function () { toast('Invite sent.'); viewAdmin(); }).catch(fail).then(function () { b.disabled = false; });
      };
      document.querySelectorAll('[data-act]').forEach(function (b) { b.onclick = function () { api('setUserActive', { userId: b.dataset.act, active: b.dataset.on === '1' }).then(viewAdmin).catch(fail); }; });
    }).catch(fail);
  }

  // One shared popover for every (i): tap toggles it (iPhone), hover shows it on desktop, tapping elsewhere or scrolling closes it.
  (function () {
    var tip = document.createElement('div'); tip.id = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.appendChild(tip);
    var cur = null;
    function show(b, click) {
      var key = b.getAttribute('data-key');
      if (key && click && TIPS && TIPS.edit) { hide(); tipEditor(key, b.getAttribute('data-def') || ''); return; }
      cur = b; tip.textContent = b.getAttribute('data-tip'); tip.hidden = false;
      var r = b.getBoundingClientRect(), w = Math.min(280, window.innerWidth - 24); tip.style.maxWidth = w + 'px';
      var tw = tip.offsetWidth, th = tip.offsetHeight, left = Math.max(12, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 12));
      var top = r.bottom + 8; if (top + th > window.innerHeight - 8) top = r.top - th - 8;
      tip.style.left = left + 'px'; tip.style.top = top + 'px';
    }
    function hide() { cur = null; tip.hidden = true; }
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.info');
      if (b && b.getAttribute('data-close')) {
        e.preventDefault(); e.stopPropagation(); hide();
        var f = TIPS && TIPS.f; if (f) openClosingItems(f, b.getAttribute('data-close'));
        return;
      }
      if (b) { e.preventDefault(); e.stopPropagation(); if (cur === b) hide(); else show(b, true); return; }
      if (!tip.contains(e.target)) hide();
    }, true);
    document.addEventListener('mouseover', function (e) { var b = e.target.closest && e.target.closest('.info'); if (b && matchMedia('(hover:hover)').matches) show(b); });
    document.addEventListener('mouseout', function (e) { var b = e.target.closest && e.target.closest('.info'); if (!b || !matchMedia('(hover:hover)').matches) return; hide(); });
    tip.addEventListener('mouseleave', function () { if (matchMedia('(hover:hover)').matches) hide(); });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || tip.hidden) return;
      var md = document.getElementById('modal'); if (md && !md.hidden) return;
      e.preventDefault(); hide();
    });
    window.addEventListener('scroll', hide, { passive: true }); window.addEventListener('hashchange', hide);
  })();

  boot().then(function () { renderChrome(); route(); });
})();
