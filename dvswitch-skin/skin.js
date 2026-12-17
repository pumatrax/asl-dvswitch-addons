/* SPDX-License-Identifier: GPL-3.0-or-later */
/* dvswitch-skin: big "Now talking / Last heard" card + theme toggles for the
   stock DVSwitch dashboard. Reads the dashboard's own Last Heard table after
   each refresh; no changes to the package. */
(function () {
  "use strict";
  var root = document.documentElement;
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  // URL overrides (also remembered): ?theme=light|dark  ?skin=classic|modern
  var q = new URLSearchParams(location.search);
  if (/^(light|dark)$/.test(q.get("theme") || "")) store.set("dvsTheme", q.get("theme"));
  if (/^(classic|modern)$/.test(q.get("skin") || "")) store.set("dvsSkin", q.get("skin"));
  var skinOn = store.get("dvsSkin") !== "classic";
  var light = store.get("dvsTheme") === "light";

  function applyClasses() {
    root.classList.toggle("dvs", skinOn);
    root.classList.toggle("dvs-light", skinOn && light);
  }
  applyClasses();

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---------- header tools ----------
  function setupHeader() {
    var header = document.querySelector(".header");
    if (!header || header.querySelector(".dvs-tools")) return;
    var h2 = header.querySelector("h2");
    var tools = el("div", "dvs-tools");
    var themeBtn = el("button", "", light ? "Dark" : "Light");
    var skinBtn = el("button", "", skinOn ? "Classic" : "Modern");
    themeBtn.type = skinBtn.type = "button";
    themeBtn.onclick = function () {
      light = !light; store.set("dvsTheme", light ? "light" : "dark");
      themeBtn.textContent = light ? "Dark" : "Light"; applyClasses();
    };
    skinBtn.onclick = function () {
      skinOn = !skinOn; store.set("dvsSkin", skinOn ? "modern" : "classic");
      skinBtn.textContent = skinOn ? "Classic" : "Modern";
      themeBtn.style.display = skinOn ? "" : "none"; applyClasses();
    };
    themeBtn.style.display = skinOn ? "" : "none";
    tools.appendChild(themeBtn);
    tools.appendChild(skinBtn);
    header.appendChild(tools);
    updateTitle(h2);
  }

  function updateTitle(h2) {
    if (!h2) return;
    var callCell = null;
    document.querySelectorAll("#modeInfo th").forEach(function (th) {
      if (th.textContent.trim() === "Callsign") callCell = th.nextElementSibling;
    });
    var call = callCell ? callCell.textContent.trim() : "";
    if (call && !h2.dataset.dvs) {
      h2.dataset.dvs = "1";
      h2.textContent = call + " ";
      h2.appendChild(el("small", "", "DVSwitch Dashboard"));
    }
  }

  // ---------- hero ----------
  var hero, names = {}, state = { start: null, live: false };

  function buildHero() {
    var lh = document.getElementById("lastHerd");
    if (!lh || document.getElementById("dvs-hero")) return;
    hero = el("div");
    hero.id = "dvs-hero";
    hero.innerHTML =
      '<div class="h-state"><span class="dot"></span><span class="h-label">Last heard</span></div>' +
      '<div><div class="h-call">&mdash;</div><div class="h-name"></div></div>' +
      '<div class="h-side"><div class="h-tg"></div><div class="h-mode"></div><div class="h-timer"></div></div>' +
      '<div class="h-stats"></div><div class="h-recent"></div>';
    var anchor = lh.parentNode && lh.parentNode.tagName === "CENTER" ? lh.parentNode : lh;
    anchor.parentNode.insertBefore(hero, anchor);
  }

  function parseRow(tr) {
    var tds = tr.querySelectorAll("td");
    if (tds.length < 5) return null;
    var txt = function (i) { return tds[i] ? tds[i].textContent.replace(/ /g, " ").trim() : ""; };
    var link = tds[2].querySelector("a");
    var r = {
      time: txt(0), mode: txt(1), call: txt(2), target: txt(3),
      qrz: link ? link.href : null, live: false, src: "", dur: "", loss: "", ber: ""
    };
    var liveCell = tr.querySelector('td[colspan="3"]');
    if (liveCell && /RX|TX/.test(liveCell.textContent)) {
      r.live = true;
      r.src = /TX/.test(liveCell.textContent) ? "LNet" : "Net";
    } else {
      r.src = txt(4); r.dur = txt(5); r.loss = txt(6); r.ber = txt(7);
    }
    return r;
  }

  function rowDate(t) {
    // "07:29:58 Dec 17" (the dashboard's local display time)
    var m = /^(\d\d):(\d\d):(\d\d)\s+(\w{3})\s+(\d+)/.exec(t);
    if (!m) return null;
    var now = new Date();
    var d = new Date(m[4] + " " + m[5] + ", " + now.getFullYear() + " " + m[1] + ":" + m[2] + ":" + m[3]);
    if (isNaN(d)) return null;
    if (d - now > 86400000) d.setFullYear(d.getFullYear() - 1);
    return d;
  }

  function fmtAgo(sec) {
    if (sec < 0) sec = 0;
    if (sec < 60) return Math.floor(sec) + "s ago";
    if (sec < 3600) return Math.floor(sec / 60) + "m " + Math.floor(sec % 60) + "s ago";
    return Math.floor(sec / 3600) + "h " + Math.floor((sec % 3600) / 60) + "m ago";
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function lookupName(call, cb) {
    if (!/^[A-Z0-9]{3,8}$/i.test(call)) return cb("");
    if (names[call] !== undefined) return cb(names[call]);
    names[call] = "";
    fetch("/dvswitch-skin/lookup.php?call=" + encodeURIComponent(call))
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { names[call] = (j && j.name) || ""; cb(names[call]); })
      .catch(function () { cb(""); });
  }

  function chip(label, value) {
    var c = el("span", "chip");
    c.appendChild(document.createTextNode(label + " "));
    c.appendChild(el("b", "", value));
    return c;
  }

  function updateHero() {
    if (!hero) return;
    var rows = Array.prototype.slice.call(document.querySelectorAll("#lastHerd tr"))
      .map(parseRow).filter(Boolean);
    if (!rows.length) return;
    var r = rows[0];
    state.live = r.live;
    state.start = rowDate(r.time);
    state.dur = parseFloat(r.dur);

    hero.classList.toggle("live", r.live);
    hero.querySelector(".h-label").textContent =
      r.live ? (r.src === "LNet" ? "Transmitting (local)" : "On air now") : "Last heard";

    var callBox = hero.querySelector(".h-call");
    callBox.textContent = "";
    if (r.qrz) {
      var a = el("a", "", r.call); a.href = r.qrz; a.target = "_blank"; a.rel = "noopener";
      callBox.appendChild(a);
    } else callBox.textContent = r.call || "—";

    var nameBox = hero.querySelector(".h-name");
    nameBox.textContent = "";
    lookupName(r.call, function (n) { if (hero.querySelector(".h-call").textContent === r.call) nameBox.textContent = n; });

    hero.querySelector(".h-tg").textContent = r.target;
    hero.querySelector(".h-mode").textContent = r.mode.replace("Slot 2", "· TS2").replace("Slot 1", "· TS1");

    var stats = hero.querySelector(".h-stats");
    stats.textContent = "";
    if (!r.live) {
      if (r.dur) stats.appendChild(chip("Duration", r.dur + "s"));
      if (r.loss && r.loss.indexOf("-") < 0) stats.appendChild(chip("Loss", r.loss));
      if (r.ber && r.ber.indexOf("-") < 0) stats.appendChild(chip("BER", r.ber));
    }
    stats.appendChild(chip(r.src === "LNet" ? "Source" : "Via", r.src === "LNet" ? "Local radio" : "Network"));
    if (state.start) stats.appendChild(chip("At", state.start.toLocaleTimeString()));

    var recent = hero.querySelector(".h-recent");
    recent.textContent = "";
    var seen = {}, count = 0;
    seen[r.call] = 1;
    recent.appendChild(document.createTextNode("Recent: "));
    rows.slice(1).forEach(function (x) {
      if (count >= 8 || seen[x.call] || !x.call) return;
      seen[x.call] = 1; count++;
      var a = el("a", "", x.call);
      a.title = x.time + "  " + x.target + (x.dur ? "  " + x.dur + "s" : "");
      if (x.qrz) { a.href = x.qrz; a.target = "_blank"; a.rel = "noopener"; }
      recent.appendChild(a);
    });
    tick();
  }

  function tick() {
    if (!hero) return;
    var t = hero.querySelector(".h-timer");
    if (!state.start) { t.textContent = ""; return; }
    var sec = (Date.now() - state.start.getTime()) / 1000;
    if (state.live) t.textContent = fmtClock(sec);
    else {
      var since = sec - (isNaN(state.dur) ? 0 : state.dur);
      t.textContent = fmtAgo(since);
    }
  }

  // ---------- RX Monitor fix ----------
  // The stock player opens ws://<host>:8080 directly. On an https page the
  // browser blocks that (mixed content) and you hear nothing. Apache already
  // proxies /dvswitch/ws/<port> to the web proxy, so use wss through it.
  function fixRxMonitor() {
    if (typeof window.playAudioToggle !== "function" || window.playAudioToggle.dvsFixed) return;
    var orig = window.playAudioToggle;
    var fixed = function (port, btn) {
      if (window.dvsp === undefined && typeof window.DVSwitchPlayer === "function") {
        window.dvsp = new window.DVSwitchPlayer(port, btn);
        if (location.protocol === "https:") {
          window.dvsp.socketURL = "wss://" + location.host + "/dvswitch/ws/" + port;
        }
      }
      // browsers start audio suspended until a click; resume on this click
      try {
        var ctx = window.dvsp && window.dvsp.player && window.dvsp.player.audioCtx;
        if (ctx && ctx.state === "suspended") ctx.resume();
      } catch (e) {}
      var r = orig(port, btn);
      var on = !!(window.dvsp && window.dvsp.isPlaying());
      btn.classList.toggle("dvs-rx-on", on);
      btn.title = on ? "RX Monitor is playing - click to stop" : "Listen to the node's audio";
      return r;
    };
    fixed.dvsFixed = true;
    window.playAudioToggle = fixed;
  }

  function init() {
    fixRxMonitor();
    setupHeader();
    buildHero();
    updateHero();
    var lh = document.getElementById("lastHerd");
    if (lh && window.MutationObserver) new MutationObserver(updateHero).observe(lh, { childList: true, subtree: true });
    var mi = document.getElementById("modeInfo");
    if (mi && window.MutationObserver) new MutationObserver(function () { updateTitle(document.querySelector(".header h2")); })
      .observe(mi, { childList: true });
    setInterval(tick, 1000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
