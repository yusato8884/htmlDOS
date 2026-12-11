// htmlDOS - SPDX-License-Identifier: MIT - Copyright (c) 2026 yusato8884
'use strict';
// ===== 8086/80186 CPU core =====
const PARITY = new Uint8Array(256);
for (let i = 0; i < 256; i++) { let b = i, c = 0; while (b) { c += b & 1; b >>= 1; } PARITY[i] = (c & 1) ? 0 : 4; }
const AX = 0, CX = 1, DX = 2, BX = 3, SP = 4, BP = 5, SI = 6, DI = 7;
const ES = 0, CS = 1, SS = 2, DS = 3;
const R8 = [0, 2, 4, 6, 1, 3, 5, 7];
const CF = 1, PF = 4, AF = 0x10, ZF = 0x40, SF = 0x80, TF = 0x100, IF = 0x200, DF = 0x400, OF = 0x800;
const ARITH = 0x8D5;

class CPU {
  constructor(bus) {
    this.bus = bus;
    this.mem = bus.mem;
    const buf = new ArrayBuffer(16);
    this.r16 = new Uint16Array(buf);
    this.r8 = new Uint8Array(buf);
    this.sreg = new Uint16Array(4);
    this.reset();
  }
  reset() {
    this.r16.fill(0); this.sreg.fill(0);
    this.sreg[CS] = 0xF000; this.ip = 0xFFF0;
    this.flags = 0x0002;
    this.halted = false; this.inhibit = false;
    this.segOv = -1; this.rep = 0;
    this.mod = 0; this.reg = 0; this.rm = 0; this.ea = 0; this.eaOff = 0; this.eaSeg = DS;
    this.instrStart = 0; this.csStart = 0;
  }
  // ---- memory ----
  rb(a) { return this.mem[a & 0xFFFFF]; }
  rw(a) { a &= 0xFFFFF; return this.mem[a] | (this.mem[(a + 1) & 0xFFFFF] << 8); }
  wb(a, v) { a &= 0xFFFFF; if (a < 0xF0000) this.mem[a] = v; }
  ww(a, v) { this.wb(a, v & 0xFF); this.wb(a + 1, (v >> 8) & 0xFF); }
  fb() { const v = this.mem[((this.sreg[CS] << 4) + this.ip) & 0xFFFFF]; this.ip = (this.ip + 1) & 0xFFFF; return v; }
  fw() { const lo = this.fb(); return lo | (this.fb() << 8); }
  fsb() { const v = this.fb(); return v < 0x80 ? v : v - 256; }
  segBase(s) { return this.sreg[s] << 4; }
  push(v) { const sp = (this.r16[SP] - 2) & 0xFFFF; this.r16[SP] = sp; this.ww((this.sreg[SS] << 4) + sp, v); }
  pop() { const sp = this.r16[SP]; const v = this.rw((this.sreg[SS] << 4) + sp); this.r16[SP] = (sp + 2) & 0xFFFF; return v; }
  getFlags() { return (this.flags & 0x0FD5) | 0xF002; }
  setFlags(v) { this.flags = (v & 0x0FD5) | 0x0002; }
  setFlag(f, on) { if (on) this.flags |= f; else this.flags &= ~f; }

  intr(n) {
    this.push(this.getFlags());
    this.flags &= ~(IF | TF);
    this.push(this.sreg[CS]);
    this.push(this.ip);
    this.ip = this.rw(n * 4);
    this.sreg[CS] = this.rw(n * 4 + 2);
    this.halted = false;
  }

  // ---- ModRM ----
  modrm() {
    const m = this.fb();
    const mod = m >> 6; this.mod = mod; this.reg = (m >> 3) & 7; const rm = m & 7; this.rm = rm;
    if (mod === 3) return;
    const r = this.r16;
    let off, seg = DS;
    switch (rm) {
      case 0: off = r[BX] + r[SI]; break;
      case 1: off = r[BX] + r[DI]; break;
      case 2: off = r[BP] + r[SI]; seg = SS; break;
      case 3: off = r[BP] + r[DI]; seg = SS; break;
      case 4: off = r[SI]; break;
      case 5: off = r[DI]; break;
      case 6: if (mod === 0) { off = this.fw(); } else { off = r[BP]; seg = SS; } break;
      default: off = r[BX];
    }
    if (mod === 1) off += this.fsb(); else if (mod === 2) off += this.fw();
    off &= 0xFFFF;
    if (this.segOv >= 0) seg = this.segOv;
    this.eaOff = off; this.eaSeg = seg;
    this.ea = ((this.sreg[seg] << 4) + off) & 0xFFFFF;
  }
  eaW2() { return ((this.sreg[this.eaSeg] << 4) + ((this.eaOff + 2) & 0xFFFF)) & 0xFFFFF; }
  getRM8() { return this.mod === 3 ? this.r8[R8[this.rm]] : this.mem[this.ea]; }
  setRM8(v) { if (this.mod === 3) this.r8[R8[this.rm]] = v; else this.wb(this.ea, v); }
  getRM16() { return this.mod === 3 ? this.r16[this.rm] : this.rw(this.ea); }
  setRM16(v) { if (this.mod === 3) this.r16[this.rm] = v; else this.ww(this.ea, v); }
  getRM(w) { return w ? this.getRM16() : this.getRM8(); }
  setRM(w, v) { if (w) this.setRM16(v); else this.setRM8(v); }
  getReg(w) { return w ? this.r16[this.reg] : this.r8[R8[this.reg]]; }
  setReg(w, v) { if (w) this.r16[this.reg] = v; else this.r8[R8[this.reg]] = v; }

  // ---- flags helpers ----
  szp(r, w) {
    r &= w ? 0xFFFF : 0xFF;
    return PARITY[r & 0xFF] | (r === 0 ? ZF : 0) | ((w ? r >> 8 : r) & 0x80);
  }
  alu(op, a, b, w) {
    const mask = w ? 0xFFFF : 0xFF, sign = w ? 0x8000 : 0x80;
    let r, f;
    switch (op) {
      case 0: case 2: {
        const c = op === 2 ? (this.flags & 1) : 0;
        r = a + b + c;
        f = (r > mask ? CF : 0) | (((r ^ a) & (r ^ b) & sign) ? OF : 0) | ((a ^ b ^ r) & AF);
        break;
      }
      case 3: case 5: case 7: {
        const c = op === 3 ? (this.flags & 1) : 0;
        r = a - b - c;
        f = ((r & (mask + 1)) ? CF : 0) | (((a ^ b) & (a ^ r) & sign) ? OF : 0) | ((a ^ b ^ r) & AF);
        break;
      }
      case 1: r = a | b; f = 0; break;
      case 4: r = a & b; f = 0; break;
      default: r = a ^ b; f = 0; break;
    }
    r &= mask;
    this.flags = (this.flags & ~ARITH) | f | this.szp(r, w);
    return r;
  }
  inc(v, w) {
    const mask = w ? 0xFFFF : 0xFF, r = (v + 1) & mask;
    this.flags = (this.flags & ~(ARITH & ~CF)) | (r === (w ? 0x8000 : 0x80) ? OF : 0) | ((v ^ 1 ^ r) & AF) | this.szp(r, w);
    return r;
  }
  dec(v, w) {
    const mask = w ? 0xFFFF : 0xFF, r = (v - 1) & mask;
    this.flags = (this.flags & ~(ARITH & ~CF)) | (v === (w ? 0x8000 : 0x80) ? OF : 0) | ((v ^ 1 ^ r) & AF) | this.szp(r, w);
    return r;
  }
  logicFlags(r, w) { this.flags = (this.flags & ~ARITH) | this.szp(r, w); }

  shift(op, v, cnt, w) {
    cnt &= 0x1F;
    if (cnt === 0) return v;
    const bits = w ? 16 : 8, mask = w ? 0xFFFF : 0xFF, msb = bits - 1;
    let cf = this.flags & 1, of = 0, r = v;
    switch (op) {
      case 0: { // ROL
        const c = cnt % bits;
        if (c) r = ((v << c) | (v >> (bits - c))) & mask;
        cf = r & 1; of = ((r >> msb) & 1) ^ cf;
        this.flags = (this.flags & ~(CF | OF)) | cf | (of ? OF : 0);
        return r;
      }
      case 1: { // ROR
        const c = cnt % bits;
        if (c) r = ((v >> c) | (v << (bits - c))) & mask;
        cf = (r >> msb) & 1; of = ((r >> msb) ^ (r >> (msb - 1))) & 1;
        this.flags = (this.flags & ~(CF | OF)) | cf | (of ? OF : 0);
        return r;
      }
      case 2: { // RCL
        for (let i = 0; i < cnt; i++) { const nc = (r >> msb) & 1; r = ((r << 1) | cf) & mask; cf = nc; }
        of = ((r >> msb) & 1) ^ cf;
        this.flags = (this.flags & ~(CF | OF)) | cf | (of ? OF : 0);
        return r;
      }
      case 3: { // RCR
        for (let i = 0; i < cnt; i++) { const nc = r & 1; r = (r >> 1) | (cf << msb); cf = nc; }
        of = ((r >> msb) ^ (r >> (msb - 1))) & 1;
        this.flags = (this.flags & ~(CF | OF)) | cf | (of ? OF : 0);
        return r;
      }
      case 4: case 6: // SHL
        cf = cnt <= bits ? (v >> (bits - cnt)) & 1 : 0;
        r = cnt < 32 ? (v << cnt) & mask : 0;
        of = ((r >> msb) & 1) ^ cf;
        break;
      case 5: // SHR
        cf = cnt <= bits ? (v >> (cnt - 1)) & 1 : 0;
        of = (v >> msb) & 1;
        r = cnt < bits ? v >> cnt : 0;
        break;
      default: { // SAR
        const sv = w ? (v << 16) >> 16 : (v << 24) >> 24;
        const c = cnt > bits ? bits : cnt;
        cf = (sv >> (c - 1)) & 1;
        r = (sv >> c) & mask;
        of = 0;
      }
    }
    this.flags = (this.flags & ~ARITH) | cf | (of ? OF : 0) | this.szp(r, w);
    return r;
  }

  divErr() { this.intr(0); }

  // ---- string ops ----
  stringOp(op) {
    const w = op & 1;
    const r = this.r16, s = this.sreg;
    const d = (this.flags & DF) ? (w ? -2 : -1) : (w ? 2 : 1);
    const srcSeg = this.segOv >= 0 ? this.segOv : DS;
    const rep = this.rep;
    const base = op & 0xFE;
    if (rep && r[CX] === 0) return;
    for (;;) {
      switch (base) {
        case 0xA4: { // MOVS
          const sa = (s[srcSeg] << 4) + r[SI], da = (s[ES] << 4) + r[DI];
          if (w) this.ww(da, this.rw(sa)); else this.wb(da, this.rb(sa));
          r[SI] += d; r[DI] += d; break;
        }
        case 0xA6: { // CMPS
          const sa = (s[srcSeg] << 4) + r[SI], da = (s[ES] << 4) + r[DI];
          if (w) this.alu(7, this.rw(sa), this.rw(da), 1); else this.alu(7, this.rb(sa), this.rb(da), 0);
          r[SI] += d; r[DI] += d; break;
        }
        case 0xAA: { // STOS
          const da = (s[ES] << 4) + r[DI];
          if (w) this.ww(da, r[AX]); else this.wb(da, this.r8[0]);
          r[DI] += d; break;
        }
        case 0xAC: { // LODS
          const sa = (s[srcSeg] << 4) + r[SI];
          if (w) r[AX] = this.rw(sa); else this.r8[0] = this.rb(sa);
          r[SI] += d; break;
        }
        case 0xAE: { // SCAS
          const da = (s[ES] << 4) + r[DI];
          if (w) this.alu(7, r[AX], this.rw(da), 1); else this.alu(7, this.r8[0], this.rb(da), 0);
          r[DI] += d; break;
        }
        case 0x6C: { // INS
          const da = (s[ES] << 4) + r[DI];
          if (w) this.ww(da, this.bus.portIn(r[DX], 1)); else this.wb(da, this.bus.portIn(r[DX], 0));
          r[DI] += d; break;
        }
        case 0x6E: { // OUTS
          const sa = (s[srcSeg] << 4) + r[SI];
          if (w) this.bus.portOut(r[DX], this.rw(sa), 1); else this.bus.portOut(r[DX], this.rb(sa), 0);
          r[SI] += d; break;
        }
      }
      if (!rep) return;
      r[CX]--;
      if (base === 0xA6 || base === 0xAE) {
        const z = this.flags & ZF;
        if (rep === 0xF3 && !z) return;
        if (rep === 0xF2 && z) return;
      }
      if (r[CX] === 0) return;
    }
  }

  // ---- execute one instruction ----
  step() {
    this.segOv = -1; this.rep = 0;
    this.csStart = this.sreg[CS]; this.instrStart = this.ip;
    let op;
    for (;;) {
      op = this.fb();
      if (op === 0x26) this.segOv = ES;
      else if (op === 0x2E) this.segOv = CS;
      else if (op === 0x36) this.segOv = SS;
      else if (op === 0x3E) this.segOv = DS;
      else if (op === 0xF2 || op === 0xF3) this.rep = op;
      else if (op !== 0xF0) break;
    }
    const r = this.r16, r8 = this.r8, s = this.sreg;
    if (op < 0x40 && (op & 7) < 6) {
      const aop = op >> 3, form = op & 7, w = op & 1;
      switch (form) {
        case 0: case 1: { this.modrm(); const v = this.alu(aop, this.getRM(w), this.getReg(w), w); if (aop !== 7) this.setRM(w, v); return; }
        case 2: case 3: { this.modrm(); const v = this.alu(aop, this.getReg(w), this.getRM(w), w); if (aop !== 7) this.setReg(w, v); return; }
        case 4: { const v = this.alu(aop, r8[0], this.fb(), 0); if (aop !== 7) r8[0] = v; return; }
        case 5: { const v = this.alu(aop, r[AX], this.fw(), 1); if (aop !== 7) r[AX] = v; return; }
      }
    }
    switch (op) {
      case 0x06: this.push(s[ES]); return;
      case 0x07: s[ES] = this.pop(); return;
      case 0x0E: this.push(s[CS]); return;
      case 0x0F: s[CS] = this.pop(); return;
      case 0x16: this.push(s[SS]); return;
      case 0x17: s[SS] = this.pop(); this.inhibit = true; return;
      case 0x1E: this.push(s[DS]); return;
      case 0x1F: s[DS] = this.pop(); return;
      case 0x27: { // DAA
        let al = r8[0], cf = this.flags & 1, af = this.flags & AF;
        const old = al, oldcf = cf;
        if ((al & 0xF) > 9 || af) { al += 6; af = AF; cf = oldcf | (al > 0xFF ? 1 : 0); } else af = 0;
        if (old > 0x99 || oldcf) { al += 0x60; cf = 1; } else cf = 0;
        al &= 0xFF; r8[0] = al;
        this.flags = (this.flags & ~ARITH) | cf | af | this.szp(al, 0);
        return;
      }
      case 0x2F: { // DAS
        let al = r8[0], cf = this.flags & 1, af = this.flags & AF;
        const old = al, oldcf = cf;
        if ((al & 0xF) > 9 || af) { al -= 6; af = AF; cf = oldcf | (al < 0 ? 1 : 0); } else af = 0;
        if (old > 0x99 || oldcf) { al -= 0x60; cf = 1; } else cf = 0;
        al &= 0xFF; r8[0] = al;
        this.flags = (this.flags & ~ARITH) | cf | af | this.szp(al, 0);
        return;
      }
      case 0x37: { // AAA
        if ((r8[0] & 0xF) > 9 || (this.flags & AF)) { r[AX] = r[AX] + 0x106; this.flags |= AF | CF; } else this.flags &= ~(AF | CF);
        r8[0] &= 0xF; return;
      }
      case 0x3F: { // AAS
        if ((r8[0] & 0xF) > 9 || (this.flags & AF)) { r8[0] -= 6; r8[1] -= 1; this.flags |= AF | CF; } else this.flags &= ~(AF | CF);
        r8[0] &= 0xF; return;
      }
    }
    if (op >= 0x40 && op <= 0x47) { r[op & 7] = this.inc(r[op & 7], 1); return; }
    if (op >= 0x48 && op <= 0x4F) { r[op & 7] = this.dec(r[op & 7], 1); return; }
    if (op >= 0x50 && op <= 0x57) { if (op === 0x54) { this.push((r[SP] - 2) & 0xFFFF); } else this.push(r[op & 7]); return; }
    if (op >= 0x58 && op <= 0x5F) { const v = this.pop(); r[op & 7] = v; return; }
    if (op >= 0x70 && op <= 0x7F) { const d = this.fsb(); if (this.cond(op & 0xF)) this.ip = (this.ip + d) & 0xFFFF; return; }
    if (op >= 0x91 && op <= 0x97) { const t = r[AX]; r[AX] = r[op & 7]; r[op & 7] = t; return; }
    if (op >= 0xB0 && op <= 0xB7) { r8[R8[op & 7]] = this.fb(); return; }
    if (op >= 0xB8 && op <= 0xBF) { r[op & 7] = this.fw(); return; }
    if (op >= 0xD8 && op <= 0xDF) { this.modrm(); return; } // no FPU
    switch (op) {
      case 0x60: { const sp = r[SP]; this.push(r[AX]); this.push(r[CX]); this.push(r[DX]); this.push(r[BX]); this.push(sp); this.push(r[BP]); this.push(r[SI]); this.push(r[DI]); return; }
      case 0x61: { r[DI] = this.pop(); r[SI] = this.pop(); r[BP] = this.pop(); this.pop(); r[BX] = this.pop(); r[DX] = this.pop(); r[CX] = this.pop(); r[AX] = this.pop(); return; }
      case 0x62: { this.modrm(); const v = (this.getReg(1) << 16) >> 16; const lo = (this.rw(this.ea) << 16) >> 16, hi = (this.rw(this.eaW2()) << 16) >> 16; if (v < lo || v > hi) { this.ip = this.instrStart; this.intr(5); } return; }
      case 0x68: this.push(this.fw()); return;
      case 0x6A: this.push(this.fsb() & 0xFFFF); return;
      case 0x69: case 0x6B: {
        this.modrm();
        const a = (this.getRM16() << 16) >> 16;
        const b = op === 0x69 ? (this.fw() << 16) >> 16 : this.fsb();
        const p = a * b; const res = p & 0xFFFF;
        this.setReg(1, res);
        const ov = p !== ((res << 16) >> 16);
        this.flags = (this.flags & ~(CF | OF)) | (ov ? CF | OF : 0);
        return;
      }
      case 0x6C: case 0x6D: case 0x6E: case 0x6F: this.stringOp(op); return;
      case 0x80: case 0x81: case 0x82: case 0x83: {
        const w = op & 1; this.modrm();
        const a = this.getRM(w);
        const b = op === 0x81 ? this.fw() : op === 0x83 ? (this.fsb() & 0xFFFF) : this.fb();
        const v = this.alu(this.reg, a, b, w);
        if (this.reg !== 7) this.setRM(w, v);
        return;
      }
      case 0x84: case 0x85: { const w = op & 1; this.modrm(); this.logicFlags(this.getRM(w) & this.getReg(w), w); return; }
      case 0x86: case 0x87: { const w = op & 1; this.modrm(); const a = this.getRM(w); this.setRM(w, this.getReg(w)); this.setReg(w, a); return; }
      case 0x88: case 0x89: { const w = op & 1; this.modrm(); this.setRM(w, this.getReg(w)); return; }
      case 0x8A: case 0x8B: { const w = op & 1; this.modrm(); this.setReg(w, this.getRM(w)); return; }
      case 0x8C: this.modrm(); this.setRM16(s[this.reg & 3]); return;
      case 0x8D: this.modrm(); r[this.reg] = this.eaOff; return;
      case 0x8E: this.modrm(); s[this.reg & 3] = this.getRM16(); if ((this.reg & 3) === SS) this.inhibit = true; return;
      case 0x8F: { this.modrm(); const v = this.pop(); this.setRM16(v); return; }
      case 0x90: return;
      case 0x98: r[AX] = (r8[0] << 24) >> 24; return;
      case 0x99: r[DX] = (r[AX] & 0x8000) ? 0xFFFF : 0; return;
      case 0x9A: { const o = this.fw(), sg = this.fw(); this.push(s[CS]); this.push(this.ip); s[CS] = sg; this.ip = o; return; }
      case 0x9B: return;
      case 0x9C: this.push(this.getFlags()); return;
      case 0x9D: this.setFlags(this.pop()); return;
      case 0x9E: this.flags = (this.flags & ~0xD5) | (r8[1] & 0xD5); return;
      case 0x9F: r8[1] = this.getFlags() & 0xFF; return;
      case 0xA0: { const o = this.fw(); r8[0] = this.rb((s[this.segOv >= 0 ? this.segOv : DS] << 4) + o); return; }
      case 0xA1: { const o = this.fw(); r[AX] = this.rw((s[this.segOv >= 0 ? this.segOv : DS] << 4) + o); return; }
      case 0xA2: { const o = this.fw(); this.wb((s[this.segOv >= 0 ? this.segOv : DS] << 4) + o, r8[0]); return; }
      case 0xA3: { const o = this.fw(); this.ww((s[this.segOv >= 0 ? this.segOv : DS] << 4) + o, r[AX]); return; }
      case 0xA4: case 0xA5: case 0xA6: case 0xA7: case 0xAA: case 0xAB: case 0xAC: case 0xAD: case 0xAE: case 0xAF:
        this.stringOp(op); return;
      case 0xA8: this.logicFlags(r8[0] & this.fb(), 0); return;
      case 0xA9: this.logicFlags(r[AX] & this.fw(), 1); return;
      case 0xC0: case 0xC1: case 0xD0: case 0xD1: case 0xD2: case 0xD3: {
        const w = op & 1; this.modrm();
        const v = this.getRM(w);
        const cnt = op <= 0xC1 ? this.fb() : (op <= 0xD1 ? 1 : r8[2]);
        this.setRM(w, this.shift(this.reg, v, cnt, w));
        return;
      }
      case 0xC2: { const n = this.fw(); this.ip = this.pop(); r[SP] += n; return; }
      case 0xC3: this.ip = this.pop(); return;
      case 0xC4: case 0xC5: { this.modrm(); r[this.reg] = this.rw(this.ea); s[op === 0xC4 ? ES : DS] = this.rw(this.eaW2()); return; }
      case 0xC6: this.modrm(); this.setRM8(this.fb()); return;
      case 0xC7: this.modrm(); this.setRM16(this.fw()); return;
      case 0xC8: { // ENTER
        const size = this.fw(), level = this.fb() & 0x1F;
        this.push(r[BP]);
        const fp = r[SP];
        for (let i = 1; i < level; i++) { r[BP] -= 2; this.push(this.rw((s[SS] << 4) + r[BP])); }
        if (level > 0) this.push(fp);
        r[BP] = fp; r[SP] -= size;
        return;
      }
      case 0xC9: r[SP] = r[BP]; r[BP] = this.pop(); return;
      case 0xCA: { const n = this.fw(); this.ip = this.pop(); s[CS] = this.pop(); r[SP] += n; return; }
      case 0xCB: this.ip = this.pop(); s[CS] = this.pop(); return;
      case 0xCC: this.intr(3); return;
      case 0xCD: this.intr(this.fb()); return;
      case 0xCE: if (this.flags & OF) this.intr(4); return;
      case 0xCF: this.ip = this.pop(); s[CS] = this.pop(); this.setFlags(this.pop()); return;
      case 0xD4: { const b = this.fb(); if (b === 0) { this.divErr(); return; } const al = r8[0]; r8[1] = (al / b) | 0; r8[0] = al % b; this.logicFlags(r8[0], 0); return; }
      case 0xD5: { const b = this.fb(); r8[0] = (r8[0] + r8[1] * b) & 0xFF; r8[1] = 0; this.logicFlags(r8[0], 0); return; }
      case 0xD6: r8[0] = (this.flags & 1) ? 0xFF : 0; return;
      case 0xD7: r8[0] = this.rb((s[this.segOv >= 0 ? this.segOv : DS] << 4) + ((r[BX] + r8[0]) & 0xFFFF)); return;
      case 0xE0: case 0xE1: case 0xE2: {
        const d = this.fsb(); r[CX]--;
        let t = r[CX] !== 0;
        if (op === 0xE0) t = t && !(this.flags & ZF); else if (op === 0xE1) t = t && !!(this.flags & ZF);
        if (t) this.ip = (this.ip + d) & 0xFFFF;
        return;
      }
      case 0xE3: { const d = this.fsb(); if (r[CX] === 0) this.ip = (this.ip + d) & 0xFFFF; return; }
      case 0xE4: r8[0] = this.bus.portIn(this.fb(), 0); return;
      case 0xE5: r[AX] = this.bus.portIn(this.fb(), 1); return;
      case 0xE6: this.bus.portOut(this.fb(), r8[0], 0); return;
      case 0xE7: this.bus.portOut(this.fb(), r[AX], 1); return;
      case 0xE8: { const d = this.fw(); this.push(this.ip); this.ip = (this.ip + d) & 0xFFFF; return; }
      case 0xE9: { const d = this.fw(); this.ip = (this.ip + d) & 0xFFFF; return; }
      case 0xEA: { const o = this.fw(), sg = this.fw(); this.ip = o; s[CS] = sg; return; }
      case 0xEB: { const d = this.fsb(); this.ip = (this.ip + d) & 0xFFFF; return; }
      case 0xEC: r8[0] = this.bus.portIn(r[DX], 0); return;
      case 0xED: r[AX] = this.bus.portIn(r[DX], 1); return;
      case 0xEE: this.bus.portOut(r[DX], r8[0], 0); return;
      case 0xEF: this.bus.portOut(r[DX], r[AX], 1); return;
      case 0xF1: this.bus.hle(this.fb()); return; // emulator trap (BIOS)
      case 0xF4: this.halted = true; return;
      case 0xF5: this.flags ^= CF; return;
      case 0xF6: case 0xF7: this.group3(op & 1); return;
      case 0xF8: this.flags &= ~CF; return;
      case 0xF9: this.flags |= CF; return;
      case 0xFA: this.flags &= ~IF; return;
      case 0xFB: this.flags |= IF; this.inhibit = true; return;
      case 0xFC: this.flags &= ~DF; return;
      case 0xFD: this.flags |= DF; return;
      case 0xFE: {
        this.modrm();
        if (this.reg === 0) this.setRM8(this.inc(this.getRM8(), 0));
        else if (this.reg === 1) this.setRM8(this.dec(this.getRM8(), 0));
        return;
      }
      case 0xFF: {
        this.modrm();
        switch (this.reg) {
          case 0: this.setRM16(this.inc(this.getRM16(), 1)); return;
          case 1: this.setRM16(this.dec(this.getRM16(), 1)); return;
          case 2: { const t = this.getRM16(); this.push(this.ip); this.ip = t; return; }
          case 3: { const o = this.rw(this.ea), sg = this.rw(this.eaW2()); this.push(s[CS]); this.push(this.ip); this.ip = o; s[CS] = sg; return; }
          case 4: this.ip = this.getRM16(); return;
          case 5: { this.ip = this.rw(this.ea); s[CS] = this.rw(this.eaW2()); return; }
          default: this.push(this.getRM16()); return;
        }
      }
    }
    // undefined opcode: treat as NOP (8086 behaviour is varied)
    if (this.bus.onBadOpcode) this.bus.onBadOpcode(op, this.csStart, this.instrStart);
  }

  cond(c) {
    const f = this.flags;
    let t;
    switch (c >> 1) {
      case 0: t = f & OF; break;
      case 1: t = f & CF; break;
      case 2: t = f & ZF; break;
      case 3: t = f & (CF | ZF); break;
      case 4: t = f & SF; break;
      case 5: t = f & PF; break;
      case 6: t = (!(f & SF)) !== (!(f & OF)); break;
      default: t = (f & ZF) || ((!(f & SF)) !== (!(f & OF))); break;
    }
    t = !!t;
    return (c & 1) ? !t : t;
  }

  group3(w) {
    this.modrm();
    const r = this.r16, r8 = this.r8;
    const v = this.getRM(w);
    switch (this.reg) {
      case 0: case 1: this.logicFlags(v & (w ? this.fw() : this.fb()), w); return;
      case 2: this.setRM(w, (~v) & (w ? 0xFFFF : 0xFF)); return;
      case 3: { const res = this.alu(5, 0, v, w); this.setRM(w, res); this.setFlag(CF, v !== 0); return; }
      case 4: { // MUL
        if (w) { const p = r[AX] * v; r[AX] = p & 0xFFFF; r[DX] = Math.floor(p / 65536) & 0xFFFF; this.setFlag(CF | OF, r[DX] !== 0); this.setFlag(ZF, r[AX] === 0); }
        else { const p = r8[0] * v; r[AX] = p; this.setFlag(CF | OF, r8[1] !== 0); this.setFlag(ZF, r8[0] === 0); }
        return;
      }
      case 5: { // IMUL
        if (w) { const p = ((r[AX] << 16) >> 16) * ((v << 16) >> 16); r[AX] = p & 0xFFFF; r[DX] = (p >> 16) & 0xFFFF; this.setFlag(CF | OF, p !== ((p << 16) >> 16)); }
        else { const p = ((r8[0] << 24) >> 24) * ((v << 24) >> 24); r[AX] = p & 0xFFFF; this.setFlag(CF | OF, p !== ((p << 24) >> 24)); }
        return;
      }
      case 6: { // DIV
        if (v === 0) { this.divErr(); return; }
        if (w) { const n = r[DX] * 65536 + r[AX]; const q = Math.floor(n / v); if (q > 0xFFFF) { this.divErr(); return; } r[DX] = n % v; r[AX] = q; }
        else { const n = r[AX]; const q = Math.floor(n / v); if (q > 0xFF) { this.divErr(); return; } r8[1] = n % v; r8[0] = q; }
        return;
      }
      default: { // IDIV
        if (v === 0) { this.divErr(); return; }
        if (w) {
          const n = ((r[DX] << 16) | r[AX]) | 0, d = (v << 16) >> 16;
          const q = Math.trunc(n / d);
          if (q > 32767 || q < -32768) { this.divErr(); return; }
          r[AX] = q & 0xFFFF; r[DX] = (n - q * d) & 0xFFFF;
        } else {
          const n = (r[AX] << 16) >> 16, d = (v << 24) >> 24;
          const q = Math.trunc(n / d);
          if (q > 127 || q < -128) { this.divErr(); return; }
          r8[0] = q & 0xFF; r8[1] = (n - q * d) & 0xFF;
        }
      }
    }
  }
}
if (typeof module !== 'undefined') module.exports = { CPU, PARITY };
