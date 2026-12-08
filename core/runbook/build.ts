/**
 * Runbook data model + HTML builder.
 *
 * The runbook is one self-contained HTML page a tester works through on
 * staging. It lists every ticket, groups them into journeys, gives numbered
 * steps with an Expect box and Pass/Fail/Blocked/N/A marks, and builds the
 * QA comment for each ticket from those marks.
 */

import type { TestStep } from '../contracts/index.ts';
import type { TicketClass } from '../ticketqa/ticket.ts';

export interface RunbookTicket {
  id: string;
  title: string;
  url: string;
  product: string;
  section: string;
  priority: string;
  classification: TicketClass;
  classificationReason: string;
  steps: TestStep[];
  criteria: Array<{ ac: string; text: string; required: boolean }>;
  needsInfo: string[];
  /** Present for not-testable tickets: the full ready-to-copy comment. */
  readyComment?: string;
  /** Production URLs and what the classifier decided. */
  prodNotes: string[];
}

export interface RunbookJourney {
  id: string;
  title: string;
  product: string;
  tickets: string[];
  tag: 'Mostly' | 'Partly' | 'Needs-a-human';
  reason: string;
  prereqs: string[];
}

export interface RunbookData {
  title: string;
  storageKey: string;
  generatedAt: string;
  /** Hostnames the runbook is allowed to be used against. */
  stagingHosts: string[];
  prodHosts: string[];
  journeys: RunbookJourney[];
  tickets: Record<string, RunbookTicket>;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
   .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function buildRunbookHtml(data: RunbookData): string {
  const payload = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(data.title)}</title>
<meta name="qa-runbook" content="1">
<meta name="qa-storage-key" content="${esc(data.storageKey)}">
<style>
:root{
  --bg:#ffffff; --fg:#17181c; --muted:#5d6370; --line:#e3e5ea; --card:#f7f8fa;
  --accent:#2f6fd0; --pass:#1a7f4b; --fail:#c0392b; --blocked:#b8860b; --na:#707784;
  --radius:10px;
}
:root:not([data-theme="light"]){ @media (prefers-color-scheme: dark){
  --bg:#14161a; --fg:#e8eaed; --muted:#9aa1ae; --line:#2a2e36; --card:#1b1e24;
  --accent:#6fa3f0; --pass:#48c98a; --fail:#f1766a; --blocked:#e0b341; --na:#8a92a0;
}}
:root[data-theme="dark"]{
  --bg:#14161a; --fg:#e8eaed; --muted:#9aa1ae; --line:#2a2e36; --card:#1b1e24;
  --accent:#6fa3f0; --pass:#48c98a; --fail:#f1766a; --blocked:#e0b341; --na:#8a92a0;
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);
  font:15px/1.55 ui-sans-serif,-apple-system,"Segoe UI",Roboto,sans-serif;
  -webkit-text-size-adjust:100%}
.wrap{max-width:980px;margin:0 auto;padding:24px 16px 80px}
header{border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:20px}
h1{font-size:1.5rem;margin:0 0 6px}
.sub{color:var(--muted);font-size:.9rem}
.warn{background:#fff4e5;border:1px solid #f0c48a;color:#7a4a00;
  padding:10px 12px;border-radius:var(--radius);margin:14px 0;font-size:.88rem}
:root:not([data-theme="light"]) .warn{@media (prefers-color-scheme: dark){
  background:#3a2a10;border-color:#6b5120;color:#f0cf9a}}
nav{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}
button{font:inherit;cursor:pointer;border:1px solid var(--line);background:var(--card);
  color:var(--fg);border-radius:8px;padding:7px 12px}
button:hover{border-color:var(--accent)}
button.on{background:var(--accent);color:#fff;border-color:var(--accent)}
.journey{border:1px solid var(--line);border-radius:var(--radius);margin:14px 0;overflow:hidden}
.jhead{background:var(--card);padding:12px 14px;display:flex;justify-content:space-between;
  align-items:center;gap:10px;flex-wrap:wrap}
.jhead h2{font-size:1.05rem;margin:0}
.tag{font-size:.75rem;padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--muted)}
.prereq{padding:10px 14px;font-size:.85rem;color:var(--muted);border-top:1px dashed var(--line)}
.ticket{border-top:1px solid var(--line);padding:14px}
.ticket h3{font-size:.98rem;margin:0 0 4px}
.meta{font-size:.8rem;color:var(--muted);margin-bottom:8px}
.badge{display:inline-block;font-size:.72rem;padding:1px 7px;border-radius:999px;
  border:1px solid var(--line);margin-right:5px}
.step{border:1px solid var(--line);border-radius:8px;padding:10px;margin:8px 0;background:var(--card)}
.stext{margin:0 0 6px}
.expect{font-size:.86rem;color:var(--muted);border-left:3px solid var(--accent);
  padding-left:9px;margin:6px 0}
.src{font-size:.74rem;color:var(--muted);font-family:ui-monospace,monospace}
.marks{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.marks button{padding:4px 11px;font-size:.82rem}
.marks button[data-m="pass"].on{background:var(--pass);border-color:var(--pass);color:#fff}
.marks button[data-m="fail"].on{background:var(--fail);border-color:var(--fail);color:#fff}
.marks button[data-m="blocked"].on{background:var(--blocked);border-color:var(--blocked);color:#fff}
.marks button[data-m="na"].on{background:var(--na);border-color:var(--na);color:#fff}
textarea{width:100%;margin-top:7px;padding:7px;border:1px solid var(--line);
  border-radius:7px;background:var(--bg);color:var(--fg);font:inherit;font-size:.86rem}
pre{background:var(--card);border:1px solid var(--line);border-radius:8px;
  padding:11px;overflow:auto;font-size:.82rem;white-space:pre-wrap;word-break:break-word}
.hide{display:none}
footer{margin-top:28px;padding-top:14px;border-top:1px solid var(--line);
  color:var(--muted);font-size:.82rem}
@media (max-width:520px){ .wrap{padding:16px} .jhead{flex-direction:column;align-items:flex-start} }
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>${esc(data.title)}</h1>
  <div class="sub">Generated ${esc(data.generatedAt)} · <span id="count"></span></div>
</header>

<div class="warn">
  <strong>Staging only.</strong> Test against ${esc(data.stagingHosts.join(', '))}.
  Never sign in to or change anything on ${esc(data.prodHosts.join(', ') || 'any production host')}.
  If a ticket points at production, read the note on that ticket before doing anything.
</div>

<nav>
  <button data-f="all" class="on">All</button>
  <button data-f="runnable">Runnable</button>
  <button data-f="partly">Partly</button>
  <button data-f="needs_answer">Needs answer</button>
  <button data-f="not_testable">Not testable</button>
  <button id="report">Report</button>
</nav>

<div id="report-out" class="hide"></div>
<div id="body"></div>

<footer>Marks are saved in this browser only, under <code>${esc(data.storageKey)}</code>.</footer>
</div>

<script id="data" type="application/json">${payload}</script>
<script>
(function(){
  "use strict";
  var DATA = JSON.parse(document.getElementById('data').textContent);
  var KEY = DATA.storageKey;

  function load(){ try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch(e){ return {}; } }
  function save(s){ try { localStorage.setItem(KEY, JSON.stringify(s)); } catch(e){} }
  var state = load();

  function esc(s){ return String(s==null?'':s)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;'); }

  var filter = 'all';

  function render(){
    var total = 0, shown = 0;
    var html = '';
    DATA.journeys.forEach(function(j){
      var tix = j.tickets.map(function(id){ return DATA.tickets[id]; }).filter(Boolean);
      total += tix.length;
      var vis = tix.filter(function(t){ return filter === 'all' || t.classification === filter; });
      if (!vis.length) return;
      shown += vis.length;
      html += '<section class="journey"><div class="jhead"><h2>' + esc(j.title) +
        '</h2><span class="tag">' + esc(j.tag) + ' · ' + esc(j.product) + '</span></div>';
      if (j.prereqs && j.prereqs.length){
        html += '<div class="prereq"><strong>Before you start:</strong> ' +
          j.prereqs.map(esc).join(' · ') + '</div>';
      }
      vis.forEach(function(t){ html += ticketHtml(t); });
      html += '</section>';
    });
    document.getElementById('body').innerHTML = html ||
      '<p class="sub">Nothing matches this filter.</p>';
    document.getElementById('count').textContent = shown + ' of ' + total + ' tickets shown';
    wire();
  }

  function ticketHtml(t){
    var h = '<article class="ticket" data-t="' + esc(t.id) + '">';
    h += '<h3><a href="' + esc(t.url) + '" target="_blank" rel="noopener">' + esc(t.title) + '</a></h3>';
    h += '<div class="meta"><span class="badge">' + esc(t.classification.replace(/_/g,' ')) + '</span>' +
         '<span class="badge">' + esc(t.priority || 'unset') + '</span>' +
         '<span class="badge">' + esc(t.section) + '</span> ' + esc(t.classificationReason) + '</div>';

    if (t.prodNotes && t.prodNotes.length){
      h += '<div class="warn">' + t.prodNotes.map(esc).join('<br>') + '</div>';
    }
    if (t.needsInfo && t.needsInfo.length){
      h += '<div class="warn"><strong>Needs info:</strong><br>' +
           t.needsInfo.map(esc).join('<br>') + '</div>';
    }
    if (t.classification === 'not_testable' && t.readyComment){
      h += '<p class="sub">QA cannot run this. Post this comment:</p><pre>' +
           esc(t.readyComment) + '</pre>';
      h += '<button data-copy="' + esc(t.id) + '">Copy comment</button></article>';
      return h;
    }

    (t.steps || []).forEach(function(s, i){
      var mk = (state[t.id] && state[t.id][s.id]) || {};
      h += '<div class="step" data-s="' + esc(s.id) + '">';
      h += '<p class="stext"><strong>' + (i+1) + '.</strong> ' + esc(s.text) + '</p>';
      h += '<div class="expect"><strong>Expect:</strong> ' + esc(s.expect) + '</div>';
      h += '<div class="src">' + esc(s.ac) + ' · ' + esc(s.src) + '</div>';
      h += '<div class="marks">';
      ['pass','fail','blocked','na'].forEach(function(m){
        h += '<button data-m="' + m + '"' + (mk.mark === m ? ' class="on"' : '') + '>' +
             (m === 'na' ? 'N/A' : m.charAt(0).toUpperCase() + m.slice(1)) + '</button>';
      });
      h += '</div><textarea placeholder="What did you actually see? Real text or numbers.">' +
           esc(mk.note || '') + '</textarea></div>';
    });

    h += '<button data-comment="' + esc(t.id) + '">Copy QA comment</button>';
    h += '<div class="out hide"></div></article>';
    return h;
  }

  function wire(){
    document.querySelectorAll('.step').forEach(function(el){
      var tid = el.closest('.ticket').dataset.t, sid = el.dataset.s;
      el.querySelectorAll('.marks button').forEach(function(b){
        b.onclick = function(){
          state[tid] = state[tid] || {};
          state[tid][sid] = state[tid][sid] || {};
          state[tid][sid].mark = (state[tid][sid].mark === b.dataset.m) ? null : b.dataset.m;
          save(state);
          el.querySelectorAll('.marks button').forEach(function(x){
            x.className = (x.dataset.m === state[tid][sid].mark) ? 'on' : '';
          });
        };
      });
      var ta = el.querySelector('textarea');
      if (ta) ta.oninput = function(){
        state[tid] = state[tid] || {};
        state[tid][sid] = state[tid][sid] || {};
        state[tid][sid].note = ta.value;
        save(state);
      };
    });

    document.querySelectorAll('[data-comment]').forEach(function(b){
      b.onclick = function(){
        var t = DATA.tickets[b.dataset.comment];
        var out = b.parentElement.querySelector('.out');
        out.className = 'out';
        out.innerHTML = '<pre>' + esc(buildComment(t)) + '</pre>';
      };
    });
    document.querySelectorAll('[data-copy]').forEach(function(b){
      b.onclick = function(){
        var t = DATA.tickets[b.dataset.copy];
        if (navigator.clipboard) navigator.clipboard.writeText(t.readyComment || '');
        b.textContent = 'Copied';
        setTimeout(function(){ b.textContent = 'Copy comment'; }, 1500);
      };
    });
  }

  function buildComment(t){
    var st = state[t.id] || {};
    var groups = { pass: [], fail: [], blocked: [], na: [], none: [] };
    (t.steps || []).forEach(function(s){
      var m = (st[s.id] && st[s.id].mark) || 'none';
      var note = (st[s.id] && st[s.id].note) || '';
      groups[m].push({ ac: s.ac, expect: s.expect, note: note });
    });

    var verdict = groups.fail.length ? 'FAIL'
      : (groups.none.length || groups.blocked.length) ? 'INCOMPLETE' : 'PASS';

    var L = [];
    L.push('Validation: ' + verdict + ' - ' +
      groups.pass.length + ' of ' + (t.steps || []).length + ' steps passed' +
      (groups.none.length ? ', ' + groups.none.length + ' not run' : '') + '.');
    L.push('Tested: ' + t.title + ' on staging.');
    L.push('Passed:');
    L.push('');
    if (groups.pass.length) groups.pass.forEach(function(g){
      L.push('* ' + g.ac + ': ' + (g.note || g.expect));
    }); else L.push('* None.');
    L.push('');
    if (groups.fail.length){
      L.push('Failed:'); L.push('');
      groups.fail.forEach(function(g){
        L.push('* ' + g.ac + ': expected ' + g.expect + '. ' + (g.note || 'See evidence.'));
      });
      L.push('');
    }
    if (groups.blocked.length){
      L.push('Blocked:'); L.push('');
      groups.blocked.forEach(function(g){ L.push('* ' + g.ac + ': ' + (g.note || 'blocked')); });
      L.push('');
    }
    L.push('Not run:'); L.push('');
    if (groups.none.length) groups.none.forEach(function(g){
      L.push('* ' + g.ac + ': ' + (g.note || 'not executed'));
    }); else L.push('* None.');
    L.push('');
    L.push('Result: ' + groups.pass.length + ' passed, ' + groups.fail.length + ' failed, ' +
      groups.blocked.length + ' blocked, ' + groups.na.length + ' N/A, ' +
      groups.none.length + ' not run, out of ' + (t.steps || []).length + ' steps.');
    L.push('Evidence:'); L.push('');
    var notes = (t.steps || []).map(function(s){
      return st[s.id] && st[s.id].note ? s.ac + ': ' + st[s.id].note : null;
    }).filter(Boolean);
    if (notes.length) notes.forEach(function(n){ L.push('* ' + n); });
    else L.push('* None captured.');
    L.push('');
    L.push('Next: ' + (verdict === 'PASS'
      ? 'Move to final review.'
      : verdict === 'FAIL' ? 'Engineering to fix the failed criteria, then retest.'
      : 'Supply the missing prerequisite so the remaining checks can run.'));
    return L.join('\\n');
  }

  document.querySelectorAll('nav [data-f]').forEach(function(b){
    b.onclick = function(){
      filter = b.dataset.f;
      document.querySelectorAll('nav [data-f]').forEach(function(x){ x.className = ''; });
      b.className = 'on';
      document.getElementById('report-out').className = 'hide';
      render();
    };
  });

  document.getElementById('report').onclick = function(){
    var out = document.getElementById('report-out');
    if (out.className !== 'hide'){ out.className = 'hide'; return; }
    var rows = [], tot = { pass:0, fail:0, blocked:0, na:0, none:0 };
    Object.keys(DATA.tickets).forEach(function(id){
      var t = DATA.tickets[id], st = state[id] || {}, c = { pass:0, fail:0, blocked:0, na:0, none:0 };
      (t.steps || []).forEach(function(s){ c[(st[s.id] && st[s.id].mark) || 'none']++; });
      Object.keys(c).forEach(function(k){ tot[k] += c[k]; });
      var v = c.fail ? 'FAIL' : (c.none || c.blocked) ? 'INCOMPLETE' : (t.steps||[]).length ? 'PASS' : '—';
      rows.push('| ' + t.title.slice(0,46) + ' | ' + v + ' | ' + c.pass + ' | ' +
        c.fail + ' | ' + c.blocked + ' | ' + c.none + ' |');
    });
    out.className = '';
    out.innerHTML = '<pre>| Ticket | Verdict | Pass | Fail | Blocked | Not run |\\n' +
      '|---|---|---|---|---|---|\\n' + rows.join('\\n') +
      '\\n\\nTotals: ' + tot.pass + ' passed, ' + tot.fail + ' failed, ' +
      tot.blocked + ' blocked, ' + tot.none + ' not run.</pre>';
  };

  render();
})();
</script>
</body>
</html>`;
}
