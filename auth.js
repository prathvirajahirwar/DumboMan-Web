import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';

// Google OAuth access token is kept strictly in JS memory — never persisted to Web Storage.
let cachedAccessToken = null;
let firebaseAuth = null;
let googleProvider = null;
let currentUser = null;
let waitlistEntry = null;
let authReadyPromise = null;
let authReadyResolve = null;
let isJoinAnimating = false;
let pendingWaitlistAfterLogin = false;
let activeModalEl = null;
let lastFocusedEl = null;

authReadyPromise = new Promise((resolve) => {
  authReadyResolve = resolve;
});

const isLoginPage = /(^|\/)login\.html$/i.test(location.pathname);

/* ================= SAFE HELPERS ================= */

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    if (typeof child === 'string') node.appendChild(document.createTextNode(child));
    else node.appendChild(child);
  }
  return node;
}

function safeImageUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('https://')) return trimmed;
  return '';
}

function getUserDisplayName(user) {
  if (!user) return '';
  if (user.displayName && user.displayName.trim()) return user.displayName.trim();
  if (user.email) return user.email.split('@')[0];
  return 'DumboMan Member';
}

function getUserInitial(user) {
  const name = getUserDisplayName(user);
  return (name[0] || 'D').toUpperCase();
}

function buildGoogleLogoSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  const paths = [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
  ];
  for (const [fill, d] of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function buildArrowSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dm-cta-arrow');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M5 12h14');
  const p2 = document.createElementNS(ns, 'path');
  p2.setAttribute('d', 'm13 6 6 6-6 6');
  svg.appendChild(p1);
  svg.appendChild(p2);
  return svg;
}

function buildSpinnerSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dm-cta-spinner');

  const track = document.createElementNS(ns, 'circle');
  track.setAttribute('cx', '12');
  track.setAttribute('cy', '12');
  track.setAttribute('r', '9');
  track.setAttribute('stroke', 'rgba(255,255,255,0.22)');
  track.setAttribute('stroke-width', '2.5');

  const arc = document.createElementNS(ns, 'path');
  arc.setAttribute('d', 'M21 12a9 9 0 0 0-9-9');
  arc.setAttribute('stroke', '#60a5fa');
  arc.setAttribute('stroke-width', '2.8');
  arc.setAttribute('stroke-linecap', 'round');

  const innerArc = document.createElementNS(ns, 'path');
  innerArc.setAttribute('d', 'M12 17a5 5 0 0 1-5-5');
  innerArc.setAttribute('stroke', '#ffffff');
  innerArc.setAttribute('stroke-width', '2.2');
  innerArc.setAttribute('stroke-linecap', 'round');

  svg.appendChild(track);
  svg.appendChild(arc);
  svg.appendChild(innerArc);
  return svg;
}

function buildCheckSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'dm-cta-check');

  const ring = document.createElementNS(ns, 'circle');
  ring.setAttribute('cx', '12');
  ring.setAttribute('cy', '12');
  ring.setAttribute('r', '9.5');
  ring.setAttribute('stroke', 'rgba(255,255,255,0.38)');
  ring.setAttribute('stroke-width', '1.8');

  const tick = document.createElementNS(ns, 'path');
  tick.setAttribute('d', 'M7.5 12.4l3 3.1 6.2-6.8');
  tick.setAttribute('stroke', '#ffffff');
  tick.setAttribute('stroke-width', '2.5');
  tick.setAttribute('stroke-linecap', 'round');
  tick.setAttribute('stroke-linejoin', 'round');
  tick.setAttribute('class', 'dm-cta-tick');

  svg.appendChild(ring);
  svg.appendChild(tick);
  return svg;
}

function buildMailIconSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  const rect = document.createElementNS(ns, 'rect');
  rect.setAttribute('x', '2');
  rect.setAttribute('y', '4');
  rect.setAttribute('width', '20');
  rect.setAttribute('height', '16');
  rect.setAttribute('rx', '3');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7');
  svg.appendChild(rect);
  svg.appendChild(path);
  return svg;
}

function buildAvatarNode(user, sizeClass) {
  const pic = safeImageUrl(user?.photoURL);
  if (pic) {
    const img = el('img', {
      className: sizeClass,
      src: pic,
      alt: '',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => {
      const fallback = el('span', { className: sizeClass, textContent: getUserInitial(user) });
      img.replaceWith(fallback);
    });
    return img;
  }
  return el('span', { className: sizeClass, textContent: getUserInitial(user) });
}

/* ================= STYLES ================= */

function injectStyles() {
  if (document.getElementById('dm-auth-styles')) return;
  const css = `
  /* ---- Navbar Account Menu ---- */
  .dm-user { position: relative; display: inline-flex; align-items: center; }
  .dm-av {
    width: 42px; height: 42px; border-radius: 50%; padding: 0; border: 2px solid #0a0a0a;
    background: #0a0a0a; color: #fff; cursor: pointer; overflow: hidden;
    display: grid; place-items: center;
    font: 600 1rem/1 Inter, sans-serif;
    transition: transform .25s ease, box-shadow .25s ease;
    -webkit-tap-highlight-color: transparent;
  }
  .dm-av:hover { transform: scale(1.06); box-shadow: 0 4px 12px rgba(0,0,0,.22); }
  .dm-av:focus-visible { outline: 2px solid #0ea5e9; outline-offset: 3px; }
  .dm-av img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .dm-av-init { display: grid; place-items: center; width: 100%; height: 100%; }

  .dm-menu {
    position: absolute; top: calc(100% + 12px); right: 0; min-width: 248px;
    background: #fff; color: #0a0a0a; border: 1px solid #e6e7ec; border-radius: 16px;
    box-shadow: 0 18px 46px rgba(11,11,13,.16); padding: 14px;
    display: none; flex-direction: column; gap: 10px;
    font-family: Inter, system-ui, sans-serif; z-index: 1200;
  }
  .dm-menu.open { display: flex; animation: dmMenuIn .18s ease-out; }
  @keyframes dmMenuIn {
    from { opacity: 0; transform: translateY(-6px) scale(.98); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  .dm-menu-head { display: flex; align-items: center; gap: 11px; padding-bottom: 10px; border-bottom: 1px solid #eef0f4; }
  .dm-menu-av {
    width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex: none;
    background: #0b0b0d; color: #fff; display: grid; place-items: center; font: 600 15px/1 Inter, sans-serif;
  }
  .dm-menu-meta { min-width: 0; }
  .dm-name { font: 600 14px/1.25 Inter, sans-serif; color: #0b0b0d; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dm-mail { font: 400 12.5px/1.3 Inter, sans-serif; color: #6e707a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
  .dm-status-chip {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 8px 11px; border-radius: 10px; background: #ecfdf5; border: 1px solid #a7f3d0;
    color: #065f46; font: 600 12px/1.2 Inter, sans-serif;
  }
  .dm-status-chip.pending {
    background: #f4f7ff; border-color: #dbe6ff; color: #1d4ed8; cursor: pointer;
    transition: background .15s ease;
  }
  .dm-status-chip.pending:hover { background: #e8efff; }
  .dm-out {
    height: 38px; border: 0; border-radius: 9px; background: #0b0b0d; color: #fff; cursor: pointer;
    font: 600 13px/1 Inter, sans-serif; letter-spacing: .04em; text-transform: uppercase;
    transition: background .18s ease, transform .15s ease;
  }
  .dm-out:hover { background: #262830; }
  .dm-out:active { transform: scale(.98); }

  /* ---- Mobile Account Row ---- */
  .dm-m-user { display: flex; align-items: center; gap: 14px; font-family: Inter, system-ui, sans-serif; max-width: 340px; }
  .dm-m-out {
    height: 46px; padding: 0 22px; border: 0; border-radius: 8px; cursor: pointer; flex: none;
    font: 600 .9rem/1 Oswald, Inter, sans-serif; letter-spacing: .12em; text-transform: uppercase;
  }
  .dm-m-info { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .dm-m-av {
    width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex: none;
    border: 2px solid #0a0a0a; background: #0a0a0a; color: #fff;
    display: grid; place-items: center; font: 600 14px/1 Inter, sans-serif;
  }
  .dm-m-mail { font: 500 13px/1.3 Inter, sans-serif; color: #4a4d57; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* ---- Cool Animated "Join the Waitlist" Button ---- */
  .hero .cta.dm-cta {
    position: relative;
    overflow: hidden;
    isolation: isolate;
    min-width: 226px;
    justify-content: center;
    padding: 0 26px;
    border-radius: 12px;
    transition: transform .25s cubic-bezier(.22,1,.36,1), box-shadow .3s ease, background .35s ease, min-width .35s ease;
  }
  .hero .cta.dm-cta::before {
    content: "";
    position: absolute;
    inset: -2px;
    border-radius: 14px;
    background: conic-gradient(from var(--dm-angle, 0deg), #0a6cff, #38bdf8, #818cf8, #0a6cff);
    opacity: 0;
    z-index: -2;
    transition: opacity .3s ease;
  }
  .hero .cta.dm-cta::after {
    content: "";
    position: absolute;
    inset: 2px;
    border-radius: 10px;
    background: #0b0b0d;
    z-index: -1;
    transition: background .35s ease;
  }
  .dm-cta-fill {
    position: absolute;
    inset: 2px;
    border-radius: 10px;
    background: linear-gradient(90deg, rgba(10,108,255,.32), rgba(56,189,248,.42), rgba(129,140,248,.36));
    transform-origin: left center;
    transform: scaleX(0);
    opacity: 0;
    z-index: 0;
    pointer-events: none;
    transition: transform .55s cubic-bezier(.22,1,.36,1), opacity .25s ease;
  }
  .dm-cta-sheen {
    position: absolute;
    top: 0; left: -60%; width: 55%; height: 100%;
    background: linear-gradient(105deg, transparent 10%, rgba(255,255,255,.34) 50%, transparent 90%);
    transform: skewX(-20deg);
    opacity: 0;
    z-index: 1;
    pointer-events: none;
  }
  .dm-cta-inner {
    position: relative;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 11px;
    white-space: nowrap;
  }
  .dm-cta-label {
    display: inline-block;
    transition: opacity .18s ease, transform .18s ease;
  }
  .dm-cta-label.swapping {
    opacity: 0;
    transform: translateY(-5px);
  }
  .dm-cta-badge {
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(255,255,255,.18);
    border: 1px solid rgba(255,255,255,.28);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0;
    line-height: 1.2;
  }
  .hero .cta.dm-cta .dm-cta-arrow {
    width: 19px; height: 19px; flex: none;
    transition: transform .22s ease;
  }
  .hero .cta.dm-cta:hover:not(.is-loading) .dm-cta-arrow {
    transform: translateX(4px);
  }
  .hero .cta.dm-cta .dm-cta-spinner {
    width: 21px; height: 21px; flex: none;
    animation: dmSpin .85s linear infinite;
  }
  .hero .cta.dm-cta:hover .dm-cta-spinner,
  .hero .cta.dm-cta:hover .dm-cta-check {
    transform: none;
  }
  .hero .cta.dm-cta .dm-cta-check {
    width: 22px; height: 22px; flex: none;
  }
  .hero .cta.dm-cta .dm-cta-tick {
    stroke-dasharray: 24;
    stroke-dashoffset: 0;
  }
  .hero .cta.dm-cta.just-joined .dm-cta-tick {
    animation: dmTickDraw .48s cubic-bezier(.22,1,.36,1) forwards;
  }

  /* Loading state visuals */
  .hero .cta.dm-cta.is-loading {
    cursor: progress;
    min-width: 268px;
    transform: translateY(-1px);
    box-shadow: 0 14px 36px rgba(10,108,255,.36), 0 0 0 1px rgba(96,165,250,.35);
    pointer-events: none;
  }
  .hero .cta.dm-cta.is-loading::before {
    opacity: 1;
    animation: dmAuraRotate 1.4s linear infinite;
  }
  .hero .cta.dm-cta.is-loading .dm-cta-fill {
    opacity: 1;
  }
  .hero .cta.dm-cta.is-loading .dm-cta-sheen {
    opacity: 1;
    animation: dmSheenSweep 1.25s ease-in-out infinite;
  }

  /* Joined / confirmed state */
  .hero .cta.dm-cta.is-joined {
    background: linear-gradient(135deg, #065f46 0%, #059669 100%);
    box-shadow: 0 12px 28px rgba(5,150,105,.28);
  }
  .hero .cta.dm-cta.is-joined::after {
    background: linear-gradient(135deg, #065f46 0%, #059669 100%);
  }
  .hero .cta.dm-cta.is-joined:hover {
    transform: translateY(-2px);
    box-shadow: 0 16px 34px rgba(5,150,105,.36);
  }
  .hero .cta.dm-cta.just-joined {
    animation: dmPopSuccess .55s cubic-bezier(.22,1,.36,1);
  }

  /* Particle burst on completion */
  .dm-spark {
    position: fixed;
    width: 7px; height: 7px;
    border-radius: 999px;
    pointer-events: none;
    z-index: 10002;
    animation: dmSparkFly .78s cubic-bezier(.16,1,.3,1) forwards;
  }

  @property --dm-angle {
    syntax: "<angle>";
    initial-value: 0deg;
    inherits: false;
  }
  @keyframes dmAuraRotate {
    to { --dm-angle: 360deg; }
  }
  @keyframes dmSpin {
    to { transform: rotate(360deg); }
  }
  @keyframes dmSheenSweep {
    0% { left: -65%; }
    100% { left: 130%; }
  }
  @keyframes dmTickDraw {
    from { stroke-dashoffset: 24; }
    to { stroke-dashoffset: 0; }
  }
  @keyframes dmPopSuccess {
    0% { transform: scale(.96); }
    45% { transform: scale(1.04); }
    100% { transform: scale(1); }
  }
  @keyframes dmSparkFly {
    0% { opacity: 1; transform: translate(0, 0) scale(1); }
    100% { opacity: 0; transform: translate(var(--tx), var(--ty)) scale(.2); }
  }

  /* ---- Official-style Google Sign-In Button ---- */
  .gsi-material-button {
    user-select: none;
    -webkit-user-select: none;
    appearance: none;
    background-color: #ffffff;
    border: 1px solid #747775;
    border-radius: 10px;
    color: #1f1f1f;
    cursor: pointer;
    font-family: Inter, Roboto, Arial, sans-serif;
    font-size: 15px;
    font-weight: 500;
    height: 48px;
    letter-spacing: .01em;
    padding: 0 18px;
    position: relative;
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    transition: background-color .18s ease, box-shadow .18s ease, border-color .18s ease, transform .15s ease;
  }
  .gsi-material-button:hover:not(:disabled) {
    background-color: #f8faff;
    border-color: #4285f4;
    box-shadow: 0 3px 12px rgba(66,133,244,.18);
  }
  .gsi-material-button:active:not(:disabled) { transform: scale(.99); }
  .gsi-material-button:disabled { opacity: .6; cursor: wait; }
  .gsi-material-button svg { width: 20px; height: 20px; flex: none; }

  /* ---- Modal Dialogs ---- */
  .dm-modal-backdrop {
    position: fixed; inset: 0; z-index: 10000;
    background: rgba(11, 11, 13, 0.52);
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    display: grid; place-items: center; padding: 20px;
    font-family: Inter, system-ui, sans-serif;
    animation: dmFadeIn .18s ease-out;
  }
  @keyframes dmFadeIn { from { opacity: 0; } to { opacity: 1; } }

  .dm-modal {
    width: 100%; max-width: 440px;
    background: #ffffff; color: #0b0b0d;
    border: 1px solid #e6e7ec; border-radius: 22px;
    box-shadow: 0 28px 80px rgba(11,11,13,.24);
    padding: 28px 26px 24px;
    position: relative;
    animation: dmSlideUp .22s cubic-bezier(.22,1,.36,1);
  }
  @keyframes dmSlideUp {
    from { opacity: 0; transform: translateY(14px) scale(.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  .dm-modal-close {
    position: absolute; top: 16px; right: 16px;
    width: 34px; height: 34px; border-radius: 10px; border: 1px solid #e6e7ec;
    background: #fff; color: #4a4d57; cursor: pointer;
    display: grid; place-items: center; font-size: 18px; line-height: 1;
    transition: background .15s ease, color .15s ease;
  }
  .dm-modal-close:hover { background: #f4f5f8; color: #0b0b0d; }
  .dm-modal-badge {
    display: inline-flex; align-items: center; gap: 7px;
    padding: 5px 11px; border-radius: 999px;
    background: #eff6ff; color: #0a6cff;
    font-size: 12px; font-weight: 600; letter-spacing: .02em;
    margin-bottom: 14px;
  }
  .dm-modal-badge.success { background: #ecfdf5; color: #047857; }
  .dm-modal-title {
    margin: 0; font-size: 22px; font-weight: 700; line-height: 1.25; letter-spacing: -.03em; color: #0b0b0d;
  }
  .dm-modal-desc {
    margin: 10px 0 0; font-size: 14.5px; line-height: 1.55; color: #525560;
  }
  .dm-modal-card {
    margin-top: 18px; padding: 14px 16px; border-radius: 14px;
    background: #f6f8fd; border: 1px solid #e4e9f5;
    display: flex; align-items: center; gap: 12px;
  }
  .dm-modal-card-av {
    width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex: none;
    background: #0b0b0d; color: #fff; display: grid; place-items: center; font-weight: 600; font-size: 15px;
  }
  .dm-modal-card-meta { min-width: 0; }
  .dm-modal-card-title { font-size: 14px; font-weight: 600; color: #0b0b0d; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dm-modal-card-sub { font-size: 13px; color: #616470; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }

  .dm-modal-detail {
    margin-top: 14px; padding: 12px 14px; border-radius: 12px;
    background: #fafbfe; border: 1px solid #eceef5;
    font-size: 13px; line-height: 1.55; color: #4a4d57;
  }
  .dm-modal-detail strong { color: #0b0b0d; }

  .dm-modal-error {
    margin-top: 14px; padding: 11px 13px; border-radius: 10px;
    background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c;
    font-size: 13px; line-height: 1.45;
  }
  .dm-modal-actions {
    margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap;
  }
  .dm-btn-secondary {
    height: 44px; padding: 0 18px; border-radius: 11px;
    border: 1px solid #dcdfe6; background: #fff; color: #1f222a;
    font: 500 14.5px/1 Inter, sans-serif; cursor: pointer;
    transition: background .15s ease, border-color .15s ease;
  }
  .dm-btn-secondary:hover { background: #f5f6f9; border-color: #c5c9d4; }
  .dm-btn-primary {
    height: 44px; padding: 0 20px; border-radius: 11px; border: 0;
    background: #0b0b0d; color: #fff;
    font: 600 14.5px/1 Inter, sans-serif; cursor: pointer;
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    transition: background .18s ease, transform .15s ease, box-shadow .2s ease;
  }
  .dm-btn-primary:hover:not(:disabled) { background: #0a6cff; box-shadow: 0 8px 20px rgba(10,108,255,.28); }
  .dm-btn-primary:active:not(:disabled) { transform: scale(.98); }
  .dm-btn-primary:disabled { opacity: .65; cursor: wait; }

  /* ---- Toast Notification ---- */
  .dm-toast-wrap {
    position: fixed; right: 20px; bottom: 20px; z-index: 10001;
    display: flex; flex-direction: column; gap: 10px; max-width: min(400px, calc(100vw - 32px));
    font-family: Inter, system-ui, sans-serif; pointer-events: none;
  }
  .dm-toast {
    pointer-events: auto;
    display: flex; align-items: flex-start; gap: 12px;
    padding: 14px 16px; border-radius: 16px;
    background: #0b0b0d; color: #fff;
    border: 1px solid rgba(255,255,255,.12);
    box-shadow: 0 18px 44px rgba(11,11,13,.28);
    animation: dmToastIn .28s cubic-bezier(.22,1,.36,1);
  }
  .dm-toast.error { background: #991b1b; border-color: rgba(255,255,255,.2); }
  .dm-toast-icon {
    width: 34px; height: 34px; border-radius: 10px; flex: none;
    background: rgba(10,108,255,.22); color: #60a5fa;
    display: grid; place-items: center;
  }
  .dm-toast.success .dm-toast-icon { background: rgba(16,185,129,.22); color: #34d399; }
  .dm-toast.error .dm-toast-icon { background: rgba(255,255,255,.18); color: #fecaca; }
  .dm-toast-body { flex: 1; min-width: 0; }
  .dm-toast-title { font-size: 14px; font-weight: 600; line-height: 1.3; }
  .dm-toast-msg { font-size: 13px; line-height: 1.45; color: rgba(255,255,255,.82); margin-top: 3px; word-break: break-word; }
  .dm-toast-x {
    background: transparent; border: 0; color: rgba(255,255,255,.65); cursor: pointer;
    padding: 2px 4px; font-size: 16px; line-height: 1;
  }
  .dm-toast-x:hover { color: #fff; }
  @keyframes dmToastIn {
    from { opacity: 0; transform: translateY(12px) scale(.97); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  /* ---- Login page inline notice ---- */
  .dm-login-notice {
    margin-top: 12px; padding: 11px 13px; border-radius: 10px;
    font-size: 13px; line-height: 1.45;
    background: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af;
  }
  .dm-login-notice.error {
    background: #fef2f2; border-color: #fecaca; color: #b91c1c;
  }

  @media (prefers-reduced-motion: reduce) {
    .hero .cta.dm-cta.is-loading::before,
    .hero .cta.dm-cta.is-loading .dm-cta-sheen,
    .hero .cta.dm-cta .dm-cta-spinner,
    .hero .cta.dm-cta.just-joined,
    .dm-spark { animation: none !important; }
  }
  `;
  const style = document.createElement('style');
  style.id = 'dm-auth-styles';
  style.textContent = css;
  document.head.appendChild(style);
}

/* ================= TOAST ================= */

function showToast({ title, message, variant = 'success', duration = 6800 }) {
  let wrap = document.querySelector('.dm-toast-wrap');
  if (!wrap) {
    wrap = el('div', { className: 'dm-toast-wrap', 'aria-live': 'polite' });
    document.body.appendChild(wrap);
  }
  const iconNode = variant === 'success' ? buildMailIconSvg() : el('span', { textContent: '!' });
  const closeBtn = el('button', {
    className: 'dm-toast-x',
    type: 'button',
    'aria-label': 'Dismiss notification',
    textContent: '×',
  });
  const toast = el('div', { className: `dm-toast ${variant}`, role: 'status' }, [
    el('div', { className: 'dm-toast-icon' }, [iconNode]),
    el('div', { className: 'dm-toast-body' }, [
      el('div', { className: 'dm-toast-title', textContent: title }),
      message ? el('div', { className: 'dm-toast-msg', textContent: message }) : null,
    ]),
    closeBtn,
  ]);
  const remove = () => {
    if (toast.parentNode) toast.remove();
  };
  closeBtn.addEventListener('click', remove);
  wrap.appendChild(toast);
  if (duration > 0) setTimeout(remove, duration);
}

/* ================= MODALS ================= */

function closeModal() {
  if (activeModalEl) {
    activeModalEl.remove();
    activeModalEl = null;
  }
  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    try {
      lastFocusedEl.focus();
    } catch {
      // ignore focus error
    }
  }
  lastFocusedEl = null;
}

function openModal(contentNodes, { ariaLabel = 'Dialog' } = {}) {
  closeModal();
  lastFocusedEl = document.activeElement;
  const closeBtn = el('button', {
    className: 'dm-modal-close',
    type: 'button',
    'aria-label': 'Close dialog',
    textContent: '×',
    onClick: () => {
      pendingWaitlistAfterLogin = false;
      closeModal();
    },
  });
  const dialog = el(
    'div',
    {
      className: 'dm-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': ariaLabel,
    },
    [closeBtn, ...contentNodes]
  );
  const backdrop = el('div', { className: 'dm-modal-backdrop' }, [dialog]);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      pendingWaitlistAfterLogin = false;
      closeModal();
    }
  });
  const onKey = (e) => {
    if (e.key === 'Escape') {
      pendingWaitlistAfterLogin = false;
      closeModal();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  activeModalEl = backdrop;
  return { dialog, close: closeModal };
}

function openGoogleSignInModal({ forWaitlist = false, noticeMessage = '' } = {}) {
  pendingWaitlistAfterLogin = forWaitlist;
  const errorBox = el('div', { className: 'dm-modal-error', style: noticeMessage ? '' : 'display:none', textContent: noticeMessage });

  const googleBtn = el(
    'button',
    {
      className: 'gsi-material-button',
      type: 'button',
      style: 'margin-top: 20px;',
    },
    [buildGoogleLogoSvg(), el('span', { textContent: 'Continue with Google' })]
  );

  googleBtn.addEventListener('click', async () => {
    errorBox.style.display = 'none';
    googleBtn.disabled = true;
    const labelSpan = googleBtn.querySelector('span');
    if (labelSpan) labelSpan.textContent = 'Connecting to Google...';

    try {
      const user = await signInWithGoogle({ forceConsent: false });
      closeModal();
      if (forWaitlist && user) {
        await refreshWaitlistStatus(user);
        if (waitlistEntry) {
          renderWaitlistButton();
          showToast({
            title: `You're already on the Waitlist (#${waitlistEntry.position})`,
            message: `Signed in as ${user.email}. Click the button anytime to resend your welcome email.`,
            variant: 'success',
          });
        } else {
          openWaitlistConfirmModal({ user, resend: false });
        }
      }
    } catch (err) {
      googleBtn.disabled = false;
      if (labelSpan) labelSpan.textContent = 'Continue with Google';
      errorBox.textContent = formatAuthError(err);
      errorBox.style.display = 'block';
    }
  });

  openModal(
    [
      el('div', {
        className: 'dm-modal-badge',
        textContent: forWaitlist ? 'Step 1 of 2 • Sign in to Join' : 'DumboMan Account',
      }),
      el('h2', {
        className: 'dm-modal-title',
        textContent: forWaitlist ? 'Sign in to join the waitlist' : 'Sign in to DumboMan',
      }),
      el('p', {
        className: 'dm-modal-desc',
        textContent: forWaitlist
          ? 'Please log in with your Google account first. Right after signing in, you can confirm your waitlist spot and receive a welcome email from DumboMan Company.'
          : 'Continue with Google to save your waitlist spot and receive launch updates from DumboMan Company.',
      }),
      googleBtn,
      errorBox,
      el('div', {
        className: 'dm-modal-detail',
        textContent: 'Uses Google Sign-In with Gmail send permission solely to deliver your DumboMan Company welcome email when you confirm.',
      }),
    ],
    { ariaLabel: 'Sign in with Google' }
  );
}

function openWaitlistConfirmModal({ user, resend = false, errorText = '', forceConsent = false }) {
  const errorBox = el('div', {
    className: 'dm-modal-error',
    style: errorText ? '' : 'display:none',
    textContent: errorText,
  });

  const needsReconnect = !cachedAccessToken;
  const confirmBtn = el('button', {
    className: 'dm-btn-primary',
    type: 'button',
    textContent: resend
      ? needsReconnect
        ? 'Authorize & Resend Email'
        : 'Confirm & Resend Email'
      : needsReconnect
        ? 'Authorize & Join Waitlist'
        : 'Confirm & Join Waitlist',
  });

  const cancelBtn = el('button', {
    className: 'dm-btn-secondary',
    type: 'button',
    textContent: 'Cancel',
    onClick: () => closeModal(),
  });

  confirmBtn.addEventListener('click', async () => {
    errorBox.style.display = 'none';
    confirmBtn.disabled = true;
    try {
      // Ensure we hold a live in-memory Google OAuth access token (never stored in Web Storage)
      if (!cachedAccessToken) {
        confirmBtn.textContent = 'Authorizing Gmail...';
        await signInWithGoogle({ forceConsent });
      }
      if (!cachedAccessToken) {
        throw new Error('Could not obtain Google authorization token. Please try again.');
      }
      closeModal();
      await runWaitlistJoinWithAnimation({ resend });
    } catch (err) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = resend ? 'Confirm & Resend Email' : 'Confirm & Join Waitlist';
      errorBox.textContent = formatAuthError(err);
      errorBox.style.display = 'block';
    }
  });

  const card = el('div', { className: 'dm-modal-card' }, [
    buildAvatarNode(user, 'dm-modal-card-av'),
    el('div', { className: 'dm-modal-card-meta' }, [
      el('div', { className: 'dm-modal-card-title', textContent: getUserDisplayName(user) }),
      el('div', { className: 'dm-modal-card-sub', textContent: user.email || '' }),
    ]),
  ]);

  const detail = el('div', { className: 'dm-modal-detail' }, [
    'Confirming will ',
    el('strong', { textContent: resend ? 'resend your welcome email' : 'add you to the DumboMan Waitlist and send a welcome email' }),
    ' from ',
    el('strong', { textContent: 'DumboMan Company' }),
    ' directly to ',
    el('strong', { textContent: user.email || 'your Gmail inbox' }),
    '.',
  ]);

  openModal(
    [
      el('div', {
        className: 'dm-modal-badge',
        textContent: resend ? 'Resend Welcome Mail' : 'Confirm Waitlist & Welcome Email',
      }),
      el('h2', {
        className: 'dm-modal-title',
        textContent: resend ? 'Resend welcome email?' : 'Ready to join the waitlist?',
      }),
      el('p', {
        className: 'dm-modal-desc',
        textContent: needsReconnect
          ? 'For your security, Google access tokens are kept only in memory. Click below to confirm and authorize sending your welcome email.'
          : 'Please confirm below so DumboMan Company can reserve your spot and send your welcome email.',
      }),
      card,
      detail,
      errorBox,
      el('div', { className: 'dm-modal-actions' }, [cancelBtn, confirmBtn]),
    ],
    { ariaLabel: 'Confirm joining the waitlist' }
  );
}

function openAlreadyJoinedModal(user, entry) {
  const resendBtn = el('button', {
    className: 'dm-btn-primary',
    type: 'button',
    textContent: 'Resend Welcome Email',
    onClick: () => {
      openWaitlistConfirmModal({ user, resend: true });
    },
  });
  const doneBtn = el('button', {
    className: 'dm-btn-secondary',
    type: 'button',
    textContent: 'Done',
    onClick: () => closeModal(),
  });

  openModal(
    [
      el('div', {
        className: 'dm-modal-badge success',
        textContent: `Waitlist Confirmed • Member #${entry.position}`,
      }),
      el('h2', {
        className: 'dm-modal-title',
        textContent: "You're on the DumboMan Waitlist!",
      }),
      el('p', {
        className: 'dm-modal-desc',
        textContent: `Your spot is reserved for ${entry.email}. We already sent your welcome email from DumboMan Company.`,
      }),
      el('div', { className: 'dm-modal-card' }, [
        buildAvatarNode(user, 'dm-modal-card-av'),
        el('div', { className: 'dm-modal-card-meta' }, [
          el('div', { className: 'dm-modal-card-title', textContent: getUserDisplayName(user) }),
          el('div', { className: 'dm-modal-card-sub', textContent: entry.email }),
        ]),
      ]),
      el('div', { className: 'dm-modal-actions' }, [doneBtn, resendBtn]),
    ],
    { ariaLabel: 'Waitlist status' }
  );
}

/* ================= FIREBASE INIT & AUTH ================= */

function formatAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/popup-closed-by-user') {
    return 'Sign-in was cancelled. Click "Continue with Google" whenever you are ready.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Another sign-in window is already open. Please finish or close it first.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This preview domain is not authorized in Firebase Auth settings yet.';
  }
  return err?.message || 'Google sign-in failed. Please try again.';
}

async function initFirebase() {
  try {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('Firebase configuration could not be loaded.');
    const config = await res.json();

    const app = initializeApp({
      apiKey: config.apiKey,
      authDomain: config.authDomain,
      projectId: config.projectId,
      appId: config.appId,
      storageBucket: config.storageBucket,
      messagingSenderId: config.messagingSenderId,
    });

    firebaseAuth = getAuth(app);
    googleProvider = new GoogleAuthProvider();
    googleProvider.addScope(GMAIL_SEND_SCOPE);
    googleProvider.setCustomParameters({ prompt: 'select_account' });

    onAuthStateChanged(firebaseAuth, async (user) => {
      const prevUid = currentUser?.uid || null;
      const nextUid = user?.uid || null;
      if (!user || (prevUid && prevUid !== nextUid)) {
        cachedAccessToken = null;
        waitlistEntry = null;
      }
      currentUser = user;

      if (user) {
        await refreshWaitlistStatus(user);
      }

      if (authReadyResolve) {
        authReadyResolve(user);
        authReadyResolve = null;
      }

      renderAuthUI();
      renderWaitlistButton();

      // If user landed on login.html while already signed in, redirect home
      if (isLoginPage && user) {
        const params = new URLSearchParams(location.search);
        const target = params.get('join') === '1' ? 'index.html?join=1' : 'index.html';
        location.replace(target);
      }
    });
  } catch (err) {
    console.error('[auth] Initialization failed:', err);
    if (authReadyResolve) {
      authReadyResolve(null);
      authReadyResolve = null;
    }
  }
}

async function signInWithGoogle({ forceConsent = false } = {}) {
  if (!firebaseAuth || !googleProvider) {
    await authReadyPromise;
  }
  if (!firebaseAuth || !googleProvider) {
    throw new Error('Authentication service is not ready yet. Please refresh and try again.');
  }
  if (forceConsent) {
    googleProvider.setCustomParameters({ prompt: 'consent select_account' });
  } else {
    googleProvider.setCustomParameters({ prompt: 'select_account' });
  }

  const result = await signInWithPopup(firebaseAuth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedAccessToken = credential.accessToken;
  }
  currentUser = result.user;
  renderAuthUI();
  return result.user;
}

async function signOutUser() {
  cachedAccessToken = null;
  waitlistEntry = null;
  pendingWaitlistAfterLogin = false;
  if (firebaseAuth) {
    await firebaseSignOut(firebaseAuth);
  }
  currentUser = null;
  renderAuthUI();
  renderWaitlistButton();
  showToast({
    title: 'Signed out',
    message: 'You have been logged out of DumboMan.',
    variant: 'info',
    duration: 3800,
  });
}

async function refreshWaitlistStatus(user) {
  if (!user) {
    waitlistEntry = null;
    return null;
  }
  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/waitlist/status', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    waitlistEntry = data.joined && data.entry ? data.entry : null;
    return waitlistEntry;
  } catch {
    return null;
  }
}

/* ================= NAVBAR & LOGIN PAGE UI ================= */

function renderAuthUI() {
  if (isLoginPage) return;

  const navRight = document.querySelector('.nav-right');
  const smBottom = document.querySelector('.sm-bottom');

  // Restore original LOGIN links when signed out
  if (!currentUser) {
    const oldDesk = document.querySelector('.dm-user');
    if (oldDesk && navRight) {
      const loginLink = el('a', {
        className: 'login-btn shiny',
        href: 'login.html',
        textContent: 'LOGIN',
      });
      oldDesk.replaceWith(loginLink);
      wireLoginTrigger(loginLink);
    }
    const oldMob = document.querySelector('.dm-m-user');
    if (oldMob && smBottom) {
      const mobLogin = el('a', {
        className: 'login-btn sm-login shiny',
        href: 'login.html',
        textContent: 'LOGIN',
      });
      oldMob.replaceWith(mobLogin);
      wireLoginTrigger(mobLogin);
    }
    document.querySelectorAll('.login-btn').forEach(wireLoginTrigger);
    return;
  }

  // Signed-in desktop avatar + dropdown
  if (navRight) {
    const existing = navRight.querySelector('.dm-user');
    const loginBtn = navRight.querySelector('.login-btn');

    const avBtn = el(
      'button',
      {
        className: 'dm-av',
        type: 'button',
        'aria-label': 'Account menu',
        'aria-expanded': 'false',
      },
      [buildAvatarNode(currentUser, 'dm-av-init')]
    );

    const statusNode = waitlistEntry
      ? el('div', { className: 'dm-status-chip' }, [
          el('span', { textContent: 'Waitlist Confirmed' }),
          el('span', { textContent: `#${waitlistEntry.position}` }),
        ])
      : el(
          'button',
          {
            className: 'dm-status-chip pending',
            type: 'button',
            onClick: () => {
              menu.classList.remove('open');
              avBtn.setAttribute('aria-expanded', 'false');
              handleJoinWaitlistClick();
            },
          },
          [el('span', { textContent: 'Join the Waitlist' }), el('span', { textContent: '→' })]
        );

    const outBtn = el('button', {
      className: 'dm-out',
      type: 'button',
      textContent: 'Logout',
      onClick: () => signOutUser(),
    });

    const menu = el('div', { className: 'dm-menu', role: 'menu' }, [
      el('div', { className: 'dm-menu-head' }, [
        buildAvatarNode(currentUser, 'dm-menu-av'),
        el('div', { className: 'dm-menu-meta' }, [
          el('div', { className: 'dm-name', textContent: getUserDisplayName(currentUser) }),
          el('div', { className: 'dm-mail', textContent: currentUser.email || '' }),
        ]),
      ]),
      statusNode,
      outBtn,
    ]);

    avBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle('open');
      avBtn.setAttribute('aria-expanded', String(open));
    });

    const wrapper = el('div', { className: 'dm-user' }, [avBtn, menu]);
    if (existing) existing.replaceWith(wrapper);
    else if (loginBtn) loginBtn.replaceWith(wrapper);
    else navRight.appendChild(wrapper);
  }

  // Signed-in mobile sidebar row
  if (smBottom) {
    const existingMob = smBottom.querySelector('.dm-m-user');
    const mobLogin = smBottom.querySelector('.sm-login');
    const mobWrap = el('div', { className: 'dm-m-user' }, [
      el('button', {
        className: 'dm-m-out shiny',
        type: 'button',
        textContent: 'Logout',
        onClick: () => signOutUser(),
      }),
      el('div', { className: 'dm-m-info' }, [
        buildAvatarNode(currentUser, 'dm-m-av'),
        el('span', { className: 'dm-m-mail', textContent: currentUser.email || getUserDisplayName(currentUser) }),
      ]),
    ]);
    if (existingMob) existingMob.replaceWith(mobWrap);
    else if (mobLogin) mobLogin.replaceWith(mobWrap);
    else smBottom.appendChild(mobWrap);
  }
}

function wireLoginTrigger(btn) {
  if (!btn || btn.dataset.dmWired === '1') return;
  btn.dataset.dmWired = '1';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    openGoogleSignInModal({ forWaitlist: false });
  });
}

/* ================= COOL WAITLIST BUTTON & ANIMATION ================= */

function ensureWaitlistButtonStructure(btn) {
  if (!btn || btn.dataset.dmEnhanced === '1') return;
  btn.dataset.dmEnhanced = '1';
  btn.classList.add('dm-cta');
  btn.textContent = '';

  const fill = el('span', { className: 'dm-cta-fill', 'aria-hidden': 'true' });
  const sheen = el('span', { className: 'dm-cta-sheen', 'aria-hidden': 'true' });
  const iconSlot = el('span', { className: 'dm-cta-icon-slot', style: 'display:inline-flex;align-items:center;' });
  const label = el('span', { className: 'dm-cta-label', textContent: 'Join the Waitlist' });
  const badge = el('span', { className: 'dm-cta-badge', style: 'display:none;' });
  const inner = el('span', { className: 'dm-cta-inner' }, [label, badge, iconSlot]);

  btn.appendChild(fill);
  btn.appendChild(sheen);
  btn.appendChild(inner);

  btn.addEventListener('click', handleJoinWaitlistClick);
}

function renderWaitlistButton({ justJoined = false } = {}) {
  if (isLoginPage || isJoinAnimating) return;
  const btn = document.getElementById('join');
  if (!btn) return;
  ensureWaitlistButtonStructure(btn);

  const label = btn.querySelector('.dm-cta-label');
  const badge = btn.querySelector('.dm-cta-badge');
  const iconSlot = btn.querySelector('.dm-cta-icon-slot');
  const fill = btn.querySelector('.dm-cta-fill');

  btn.classList.remove('is-loading', 'just-joined');
  btn.disabled = false;
  if (fill) fill.style.transform = 'scaleX(0)';

  if (currentUser && waitlistEntry) {
    btn.classList.add('is-joined');
    if (justJoined) btn.classList.add('just-joined');
    if (label) label.textContent = "You're on the Waitlist";
    if (badge) {
      badge.textContent = `#${waitlistEntry.position}`;
      badge.style.display = 'inline-flex';
    }
    if (iconSlot) {
      iconSlot.textContent = '';
      iconSlot.appendChild(buildCheckSvg());
    }
  } else {
    btn.classList.remove('is-joined');
    if (label) label.textContent = 'Join the Waitlist';
    if (badge) badge.style.display = 'none';
    if (iconSlot) {
      iconSlot.textContent = '';
      iconSlot.appendChild(buildArrowSvg());
    }
  }
}

function swapButtonLabel(btn, nextText) {
  const label = btn.querySelector('.dm-cta-label');
  if (!label || label.textContent === nextText) return;
  label.classList.add('swapping');
  setTimeout(() => {
    label.textContent = nextText;
    label.classList.remove('swapping');
  }, 140);
}

function spawnSparkBurst(btn) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = btn.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const colors = ['#0a6cff', '#38bdf8', '#10b981', '#818cf8', '#facc15', '#34d399'];

  for (let i = 0; i < 16; i += 1) {
    const angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.25;
    const dist = 54 + Math.random() * 58;
    const tx = Math.cos(angle) * dist;
    const ty = Math.sin(angle) * dist;
    const spark = el('span', { className: 'dm-spark' });
    spark.style.left = `${cx - 3.5}px`;
    spark.style.top = `${cy - 3.5}px`;
    spark.style.background = colors[i % colors.length];
    spark.style.setProperty('--tx', `${tx.toFixed(1)}px`);
    spark.style.setProperty('--ty', `${ty.toFixed(1)}px`);
    document.body.appendChild(spark);
    setTimeout(() => spark.remove(), 850);
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function handleJoinWaitlistClick() {
  if (isJoinAnimating) return;
  await authReadyPromise;

  // If signed out -> require login first, then proceed to waitlist confirmation
  if (!currentUser) {
    openGoogleSignInModal({ forWaitlist: true });
    return;
  }

  // If already joined -> show status modal with option to resend welcome mail
  if (waitlistEntry) {
    openAlreadyJoinedModal(currentUser, waitlistEntry);
    return;
  }

  // Signed in & not yet joined -> mandatory explicit confirmation before sending Gmail
  openWaitlistConfirmModal({ user: currentUser, resend: false });
}

async function runWaitlistJoinWithAnimation({ resend = false } = {}) {
  const btn = document.getElementById('join');
  if (!btn || isJoinAnimating) return;
  ensureWaitlistButtonStructure(btn);

  isJoinAnimating = true;
  btn.disabled = true;
  btn.classList.remove('is-joined', 'just-joined');
  btn.classList.add('is-loading');

  const fill = btn.querySelector('.dm-cta-fill');
  const badge = btn.querySelector('.dm-cta-badge');
  const iconSlot = btn.querySelector('.dm-cta-icon-slot');

  if (badge) badge.style.display = 'none';
  if (iconSlot) {
    iconSlot.textContent = '';
    iconSlot.appendChild(buildSpinnerSvg());
  }

  const startedAt = Date.now();
  swapButtonLabel(btn, resend ? 'Preparing welcome mail...' : 'Securing your spot...');
  if (fill) {
    fill.style.transform = 'scaleX(0.32)';
  }

  const stageTimer1 = setTimeout(() => {
    if (!isJoinAnimating) return;
    swapButtonLabel(btn, 'Sending welcome mail...');
    if (fill) fill.style.transform = 'scaleX(0.74)';
  }, 680);

  const stageTimer2 = setTimeout(() => {
    if (!isJoinAnimating) return;
    swapButtonLabel(btn, 'Delivering to Gmail...');
    if (fill) fill.style.transform = 'scaleX(0.9)';
  }, 1550);

  try {
    const response = await fetch('/api/waitlist/join', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cachedAccessToken}`,
      },
      body: JSON.stringify({ resend }),
    });

    const payload = await response.json().catch(() => ({}));

    // Ensure the cool button animation plays cleanly for at least 1.65s
    const elapsed = Date.now() - startedAt;
    if (elapsed < 1650) {
      await delay(1650 - elapsed);
    }

    clearTimeout(stageTimer1);
    clearTimeout(stageTimer2);

    if (!response.ok) {
      isJoinAnimating = false;
      renderWaitlistButton();

      if (payload.code === 'GMAIL_PERMISSION_REQUIRED' || payload.code === 'TOKEN_EXPIRED' || response.status === 401 || response.status === 403) {
        cachedAccessToken = null;
        openWaitlistConfirmModal({
          user: currentUser,
          resend,
          forceConsent: true,
          errorText: payload.error || 'Please re-authorize Google with Gmail send permission to receive your welcome email.',
        });
        return;
      }

      showToast({
        title: 'Could not complete waitlist request',
        message: payload.error || 'Please try again in a moment.',
        variant: 'error',
      });
      return;
    }

    // Complete progress bar smoothly to 100%
    if (fill) fill.style.transform = 'scaleX(1)';
    swapButtonLabel(btn, 'Welcome mail sent!');
    await delay(340);

    waitlistEntry = payload.entry || waitlistEntry;
    isJoinAnimating = false;
    renderWaitlistButton({ justJoined: true });
    renderAuthUI();
    spawnSparkBurst(btn);

    showToast({
      title: resend ? 'Welcome email resent!' : 'Welcome to DumboMan!',
      message: payload.emailSent
        ? `DumboMan Company just sent a welcome email to ${waitlistEntry?.email || currentUser?.email}.`
        : `You are already confirmed on the waitlist (#${waitlistEntry?.position || 1}).`,
      variant: 'success',
    });
  } catch (err) {
    clearTimeout(stageTimer1);
    clearTimeout(stageTimer2);
    isJoinAnimating = false;
    renderWaitlistButton();
    showToast({
      title: 'Network error',
      message: err?.message || 'Unable to reach the DumboMan server. Please try again.',
      variant: 'error',
    });
  }
}

/* ================= LOGIN PAGE WIRING ================= */

function wireLoginPage() {
  const gBtn = document.getElementById('googleBtn');
  const form = document.getElementById('authForm');

  let noticeEl = document.getElementById('dmLoginNotice');
  if (!noticeEl && form) {
    noticeEl = el('div', { id: 'dmLoginNotice', className: 'dm-login-notice', style: 'display:none;' });
    form.appendChild(noticeEl);
  }

  const showLoginNotice = (text, isError = false) => {
    if (!noticeEl) return;
    noticeEl.textContent = text;
    noticeEl.className = isError ? 'dm-login-notice error' : 'dm-login-notice';
    noticeEl.style.display = 'block';
  };

  if (gBtn) {
    gBtn.addEventListener('click', async () => {
      if (noticeEl) noticeEl.style.display = 'none';
      gBtn.disabled = true;
      const originalNodes = Array.from(gBtn.childNodes);
      gBtn.textContent = 'Connecting to Google...';
      try {
        await signInWithGoogle({ forceConsent: false });
        const params = new URLSearchParams(location.search);
        const target = params.get('join') === '1' ? 'index.html?join=1' : 'index.html';
        location.replace(target);
      } catch (err) {
        gBtn.disabled = false;
        gBtn.textContent = '';
        for (const n of originalNodes) gBtn.appendChild(n);
        showLoginNotice(formatAuthError(err), true);
      }
    });
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      showLoginNotice('DumboMan uses Google Sign-In so we can verify your account and send your waitlist welcome email. Click "Continue with Google" below.');
    });
  }
}

/* ================= BOOTSTRAP ================= */

function onDomReady() {
  injectStyles();

  // Close desktop dropdown when clicking outside
  document.addEventListener('click', (e) => {
    const u = document.querySelector('.dm-user');
    if (u && !u.contains(e.target)) {
      const m = u.querySelector('.dm-menu');
      const a = u.querySelector('.dm-av');
      if (m) m.classList.remove('open');
      if (a) a.setAttribute('aria-expanded', 'false');
    }
  });

  if (isLoginPage) {
    wireLoginPage();
  } else {
    document.querySelectorAll('.login-btn').forEach(wireLoginTrigger);
    const joinBtn = document.getElementById('join');
    if (joinBtn) {
      ensureWaitlistButtonStructure(joinBtn);
      renderWaitlistButton();
    }

    // If redirected back from login.html with ?join=1, automatically prompt waitlist confirmation
    const params = new URLSearchParams(location.search);
    if (params.get('join') === '1') {
      history.replaceState({}, '', location.pathname + location.hash);
      authReadyPromise.then((user) => {
        if (user && !waitlistEntry) {
          openWaitlistConfirmModal({ user, resend: false });
        }
      });
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', onDomReady);
} else {
  onDomReady();
}

initFirebase();
