// htmlDOS - SPDX-License-Identifier: MIT - Copyright (c) 2026 yusato8884
'use strict';
// ===== IBM PC/AT-compatible machine with HLE BIOS =====
if (typeof module !== 'undefined' && typeof CPU === 'undefined') { var { CPU } = require('./cpu.js'); }

const B64 = (s) => {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};

const ROM = 0xF0000;
const STUB_BASE = 0x1000;      // F000:1000 + n*8 : generic HLE stubs
const IRET_OFF = 0x0F00;
const EOI_OFF = 0x0F10;
const EOI2_OFF = 0x0F20;
const BOOT_OFF = 0x0E00;
const INT08_OFF = 0x0E40;
const INT09_OFF = 0x0E60;
const DPT_OFF = 0xEFC7;
const FONT8_OFF = 0xC000;
const FONT16_OFF = 0xD000;
const VPT_OFF = 0xF0A4;

// default VGA palette (approximation of the standard 256-color table)
function defaultPalette() {
  const p = new Uint32Array(256);
  const ega = [0x000000, 0x0000AA, 0x00AA00, 0x00AAAA, 0xAA0000, 0xAA00AA, 0xAA5500, 0xAAAAAA,
    0x555555, 0x5555FF, 0x55FF55, 0x55FFFF, 0xFF5555, 0xFF55FF, 0xFFFF55, 0xFFFFFF];
  for (let i = 0; i < 16; i++) p[i] = ega[i];
  const grays = [0, 5, 8, 11, 14, 17, 20, 24, 28, 32, 36, 40, 45, 50, 56, 63];
  for (let i = 0; i < 16; i++) { const g = Math.round(grays[i] * 255 / 63); p[16 + i] = (g << 16) | (g << 8) | g; }
  // 9 groups of 24 hues (3 intensities x 3 saturations)
  const lv = [[63, 31, 0], [63, 45, 31], [63, 54, 45], [28, 14, 0], [28, 20, 14], [28, 24, 20], [16, 8, 0], [16, 11, 8], [16, 13, 11]];
  let idx = 32;
  for (const [hi, mid, lo] of lv) {
    const seq = [];
    // 24 hue steps around the color wheel
    const ramp = [lo, mid === lo ? lo : Math.round((lo + hi) / 4 + lo / 2), mid, Math.round((mid + hi) / 2), hi];
    const up = [ramp[0], ramp[1], ramp[2], ramp[3]], down = [ramp[4], ramp[3], ramp[2], ramp[1]];
    for (const g of up) seq.push([lo, g, hi].map((x, i) => i === 0 ? lo : x)); // B -> ?
    seq.length = 0;
    const steps = [lo, Math.round(lo + (hi - lo) / 4), Math.round(lo + (hi - lo) / 2), Math.round(lo + 3 * (hi - lo) / 4)];
    for (const s of steps) seq.push([s, lo, hi]);           // blue -> magenta
    for (const s of steps) seq.push([hi, lo, hi - s + lo]); // magenta -> red
    for (const s of steps) seq.push([hi, s, lo]);           // red -> yellow
    for (const s of steps) seq.push([hi - s + lo, hi, lo]); // yellow -> green
    for (const s of steps) seq.push([lo, hi, s]);           // green -> cyan
    for (const s of steps) seq.push([lo, hi - s + lo, hi]); // cyan -> blue
    for (const [r, g, b] of seq) {
      if (idx > 247) break;
      const c = (x) => Math.round(x * 255 / 63);
      p[idx++] = (c(r) << 16) | (c(g) << 8) | c(b);
    }
  }
  while (idx < 256) p[idx++] = 0;
  return p;
}

class Disk {
  constructor(data, isHdd) {
    this.data = data; this.isHdd = isHdd; this.changed = true;
    const n = data.length;
    if (isHdd) {
      this.heads = 16; this.spt = 63; this.cyls = Math.floor(n / (16 * 63 * 512));
      this.type = 0;
    } else {
      const g = { 163840: [40, 1, 8, 1], 184320: [40, 1, 9, 1], 327680: [40, 2, 8, 1], 368640: [40, 2, 9, 1],
        737280: [80, 2, 9, 3], 1228800: [80, 2, 15, 2], 1474560: [80, 2, 18, 4], 2949120: [80, 2, 36, 5] }[n];
      if (!g) throw new Error('Unsupported floppy image size: ' + n);
      [this.cyls, this.heads, this.spt, this.type] = g;
    }
  }
  get sectors() { return this.data.length >> 9; }
}

class PC {
  constructor(opts = {}) {
    this.mem = new Uint8Array(0x100000);
    this.cpu = new CPU(this);
    this.font16 = B64(opts.font16);
    this.font8 = B64(opts.font8);
    this.disks = [null, null, null, null]; // A, B, C(80h), D(81h)
    this.bootDrive = 0;
    this.speed = opts.speed || 20000000; // instructions per second
    this.cycles = 0;
    this.onBeep = null;
    this.log = opts.log || null;
    this.palette = defaultPalette();
    this.resetHardware();
  }

  setDisk(i, data) {
    this.disks[i] = data ? new Disk(data, i >= 2) : null;
    if (this.disks[i]) this.disks[i].changed = true;
  }

  resetHardware() {
    this.pic = { irr: 0, isr: 0, imr: 0xB8, base: 8, initStep: 0, readIsr: false };
    this.pic2 = { imr: 0xFF, initStep: 0 };
    this.pit = [{ reload: 0x10000, mode: 3, access: 3, latch: -1, flip: false, start: 0, wlo: true },
      { reload: 0x10000, mode: 3, access: 3, latch: -1, flip: false, start: 0, wlo: true },
      { reload: 0x10000, mode: 3, access: 3, latch: -1, flip: false, start: 0, wlo: true }];
    this.timerAcc = 0;
    this.port61 = 0;
    this.kbdQueue = [];
    this.kbdLatch = 0;
    this.kbdCode = 0;
    this.crtc = new Uint8Array(32);
    this.crtcIdx = 0;
    this.statusToggle = 0;
    this.dacWrite = 0; this.dacRead = 0; this.dacComp = 0; this.dacTmp = [0, 0, 0];
    this.cmosIdx = 0;
    this.cmos = new Uint8Array(128);
    this.idle = false;
    this.pollCount = 0;
    this.videoMode = 3;
  }

  // ---------- ROM / BIOS setup ----------
  setupBIOS() {
    const m = this.mem;
    m.fill(0);
    const rom = (off, bytes) => { for (let i = 0; i < bytes.length; i++) m[ROM + off + i] = bytes[i]; };
    // generic stubs
    for (let n = 0; n < 256; n++) rom(STUB_BASE + n * 8, [0xF1, n, 0xCA, 0x02, 0x00]);
    rom(IRET_OFF, [0xCF]);
    rom(EOI_OFF, [0x50, 0xB0, 0x20, 0xE6, 0x20, 0x58, 0xCF]);
    rom(EOI2_OFF, [0x50, 0xB0, 0x20, 0xE6, 0xA0, 0xE6, 0x20, 0x58, 0xCF]);
    rom(BOOT_OFF, [0xFB, 0xCD, 0x19, 0xF4, 0xEB, 0xFD]);
    // INT 08: push ax; hle 08; int 1C; cli; mov al,20h; out 20h,al; pop ax; iret
    rom(INT08_OFF, [0x50, 0xF1, 0x08, 0xCD, 0x1C, 0xFA, 0xB0, 0x20, 0xE6, 0x20, 0x58, 0xCF]);
    // INT 09: push ax; in al,60h; hle 09; cli; mov al,20h; out 20h,al; pop ax; iret
    rom(INT09_OFF, [0x50, 0xE4, 0x60, 0xF1, 0x09, 0xFA, 0xB0, 0x20, 0xE6, 0x20, 0x58, 0xCF]);
    rom(0xFFF0, [0xEA, BOOT_OFF & 0xFF, BOOT_OFF >> 8, 0x00, 0xF0]);
    rom(0xFFF5, [...'06/10/88'].map(c => c.charCodeAt(0)));
    m[ROM + 0xFFFE] = 0xFC; m[ROM + 0xFFFF] = 0x00;
    rom(DPT_OFF, [0xDF, 0x02, 0x25, 0x02, 0x12, 0x1B, 0xFF, 0x6C, 0xF6, 0x0F, 0x08]);
    rom(FONT8_OFF, this.font8);
    rom(0xFA6E, this.font8.subarray(0, 1024));
    rom(FONT16_OFF, this.font16);
    // copyright-ish signature
    rom(0xE000, [...'JS-PC HLE BIOS (c) pipo.corp'].map(c => c.charCodeAt(0)));

    // IVT
    const setVec = (n, off) => { m[n * 4] = off & 0xFF; m[n * 4 + 1] = off >> 8; m[n * 4 + 2] = 0x00; m[n * 4 + 3] = 0xF0; };
    for (let n = 0; n < 256; n++) setVec(n, IRET_OFF);
    for (let n = 0x0A; n <= 0x0F; n++) setVec(n, EOI_OFF);
    for (let n = 0x70; n <= 0x77; n++) setVec(n, EOI2_OFF);
    setVec(0x08, INT08_OFF);
    setVec(0x09, INT09_OFF);
    for (const n of [0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1A]) setVec(n, STUB_BASE + n * 8);
    setVec(0x1D, VPT_OFF);
    setVec(0x1E, DPT_OFF);
    setVec(0x1F, FONT8_OFF + 0x400);
    setVec(0x43, FONT8_OFF);
    for (let n = 0x60; n <= 0x67; n++) { m[n * 4] = m[n * 4 + 1] = m[n * 4 + 2] = m[n * 4 + 3] = 0; }

    // BDA
    const nfl = 2;
    let equip = 0x0001 | 0x0020 | ((nfl - 1) << 6); // floppy present, 80x25 color, n floppies
    this.ww(0x410, equip);
    this.ww(0x413, 640);
    this.ww(0x41A, 0x1E); this.ww(0x41C, 0x1E);
    this.ww(0x480, 0x1E); this.ww(0x482, 0x3E);
    this.wb(0x475, (this.disks[2] ? 1 : 0) + (this.disks[3] ? 1 : 0));
    this.wb(0x496, 0x00);
    // time of day
    const now = new Date();
    const secs = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;
    const ticks = Math.floor(secs * 1193182 / 65536);
    this.ww(0x46C, ticks & 0xFFFF); this.ww(0x46E, ticks >>> 16);
    // CMOS
    const c = this.cmos;
    c[0x0A] = 0x26; c[0x0B] = 0x02; c[0x0D] = 0x80;
    c[0x10] = ((this.disks[0] ? this.disks[0].type : 4) << 4) | (this.disks[1] ? this.disks[1].type : 4);
    c[0x14] = 0x21 | ((nfl - 1) << 6);
    c[0x15] = 0x80; c[0x16] = 0x02;
    this.setVideoMode(3);
  }

  reset() {
    this.resetHardware();
    this.setupBIOS();
    this.cpu.reset();
    this.cycles = 0;
  }

  rb(a) { return this.mem[a & 0xFFFFF]; }
  rw(a) { return this.mem[a & 0xFFFFF] | (this.mem[(a + 1) & 0xFFFFF] << 8); }
  wb(a, v) { this.mem[a & 0xFFFFF] = v; }
  ww(a, v) { this.mem[a & 0xFFFFF] = v & 0xFF; this.mem[(a + 1) & 0xFFFFF] = (v >> 8) & 0xFF; }

  // ---------- PIC ----------
  raiseIRQ(n) { this.pic.irr |= 1 << n; }
  picPending() {
    const p = this.pic.irr & ~this.pic.imr;
    if (!p) return -1;
    for (let i = 0; i < 8; i++) {
      if (this.pic.isr & (1 << i)) return -1;
      if (p & (1 << i)) return i;
    }
    return -1;
  }

  // ---------- PIT ----------
  pitCount(ch) {
    const t = this.pit[ch];
    const elapsed = Math.floor((this.cycles - t.start) * 1193182 / this.speed);
    let v = t.reload - (elapsed % t.reload);
    if (t.mode === 3) v = (v * 2) % t.reload;
    return v & 0xFFFF;
  }

  // ---------- I/O ports ----------
  portIn(port, w) {
    if (w) return this.portIn(port, 0) | (this.portIn(port + 1, 0) << 8);
    port &= 0xFFFF;
    switch (port) {
      case 0x20: return this.pic.readIsr ? this.pic.isr : this.pic.irr;
      case 0x21: return this.pic.imr;
      case 0xA1: return this.pic2.imr;
      case 0x40: case 0x41: case 0x42: {
        const t = this.pit[port - 0x40];
        let v = t.latch >= 0 ? t.latch : this.pitCount(port - 0x40);
        let out;
        if (t.access === 1) { out = v & 0xFF; t.latch = -1; }
        else if (t.access === 2) { out = v >> 8; t.latch = -1; }
        else { if (!t.flip) out = v & 0xFF; else { out = v >> 8; t.latch = -1; } t.flip = !t.flip; }
        return out;
      }
      case 0x60: this.kbdHasData = false; return this.kbdLatch;
      case 0x61: { this.statusToggle ^= 0x10; return (this.port61 & 0x0F) | this.statusToggle | ((this.cycles & 0x40) ? 0x20 : 0); }
      case 0x64: return this.kbdHasData ? 0x15 : 0x14;
      case 0x71: return this.cmosRead(this.cmosIdx);
      case 0x3D4: case 0x3B4: return this.crtcIdx;
      case 0x3D5: case 0x3B5: return this.crtc[this.crtcIdx & 31];
      case 0x3DA: case 0x3BA: { this.statusToggle ^= 0x09; return this.statusToggle & 0x09; }
      case 0x3C9: {
        const c = (this.palette[this.dacRead] >> (16 - 8 * this.dacComp)) & 0xFF;
        if (++this.dacComp === 3) { this.dacComp = 0; this.dacRead = (this.dacRead + 1) & 0xFF; }
        return c >> 2;
      }
      case 0x3CC: return 0x67;
      case 0x201: return 0xFF; // no joystick
      case 0x3F4: return 0x80; // FDC ready
      default: return 0xFF;
    }
  }
  portOut(port, v, w) {
    if (w) { this.portOut(port, v & 0xFF, 0); this.portOut(port + 1, (v >> 8) & 0xFF, 0); return; }
    port &= 0xFFFF; v &= 0xFF;
    switch (port) {
      case 0x20: {
        const p = this.pic;
        if (v & 0x10) { p.initStep = 1; p.imr = 0; p.isr = 0; p.irr = 0; p.icw4 = v & 1; }
        else if ((v & 0x18) === 0x08) { if (v & 2) p.readIsr = !!(v & 1); }
        else if (v === 0x20) { for (let i = 0; i < 8; i++) if (p.isr & (1 << i)) { p.isr &= ~(1 << i); break; } }
        else if ((v & 0xE0) === 0x60) p.isr &= ~(1 << (v & 7));
        return;
      }
      case 0x21: {
        const p = this.pic;
        if (p.initStep === 1) { p.base = v & 0xF8; p.initStep = 2; }
        else if (p.initStep === 2) { p.initStep = p.icw4 ? 3 : 0; }
        else if (p.initStep === 3) { p.initStep = 0; }
        else p.imr = v;
        return;
      }
      case 0xA0: if (v & 0x10) this.pic2.initStep = 1; return;
      case 0xA1: if (this.pic2.initStep) { this.pic2.initStep = (this.pic2.initStep + 1) % 4; } else this.pic2.imr = v; return;
      case 0x43: {
        const ch = v >> 6; if (ch === 3) return;
        const t = this.pit[ch];
        const acc = (v >> 4) & 3;
        if (acc === 0) { t.latch = this.pitCount(ch); t.flip = false; return; }
        t.access = acc; t.mode = (v >> 1) & 7; if (t.mode > 5) t.mode &= 3; t.flip = false; t.wlo = true; t.latch = -1;
        return;
      }
      case 0x40: case 0x41: case 0x42: {
        const ch = port - 0x40, t = this.pit[ch];
        let val = t.pending || 0;
        if (t.access === 1) val = v;
        else if (t.access === 2) val = v << 8;
        else if (t.wlo) { t.pending = v; t.wlo = false; return; }
        else { val = (t.pending & 0xFF) | (v << 8); t.wlo = true; }
        t.reload = val === 0 ? 0x10000 : val;
        t.start = this.cycles;
        if (ch === 2) this.updateSpeaker();
        return;
      }
      case 0x61: this.port61 = v; this.updateSpeaker(); return;
      case 0x70: this.cmosIdx = v & 0x7F; return;
      case 0x71: this.cmos[this.cmosIdx] = v; return;
      case 0x3D4: case 0x3B4: this.crtcIdx = v; return;
      case 0x3D5: case 0x3B5: this.crtc[this.crtcIdx & 31] = v; return;
      case 0x3C7: this.dacRead = v; this.dacComp = 0; return;
      case 0x3C8: this.dacWrite = v; this.dacComp = 0; return;
      case 0x3C9: {
        this.dacTmp[this.dacComp] = (v & 0x3F) * 255 / 63 | 0;
        if (++this.dacComp === 3) {
          this.dacComp = 0;
          this.palette[this.dacWrite] = (this.dacTmp[0] << 16) | (this.dacTmp[1] << 8) | this.dacTmp[2];
          this.dacWrite = (this.dacWrite + 1) & 0xFF;
        }
        return;
      }
      case 0x3D9: this.cgaColor = v; return;
    }
  }
  updateSpeaker() {
    if (!this.onSpeaker) return;
    const on = (this.port61 & 3) === 3;
    this.onSpeaker(on ? 1193182 / this.pit[2].reload : 0);
  }
  bcd(n) { return ((n / 10) | 0) * 16 + (n % 10); }
  cmosRead(i) {
    const d = new Date();
    switch (i) {
      case 0: return this.bcd(d.getSeconds());
      case 2: return this.bcd(d.getMinutes());
      case 4: return this.bcd(d.getHours());
      case 6: return d.getDay() + 1;
      case 7: return this.bcd(d.getDate());
      case 8: return this.bcd(d.getMonth() + 1);
      case 9: return this.bcd(d.getFullYear() % 100);
      case 0x32: return this.bcd(Math.floor(d.getFullYear() / 100));
      default: return this.cmos[i];
    }
  }

  // ---------- keyboard ----------
  // scan: make code (set 1), may include 0xE0 prefix flag (0x100); code: BIOS word (ascii|scan<<8) or 0 for none
  keyDown(scan, code) { this.kbdQueue.push({ scan, code, up: false }); this.idle = false; }
  keyUp(scan) { this.kbdQueue.push({ scan, code: 0, up: true }); }
  pumpKeyboard() {
    if (this.kbdQueue.length && !(this.pic.irr & 2) && !(this.pic.isr & 2)) {
      const k0 = this.kbdQueue[0];
      if (!k0.up && k0.code) {
        const head = this.rw(0x41A), tail = this.rw(0x41C);
        let nt = tail + 2; if (nt >= this.rw(0x482)) nt = this.rw(0x480);
        if (nt === head) return; // BIOS buffer full: wait
      }
      const k = this.kbdQueue.shift();
      this.kbdLatch = (k.scan & 0x7F) | (k.up ? 0x80 : 0);
      this.kbdCode = k.code;
      this.kbdHasData = true;
      this.raiseIRQ(1);
    }
  }
  kbdPut(word) {
    const head = this.rw(0x41A), tail = this.rw(0x41C);
    const start = this.rw(0x480), end = this.rw(0x482);
    let nt = tail + 2; if (nt >= end) nt = start;
    if (nt === head) { if (this.onBeep) this.onBeep(); return false; }
    this.ww(0x400 + tail, word);
    this.ww(0x41C, nt);
    return true;
  }
  int09() {
    const sc = this.kbdLatch, up = !!(sc & 0x80), s = sc & 0x7F;
    let f = this.rb(0x417);
    const bits = { 0x2A: 0x02, 0x36: 0x01, 0x1D: 0x04, 0x38: 0x08 };
    if (bits[s] !== undefined) { if (up) f &= ~bits[s]; else f |= bits[s]; this.wb(0x417, f); return; }
    if (up) return;
    if (s === 0x3A) { f ^= 0x40; this.wb(0x417, f); return; }
    if (s === 0x45) { f ^= 0x20; this.wb(0x417, f); return; }
    if (s === 0x46) { f ^= 0x10; this.wb(0x417, f); }
    if ((f & 0x0C) === 0x0C && s === 0x53) { this.rebootRequested = true; return; }
    if (this.kbdCode === -1) { // ctrl-break
      const h = this.rw(0x41A); this.ww(0x41C, h);
      this.kbdPut(0);
      this.wb(0x471, 0x80);
      this.cpu.intr(0x1B);
      return;
    }
    if (this.kbdCode) this.kbdPut(this.kbdCode);
  }

  // ---------- video ----------
  setVideoMode(mode) {
    mode &= 0x7F;
    const text = mode <= 3 || mode === 7;
    this.videoMode = mode;
    this.wb(0x449, mode);
    const cols = (mode === 0 || mode === 1) ? 40 : (mode === 4 || mode === 5 || mode === 0x13 || mode === 0x0D) ? 40 : 80;
    this.ww(0x44A, cols);
    this.ww(0x44C, text ? (cols === 40 ? 0x800 : 0x1000) : (mode === 0x13 ? 0xFA00 : 0x4000));
    this.ww(0x44E, 0);
    for (let i = 0; i < 8; i++) this.ww(0x450 + i * 2, 0);
    this.wb(0x462, 0);
    this.ww(0x463, mode === 7 ? 0x3B4 : 0x3D4);
    this.wb(0x484, 24);
    this.ww(0x485, text ? 16 : 8);
    this.wb(0x487, 0x60); this.wb(0x488, 0x09); this.wb(0x489, 0x11);
    this.ww(0x460, 0x0D0E);
    this.crtc[0x0A] = 0x0D; this.crtc[0x0B] = 0x0E;
    this.crtc[0x0C] = 0; this.crtc[0x0D] = 0; this.crtc[0x0E] = 0; this.crtc[0x0F] = 0;
    if (mode === 0x13) { this.mem.fill(0, 0xA0000, 0xB0000); }
    else if (text) { const b = mode === 7 ? 0xB0000 : 0xB8000; for (let i = 0; i < 0x4000; i += 2) { this.mem[b + i] = 0x20; this.mem[b + i + 1] = 0x07; } }
    else this.mem.fill(0, 0xB8000, 0xC0000);
    this.palette = defaultPalette();
    this.cgaColor = 0x30;
  }
  isText() { return this.videoMode <= 3 || this.videoMode === 7; }
  vbase() { return this.videoMode === 7 ? 0xB0000 : 0xB8000; }
  cols() { return this.rw(0x44A); }
  rows() { return this.rb(0x484) + 1; }
  getCursor(page) { const v = this.rw(0x450 + page * 2); return [v >> 8, v & 0xFF]; }
  setCursor(page, row, col) {
    this.ww(0x450 + page * 2, (row << 8) | col);
    if (page === this.rb(0x462)) {
      const pos = this.rw(0x44E) / 2 + row * this.cols() + col;
      this.crtc[0x0E] = (pos >> 8) & 0xFF; this.crtc[0x0F] = pos & 0xFF;
    }
  }
  charAddr(page, row, col) { return this.vbase() + page * this.rw(0x44C) + (row * this.cols() + col) * 2; }
  scroll(up, n, attr, r1, c1, r2, c2, page) {
    if (!this.isText()) { this.gfxScroll(up, n, attr, r1, c1, r2, c2); return; }
    const cols = this.cols();
    if (r2 >= this.rows()) r2 = this.rows() - 1;
    if (c2 >= cols) c2 = cols - 1;
    if (r1 > r2 || c1 > c2) return;
    const h = r2 - r1 + 1;
    if (n === 0 || n > h) n = h;
    const base = this.vbase() + page * this.rw(0x44C);
    const m = this.mem;
    if (up) {
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          const d = base + (r * cols + c) * 2;
          if (r + n <= r2) { const sidx = base + ((r + n) * cols + c) * 2; m[d] = m[sidx]; m[d + 1] = m[sidx + 1]; }
          else { m[d] = 0x20; m[d + 1] = attr; }
        }
      }
    } else {
      for (let r = r2; r >= r1; r--) {
        for (let c = c1; c <= c2; c++) {
          const d = base + (r * cols + c) * 2;
          if (r - n >= r1) { const sidx = base + ((r - n) * cols + c) * 2; m[d] = m[sidx]; m[d + 1] = m[sidx + 1]; }
          else { m[d] = 0x20; m[d + 1] = attr; }
        }
      }
    }
  }
  // graphics helpers
  gfxDims() {
    switch (this.videoMode) {
      case 4: case 5: return [320, 200];
      case 6: return [640, 200];
      case 0x13: return [320, 200];
      default: return [640, 200];
    }
  }
  putPixel(x, y, c) {
    const mode = this.videoMode;
    if (mode === 0x13) { if (x < 320 && y < 200) this.mem[0xA0000 + y * 320 + x] = c; return; }
    if (mode === 4 || mode === 5) {
      if (x >= 320 || y >= 200) return;
      const a = 0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2);
      const sh = (3 - (x & 3)) * 2;
      if (c & 0x80) this.mem[a] ^= (c & 3) << sh; else this.mem[a] = (this.mem[a] & ~(3 << sh)) | ((c & 3) << sh);
      return;
    }
    if (mode === 6) {
      if (x >= 640 || y >= 200) return;
      const a = 0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 3);
      const sh = 7 - (x & 7);
      if (c & 0x80) this.mem[a] ^= (c & 1) << sh; else this.mem[a] = (this.mem[a] & ~(1 << sh)) | ((c & 1) << sh);
    }
  }
  getPixel(x, y) {
    const mode = this.videoMode;
    if (mode === 0x13) return this.mem[0xA0000 + y * 320 + x];
    if (mode === 4 || mode === 5) { const a = 0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 2); return (this.mem[a] >> ((3 - (x & 3)) * 2)) & 3; }
    if (mode === 6) { const a = 0xB8000 + (y & 1) * 0x2000 + (y >> 1) * 80 + (x >> 3); return (this.mem[a] >> (7 - (x & 7))) & 1; }
    return 0;
  }
  gfxChar(row, col, ch, color, bg) {
    for (let y = 0; y < 8; y++) {
      const bits = this.font8[ch * 8 + y];
      for (let x = 0; x < 8; x++) {
        const on = bits & (0x80 >> x);
        if (color & 0x80) { if (on) this.putPixel(col * 8 + x, row * 8 + y, color); }
        else this.putPixel(col * 8 + x, row * 8 + y, on ? color : (bg || 0));
      }
    }
  }
  gfxScroll(up, n, attr, r1, c1, r2, c2) {
    const [W] = this.gfxDims();
    const cols = W / 8;
    if (c2 >= cols) c2 = cols - 1; if (r2 > 24) r2 = 24;
    const h = r2 - r1 + 1; if (n === 0 || n > h) n = h;
    const y1 = r1 * 8, y2 = r2 * 8 + 7, x1 = c1 * 8, x2 = c2 * 8 + 7;
    if (up) {
      for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) this.putPixel(x, y, y + n * 8 <= y2 ? this.getPixel(x, y + n * 8) : (attr & 0x7F));
    } else {
      for (let y = y2; y >= y1; y--) for (let x = x1; x <= x2; x++) this.putPixel(x, y, y - n * 8 >= y1 ? this.getPixel(x, y - n * 8) : (attr & 0x7F));
    }
  }
  writeCharAt(page, row, col, ch, attr, useAttr) {
    if (this.isText()) {
      const a = this.charAddr(page, row, col);
      this.mem[a] = ch; if (useAttr) this.mem[a + 1] = attr;
    } else {
      this.gfxChar(row, col, ch, useAttr ? attr : (this.videoMode === 0x13 ? 15 : 3), 0);
    }
  }
  teletype(ch, page, attr) {
    let [row, col] = this.getCursor(page);
    const cols = this.cols(), rows = this.rows();
    switch (ch) {
      case 7: if (this.onBeep) this.onBeep(); return;
      case 8: if (col > 0) col--; break;
      case 10: row++; break;
      case 13: col = 0; break;
      default: {
        if (this.isText()) { const a = this.charAddr(page, row, col); this.mem[a] = ch; if (attr !== undefined) this.mem[a + 1] = attr; }
        else this.gfxChar(row, col, ch, attr !== undefined && attr ? attr : (this.videoMode === 0x13 ? 15 : 3), 0);
        col++;
        if (col >= cols) { col = 0; row++; }
      }
    }
    if (row >= rows) {
      const a = this.isText() ? this.mem[this.charAddr(page, rows - 1, 0) + 1] : 0;
      this.scroll(true, 1, a, 0, 0, rows - 1, cols - 1, page);
      row = rows - 1;
    }
    this.setCursor(page, row, col);
  }

  // ---------- disk ----------
  diskFor(dl) {
    if (dl < 0x80) return dl < 2 ? this.disks[dl] : null;
    const i = dl - 0x80; return i < 2 ? this.disks[2 + i] : null;
  }

  // ---------- HLE dispatch ----------
  hle(n) {
    const cpu = this.cpu;
    if (n === 0x08) { this.int08(); return; }
    if (n === 0x09) { this.int09(); return; }
    // restore caller's IF/TF (we return with RETF 2 to keep result flags)
    const stackedFlags = this.rw((cpu.sreg[2] << 4) + ((cpu.r16[4] + 4) & 0xFFFF));
    cpu.flags = (cpu.flags & ~0x300) | (stackedFlags & 0x300);
    switch (n) {
      case 0x10: this.int10(); break;
      case 0x11: cpu.r16[0] = this.rw(0x410); break;
      case 0x12: cpu.r16[0] = this.rw(0x413); break;
      case 0x13: this.int13(); break;
      case 0x14: cpu.r8[1] = 0x80; break;
      case 0x15: this.int15(); break;
      case 0x16: this.int16(); break;
      case 0x17: cpu.r8[1] = 0x90; break;
      case 0x18: this.print('No ROM BASIC - system halted\r\n'); cpu.halted = true; cpu.flags &= ~0x200; break;
      case 0x19: this.int19(); break;
      case 0x1A: this.int1a(); break;
    }
  }
  print(s) { for (const c of s) this.teletype(c.charCodeAt(0), this.rb(0x462), 0x07); }
  setCF(on) { if (on) this.cpu.flags |= 1; else this.cpu.flags &= ~1; }
  setZF(on) { if (on) this.cpu.flags |= 0x40; else this.cpu.flags &= ~0x40; }

  int08() {
    let t = this.rw(0x46C) + this.rw(0x46E) * 65536 + 1;
    if (t >= 0x1800B0) { t = 0; this.wb(0x470, 1); }
    this.ww(0x46C, t & 0xFFFF); this.ww(0x46E, t >>> 16);
    const mc = this.rb(0x440); if (mc) { this.wb(0x440, mc - 1); if (mc === 1) this.wb(0x43F, this.rb(0x43F) & 0xF0); }
  }

  int10() {
    const c = this.cpu, r = c.r16, r8 = c.r8;
    const ah = r8[1], al = r8[0], bh = r8[7], bl = r8[6];
    switch (ah) {
      case 0x00: this.setVideoMode(al); r8[0] = al <= 7 ? 0x30 : 0x20; break;
      case 0x01: this.ww(0x460, r[CX_]); this.crtc[0x0A] = r8[3]; this.crtc[0x0B] = r8[2]; break;
      case 0x02: this.setCursor(bh & 7, r8[5], r8[4]); break;
      case 0x03: { const [row, col] = this.getCursor(bh & 7); r8[5] = row; r8[4] = col; r[CX_] = this.rw(0x460); break; }
      case 0x04: r8[1] = 0; break;
      case 0x05: {
        const p = al & 7; this.wb(0x462, p); const off = p * this.rw(0x44C); this.ww(0x44E, off);
        this.crtc[0x0C] = (off >> 9) & 0xFF; this.crtc[0x0D] = (off >> 1) & 0xFF;
        const [row, col] = this.getCursor(p); this.setCursor(p, row, col); break;
      }
      case 0x06: case 0x07: this.scroll(ah === 6, al, bh, r8[3], r8[2], r8[5], r8[4], this.rb(0x462)); break;
      case 0x08: {
        const p = bh & 7, [row, col] = this.getCursor(p);
        if (this.isText()) { const a = this.charAddr(p, row, col); r8[0] = this.mem[a]; r8[1] = this.mem[a + 1]; }
        else { r[AX_] = 0; }
        break;
      }
      case 0x09: case 0x0A: {
        const p = bh & 7; let [row, col] = this.getCursor(p);
        const cols = this.cols();
        for (let i = 0; i < r[CX_]; i++) {
          this.writeCharAt(p, row, col, al, bl, ah === 9 || !this.isText());
          if (++col >= cols) { col = 0; if (++row >= this.rows()) break; }
        }
        break;
      }
      case 0x0B: if (bh === 0) this.cgaColor = (this.cgaColor & 0xF0) | (bl & 0x1F); else this.cgaColor = (this.cgaColor & ~0x20) | ((bl & 1) << 5); break;
      case 0x0C: this.putPixel(r[CX_], r[DX_], al); break;
      case 0x0D: r8[0] = this.getPixel(r[CX_], r[DX_]); break;
      case 0x0E: this.teletype(al, this.rb(0x462), this.isText() ? undefined : bl); break;
      case 0x0F: r8[0] = this.videoMode; r8[1] = this.cols(); r8[7] = this.rb(0x462); break;
      case 0x10: {
        if (al === 0x10) { this.palette[r[BX_] & 0xFF] = ((r8[5] * 255 / 63 | 0) << 16) | ((r8[3] * 255 / 63 | 0) << 8) | (r8[2] * 255 / 63 | 0); }
        else if (al === 0x12) {
          let a = (c.sreg[0] << 4) + r[DX_];
          for (let i = 0; i < r[CX_]; i++) { const R = this.rb(a++), G = this.rb(a++), B = this.rb(a++); this.palette[(r[BX_] + i) & 0xFF] = ((R * 255 / 63 | 0) << 16) | ((G * 255 / 63 | 0) << 8) | (B * 255 / 63 | 0); }
        } else if (al === 0x15) { const p = this.palette[r[BX_] & 0xFF]; r8[5] = (p >> 18) & 63; r8[3] = (p >> 10) & 63; r8[2] = (p >> 2) & 63; }
        else if (al === 0x17) {
          let a = (c.sreg[0] << 4) + r[DX_];
          for (let i = 0; i < r[CX_]; i++) { const p = this.palette[(r[BX_] + i) & 0xFF]; this.wb(a++, (p >> 18) & 63); this.wb(a++, (p >> 10) & 63); this.wb(a++, (p >> 2) & 63); }
        } else if (al === 0x03) { this.noBlink = !(bl & 1); }
        break;
      }
      case 0x11:
        if (al === 0x30) {
          r[CX_] = this.isText() ? 16 : 8; r8[4] = 24;
          c.sreg[0] = 0xF000;
          r[BP_] = bh === 6 ? FONT16_OFF : bh === 1 ? FONT8_OFF + 0x400 : FONT8_OFF;
        }
        break;
      case 0x12:
        if (bl === 0x10) { r8[7] = 0; r8[6] = 3; r[CX_] = 0x0009; }
        else if (bl === 0x30 || bl === 0x31 || bl === 0x32 || bl === 0x33 || bl === 0x34) r8[0] = 0x12;
        break;
      case 0x13: {
        let a = (c.sreg[0] << 4) + r[BP_];
        const p = bh & 7; const save = this.getCursor(p);
        this.setCursor(p, r8[5], r8[4]);
        for (let i = 0; i < r[CX_]; i++) {
          const ch = this.rb(a++); let at = bl;
          if (al & 2) at = this.rb(a++);
          if (ch === 7 || ch === 8 || ch === 10 || ch === 13) this.teletype(ch, p);
          else this.teletype(ch, p, at);
        }
        if (!(al & 1)) this.setCursor(p, save[0], save[1]);
        break;
      }
      case 0x1A: if (al === 0) { r8[0] = 0x1A; r[BX_] = 0x0008; } break;
      case 0x1B: r8[0] = 0; break;
      default: break;
    }
  }

  int13() {
    const c = this.cpu, r = c.r16, r8 = c.r8;
    const ah = r8[1], dl = r8[4];
    const d = this.diskFor(dl);
    this.lastDisk = dl; this.diskActivity = (this.diskActivity || 0) + 1;
    const status = (st) => { r8[1] = st; this.wb(dl < 0x80 ? 0x441 : 0x474, st); this.setCF(st !== 0); };
    if (dl >= 0x80 && !d && ah !== 0x08 && ah !== 0x15) { status(0x01); return; }
    switch (ah) {
      case 0x00: status(0); break;
      case 0x01: { const st = this.rb(dl < 0x80 ? 0x441 : 0x474); r8[1] = st; this.setCF(st !== 0); break; }
      case 0x02: case 0x03: case 0x04: {
        if (!d) { r8[0] = 0; status(0x80); return; }
        const count = r8[0], cyl = r8[3] | ((r8[2] & 0xC0) << 2), sec = r8[2] & 0x3F, head = r8[5];
        if (sec === 0 || sec > d.spt || head >= d.heads || cyl >= d.cyls + (d.isHdd ? 1 : 0)) { r8[0] = 0; status(0x04); return; }
        let lba = (cyl * d.heads + head) * d.spt + (sec - 1);
        let addr = (c.sreg[0] << 4) + r[BX_];
        let done = 0;
        for (; done < count; done++, lba++) {
          if (lba >= d.sectors) break;
          const off = lba * 512;
          if (ah === 0x02) { for (let i = 0; i < 512; i++) this.mem[(addr + i) & 0xFFFFF] = d.data[off + i]; }
          else if (ah === 0x03) { for (let i = 0; i < 512; i++) d.data[off + i] = this.mem[(addr + i) & 0xFFFFF]; d.dirty = true; }
          addr += 512;
        }
        r8[0] = done;
        status(done === count ? 0 : 0x04);
        if (d && !d.isHdd) { this.wb(0x43F, this.rb(0x43F) | (1 << (dl & 3)) | 0x10 * (1 << (dl & 3))); this.wb(0x440, 37); }
        break;
      }
      case 0x05: {
        if (!d) { status(0x80); return; }
        const cyl = r8[3] | ((r8[2] & 0xC0) << 2), head = r8[5];
        const lba = (cyl * d.heads + head) * d.spt;
        if (lba < d.sectors) { d.data.fill(0xF6, lba * 512, Math.min(d.data.length, (lba + d.spt) * 512)); d.dirty = true; }
        status(0); break;
      }
      case 0x08: {
        if (dl < 0x80) {
          if (dl > 1) { status(0x01); return; }
          const t = d || { cyls: 80, heads: 2, spt: 18, type: 4 };
          r8[6] = t.type; r8[7] = 0;
          const mc = t.cyls - 1;
          r8[3] = mc & 0xFF; r8[2] = (t.spt & 0x3F) | ((mc >> 2) & 0xC0);
          r8[5] = t.heads - 1; r8[4] = 2;
          c.sreg[0] = 0xF000; r[DI_] = DPT_OFF;
          r8[1] = 0; this.setCF(false);
        } else {
          const nh = (this.disks[2] ? 1 : 0) + (this.disks[3] ? 1 : 0);
          if (!d) { r8[4] = nh; status(0x07); return; }
          const mc = d.cyls - 1;
          r8[3] = mc & 0xFF; r8[2] = (d.spt & 0x3F) | ((mc >> 2) & 0xC0);
          r8[5] = d.heads - 1; r8[4] = nh;
          r8[1] = 0; this.setCF(false);
        }
        break;
      }
      case 0x09: case 0x0C: case 0x0D: case 0x10: case 0x11: case 0x14: status(0); break;
      case 0x15:
        if (dl < 0x80) { if (dl > 1) { r8[1] = 0; this.setCF(false); } else { r8[1] = 0x02; this.setCF(false); } }
        else if (d) { const n = d.sectors; r[CX_] = n >>> 16; r[DX_] = n & 0xFFFF; r8[1] = 0x03; this.setCF(false); }
        else { r8[1] = 0; this.setCF(false); }
        break;
      case 0x16:
        if (!d) { status(0x80); return; }
        if (d.changed) { d.changed = false; status(0x06); } else status(0);
        break;
      case 0x17: case 0x18:
        if (!d) { status(0x80); return; }
        if (ah === 0x18) { c.sreg[0] = 0xF000; r[DI_] = DPT_OFF; }
        status(0); break;
      default: status(0x01);
    }
  }

  int15() {
    const c = this.cpu, r8 = c.r8;
    switch (r8[1]) {
      case 0x88: c.r16[0] = 0; this.setCF(false); break;
      case 0x4F: this.setCF(true); break; // keyboard intercept: process normally
      case 0x90: case 0x91: r8[1] = 0; this.setCF(false); break;
      case 0x86: this.setCF(false); break;
      default: r8[1] = 0x86; this.setCF(true);
    }
  }

  int16() {
    const c = this.cpu, r = c.r16, r8 = c.r8;
    const ah = r8[1];
    const head = this.rw(0x41A), tail = this.rw(0x41C);
    switch (ah) {
      case 0x00: case 0x10:
        if (head === tail) { c.ip = (c.ip - 2) & 0xFFFF; this.idle = true; c.flags |= 0x200; return; }
        {
          let w = this.rw(0x400 + head);
          let nh = head + 2; if (nh >= this.rw(0x482)) nh = this.rw(0x480);
          this.ww(0x41A, nh);
          if (ah === 0x00 && (w & 0xFF) === 0xE0) w &= 0xFF00;
          r[AX_] = w;
        }
        break;
      case 0x01: case 0x11:
        if (head === tail) { this.setZF(true); if (++this.pollCount > 300) this.idle = true; }
        else { let w = this.rw(0x400 + head); if (ah === 0x01 && (w & 0xFF) === 0xE0) w &= 0xFF00; r[AX_] = w; this.setZF(false); }
        break;
      case 0x02: r8[0] = this.rb(0x417); break;
      case 0x12: r8[0] = this.rb(0x417); r8[1] = this.rb(0x418); break;
      case 0x05: r8[0] = this.kbdPut(r[CX_]) ? 0 : 1; break;
      default: break;
    }
  }

  int19() {
    const c = this.cpu;
    const order = this.bootDrive === 0x80 ? [0x80, 0x00] : [0x00, 0x80];
    for (const dl of order) {
      const d = this.diskFor(dl);
      if (!d) continue;
      for (let i = 0; i < 512; i++) this.mem[0x7C00 + i] = d.data[i];
      if (dl === 0x80 && (this.mem[0x7DFE] !== 0x55 || this.mem[0x7DFF] !== 0xAA)) continue;
      c.r8[4] = dl;
      c.sreg[1] = 0; c.ip = 0x7C00;
      c.sreg[2] = 0; c.r16[4] = 0x7C00;
      // discard the INT 19 frame by returning directly
      return;
    }
    this.print('\r\nNon-System disk or no bootable disk.\r\nInsert a boot disk and press any key\r\n');
    c.ip = (c.ip - 2) & 0xFFFF; this.idle = true;
  }

  int1a() {
    const c = this.cpu, r = c.r16, r8 = c.r8;
    const d = new Date();
    switch (r8[1]) {
      case 0x00: r[CX_] = this.rw(0x46E); r[DX_] = this.rw(0x46C); r8[0] = this.rb(0x470); this.wb(0x470, 0); break;
      case 0x01: this.ww(0x46E, r[CX_]); this.ww(0x46C, r[DX_]); this.wb(0x470, 0); break;
      case 0x02: r8[3] = this.bcd(d.getHours()); r8[2] = this.bcd(d.getMinutes()); r8[5] = this.bcd(d.getSeconds()); r8[4] = 0; this.setCF(false); break;
      case 0x04: r8[3] = this.bcd(Math.floor(d.getFullYear() / 100)); r8[2] = this.bcd(d.getFullYear() % 100); r8[5] = this.bcd(d.getMonth() + 1); r8[4] = this.bcd(d.getDate()); this.setCF(false); break;
      case 0x03: case 0x05: this.setCF(false); break;
      default: this.setCF(true);
    }
  }

  // ---------- main loop ----------
  // run up to `count` instructions; returns number executed
  run(count) {
    const cpu = this.cpu;
    const ticksPerIrq = this.speed * this.pit[0].reload / 1193182;
    let n = 0;
    this.idle = false; this.pollCount = 0;
    while (n < count) {
      const chunk = Math.min(256, count - n);
      for (let i = 0; i < chunk; i++) {
        if (cpu.halted) break;
        cpu.step();
        if (cpu.inhibit) { cpu.inhibit = false; continue; }
        if ((cpu.flags & 0x200) && (this.pic.irr & ~this.pic.imr)) {
          const irq = this.picPending();
          if (irq >= 0) { this.pic.irr &= ~(1 << irq); this.pic.isr |= 1 << irq; cpu.intr(this.pic.base + irq); }
        }
        if (cpu.flags & 0x100) { cpu.intr(1); }
      }
      n += chunk;
      this.cycles += chunk;
      this.timerAcc += chunk;
      if (this.timerAcc >= ticksPerIrq) { this.timerAcc -= ticksPerIrq; if (this.timerAcc > ticksPerIrq * 4) this.timerAcc = 0; this.raiseIRQ(0); }
      this.pumpKeyboard();
      if (this.rebootRequested) { this.rebootRequested = false; this.reset(); return n; }
      if (cpu.halted) {
        if ((cpu.flags & 0x200) && this.picPending() >= 0) {
          const irq = this.picPending(); this.pic.irr &= ~(1 << irq); this.pic.isr |= 1 << irq; cpu.intr(this.pic.base + irq);
        } else { this.idle = true; }
      }
      if (this.idle) break;
    }
    return n;
  }
  // advance time without executing (idle)
  skip(count) {
    const ticksPerIrq = this.speed * this.pit[0].reload / 1193182;
    this.cycles += count; this.timerAcc += count;
    if (this.timerAcc >= ticksPerIrq) { this.timerAcc %= ticksPerIrq; this.raiseIRQ(0); }
    this.pumpKeyboard();
  }
  // run for a slice of wall time (ms)
  frame(ms, deadline, now) {
    let budget = Math.floor(this.speed * ms / 1000);
    this.executed = 0;
    const ticksPerIrq = this.speed * this.pit[0].reload / 1193182;
    while (budget > 0) {
      const step = Math.min(budget, Math.max(1000, Math.floor(ticksPerIrq / 2)));
      const done = this.run(step);
      budget -= done; this.executed += done;
      if (deadline && now() > deadline) break;
      if (this.idle) {
        // idle: let time pass until the next timer tick or keyboard event
        const wait = Math.min(budget, Math.max(0, Math.ceil(ticksPerIrq - this.timerAcc)));
        this.skip(wait); budget -= wait;
        if (wait <= 0 && budget > 0) { this.skip(Math.min(budget, 1000)); budget -= Math.min(budget, 1000); }
      }
    }
  }

  // ---------- rendering ----------
  // renders into Uint32Array (ABGR little-endian) of width 640 x 400
  render(out, curOn, textOn) {
    if (textOn === undefined) textOn = curOn;
    const m = this.mem, mode = this.videoMode;
    const toABGR = (rgb) => 0xFF000000 | ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF);
    if (mode <= 3 || mode === 7) {
      const pal = this.palette;
      const cols = this.cols(), rows = this.rows();
      const start = ((this.crtc[0x0C] << 8) | this.crtc[0x0D]) * 2;
      const base = (mode === 7 ? 0xB0000 : 0xB8000) + start;
      const cw = 640 / cols;
      const curPos = (this.crtc[0x0E] << 8) | this.crtc[0x0F];
      const curStart = this.crtc[0x0A] & 0x1F, curEnd = this.crtc[0x0B] & 0x1F, curOff = this.crtc[0x0A] & 0x20;
      const startCell = start / 2;
      const f = this.font16;
      for (let row = 0; row < rows && row < 25; row++) {
        for (let col = 0; col < cols; col++) {
          const a = base + (row * cols + col) * 2;
          const ch = m[a], at = m[a + 1];
          let fg = at & 0x0F, bg = (at >> 4) & 0x0F;
          if (!this.noBlink && (bg & 8)) { bg &= 7; if (!textOn) fg = bg; }
          if (mode === 7) { fg = (at & 0x07) ? ((at & 8) ? 15 : 7) : 0; bg = (at & 0x70) ? 7 : 0; if ((at & 0x77) === 0x70) { fg = 0; bg = 7; } }
          const F = toABGR(pal[fg]), B = toABGR(pal[bg]);
          const isCur = curOn && !curOff && (row * cols + col + startCell) === curPos;
          const ul = mode === 7 && (at & 0x07) === 1;
          for (let y = 0; y < 16; y++) {
            let bits = f[ch * 16 + y];
            if (isCur && y >= (curStart > 15 ? 14 : curStart) && y <= (curEnd > 15 ? 15 : curEnd) && curStart <= curEnd) bits = 0xFF;
            if (ul && y === 14) bits = 0xFF;
            let o = (row * 16 + y) * 640 + col * cw;
            if (cw === 8) {
              for (let x = 0; x < 8; x++) out[o + x] = (bits & (0x80 >> x)) ? F : B;
            } else {
              for (let x = 0; x < 8; x++) { const v = (bits & (0x80 >> x)) ? F : B; out[o + x * 2] = v; out[o + x * 2 + 1] = v; }
            }
          }
        }
      }
      for (let i = rows * 16 * 640; i < 640 * 400; i++) out[i] = 0xFF000000;
      return;
    }
    if (mode === 0x13) {
      const pal = this.palette;
      for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
        const v = toABGR(pal[m[0xA0000 + y * 320 + x]]);
        const o = y * 2 * 640 + x * 2;
        out[o] = out[o + 1] = out[o + 640] = out[o + 641] = v;
      }
      return;
    }
    if (mode === 4 || mode === 5) {
      const bgc = this.cgaColor & 0x0F, pal1 = this.cgaColor & 0x20, inten = (this.cgaColor & 0x10) ? 8 : 0;
      const ega = defaultPalette();
      const cmap = [bgc, (pal1 ? 3 : 2) | inten, (pal1 ? 5 : 4) | inten, (pal1 ? 7 : 6) | inten].map(i => toABGR(ega[i]));
      for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
        const v = cmap[this.getPixel(x, y)];
        const o = y * 2 * 640 + x * 2;
        out[o] = out[o + 1] = out[o + 640] = out[o + 641] = v;
      }
      return;
    }
    if (mode === 6) {
      const W = 0xFFFFFFFF, K = 0xFF000000;
      for (let y = 0; y < 200; y++) for (let x = 0; x < 640; x++) {
        const v = this.getPixel(x, y) ? W : K;
        out[y * 2 * 640 + x] = out[(y * 2 + 1) * 640 + x] = v;
      }
      return;
    }
    out.fill(0xFF200000);
  }

  // text dump (for headless testing)
  screenText() {
    const cols = this.cols(), rows = this.rows();
    const start = ((this.crtc[0x0C] << 8) | this.crtc[0x0D]) * 2;
    const base = 0xB8000 + start;
    const lines = [];
    for (let r = 0; r < rows; r++) {
      let s = '';
      for (let c = 0; c < cols; c++) { const ch = this.mem[base + (r * cols + c) * 2]; s += ch >= 32 && ch < 127 ? String.fromCharCode(ch) : (ch === 0 ? ' ' : '.'); }
      lines.push(s.replace(/\s+$/, ''));
    }
    return lines.join('\n');
  }
}
const AX_ = 0, CX_ = 1, DX_ = 2, BX_ = 3, SP_ = 4, BP_ = 5, SI_ = 6, DI_ = 7;
if (typeof module !== 'undefined') module.exports = { PC, Disk };
