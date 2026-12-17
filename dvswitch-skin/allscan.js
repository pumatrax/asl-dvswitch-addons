/* SPDX-License-Identifier: GPL-3.0-or-later */
/* allscan skin: theme toggles + node status banner for AllScan.
   Shares the Light/Dark/Classic choice with the DVSwitch dashboard skin. */
(function () {
  "use strict";
  var root = document.documentElement;
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  var q = new URLSearchParams(location.search);
  if (/^(light|dark)$/.test(q.get("theme") || "")) store.set("dvsTheme", q.get("theme"));
  if (/^(classic|modern)$/.test(q.get("skin") || "")) store.set("dvsSkin", q.get("skin"));
  var skinOn = store.get("dvsSkin") !== "classic";
  var light = store.get("dvsTheme") === "light";

  function apply() {
    root.classList.toggle("dvs", skinOn);
    root.classList.toggle("dvs-light", skinOn && light);
  }
  apply();

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function setupHeader() {
    var header = document.querySelector("header");
    if (!header || header.querySelector(".dvs-tools")) return;
    var tools = el("span", "dvs-tools");
    var themeBtn = el("button", "", light ? "Dark" : "Light");
    var skinBtn = el("button", "", skinOn ? "Classic" : "Modern");
    themeBtn.type = skinBtn.type = "button";
    themeBtn.style.display = skinOn ? "" : "none";
    themeBtn.onclick = function () {
      light = !light; store.set("dvsTheme", light ? "light" : "dark");
      themeBtn.textContent = light ? "Dark" : "Light"; apply();
    };
    skinBtn.onclick = function () {
      skinOn = !skinOn; store.set("dvsSkin", skinOn ? "modern" : "classic");
      skinBtn.textContent = skinOn ? "Classic" : "Modern";
      themeBtn.style.display = skinOn ? "" : "none"; apply();
    };
    tools.appendChild(themeBtn);
    tools.appendChild(skinBtn);
    header.appendChild(tools);
  }

  // ---------- node status banner ----------
  var banner;
  function buildBanner() {
    var tbl = document.querySelector("table.grid[id^='table_']");
    if (!tbl || document.getElementById("dvs-node")) return null;
    banner = el("div");
    banner.id = "dvs-node";
    banner.className = "st-wait";
    banner.innerHTML = '<span class="n-dot"></span><div><div class="n-main"></div><div class="n-state">Waiting&hellip;</div></div>' +
      '<div class="n-side"><b class="n-count">&ndash;</b>links</div><div class="n-links"></div>';
    var wrap = tbl.closest("div.twrap") || tbl;
    var h2 = wrap.previousElementSibling && wrap.previousElementSibling.tagName === "H2" ? wrap.previousElementSibling : wrap;
    h2.parentNode.insertBefore(banner, h2);
    return tbl;
  }

  // Prefer the Favorites name when AllScan has no database entry (e.g. private node 1888)
  function nodeName(num, info) {
    if (info && !/not in database/i.test(info)) return info;
    var cells = document.querySelectorAll("table.favs td.nodeNum");
    for (var i = 0; i < cells.length; i++) {
      if (txt(cells[i]) === num) return cells[i].getAttribute("data-fav-label") || info;
    }
    return info || "";
  }

  function txt(td) { return td ? td.textContent.replace(/ /g, " ").trim() : ""; }

  function updateBanner(tbl) {
    if (!banner) return;
    var rows = Array.prototype.slice.call(tbl.tBodies[0] ? tbl.tBodies[0].rows : []);
    var local = rows[0];
    var node = tbl.id.replace("table_", "");
    banner.querySelector(".n-main").textContent = "Node " + node;
    if (!local || local.cells.length < 2) {
      banner.className = "st-wait";
      banner.querySelector(".n-state").textContent = local ? txt(local.cells[0]) : "Waiting…";
      return;
    }
    var links = rows.slice(1).filter(function (r) { return r.cells.length >= 5; });
    var keyed = links.filter(function (r) { return r.classList.contains("rColor"); });
    var st = "Idle", cls = "";
    if (local.classList.contains("tColor")) { st = "Transmitting (PTT)"; cls = "st-tx"; }
    else if (local.classList.contains("lColor")) { st = "Receiving local radio (COS)"; cls = "st-rx"; }
    else if (local.classList.contains("bColor")) { st = "Receiving + transmitting"; cls = "st-tx"; }
    if (keyed.length) {
      var k = keyed[0], kn = txt(k.cells[0]);
      var who = kn + " — " + nodeName(kn, txt(k.cells[1]));
      st = (cls === "st-tx" ? "Transmitting — audio from " : "Receiving from ") + who;
      cls = cls || "st-link";
    }
    banner.className = cls;
    banner.querySelector(".n-state").textContent = st;
    banner.querySelector(".n-count").textContent = links.length;
    var box = banner.querySelector(".n-links");
    box.textContent = "";
    links.forEach(function (r) {
      var s = el("span", r.classList.contains("rColor") ? "keyed" : "", txt(r.cells[0]));
      s.title = [nodeName(txt(r.cells[0]), txt(r.cells[1])), txt(r.cells[3]), txt(r.cells[5])].filter(Boolean).join(" · ");
      box.appendChild(s);
    });
  }

  function init() {
    setupHeader();
    var tbl = buildBanner();
    if (tbl) {
      updateBanner(tbl);
      if (window.MutationObserver)
        new MutationObserver(function () { updateBanner(tbl); })
          .observe(tbl, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
