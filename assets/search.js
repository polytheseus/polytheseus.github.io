// Site search (redesign phase 2, 2026-12-24). Source: ops/builds/site-search.js, copied to
// sellertaxcalculator (products/sidehustle-tax/search.js) and polytheseus.com (hub/assets/search.js) by
// ops/builds/build-site-search.py. Runs entirely in the browser: the index loads the first time the box is
// used, nothing typed leaves the page. Counter: the first search on a page loads
// https://polytheseus.com/get/<site>/search.<page> (or search-none.<page> if nothing matched) in a hidden
// frame, so Cloudflare Web Analytics counts it by path. The query itself is never sent.
//   <form class="site-search" data-index="/guides" data-site="stc">  index = the /guides page (a[data-d] links)
//   <form class="site-search" data-index="/assets/search-index.json" data-site="hub">  index = [[url,title,desc,group,keywords],...]
(function () {
  var form = document.querySelector('form.site-search');
  if (!form) return;
  var input = form.querySelector('input[type=search]');
  var box = form.querySelector('.ss-results');
  var site = form.getAttribute('data-site') || 'site';
  var src = form.getAttribute('data-index');
  var all = form.getAttribute('data-all') || '/guides';  // 'see every page' link when nothing matches
  var items = null, loading = null, counted = {}, sel = -1, shown = [];
  var page = location.pathname.replace(/^\/+|\/+$/g, '').replace(/\.html$/, '').replace(/\//g, '~') || 'home';
  // Words people type for the same thing. Each query word also matches its partners.
  // Words people type for the same thing. A query word also matches each partner; a partner with spaces is a phrase
  // (every word in it must match), so "uc" finds "universal credit" and not every page with "credit".
  var SYN = {
    uc: ['universal credit'], ni: ['national insurance', 'class 2', 'class 4'], sa: ['self assessment'], mtd: ['making tax digital'],
    ctr: ['council tax reduction'], cb: ['child benefit'], wfh: ['use of home', 'working from home'], hep: ['household energy'],
    hmrc: ['hmrc', 'tax office'], return: ['self assessment', 'sa100'], late: ['penalty', 'penalties', 'missed', 'deadline'],
    penalty: ['penalties', 'late'], fine: ['penalty', 'penalties'], pay: ['payment', 'payments', 'paid', 'paying'],
    paid: ['pay', 'payment', 'paying'], dates: ['date', 'days'], when: ['dates', 'date', 'deadline', 'deadlines'],
    sole: ['selfemployed'], trader: ['selfemployed'], freelance: ['selfemployed', 'freelancer'], freelancer: ['selfemployed', 'freelance'],
    landlord: ['landlords', 'rental', 'rent', 'property'], rent: ['rental', 'landlord', 'property'],
    debt: ['debts', 'arrears', 'owe'], owe: ['debt', 'overpayment'], budget: ['budgeting', 'spend'],
    benefits: ['benefit', 'universal credit'], benefit: ['benefits'], earn: ['income', 'earnings', 'trading allowance', 'personal allowance'],
    selling: ['sell', 'seller', 'sellers'], sell: ['selling', 'seller'], sold: ['selling', 'sell'],
    car: ['mileage', 'vehicle', 'van'], mileage: ['miles', 'car'], expenses: ['expense', 'allowable', 'claim'],
    christmas: ['december'], energy: ['heating', 'fuel'], heating: ['energy', 'fuel', 'winter'],
    pension: ['pensioner', 'pensions'], sick: ['ill', 'illness', 'esa'], baby: ['maternity', 'paternity'],
    twice: ['two', 'double'], two: ['twice'], letter: ['letters'], refund: ['rebate', 'repayment'], rebate: ['refund'],
    report: ['reports', 'comments'], teacher: ['teachers', 'school', 'classroom'], kids: ['children', 'child', 'childcare']
  };
  var STOP = {the: 1, a: 1, an: 1, to: 1, of: 1, for: 1, and: 1, or: 1, i: 1, my: 1, do: 1, is: 1, in: 1, on: 1, how: 1, what: 1, much: 1, can: 1, if: 1, me: 1, you: 1, it: 1, get: 1, be: 1, does: 1, have: 1, am: 1, im: 1, with: 1};

  function norm(s) { return (s || '').toLowerCase().replace(/[’']/g, '').replace(/self[\s-]+employed/g, 'selfemployed').replace(/[^a-z0-9£\-]+/g, ' '); }
  function words(s) { return norm(s).split(' ').filter(Boolean); }

  function load() {
    if (items) return Promise.resolve(items);
    if (loading) return loading;
    loading = fetch(src, {credentials: 'omit'}).then(function (r) { return src.slice(-5) === '.json' ? r.json() : r.text(); }).then(function (d) {
      if (typeof d === 'string') {
        var doc = new DOMParser().parseFromString(d, 'text/html'), out = [];
        doc.querySelectorAll('section.guide-group').forEach(function (sec) {
          var g = (sec.querySelector('h2') || {}).textContent || '';
          sec.querySelectorAll('a[data-d]').forEach(function (a) {
            out.push([a.getAttribute('href'), a.textContent, a.getAttribute('data-d'), g, a.getAttribute('data-k')]);
          });
        });
        d = out;
      }
      items = d.map(function (it) {
        return {u: it[0], t: it[1], d: it[2] || '', g: it[3] || '', tw: words(it[1]), dw: words(it[2] + ' ' + it[3] + ' ' + (it[4] || ''))};
      });
      return items;
    });
    return loading;
  }

  function hit(list, w) {
    // whole word = 1, word starts with it (3+ letters) = 0.6
    var best = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i] === w) return 1;
      if (w.length >= 3 && list[i].indexOf(w) === 0) best = 0.6;
    }
    return best;
  }

  function df(w) {
    // share of pages that mention a word: very common ones ("tax" on a tax site) count less and aren't required
    var n = 0;
    items.forEach(function (it) { if (hit(it.tw, w) || hit(it.dw, w)) n++; });
    return n / items.length;
  }

  function search(q) {
    var qw = words(q).filter(function (w) { return !STOP[w]; });
    if (!qw.length) return [];
    var common = qw.map(function (w) { return qw.length > 1 && df(w) > 0.3; });
    var res = [];
    items.forEach(function (it) {
      var score = 0, missing = 0, inTitle = 0;
      qw.forEach(function (w, wi) {
        var alts = [w].concat(SYN[w] || []), s = 0, t = 0;
        alts.forEach(function (a, ai) {
          var k = ai ? 0.7 : 1, as = Infinity, at = 1;
          a.split(' ').forEach(function (aw) {
            var ht = hit(it.tw, aw);
            if (!ht) at = 0;
            as = Math.min(as, 3 * ht || hit(it.dw, aw));
          });
          if (as > 0) { s = Math.max(s, k * as); if (at) t = 1; }
        });
        if (common[wi]) s *= 0.3;
        else if (!s) missing++;
        inTitle += t;
        score += s;
      });
      if (inTitle === qw.length) score *= 1.5;
      if (score && missing === 0) res.push([score, it]);
      else if (score && missing <= Math.floor(qw.length / 3)) res.push([score / 3, it]);
    });
    res.sort(function (a, b) { return b[0] - a[0] || a[1].t.length - b[1].t.length; });
    return res.slice(0, 8).map(function (r) { return r[1]; });
  }

  function count(action) {
    if (counted[action] || counted.any) return;
    counted[action] = counted.any = true;
    var f = document.createElement('iframe');
    f.src = 'https://polytheseus.com/get/' + site + '/' + action + '.' + page;
    f.hidden = true; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true');
    document.body.appendChild(f);
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]; }); }

  var timer = null;
  function render() {
    var q = input.value.trim();
    sel = -1;
    if (q.length < 2) { box.hidden = true; box.innerHTML = ''; shown = []; return; }
    load().then(function () {
      if (input.value.trim() !== q) return;
      shown = search(q);
      if (!shown.length) {
        box.innerHTML = '<p class="ss-none">Nothing found for “' + esc(q) + '”. Try one word, like <em>credit</em>, <em>vinted</em> or <em>deadline</em>, or <a href="' + all + '">see every page</a>.</p>';
      } else {
        box.innerHTML = '<ul role="listbox">' + shown.map(function (it, i) {
          var ext = /^https?:/.test(it.u) ? ' <span class="ss-site">' + esc(it.u.split('/')[2].replace('www.', '')) + '</span>' : '';
          return '<li><a id="ss-' + i + '" role="option" href="' + esc(it.u) + '"><strong>' + esc(it.t) + '</strong>' + ext +
            '<span>' + esc(it.d.length > 110 ? it.d.slice(0, 107).replace(/\s+\S*$/, '') + '…' : it.d) + '</span></a></li>';
        }).join('') + '</ul>';
      }
      box.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(function () { if (q.length >= 3) count(shown.length ? 'search' : 'search-none'); }, 1200);
    }).catch(function () {
      box.innerHTML = '<p class="ss-none">Search didn’t load. <a href="' + all + '">See every page</a>.</p>';
      box.hidden = false;
    });
  }

  input.addEventListener('focus', function () { load().catch(function () {}); });
  input.addEventListener('input', render);
  input.addEventListener('keydown', function (e) {
    var links = box.querySelectorAll('a[role=option]');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!links.length) return;
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length;
      links.forEach(function (a, i) { a.classList.toggle('ss-on', i === sel); });
    } else if (e.key === 'Escape') { box.hidden = true; }
  });
  form.addEventListener('submit', function (e) {
    var links = box.querySelectorAll('a[role=option]');
    if (links.length) { e.preventDefault(); location.href = links[sel >= 0 ? sel : 0].href; }
    else if (!input.value.trim()) { e.preventDefault(); }
  });
  document.addEventListener('click', function (e) { if (!form.contains(e.target)) box.hidden = true; });
  // /guides?q=... (the no-JS fallback target, and shareable): open with the results showing
  var m = location.search.match(/[?&]q=([^&]*)/);
  if (m) { input.value = decodeURIComponent(m[1].replace(/\+/g, ' ')); render(); }
})();

// "Back to <topic> help" line (2026-12-25). A tap on a chooser card (main.uchelp a.pop on the /*-help pages)
// remembers the chooser in sessionStorage (this tab only, nothing sent). If the next page is the card's target,
// a small line above the page header offers the way back, so a mis-tap on a phone isn't a dead end. Any other
// page clears it. Counter: a tap loads https://polytheseus.com/get/stc/back-<chooser>.<page> in a hidden frame.
(function () {
  var KEY = 'chooserBack';
  function norm(p) { return (p || '').replace(/\.html$/, '').replace(/\/+$/, '') || '/'; }
  var here = norm(location.pathname);
  var ss;
  try { ss = window.sessionStorage; ss.getItem(KEY); } catch (e) { return; }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('main.uchelp a.pop');
    if (!a || a.host !== location.host) return;
    var h1 = document.querySelector('h1');
    var label = ((h1 && h1.textContent) || document.title).split(':')[0].trim();
    if (!/help$/i.test(label)) label += ' help';
    try { ss.setItem(KEY, JSON.stringify({ from: here, label: label, to: norm(a.pathname), t: Date.now() })); } catch (err) {}
  }, true);
  var rec = null;
  try { rec = JSON.parse(ss.getItem(KEY) || 'null'); } catch (e) {}
  if (!rec || here === rec.from) return;
  if (here !== rec.to || Date.now() - rec.t > 30 * 60 * 1000) { ss.removeItem(KEY); return; }
  function show() {
    var anchor = document.querySelector('header.site-header') || document.querySelector('main');
    if (!anchor || document.querySelector('.chooser-back')) return;
    var st = document.createElement('style');
    st.textContent = '.chooser-back{max-width:760px;margin:10px auto 0;padding:0 20px;font-size:15px;scroll-margin-top:8px}' +
      '.chooser-back a{display:inline-block;padding:6px 0;font-weight:600}';
    document.head.appendChild(st);
    function line() {
      var p = document.createElement('p');
      p.className = 'chooser-back';
      var a = document.createElement('a');
      a.href = rec.from;
      a.textContent = '\u2190 Not the right page? Back to ' + rec.label;
      p.appendChild(a);
      a.addEventListener('click', back);
      return p;
    }
    anchor.parentNode.insertBefore(line(), anchor);
    // Chooser cards mostly link to a form anchor (#rrForm), so the page opens scrolled past the header:
    // put a second copy just above the anchored element and keep it in view.
    var tgt = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (tgt && tgt.parentNode && !/^(TR|TD|TH|LI|TBODY|OPTION|SUMMARY)$/.test(tgt.tagName) &&
        anchor.compareDocumentPosition(tgt) & Node.DOCUMENT_POSITION_FOLLOWING) {
      var p2 = line();
      p2.style.margin = '0 0 8px'; p2.style.padding = '0';
      tgt.parentNode.insertBefore(p2, tgt);
      var keep = function () { p2.scrollIntoView({ block: 'start' }); };
      if (document.readyState === 'complete') setTimeout(keep, 50);
      else window.addEventListener('load', function () { setTimeout(keep, 50); });
    }
    function back(e) {
      var page = here.replace(/^\/+/, '').replace(/\//g, '~') || 'home';
      var f = document.createElement('iframe');
      f.hidden = true; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
      f.src = 'https://polytheseus.com/get/stc/back-' + rec.from.replace(/^\/+/, '') + '.' + page;
      document.body.appendChild(f);
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      var ref = '';
      try { ref = norm(new URL(document.referrer).pathname); } catch (err) {}
      var done = 0;
      function go() { if (done) return; done = 1; if (ref === rec.from && history.length > 1) history.back(); else location.href = rec.from; }
      f.onload = go; setTimeout(go, 700);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();
