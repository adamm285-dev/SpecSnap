/**
 * SpecSnap 4-Season Frosted Glass Living World Controller
 * Zero dependencies. Zero em-dashes.
 */
(function initLivingWorld() {
  const ACTIVE_SEASON = "winter";
  const ASSET_VER = "20261228_4k2";
  const SEASONS = ["winter", "spring", "summer", "fall"];
  const SCHEMES = ["dark", "light", "light dark"];
  const STORAGE_SEASON = "specsnap-season";
  const STORAGE_SCHEME = "specsnap-color-scheme";
  const STORAGE_MOTION = "specsnap-motion";

  const root = document.documentElement;
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  const track = document.getElementById("lw-parallax-track");
  const canvas = document.getElementById("lw-fx-canvas");
  const mqlDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const mqlReducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function safeSet(key, val) {
    try { localStorage.setItem(key, val); } catch (_) {}
  }

  const params = new URLSearchParams(window.location.search);
  const isStudio = params.get("studio") === "1";
  const previewSeason = params.get("preview_season");
  const savedSeason = safeGet(STORAGE_SEASON);
  const savedScheme = safeGet(STORAGE_SCHEME);
  const savedMotion = safeGet(STORAGE_MOTION);

  if (isStudio) {
    root.dataset.lwStudio = "1";
  } else {
    delete root.dataset.lwStudio;
  }

  let initialSeason = ACTIVE_SEASON;
  if (SEASONS.includes(previewSeason)) {
    initialSeason = previewSeason;
  } else if (isStudio && SEASONS.includes(savedSeason)) {
    initialSeason = savedSeason;
  }

  const state = {
    season: initialSeason,
    scheme: SCHEMES.includes(savedScheme) ? savedScheme : "dark",
    motion: savedMotion === "still" ? "still" : "living",
    peeking: false
  };

  function resolveMode(scheme) {
    if (scheme === "light") return "day";
    if (scheme === "dark") return "night";
    return mqlDark && mqlDark.matches ? "night" : "day";
  }

  function attachImageFallback(pic, key) {
    const img = pic.querySelector("img");
    if (!img) return;
    const fallbackToJpg = () => {
      if (img.dataset.lwFallbackTried) return;
      img.dataset.lwFallbackTried = "1";
      pic.querySelectorAll("source").forEach((s) => s.remove());
      img.src = `assets/seasons/${key}.jpg?v=${ASSET_VER}`;
      if (img.complete) scheduleScrollPan();
      else img.addEventListener("load", scheduleScrollPan, { once: true });
    };
    img.addEventListener("error", fallbackToJpg, { once: true });
    if (img.complete && img.naturalWidth === 0) {
      fallbackToJpg();
    }
  }

  const loadedPictures = new Map();
  if (track) {
    track.querySelectorAll(".lw-picture[data-lw-key]").forEach((pic) => {
      const key = pic.getAttribute("data-lw-key");
      loadedPictures.set(key, pic);
      attachImageFallback(pic, key);
    });
  }

  let pendingKey = null;
  function activatePicture(key) {
    if (!track) return;
    pendingKey = key;
    const existing = loadedPictures.get(key);
    if (existing) {
      loadedPictures.forEach((pic, k) => pic.classList.toggle("is-active", k === key));
      return;
    }

    const pic = document.createElement("picture");
    pic.className = "lw-picture";
    pic.setAttribute("data-lw-key", key);

    const srcWebp = document.createElement("source");
    srcWebp.type = "image/webp";
    srcWebp.srcset = `assets/seasons/${key}.webp?v=${ASSET_VER} 1728w, assets/seasons/${key}-4k.webp?v=${ASSET_VER} 3456w`;
    srcWebp.sizes = "100vw";

    const img = document.createElement("img");
    img.src = `assets/seasons/${key}.jpg?v=${ASSET_VER}`;
    img.alt = "";
    img.decoding = "async";

    pic.appendChild(srcWebp);
    pic.appendChild(img);
    track.appendChild(pic);
    loadedPictures.set(key, pic);
    attachImageFallback(pic, key);

    const reveal = () => {
      if (pendingKey !== key) return;
      loadedPictures.forEach((p, k) => p.classList.toggle("is-active", k === key));
      scheduleScrollPan();
    };

    if (typeof img.decode === "function") {
      img.decode().then(reveal).catch(() => {
        if (img.complete) reveal();
        else img.addEventListener("load", reveal, { once: true });
      });
    } else {
      img.addEventListener("load", reveal, { once: true });
    }
  }

  function syncUI() {
    const mode = resolveMode(state.scheme);
    root.dataset.lwSeason = state.season;
    root.dataset.lwMode = mode;
    root.dataset.lwMotion = state.motion;

    if (metaScheme) metaScheme.setAttribute("content", state.scheme);
    if (metaTheme) metaTheme.setAttribute("content", mode === "day" ? "#DCE8F6" : "#070B14");

    document.body.classList.toggle("lw-peeking", state.peeking);

    document.querySelectorAll("[data-lw-season-btn]").forEach((btn) => {
      const active = btn.getAttribute("data-lw-season-btn") === state.season;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    document.querySelectorAll("[data-lw-scheme-btn]").forEach((btn) => {
      const val = btn.getAttribute("data-lw-scheme-btn");
      const inTwoState = Boolean(btn.closest(".lw-topbar-theme"));
      const active = inTwoState && state.scheme === "light dark"
        ? val === (mode === "day" ? "light" : "dark")
        : val === state.scheme;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    document.querySelectorAll("[data-lw-motion-btn]").forEach((btn) => {
      const active = btn.getAttribute("data-lw-motion-btn") === state.motion;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
    document.querySelectorAll("[data-lw-peek-btn]").forEach((btn) => {
      btn.classList.toggle("active", state.peeking);
      btn.setAttribute("aria-pressed", state.peeking ? "true" : "false");
      const labelSpan = btn.querySelector("[data-lw-peek-label]");
      if (labelSpan) {
        labelSpan.textContent = state.peeking ? "Show UI" : "Peek 3D";
      } else if (btn.id === "lw-peek-btn" || btn.hasAttribute("data-lw-peek-toggle")) {
        btn.textContent = state.peeking ? "Show UI" : "Peek 3D World";
      }
    });

    activatePicture(`${state.season}-${mode}`);

    const seasonMeta = {
      winter: {
        badge: "WINTER 2027",
        copy: "Fresh quarterly specs &middot; Jan to Mar",
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="2" x2="12" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/><line x1="19.07" y1="4.93" x2="4.93" y2="19.07"/></svg>'
      },
      spring: {
        badge: "SPRING 2027",
        copy: "Fresh quarterly specs &middot; Apr to Jun",
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/></svg>'
      },
      summer: {
        badge: "SUMMER 2027",
        copy: "Fresh quarterly specs &middot; Jul to Sep",
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>'
      },
      fall: {
        badge: "FALL 2027",
        copy: "Fresh quarterly specs &middot; Oct to Dec",
        svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>'
      }
    };
    const meta = seasonMeta[state.season] || seasonMeta.winter;
    const badgeEl = document.getElementById("lw-season-badge");
    const iconEl = document.getElementById("lw-season-icon");
    const welcomeEl = document.getElementById("lw-welcome-copy");
    if (badgeEl) badgeEl.textContent = meta.badge;
    if (iconEl) iconEl.innerHTML = meta.svg;
    if (welcomeEl) welcomeEl.innerHTML = meta.copy;

    scheduleScrollPan();
  }

  document.querySelectorAll("[data-lw-season-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!isStudio && !SEASONS.includes(previewSeason)) return;
      const val = btn.getAttribute("data-lw-season-btn");
      if (!SEASONS.includes(val)) return;
      state.season = val;
      safeSet(STORAGE_SEASON, val);
      syncUI();
    });
  });

  document.querySelectorAll("[data-lw-scheme-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-lw-scheme-btn");
      if (!SCHEMES.includes(val)) return;
      state.scheme = val;
      safeSet(STORAGE_SCHEME, val);
      syncUI();
    });
  });

  document.querySelectorAll("[data-lw-motion-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-lw-motion-btn");
      if (val !== "living" && val !== "still") return;
      state.motion = val;
      safeSet(STORAGE_MOTION, val);
      syncUI();
    });
  });

  document.querySelectorAll("[data-lw-peek-btn]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.peeking = !state.peeking;
      syncUI();
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.peeking) {
      state.peeking = false;
      syncUI();
    }
  });

  document.querySelectorAll('.topbar a[href^="#"]').forEach((link) => {
    link.addEventListener("click", () => {
      if (state.peeking) {
        state.peeking = false;
        syncUI();
      }
    });
  });

  window.addEventListener("hashchange", () => {
    if (state.peeking) {
      state.peeking = false;
      syncUI();
    }
  });

  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_SCHEME && SCHEMES.includes(e.newValue)) {
      state.scheme = e.newValue;
      syncUI();
    } else if (isStudio && e.key === STORAGE_SEASON && SEASONS.includes(e.newValue)) {
      state.season = e.newValue;
      syncUI();
    }
  });

  if (mqlDark && typeof mqlDark.addEventListener === "function") {
    mqlDark.addEventListener("change", () => {
      if (state.scheme === "light dark") syncUI();
    });
  }

  // Smooth full-height scroll-with-page pan (top sky -> bottom conservatory)
  const supportsNativeScrollPan = typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("(animation-timeline: scroll()) and (animation-range: entry)");

  if (supportsNativeScrollPan && track && track.style.transform) {
    track.style.transform = "";
  }

  let panRaf = 0;
  function updateScrollPan() {
    panRaf = 0;
    if (!track || supportsNativeScrollPan) return;
    const imgH = track.getBoundingClientRect().height;
    const maxPan = Math.max(0, imgH - window.innerHeight);
    if (maxPan <= 0) {
      track.style.transform = "translate3d(0, 0, 0)";
      return;
    }
    if (state.motion === "still" || (mqlReducedMotion && mqlReducedMotion.matches)) {
      track.style.transform = `translate3d(0, ${(-maxPan).toFixed(1)}px, 0)`;
      return;
    }
    const rawMaxScroll = document.documentElement.scrollHeight - window.innerHeight;
    const progress = rawMaxScroll <= 40
      ? 1
      : Math.min(1, Math.max(0, window.scrollY / rawMaxScroll));
    const offset = -progress * maxPan;
    track.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
  }

  function scheduleScrollPan() {
    if (supportsNativeScrollPan) return;
    if (!panRaf) {
      panRaf = requestAnimationFrame(updateScrollPan);
    }
  }

  if (!supportsNativeScrollPan) {
    window.addEventListener("scroll", scheduleScrollPan, { passive: true });
    window.addEventListener("resize", scheduleScrollPan, { passive: true });
    window.addEventListener("load", scheduleScrollPan, { passive: true });
    if (typeof ResizeObserver === "function" && document.body) {
      new ResizeObserver(scheduleScrollPan).observe(document.body);
    }
    if (track) {
      const firstImg = track.querySelector(".lw-picture.is-active img");
      if (firstImg) {
        if (firstImg.complete) scheduleScrollPan();
        else firstImg.addEventListener("load", scheduleScrollPan, { once: true });
      }
    }
  }

  // Seasonal Ambient FX Canvas
  if (canvas) {
    const ctx = canvas.getContext("2d");
    let w = 0;
    let h = 0;

    function resizeCanvas() {
      const scale = Math.min(1, 1280 / Math.max(window.innerWidth, 1));
      w = canvas.width = Math.max(1, Math.round(window.innerWidth * scale));
      h = canvas.height = Math.max(1, Math.round(window.innerHeight * scale));
    }
    window.addEventListener("resize", resizeCanvas, { passive: true });
    resizeCanvas();

    const particles = Array.from({ length: 54 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.9 + Math.random() * 2.0,
      vx: (Math.random() - 0.5) * 0.00024,
      vy: 0.00018 + Math.random() * 0.00040,
      phase: Math.random() * Math.PI * 2
    }));

    const stars = Array.from({ length: 68 }, (_, i) => ({
      x: Math.random(),
      y: Math.random() * 0.65,
      r: 0.55 + Math.random() * 1.15,
      phase: Math.random() * Math.PI * 2,
      sparkle: i < 10
    }));

    let nextStormAt = 5500;
    let stormAlpha = 0;
    let nextMeteorAt = 10000 + Math.random() * 8000;
    let meteor = null;

    let isScrolling = false;
    let scrollResumeTimer = 0;
    function onActiveScroll() {
      isScrolling = true;
      clearTimeout(scrollResumeTimer);
      scrollResumeTimer = setTimeout(() => { isScrolling = false; }, 180);
    }
    window.addEventListener("scroll", onActiveScroll, { passive: true });
    if ("onscrollend" in window) {
      window.addEventListener("scrollend", () => {
        clearTimeout(scrollResumeTimer);
        isScrolling = false;
      }, { passive: true });
    }

    const trophyModal = document.getElementById("trophy-modal");
    let lastDrawAt = 0;
    let canvasCleared = false;
    const FRAME_MS = 33;

    function tick(t) {
      if (!ctx) return;
      if (state.motion === "still" || (mqlReducedMotion && mqlReducedMotion.matches)) {
        if (!canvasCleared) {
          ctx.clearRect(0, 0, w, h);
          canvasCleared = true;
        }
        lastDrawAt = t;
        requestAnimationFrame(tick);
        return;
      }
      if (document.hidden || (trophyModal && trophyModal.open) || isScrolling) {
        lastDrawAt = t;
        requestAnimationFrame(tick);
        return;
      }
      if (lastDrawAt && (t - lastDrawAt) < FRAME_MS) {
        requestAnimationFrame(tick);
        return;
      }

      const dt = Math.min(50, lastDrawAt ? (t - lastDrawAt) : 16);
      lastDrawAt = t;
      canvasCleared = false;
      const dtFactor = dt / 16;

      ctx.clearRect(0, 0, w, h);
      const mode = root.dataset.lwMode || "night";

      // Pulsating Starfield on Nights (and faint upper-sky stars on Summer Day)
      if (mode === "night" || state.season === "summer") {
        const starBoost = mode === "night" ? 0.72 : 0.26;
        for (const s of stars) {
          const alpha = (0.28 + 0.62 * Math.sin(t * 0.0024 + s.phase)) * starBoost;
          if (alpha <= 0.03) continue;
          const sx = s.x * w;
          const sy = s.y * h;
          ctx.fillStyle = `rgba(235, 244, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
          ctx.fill();

          if (s.sparkle && mode === "night" && alpha > 0.35) {
            const arm = s.r * 3.4;
            ctx.strokeStyle = `rgba(224, 242, 254, ${(alpha * 0.55).toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(sx - arm, sy);
            ctx.lineTo(sx + arm, sy);
            ctx.moveTo(sx, sy - arm);
            ctx.lineTo(sx, sy + arm);
            ctx.stroke();
          }
        }
      }

      // Rare Flying Shooting Stars on Night modes (every 18s to 35s)
      if (mode === "night") {
        if (!meteor && t > nextMeteorAt) {
          meteor = {
            x: 0.22 + Math.random() * 0.55,
            y: 0.05 + Math.random() * 0.20,
            vx: 0.00072,
            vy: 0.00031,
            life: 0
          };
          nextMeteorAt = t + 18000 + Math.random() * 17000;
        }
        if (meteor) {
          meteor.x += meteor.vx * dt;
          meteor.y += meteor.vy * dt;
          meteor.life += dt;
          const fade = Math.max(0, 1 - meteor.life / 580);
          if (fade <= 0) {
            meteor = null;
          } else {
            const mx = meteor.x * w;
            const my = meteor.y * h;
            const grad = ctx.createLinearGradient(mx - 64, my - 28, mx, my);
            grad.addColorStop(0, "rgba(255,255,255,0)");
            grad.addColorStop(1, `rgba(224, 242, 254, ${(fade * 0.92).toFixed(3)})`);
            ctx.strokeStyle = grad;
            ctx.lineWidth = 1.9;
            ctx.beginPath();
            ctx.moveTo(mx - 64, my - 28);
            ctx.lineTo(mx, my);
            ctx.stroke();
          }
        }
      }

      // Subtle distant far-right storm cloud pulse in Spring
      if (state.season === "spring") {
        if (t > nextStormAt) {
          stormAlpha = 0.24;
          nextStormAt = t + 6500 + Math.random() * 5500;
        }
        if (stormAlpha > 0.005) {
          const gx = w * 0.86;
          const gy = h * 0.32;
          const rg = ctx.createRadialGradient(gx, gy, 8, gx, gy, w * 0.16);
          rg.addColorStop(0, `rgba(186, 230, 253, ${stormAlpha.toFixed(3)})`);
          rg.addColorStop(1, "rgba(186, 230, 253, 0)");
          ctx.fillStyle = rg;
          ctx.fillRect(gx - w * 0.18, gy - w * 0.18, w * 0.36, w * 0.36);
          stormAlpha *= 0.9;
        }
      }

      // Seasonal drifting particles
      for (const p of particles) {
        const sway = state.season === "fall" ? Math.sin(t * 0.0018 + p.phase) * 0.00028 : 0;
        p.x = (p.x + (p.vx + sway) * dtFactor + 1) % 1;
        p.y = (p.y + p.vy * dtFactor) % 1;
        const px = p.x * w;
        const py = p.y * h;
        const pulse = 0.45 + 0.45 * Math.sin(t * 0.002 + p.phase);

        if (state.season === "winter") {
          ctx.fillStyle = `rgba(226, 242, 255, ${(pulse * 0.68).toFixed(3)})`;
        } else if (state.season === "spring") {
          ctx.fillStyle = mode === "night"
            ? `rgba(167, 243, 208, ${(pulse * 0.58).toFixed(3)})`
            : `rgba(248, 250, 252, ${(pulse * 0.48).toFixed(3)})`;
        } else if (state.season === "summer") {
          ctx.fillStyle = `rgba(253, 224, 71, ${(pulse * 0.45).toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(251, 146, 60, ${(pulse * 0.66).toFixed(3)})`;
        }

        ctx.beginPath();
        ctx.arc(px, py, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  syncUI();
})();
