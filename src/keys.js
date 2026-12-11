// htmlDOS - SPDX-License-Identifier: MIT - Copyright (c) 2026 yusato8884
'use strict';
// ===== Browser keyboard -> PC scancode / BIOS key word =====
const SCAN = {
  Escape: 0x01, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08, Digit8: 0x09, Digit9: 0x0A, Digit0: 0x0B,
  Minus: 0x0C, Equal: 0x0D, Backspace: 0x0E, Tab: 0x0F, KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17,
  KeyO: 0x18, KeyP: 0x19, BracketLeft: 0x1A, BracketRight: 0x1B, Enter: 0x1C, ControlLeft: 0x1D, ControlRight: 0x1D, KeyA: 0x1E, KeyS: 0x1F, KeyD: 0x20,
  KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2A, Backslash: 0x2B,
  KeyZ: 0x2C, KeyX: 0x2D, KeyC: 0x2E, KeyV: 0x2F, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32, Comma: 0x33, Period: 0x34, Slash: 0x35, ShiftRight: 0x36,
  NumpadMultiply: 0x37, AltLeft: 0x38, AltRight: 0x38, Space: 0x39, CapsLock: 0x3A, F1: 0x3B, F2: 0x3C, F3: 0x3D, F4: 0x3E, F5: 0x3F, F6: 0x40, F7: 0x41,
  F8: 0x42, F9: 0x43, F10: 0x44, NumLock: 0x45, ScrollLock: 0x46, Numpad7: 0x47, Numpad8: 0x48, Numpad9: 0x49, NumpadSubtract: 0x4A, Numpad4: 0x4B,
  Numpad5: 0x4C, Numpad6: 0x4D, NumpadAdd: 0x4E, Numpad1: 0x4F, Numpad2: 0x50, Numpad3: 0x51, Numpad0: 0x52, NumpadDecimal: 0x53, IntlBackslash: 0x56,
  F11: 0x57, F12: 0x58, NumpadEnter: 0x1C, NumpadDivide: 0x35,
  Home: 0x47, ArrowUp: 0x48, PageUp: 0x49, ArrowLeft: 0x4B, ArrowRight: 0x4D, End: 0x4F, ArrowDown: 0x50, PageDown: 0x51, Insert: 0x52, Delete: 0x53,
  IntlRo: 0x73, IntlYen: 0x7D, Pause: 0x45
};
// US layout: char -> [scan, shifted]
const CHARSCAN = {};
(function () {
  const rows = [
    ['1234567890-=', '!@#$%^&*()_+', 0x02],
    ['qwertyuiop[]', 'QWERTYUIOP{}', 0x10],
    ["asdfghjkl;'`", 'ASDFGHJKL:"~', 0x1E],
    ['\\zxcvbnm,./', '|ZXCVBNM<>?', 0x2B]
  ];
  for (const [lo, hi, base] of rows) {
    for (let i = 0; i < lo.length; i++) {
      let sc = base + i;
      if (base === 0x2B) sc = i === 0 ? 0x2B : 0x2C + i - 1;
      CHARSCAN[lo[i]] = sc; CHARSCAN[hi[i]] = sc;
    }
  }
  CHARSCAN[' '] = 0x39;
})();
const MODS = { ShiftLeft: 1, ShiftRight: 1, ControlLeft: 1, ControlRight: 1, AltLeft: 1, AltRight: 1, CapsLock: 1, NumLock: 1, ScrollLock: 1 };

// returns {scan, code} where code is BIOS word (0 = none, -1 = ctrl-break)
function translateKey(e) {
  const code = e.code;
  let scan = SCAN[code];
  const key = e.key;
  if (scan === undefined && key && key.length === 1) scan = CHARSCAN[key] || CHARSCAN[key.toLowerCase()] || 0;
  if (scan === undefined) return null;
  if (MODS[code]) return { scan, code: 0 };
  const ctrl = e.ctrlKey, alt = e.altKey, shift = e.shiftKey;
  const fk = (n) => { // n = 0..9 for F1..F10
    if (alt) return (0x68 + n) << 8;
    if (ctrl) return (0x5E + n) << 8;
    if (shift) return (0x54 + n) << 8;
    return (0x3B + n) << 8;
  };
  if (/^F([1-9]|10)$/.test(code)) return { scan, code: fk(parseInt(code.slice(1)) - 1) };
  if (code === 'F11') return { scan, code: (shift ? 0x87 : ctrl ? 0x89 : alt ? 0x8B : 0x85) << 8 };
  if (code === 'F12') return { scan, code: (shift ? 0x88 : ctrl ? 0x8A : alt ? 0x8C : 0x86) << 8 };
  if ((code === 'Pause' || code === 'Cancel') && ctrl) return { scan: 0x46, code: -1 };
  const nav = { Home: [0x47, 0x77], ArrowUp: [0x48, 0x8D], PageUp: [0x49, 0x84], ArrowLeft: [0x4B, 0x73], ArrowRight: [0x4D, 0x74],
    End: [0x4F, 0x75], ArrowDown: [0x50, 0x91], PageDown: [0x51, 0x76], Insert: [0x52, 0x92], Delete: [0x53, 0x93] };
  if (nav[code]) return { scan, code: (ctrl ? nav[code][1] : nav[code][0]) << 8 };
  switch (code) {
    case 'Enter': case 'NumpadEnter': return { scan, code: ctrl ? 0x1C0A : 0x1C0D };
    case 'Backspace': return { scan, code: ctrl ? 0x0E7F : 0x0E08 };
    case 'Tab': return { scan, code: shift ? 0x0F00 : 0x0F09 };
    case 'Escape': return { scan, code: 0x011B };
  }
  if (alt && !ctrl) {
    if (code.startsWith('Key')) return { scan, code: scan << 8 };
    if (code.startsWith('Digit')) { const d = parseInt(code.slice(5)); return { scan, code: (d === 0 ? 0x81 : 0x77 + d) << 8 }; }
    return { scan, code: scan << 8 };
  }
  if (ctrl && !alt) {
    if (code.startsWith('Key')) { const ch = code.charCodeAt(3) - 64; return { scan, code: (scan << 8) | ch }; }
    const cmap = { BracketLeft: 0x1B, Backslash: 0x1C, BracketRight: 0x1D, Digit6: 0x1E, Minus: 0x1F, Digit2: 0x00 };
    if (cmap[code] !== undefined) return { scan, code: (scan << 8) | cmap[code] };
    return { scan, code: 0 };
  }
  if (key && key.length === 1) {
    let a = key.charCodeAt(0);
    a = unicodeToCP437(a);
    if (a < 0) return { scan, code: 0 };
    return { scan, code: (scan << 8) | a };
  }
  return { scan, code: 0 };
}
const CP437_HI = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
function unicodeToCP437(u) {
  if (u < 128) return u;
  if (u === 0xA5) return 0x5C; // yen key on JIS keyboards types a backslash, as on Japanese PCs
  const i = CP437_HI.indexOf(String.fromCharCode(u));
  return i >= 0 ? 128 + i : -1;
}
// for pasting text
function charToKey(ch) {
  if (ch === '\n') return { scan: 0x1C, code: 0x1C0D };
  if (ch === '\t') return { scan: 0x0F, code: 0x0F09 };
  const a = unicodeToCP437(ch.charCodeAt(0));
  if (a < 0) return null;
  const scan = CHARSCAN[ch] || 0;
  return { scan, code: (scan << 8) | a };
}
if (typeof module !== 'undefined') module.exports = { translateKey, charToKey, unicodeToCP437 };
