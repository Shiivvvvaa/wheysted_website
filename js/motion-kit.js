/* motion-kit.js — building blocks for signature motion, each one tied to scroll or to the
   visitor's hand and each one cheap enough for a phone. Vanilla JS, no dependencies; uses
   PerfKit (perf-kit.js) for pixel ratio, visible-only loops and tiers when it is loaded first.

   These are mechanics, not looks. Feed each one the client's own motif (their pattern, their
   process, their product's shape). See references/signature-motion.md for when to use which.

     MotionKit.camera(keys)                 keyframed zoom/follow for a scroll-scrubbed diagram
     MotionKit.velocity()                   shared, decaying scroll speed (px per frame)
     MotionKit.pendulum(els, opts)          hanging things that swing with scroll speed and touch
     MotionKit.halftone(canvas, opts)       a grid of the motif that floods / dissolves with scroll
     MotionKit.morph(from, to)              tangled points → ordered shape, no two landing together
     MotionKit.odometer(el)                 digits that roll to a new number
     MotionKit.steps(n, at)                 which of n beats a 0–1 progress is in, and how far

   All DOM writes are transforms, opacity or canvas pixels. Nothing writes CSS custom properties on
   a parent every frame (that restyles every child). Loops sleep when nothing moves. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : {};
  var PK = G.PerfKit;
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var smooth = function (x) { return x * x * (3 - 2 * x); };
  var reduced = PK ? PK.reduced : !!(G.matchMedia && G.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var dpr = function (max) { return PK ? PK.dpr(max) : Math.min(G.devicePixelRatio || 1, max || 2); };
  var loop = function (el, tick, o) {
    if (PK) return PK.loop(el, tick, o);
    var raf = 0, last = 0; var f = function (now) { var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016; last = now; raf = tick(now, dt) === false ? (last = 0) : requestAnimationFrame(f); };
    return { wake: function () { if (!raf) raf = requestAnimationFrame(f); }, stop: function () { cancelAnimationFrame(raf); raf = 0; } };
  };

  var MK = {};

  /* camera(keys): keys are [time, zoom, follow] in time order. zoom 0 means "fit everything".
     Returns at(t) → { zoom, follow, wide } eased between keys with smoothstep.
     Use: subject x/y = lerp(centreOfGraph, packet, follow); scale = zoom ? base * zoom : fit. */
  MK.camera = function (keys) {
    if (!keys || keys.length < 2) throw new Error("camera needs at least two keys");
    return function at(t) {
      var k = 0;
      while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
      var a = keys[k], b = keys[k + 1];
      var u = smooth(clamp((t - a[0]) / Math.max(1e-6, b[0] - a[0]), 0, 1));
      return {
        zoom: a[1] === 0 || b[1] === 0 ? (a[1] === 0 && b[1] === 0 ? 0 : null) : lerp(a[1], b[1], u),
        from: a[1], to: b[1], u: u,
        follow: lerp(a[2], b[2], u),
        wide: b[1] === 0 ? u : a[1] === 0 ? 1 - u : 0,
      };
    };
  };

  /* velocity(): one shared scroll-speed value for everything that reacts to motion.
     v.value is px per frame, signed, smoothed; v.speed is its absolute value, decayed to 0. */
  var vel = null;
  MK.velocity = function () {
    if (vel) return vel;
    var lastY = window.scrollY, raf = 0;
    vel = { value: 0, speed: 0, listeners: [] };
    var step = function () {
      raf = 0;
      var dy = window.scrollY - lastY; lastY = window.scrollY;
      vel.value = lerp(vel.value, dy, 0.35);
      vel.speed = Math.abs(vel.value);
      vel.listeners.forEach(function (fn) { fn(vel); });
      if (vel.speed > 0.05) raf = requestAnimationFrame(step); else { vel.value = 0; vel.speed = 0; vel.listeners.forEach(function (fn) { fn(vel); }); }
    };
    addEventListener("scroll", function () { if (!raf) raf = requestAnimationFrame(step); }, { passive: true });
    vel.on = function (fn) { vel.listeners.push(fn); return vel; };
    return vel;
  };

  /* pendulum(els, { stiffness, damping, gain, max }): each element swings around its
     transform-origin (set it in CSS, e.g. 50% -40px for a tag on a string). The scroll pushes them,
     a pointer entering nudges them, and they come to rest. Writes the `rotate` property only. */
  MK.pendulum = function (els, o) {
    o = o || {};
    els = Array.prototype.slice.call(typeof els === "string" ? document.querySelectorAll(els) : els);
    if (reduced || !els.length) return null;
    var k0 = o.stiffness || 38, damp = o.damping || 4.2, gain = o.gain == null ? 0.45 : o.gain, max = o.max || 14;
    var st = els.map(function (el, i) { return { el: el, a: 0, v: 0, k: k0 * (0.8 + 0.2 * ((i * 7) % 3)), last: "" }; });
    var push = 0, raf = 0, last = 0, seen = true;
    // Off screen they stop and hang straight: no loop runs for things nobody can see.
    if ("IntersectionObserver" in G) {
      var vis = new Set();
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { e.isIntersecting ? vis.add(e.target) : vis.delete(e.target); });
        seen = vis.size > 0;
        if (!seen) { cancelAnimationFrame(raf); raf = 0; last = 0; st.forEach(function (x) { x.a = x.v = 0; if (x.last !== "0.00deg") { x.el.style.rotate = "0.00deg"; x.last = "0.00deg"; } }); }
      });
      els.forEach(function (el) { io.observe(el); });
    }
    var frame = function (now) {
      raf = 0;
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016; last = now;
      var moving = Math.abs(push) > 0.05;
      st.forEach(function (s) {
        s.v += (-s.k * s.a - damp * s.v + s.k * push * gain) * dt;
        s.a = clamp(s.a + s.v * dt, -max, max);
        if (Math.abs(s.v) > 0.05 || Math.abs(s.a) > 0.05) moving = true;
        var txt = s.a.toFixed(2) + "deg";
        if (txt !== s.last) { s.el.style.rotate = txt; s.last = txt; }
      });
      push *= 0.85;
      if (moving) raf = requestAnimationFrame(frame); else last = 0;
    };
    var wake = function () { if (!raf && seen) raf = requestAnimationFrame(frame); };
    MK.velocity().on(function (v) { push = clamp(v.value * 0.9, -max, max); wake(); });
    st.forEach(function (s) {
      s.el.addEventListener("pointerenter", function (e) {
        var r = s.el.getBoundingClientRect();
        s.v += (e.clientX < r.left + r.width / 2 ? 1 : -1) * 70; wake();
      });
    });
    return { wake: wake, states: st };
  };

  /* halftone(canvas, opts): a grid of circles (the client's motif) that grow from 0 to fully
     closed across a band that moves with progress(). Paints only when the value changes, at the
     tier's pixel ratio, and only while the canvas is on screen.
       opts.cell      grid pitch in CSS px (default 44)
       opts.color     fill colour (a CSS colour string)
       opts.rows      how many cells deep the ramp from open to closed is (default 4)
       opts.progress  () => 0..1: 0 = band at the bottom (all open), 1 = band at the top (all closed)
       opts.offset    true to stagger alternate rows by half a cell (a breeze-block look)
       opts.ripple    true to let scroll speed ripple the open cells */
  MK.halftone = function (cv, o) {
    var ctx = cv.getContext("2d"), cell = o.cell || 44, rows = o.rows || 4, W = 0, H = 0, lastKey = "";
    var v = o.ripple && !reduced ? MK.velocity() : null;
    var size = function () {
      var d = dpr(1.5); W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.max(1, Math.round(W * d)); cv.height = Math.max(1, Math.round(H * d));
      ctx.setTransform(d, 0, 0, d, 0, 0); lastKey = "";
    };
    var paint = function (now) {
      var p = clamp(o.progress(), 0, 1), rip = v ? Math.min(0.16, v.speed * 0.003) : 0;
      var line = lerp(H - cell * (rows + 0.2), -cell * (rows + 0.2), smooth(p));
      var key = line.toFixed(1) + "|" + rip.toFixed(3) + "|" + W + "x" + H;
      if (key === lastKey) return rip > 0.004;
      lastKey = key;
      ctx.clearRect(0, 0, W, H); ctx.fillStyle = o.color;
      var solid = line + cell * rows * 0.8;
      if (solid < H) ctx.fillRect(0, Math.max(0, solid), W, H - Math.max(0, solid));
      var half = cell / 2, R = cell * 0.75;
      for (var y = Math.max(0, Math.floor((line - cell) / half) * half); y < Math.min(H, solid) + cell; y += o.offset ? half : cell) {
        var odd = o.offset ? Math.round(y / half) % 2 : 0;
        var c = clamp((y - line) / (cell * rows), 0, 1);
        if (c <= 0) continue;
        var base = R * (odd ? c : c * c);
        for (var x = (odd ? half : 0) - cell; x < W + cell; x += cell) {
          var r = rip ? base * (1 + rip * Math.sin(x * 0.035 + y * 0.03 - now * 0.006) * (1 - c)) : base;
          if (r < 0.3) continue;
          ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
        }
      }
      return rip > 0.004;
    };
    size();
    if ("ResizeObserver" in window) new ResizeObserver(size).observe(cv);
    var lp = loop(cv, function (now) { return paint(now); });
    addEventListener("scroll", function () { lp.wake(); }, { passive: true });
    lp.wake();
    return { paint: paint, resize: size, wake: lp.wake };
  };

  /* morph(from, to): from is a list of points; to is a shorter list of anchor points. Every source
     point gets its own place spread along the path through the anchors, in order, so nothing
     clumps on one spot mid-morph. Returns at(u) → points at progress u (0..1, eased). */
  MK.morph = function (from, to) {
    var n = from.length, segs = [], total = 0;
    for (var i = 0; i < to.length - 1; i++) { var L = Math.hypot(to[i + 1][0] - to[i][0], to[i + 1][1] - to[i][1]); segs.push(L); total += L; }
    var along = function (d) {
      if (to.length === 1) return to[0].slice();
      for (var s = 0; s < segs.length; s++) { if (d <= segs[s] || s === segs.length - 1) { var t = segs[s] ? clamp(d / segs[s], 0, 1) : 0; return [lerp(to[s][0], to[s + 1][0], t), lerp(to[s][1], to[s + 1][1], t)]; } d -= segs[s]; }
    };
    var target = from.map(function (_, i) { return along(n > 1 ? (total * i) / (n - 1) : 0); });
    return function at(u) {
      var e = smooth(clamp(u, 0, 1));
      return from.map(function (p, i) { return [lerp(p[0], target[i][0], e), lerp(p[1], target[i][1], e)]; });
    };
  };

  /* odometer(el): set(value) rolls each digit to the new value with a CSS transition.
     Needs this CSS once:
       .odo { display:inline-flex; line-height:1; height:1em; overflow:hidden; font-variant-numeric:tabular-nums }
       .odo__d { display:inline-block; height:1em; overflow:hidden }
       .odo__s { display:flex; flex-direction:column; transition: transform .9s cubic-bezier(.16,1,.3,1) }
       .odo__s > span { display:block; height:1em } */
  MK.odometer = function (el) {
    var shape = null;
    el.classList.add("odo");
    return {
      set: function (value) {
        var s = String(value), next = s.replace(/\d/g, "0");
        if (next !== shape) {
          el.textContent = "";
          for (var i = 0; i < s.length; i++) {
            var ch = s[i];
            if (/\d/.test(ch)) {
              var d = document.createElement("span"), col = document.createElement("span");
              d.className = "odo__d"; col.className = "odo__s";
              for (var k = 0; k <= 9; k++) { var n = document.createElement("span"); n.textContent = k; col.appendChild(n); }
              d.appendChild(col); el.appendChild(d);
            } else { var c = document.createElement("span"); c.textContent = ch; el.appendChild(c); }
          }
          shape = next; void el.offsetWidth;
        }
        var cols = el.querySelectorAll(".odo__s"), j = 0;
        for (var q = 0; q < s.length; q++) if (/\d/.test(s[q])) cols[j++].style.transform = "translateY(" + -+s[q] + "em)";
        el.setAttribute("aria-label", s);
      },
    };
  };

  /* steps(n, at): for a 0..1 progress, which of n equal beats is active and how far into it. */
  MK.steps = function (n, at) {
    var x = clamp(at, 0, 1) * n, i = Math.min(n - 1, Math.floor(x));
    return { index: i, local: x - i };
  };

  MK.util = { clamp: clamp, lerp: lerp, smooth: smooth };
  if (typeof module !== "undefined") module.exports = MK; else window.MotionKit = MK;
})();
