/* perf-kit.js — keep motion-heavy pages smooth on every device. No dependencies, ~2KB.
   Load it first, before any animation code:  <script src="perf-kit.js"></script>

   What it gives the page:
   - A device tier on <html data-tier="0|1|2">, decided once from hardware hints and
     lowered at run time if scrolling actually drops frames.
       2  full: smooth wheel scrolling, ambient loops, retina canvases, grain, glows
       1  lite: phones, tablets and modest laptops; native scrolling, canvases at 1.5x, no grain or blur
       0  minimal: reduced motion, Save-Data, 2-core or 2GB devices; no ambient loops at all
     Style tiers in CSS:  html[data-tier="0"] .grain { display: none }
   - PerfKit.loop(el, tick): a requestAnimationFrame loop that runs only while `el` is on screen and
     the tab is visible, at an optional frame-rate cap, and sleeps when tick() returns false.
   - PerfKit.dpr(max): the canvas pixel ratio for this tier.
   - PerfKit.offscreen(els): adds .is-offscreen while each element is off screen, so CSS can pause
     its infinite animations:  .is-offscreen, .is-offscreen * { animation-play-state: paused !important }
   - PerfKit.reveal(els, play): one-shot entrances with IntersectionObserver (not a scroll handler).
   - PerfKit.onTier(fn): called when the governor lowers the tier, so effects can switch off.
   Test any tier by adding ?tier=0, ?tier=1 or ?tier=2 to the URL. */
(function () {
  "use strict";
  var html = document.documentElement, nav = navigator;
  var mq = function (q) { return window.matchMedia && matchMedia(q).matches; };
  var reduced = mq("(prefers-reduced-motion: reduce)");
  var coarse = mq("(pointer: coarse)");
  var cores = nav.hardwareConcurrency || 4, mem = nav.deviceMemory || 4;
  var conn = nav.connection || {};
  var save = !!conn.saveData || /(^|-)2g$/.test(conn.effectiveType || "");
  var tier = reduced || save || cores <= 2 || mem <= 2 ? 0 : coarse || cores <= 4 || mem <= 4 ? 1 : 2;
  var forced = /[?&]tier=([012])\b/.exec(location.search);
  if (forced) tier = +forced[1];
  var listeners = [];

  function setTier(t) {
    t = Math.max(0, Math.min(2, t));
    if (t === tier && html.getAttribute("data-tier") === String(t)) return;
    tier = t;
    html.setAttribute("data-tier", String(t));
    listeners.forEach(function (fn) { try { fn(t); } catch (e) { console.error(e); } });
  }
  html.setAttribute("data-tier", String(tier));

  // One shared visibility tracker for loops and offscreen pausing.
  var watchers = new Map();
  var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { (watchers.get(e.target) || []).forEach(function (fn) { fn(e.isIntersecting); }); });
  }, { rootMargin: "120px 0px" }) : null;
  function watch(el, fn) {
    if (!io) { fn(true); return; }
    if (!watchers.has(el)) { watchers.set(el, []); io.observe(el); }
    watchers.get(el).push(fn);
  }

  var K = {
    get tier() { return tier; },
    reduced: reduced,
    coarse: coarse,
    /* Smooth wheel scrolling only where it helps: a fine pointer on a capable machine. */
    get smoothScroll() { return tier === 2 && !coarse && !reduced; },
    dpr: function (max) { return Math.min(window.devicePixelRatio || 1, max != null ? max : [1, 1.5, 2][tier]); },
    onTier: function (fn) { listeners.push(fn); },
    setTier: setTier,

    loop: function (el, tick, opts) {
      var fps = (opts && opts.fps) || 60, minGap = 1000 / fps - 2;
      var raf = 0, seen = false, last = 0, prev = 0, asleep = false;
      function frame(now) {
        raf = 0;
        if (now - prev < minGap) { raf = requestAnimationFrame(frame); return; }
        var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / fps;
        last = now; prev = now;
        if (tick(now, dt) === false) { asleep = true; last = 0; return; }
        raf = requestAnimationFrame(frame);
      }
      function start() { if (!raf && seen && !document.hidden) { asleep = false; raf = requestAnimationFrame(frame); } }
      function stop() { cancelAnimationFrame(raf); raf = 0; last = 0; }
      watch(el, function (on) { seen = on; on ? start() : stop(); });
      document.addEventListener("visibilitychange", function () { document.hidden ? stop() : start(); });
      return { wake: start, stop: stop, get running() { return !!raf; }, get asleep() { return asleep; } };
    },

    offscreen: function (els) {
      Array.prototype.forEach.call(typeof els === "string" ? document.querySelectorAll(els) : els, function (el) {
        watch(el, function (on) { el.classList.toggle("is-offscreen", !on); });
      });
    },

    reveal: function (els, play, opts) {
      var list = Array.prototype.slice.call(typeof els === "string" ? document.querySelectorAll(els) : els);
      if (!io || reduced) return;
      var o = new IntersectionObserver(function (entries) {
        var batch = entries.filter(function (e) { return e.isIntersecting; }).map(function (e) { o.unobserve(e.target); return e.target; });
        if (batch.length) play(batch);
      }, opts || { rootMargin: "0px 0px -6% 0px" });
      list.forEach(function (el) { o.observe(el); });
    },
  };

  /* The governor: while the visitor scrolls, watch frame times. If more than a quarter of recent
     frames take over 34ms, drop one tier (at most twice, never in the first two seconds). */
  /* It only runs while the page is scrolling, so it costs nothing at rest. */
  if (!reduced && !forced && window.requestAnimationFrame) {
    var scrolling = 0, frames = [], drops = 0, t0 = performance.now(), lastDrop = 0, gRaf = 0, lastF = 0;
    var watchFrames = function (now) {
      gRaf = 0;
      if (lastF && now - t0 > 2000) {
        frames.push(now - lastF);
        if (frames.length > 90) frames.shift();
        if (frames.length >= 60 && now - lastDrop > 3000) {
          var slow = frames.filter(function (d) { return d > 34; }).length / frames.length;
          if (slow > 0.25 && tier > 0) { drops++; lastDrop = now; frames = []; setTier(tier - 1); }
        }
      }
      lastF = now;
      if (now - scrolling < 150 && drops < 2 && tier > 0) gRaf = requestAnimationFrame(watchFrames); else lastF = 0;
    };
    addEventListener("scroll", function () {
      scrolling = performance.now();
      if (!gRaf && drops < 2 && tier > 0) gRaf = requestAnimationFrame(watchFrames);
    }, { passive: true });
  }

  /* GSAP ScrollTrigger keeps an empty requestAnimationFrame loop alive for as long as it is loaded
     (_rafBugFix, a Firefox repaint workaround). That forces a full frame 60 times a second while the
     page sits still: 8 to 35% CPU on a throttled phone in our tests. Park it at rest and let it run
     while the page scrolls, which is the only time the workaround matters. perf-kit must load before
     ScrollTrigger for this to apply; it does nothing if ScrollTrigger never loads. */
  if (window.requestAnimationFrame) {
    var nativeRaf = window.requestAnimationFrame.bind(window), parked = null, lastScroll = 0;
    window.requestAnimationFrame = function (cb) {
      if (cb && cb.name === "_rafBugFix" && performance.now() - lastScroll > 300) { parked = cb; return 0; }
      return nativeRaf(cb);
    };
    addEventListener("scroll", function () {
      lastScroll = performance.now();
      if (parked) { var cb = parked; parked = null; nativeRaf(cb); }
    }, { passive: true, capture: true });
  }

  window.PerfKit = K;
})();
