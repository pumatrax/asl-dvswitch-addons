/* SPDX-License-Identifier: GPL-3.0-or-later */
/* dvswitch-skin control panel: mode switching, tuning, presets, slot/mute,
   via /dvswitch-skin/ctl.php (allow-listed dvswitch.sh commands). */
(function () {
  "use strict";
  var API = "/dvswitch-skin/ctl.php";
  var MODE_LABEL = { DMR: "DMR", STFU: "BM STFU", YSF: "YSF", NXDN: "NXDN", P25: "P25", DSTAR: "D-Star" };
  var MODE_HINT = {
    DMR: "BrandMeister via MMDVM_Bridge (dynamic TGs time out)",
    STFU: "BrandMeister terminal (TG stays connected)",
    YSF: "Reflector number or host:port", NXDN: "NXDN talkgroup", P25: "P25 talkgroup",
    DSTAR: "Reflector + module, e.g. REF001CL"
  };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var st = null, lists = {}, busy = false, card, presets = [];

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function $(sel) { return card.querySelector(sel); }

  function api(body) {
    var opt = body ? {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-DVS-Ctl": "1" },
      body: JSON.stringify(body)
    } : { credentials: "same-origin" };
    return fetch(API + (body ? "" : ""), opt).then(function (r) { return r.json(); });
  }
  function get(q) { return fetch(API + "?" + q, { credentials: "same-origin" }).then(function (r) { return r.json(); }); }

  function toast(msg, kind) {
    var t = $(".c-toast");
    t.textContent = msg;
    t.className = "c-toast show " + (kind || "");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { t.className = "c-toast"; }, 4500);
  }

  function setBusy(b) {
    busy = b;
    card.classList.toggle("busy", b);
    card.querySelectorAll("button, input, select").forEach(function (x) { x.disabled = b; });
  }

  // ---------- data ----------
  function loadList(mode) {
    if (lists[mode]) return Promise.resolve(lists[mode]);
    return get("a=list&mode=" + encodeURIComponent(mode)).then(function (j) {
      lists[mode] = j.ok ? j.items : [];
      return lists[mode];
    }).catch(function () { return []; });
  }
  function nameFor(mode, target) {
    var l = lists[mode] || [];
    for (var i = 0; i < l.length; i++) if (l[i][0] === String(target)) return l[i][1];
    return "";
  }

  function refresh() {
    if (busy) return Promise.resolve();
    return get("a=status").then(function (j) {
      if (!j.ok) { $(".c-now").textContent = j.error || "Status unavailable"; return; }
      st = j;
      render();
    }).catch(function () { $(".c-now").textContent = "Status unavailable"; });
  }

  // ---------- rendering ----------
  function render() {
    if (!st) return;
    var target = st.last_tune && st.last_tune !== "" ? st.last_tune : st.tg;
    var name = st.name || nameFor(st.mode, target);
    $(".c-mode").textContent = MODE_LABEL[st.mode] || st.mode;
    $(".c-target").textContent = target ? ((/^\d+$/.test(target) && /DMR|STFU|NXDN|P25/.test(st.mode) ? "TG " : "") + target) : "—";
    $(".c-name").textContent = name;
    $(".c-meta").textContent = (st.slot ? "Slot " + st.slot : "") + (st.mute && st.mute !== "OFF" ? " · Muted: " + st.mute : "");
    $(".c-hint").textContent = MODE_HINT[st.mode] || "";
    card.querySelectorAll(".c-modes button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.mode === st.mode);
    });
    card.querySelectorAll(".c-slot button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.slot === st.slot);
    });
    $(".c-slot").style.display = /DMR|STFU/.test(st.mode) ? "" : "none";
    $(".c-mute").value = st.mute || "OFF";
    var un = $(".c-unlink");
    un.title = st.unlink ? "Tune " + st.unlink + " (unlink)" : "No unlink target for this mode";
    un.disabled = !st.unlink;
    loadList(st.mode).then(fillDatalist);
    renderPresets();
    renderRecent();
  }

  function fillDatalist() {
    if (st.name === "" && $(".c-name").textContent === "") {
      $(".c-name").textContent = nameFor(st.mode, st.last_tune || st.tg);
    }
  }

  // ---------- one-line suggestion dropdown (replaces the browser datalist) ----------
  var sugIdx = -1;
  function suggest() {
    var box = $(".c-sugg"), q = $(".c-input").value.trim().toLowerCase();
    var list = (st && lists[st.mode]) || [];
    var hits = !q ? list : list.filter(function (r) {
      return r[0].toLowerCase().indexOf(q) === 0 || r[1].toLowerCase().indexOf(q) >= 0;
    });
    hits = hits.slice(0, 60);
    box.textContent = "";
    sugIdx = -1;
    hits.forEach(function (r) {
      var it = el("div", "it");
      it.appendChild(el("span", "tg", r[0]));
      it.appendChild(el("span", "nm", r[1]));
      it.dataset.v = r[0];
      it.onmousedown = function (e) { e.preventDefault(); closeSugg(); tune(r[0]); };
      box.appendChild(it);
    });
    box.classList.toggle("open", hits.length > 0);
  }
  function closeSugg() { var b = $(".c-sugg"); b.classList.remove("open"); sugIdx = -1; }
  function moveSugg(d) {
    var items = card.querySelectorAll(".c-sugg .it");
    if (!items.length) return false;
    if (sugIdx >= 0) items[sugIdx].classList.remove("sel");
    sugIdx = (sugIdx + d + items.length) % items.length;
    items[sugIdx].classList.add("sel");
    items[sugIdx].scrollIntoView({ block: "nearest" });
    return true;
  }

  function bmFamily(m) { return m === "DMR" || m === "STFU"; }

  function presetMatches(p) {
    if (!st) return false;
    var cur = st.last_tune || st.tg;
    var modeOk = !p.mode || p.mode === st.mode || (p.mode === "BM" && bmFamily(st.mode));
    return modeOk && String(p.tg) === String(cur);
  }

  function renderPresets() {
    var box = $(".c-presets");
    box.textContent = "";
    var all = presets.concat(store.get("dvsPresets", []));
    all.forEach(function (p, i) {
      var b = el("button", "chip" + (presetMatches(p) ? " on" : ""));
      b.type = "button";
      b.appendChild(el("span", "", (p.mode && p.mode !== "BM" ? (MODE_LABEL[p.mode] || p.mode) + " " : "") + p.tg));
      b.appendChild(el("b", "", p.label));
      b.title = (p.mode === "BM" ? "BrandMeister (DMR or STFU)" : (p.mode || "current mode")) + " → " + p.tg;
      b.onclick = function () { runPreset(p); };
      if (i >= presets.length) {
        var x = el("i", "del", "×");
        x.title = "Remove this saved preset";
        x.onclick = function (ev) {
          ev.stopPropagation();
          var mine = store.get("dvsPresets", []);
          mine.splice(i - presets.length, 1);
          store.set("dvsPresets", mine);
          renderPresets();
        };
        b.appendChild(x);
      }
      box.appendChild(b);
    });
    var add = el("button", "chip add", "+");
    add.type = "button";
    add.title = "Save the current mode + target as a preset (stored in this browser)";
    add.onclick = function () {
      if (!st) return;
      var tgt = st.last_tune || st.tg;
      var label = prompt("Preset name for " + (MODE_LABEL[st.mode] || st.mode) + " " + tgt + ":",
        nameFor(st.mode, tgt) || String(tgt));
      if (!label) return;
      var mine = store.get("dvsPresets", []);
      mine.push({ label: label.slice(0, 30), mode: st.mode, tg: String(tgt) });
      store.set("dvsPresets", mine);
      renderPresets();
    };
    box.appendChild(add);
  }

  function renderRecent() {
    var box = $(".c-recent");
    box.textContent = "";
    var rec = store.get("dvsRecent", []).filter(function (r) { return r.mode === st.mode; }).slice(0, 8);
    if (!rec.length) { box.style.display = "none"; return; }
    box.style.display = "";
    box.appendChild(el("span", "lbl", "Recent"));
    rec.forEach(function (r) {
      var b = el("button", "mini", r.tg);
      b.type = "button";
      b.title = nameFor(r.mode, r.tg) || r.tg;
      b.onclick = function () { tune(r.tg); };
      box.appendChild(b);
    });
  }

  function remember(tg) {
    var rec = store.get("dvsRecent", []).filter(function (r) { return !(r.mode === st.mode && r.tg === tg); });
    rec.unshift({ mode: st.mode, tg: tg });
    store.set("dvsRecent", rec.slice(0, 30));
  }

  // ---------- actions ----------
  function act(body, okMsg) {
    setBusy(true);
    return api(body).then(function (j) {
      setBusy(false);
      if (j.status && j.status.ok) { st = j.status; render(); }
      if (j.ok) toast(okMsg || "Done", "ok");
      else toast("Failed: " + (j.error || j.stderr || ("rc=" + j.rc)), "err");
      return j;
    }).catch(function (e) {
      setBusy(false);
      toast("Request failed: " + e, "err");
      return { ok: false };
    });
  }

  function tune(target) {
    target = String(target).trim();
    if (!target) return Promise.resolve();
    return act({ a: "tune", v: target }, "Tuned " + target + (nameFor(st.mode, target) ? " — " + nameFor(st.mode, target) : ""))
      .then(function (j) { if (j.ok) { remember(target); renderRecent(); $(".c-input").value = ""; } return j; });
  }

  function setMode(mode, quiet) {
    if (st && st.mode === mode) return Promise.resolve({ ok: true });
    if (!quiet && !confirm("Switch DVSwitch mode from " + (MODE_LABEL[st.mode] || st.mode) + " to " +
        (MODE_LABEL[mode] || mode) + "?\n\nYour analog audio will be routed to " + (MODE_LABEL[mode] || mode) + ".")) {
      return Promise.resolve({ ok: false, cancelled: true });
    }
    lists[mode] = lists[mode];
    return act({ a: "mode", v: mode }, "Mode: " + (MODE_LABEL[mode] || mode));
  }

  function runPreset(p) {
    var need = p.mode && p.mode !== "BM" && p.mode !== st.mode ? p.mode
      : (p.mode === "BM" && !bmFamily(st.mode) ? "STFU" : null);
    var go = function () { return tune(p.tg); };
    if (!need) return go();
    if (!confirm("“" + p.label + "” needs " + (MODE_LABEL[need] || need) + " mode (now " +
        (MODE_LABEL[st.mode] || st.mode) + "). Switch and tune " + p.tg + "?")) return;
    setMode(need, true).then(function (j) {
      if (j.ok) setTimeout(function () { loadList(need).then(go); }, 1200);
    });
  }

  // ---------- build ----------
  function build() {
    var anchor = document.getElementById("dvs-hero") ||
      (document.getElementById("lastHerd") && document.getElementById("lastHerd").parentNode);
    if (!anchor || document.getElementById("dvs-control")) return false;
    card = el("div");
    card.id = "dvs-control";
    card.innerHTML =
      '<div class="c-head"><span class="c-title">Node control</span>' +
      '<span class="c-status"><span class="c-mode"></span><span class="c-target"></span>' +
      '<span class="c-name"></span><span class="c-meta"></span></span>' +
      '<button type="button" class="c-collapse" title="Show / hide controls">▾</button></div>' +
      '<div class="c-body">' +
      '<div class="c-row c-modes"></div><div class="c-hint"></div>' +
      '<div class="c-row c-tune"><span class="c-wrap"><input class="c-input" autocomplete="off" spellcheck="false" ' +
      'placeholder="TG, reflector or name…" aria-label="Tune target"><div class="c-sugg" role="listbox"></div></span>' +
      '<button type="button" class="c-go">Tune</button>' +
      '<button type="button" class="c-unlink">Disconnect</button></div>' +
      '<div class="c-row c-presets"></div><div class="c-row c-recent"></div>' +
      '<div class="c-row c-extra"><span class="c-slot"><span class="lbl">Slot</span>' +
      '<button type="button" data-slot="1">1</button><button type="button" data-slot="2">2</button></span>' +
      '<label class="lbl">Mute <select class="c-mute"><option>OFF</option><option>USRP</option>' +
      '<option>TLV</option><option>BOTH</option></select></label>' +
      '<button type="button" class="mini c-info" title="Ask Analog_Bridge to refresh its status">Refresh</button>' +
      '<button type="button" class="mini c-reload" title="Tell Analog_Bridge to reload its ID / TG databases">Reload DB</button>' +
      '</div><div class="c-toast"></div></div>';
    anchor.parentNode.insertBefore(card, anchor);

    var modes = $(".c-modes");
    Object.keys(MODE_LABEL).forEach(function (m) {
      var b = el("button", "", MODE_LABEL[m]);
      b.type = "button";
      b.dataset.mode = m;
      b.title = MODE_HINT[m];
      b.onclick = function () { setMode(m); };
      modes.appendChild(b);
    });

    var input = $(".c-input");
    var doTune = function () {
      var v = input.value.trim();
      if (!v) return input.focus();
      // Known target -> tune it. Otherwise allow typing a name ("tristate",
      // "new york"): pick the first list entry whose name contains the text.
      // Anything else (a TG not in the list, a YSF host:port) is sent as typed.
      var list = lists[st.mode] || [];
      var known = list.some(function (r) { return r[0] === v; });
      if (!known && !/^\d+$/.test(v)) {
        var q = v.toLowerCase();
        var hit = list.filter(function (r) { return r[1].toLowerCase().indexOf(q) >= 0; })[0];
        if (hit) v = hit[0];
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._:\-]*$/.test(v)) return toast("Not found: " + input.value, "err");
      tune(v);
    };
    $(".c-go").onclick = doTune;
    input.addEventListener("input", suggest);
    input.addEventListener("focus", suggest);
    input.addEventListener("blur", function () { setTimeout(closeSugg, 150); });
    input.addEventListener("keydown", function (e) {
      var open = $(".c-sugg").classList.contains("open");
      if (e.key === "ArrowDown") { if (!open) suggest(); moveSugg(1); e.preventDefault(); }
      else if (e.key === "ArrowUp") { moveSugg(-1); e.preventDefault(); }
      else if (e.key === "Escape") closeSugg();
      else if (e.key === "Enter") {
        var sel = card.querySelector(".c-sugg .it.sel");
        if (open && sel) { closeSugg(); tune(sel.dataset.v); }
        else { closeSugg(); doTune(); }
      }
    });
    $(".c-unlink").onclick = function () {
      if (!st || !st.unlink) return;
      act({ a: "unlink" }, "Disconnected (" + st.unlink + ")");
    };
    card.querySelectorAll(".c-slot button").forEach(function (b) {
      b.onclick = function () { act({ a: "slot", v: b.dataset.slot }, "Slot " + b.dataset.slot); };
    });
    $(".c-mute").onchange = function () { act({ a: "mute", v: this.value }, "Mute: " + this.value); };
    $(".c-info").onclick = function () { act({ a: "info" }, "Status refreshed"); };
    $(".c-reload").onclick = function () { act({ a: "reload" }, "Databases reloaded"); };

    var collapsed = store.get("dvsCtlCollapsed", false);
    card.classList.toggle("collapsed", collapsed);
    $(".c-collapse").onclick = function () {
      collapsed = !collapsed;
      card.classList.toggle("collapsed", collapsed);
      store.set("dvsCtlCollapsed", collapsed);
    };
    return true;
  }

  function init() {
    if (!document.documentElement.classList.contains("dvs")) return;  // Modern skin only
    if (!build()) return;
    get("a=presets").then(function (j) { presets = (j && j.presets) || []; render(); }).catch(function () {});
    refresh();
    setInterval(refresh, 5000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(init, 50); });
  else setTimeout(init, 50);
})();
