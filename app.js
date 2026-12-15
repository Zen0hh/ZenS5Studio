(() => {
  'use strict';

  const D = window.S5_DATA;
  const L = D.PB2.layout;
  const UI = D.PB2.ui_wl;
  const TB = D.PB2.tables;
  const RS = D.PB2.res;
  const T4 = D.PB2.t4_str;
  const DS = D.PB2.desc;

  const $ = id => document.getElementById(id);
  const hex4 = v => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(4, '0');
  const hex8 = v => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');

  const PRESETS_KEY = 's5_studio_custom_presets_v1';
  const BUILTIN_PRESETS = [
    {
      id: 'builtin_6k24',
      name: '6K Open Gate 24p',
      builtin: true,
      state: {
        region: 'ntsc', ogFps: '24.00p', lookNr0: false, resKey: '6k', ogBr: '200m',
        scope24: true, sc24Fps: '24.00p', sc24Res: '6k_scope', sc24Br: '200m',
        scope48: false, og24: false, og48: false, s35_48: false,
        true24_c4k: true, true24_4k: true, ana4kLg: false, hdmi1080: false, allI: false,
      },
    },
    {
      id: 'builtin_film_nr0',
      name: '0% NR Film + 3K 60p',
      builtin: true,
      state: {
        region: 'ntsc', ogFps: '24.00p', lookNr0: true, resKey: '6k', ogBr: '200m',
        scope24: true, sc24Fps: '24.00p', sc24Res: '6k_scope', sc24Br: '200m',
        scope48: false, og24: true, og24Br: '200m', og48: true, og48Fps: 'both', og48Br: '200m',
        s35_48: false, true24_c4k: true, true24_4k: true, ana4kLg: false, hdmi1080: false, allI: false,
      },
    },
    {
      id: 'builtin_pal25',
      name: 'PAL 25p Open Gate',
      builtin: true,
      state: {
        region: 'pal', ogFps: '24.00p', lookNr0: false, resKey: '6k', ogBr: '200m',
        scope24: true, sc24Fps: '24.00p', sc24Res: '6k_scope', sc24Br: '200m',
        scope48: false, og24: true, og24Br: '200m', og48: true, og48Fps: 'both', og48Br: '200m',
        s35_48: false, true24_c4k: false, true24_4k: false, ana4kLg: false, hdmi1080: false, allI: false,
      },
    },
  ];

  // ARM Thumb-2 encoders
  function encodeMovw(rd, imm16) {
    const imm4 = (imm16 >>> 12) & 0xF, i = (imm16 >>> 11) & 1;
    const imm3 = (imm16 >>> 8) & 7, imm8 = imm16 & 0xFF;
    return [0xF240 | (i << 10) | imm4, (imm3 << 12) | ((rd & 0xF) << 8) | imm8];
  }
  function encodeBw(pcAddr, targetAddr) {
    const off = targetAddr - (pcAddr + 4);
    if ((off & 1) !== 0 || off < -16777216 || off > 16777214) throw new Error('B.W out of range');
    const s = (off >>> 24) & 1, i1 = (off >>> 23) & 1, i2 = (off >>> 22) & 1;
    const j1 = (i1 ^ 1) ^ s, j2 = (i2 ^ 1) ^ s;
    return [0xF000 | (s << 10) | ((off >>> 12) & 0x3FF), 0x9000 | (j1 << 13) | (j2 << 11) | ((off >>> 1) & 0x7FF)];
  }
  function encodeBl(pcAddr, targetAddr) {
    const off = targetAddr - (pcAddr + 4);
    if ((off & 1) !== 0 || off < -16777216 || off > 16777214) throw new Error('BL out of range');
    const s = (off >>> 24) & 1, i1 = (off >>> 23) & 1, i2 = (off >>> 22) & 1;
    const j1 = (i1 ^ 1) ^ s, j2 = (i2 ^ 1) ^ s;
    return [0xF000 | (s << 10) | ((off >>> 12) & 0x3FF), 0xD000 | (j1 << 13) | (j2 << 11) | ((off >>> 1) & 0x7FF)];
  }
  function encBcond(pc, target, cond) {
    const off = target - (pc + 4);
    if ((off & 1) !== 0 || off < -256 || off > 254) throw new Error('B.cond range ' + off);
    return 0xD000 | ((cond & 0xF) << 8) | ((off >>> 1) & 0xFF);
  }
  function encB(pc, target) {
    const off = target - (pc + 4);
    if ((off & 1) !== 0 || off < -2048 || off > 2046) throw new Error('B.N range ' + off);
    return 0xE000 | ((off >>> 1) & 0x7FF);
  }
  function encLdrPc(pc, target, rt) {
    const off = target - ((pc + 4) & ~3);
    if (off < 0 || off > 1020 || (off & 3) !== 0) throw new Error('ldr_pc range ' + off);
    return 0x4800 | (rt << 8) | (off >> 2);
  }

  function buildRuntimeHooks(
    scope24En, scope24Aspect, scope48En, scope48Aspect,
    scope24Qid = 0xF1, scope24Fw = 5952, scope24Fh = 2432, scope48Qid = 0x9B, scope48H = 1600,
    og48En = false, ogc4kList = []
  ) {
    const base = L.HOOKS_CACHED_BASE, labels = {};
    const normOgc4k = ogc4kList.map(r =>
      r.length === 3
        ? [r[0] & 0xFF, r[1].map(x => x & 0xFF), r[2] & 0xFF]
        : [r[0] & 0xFF, [r[1] & 0xFF, r[2] & 0xFF], r[3] & 0xFF]
    );
    const c4kQids = normOgc4k.map(r => r[0]);
    const ogc4kEn = c4kQids.length > 0;
    const anyOg = og48En || ogc4kEn;
    const ogQids = (og48En ? [0x9D] : []).concat(c4kQids);
    let hws = [];
    for (let pass = 0; pass < 2; pass++) {
      hws = [];
      const cur = () => base + hws.length * 2;
      const mark = n => { labels[n] = cur(); };
      const lbl = n => (n in labels) ? labels[n] : ((cur() + 8) & ~3);
      const e16 = v => hws.push(v & 0xFFFF);
      const e32 = (hw0, hw1) => hws.push(hw0 & 0xFFFF, hw1 & 0xFFFF);
      const eu32 = v => hws.push(v & 0xFFFF, (v >>> 16) & 0xFFFF);
      const emitMatchAny = (reg, qids, hitLbl, missLbl) => {
        for (let idx = 0; idx < qids.length; idx++) {
          e16(0x2800 | ((reg & 7) << 8) | (qids[idx] & 0xFF));
          if (idx + 1 < qids.length) e16(encBcond(cur(), lbl(hitLbl), 0));
          else e16(encBcond(cur(), lbl(missLbl), 1));
        }
      };

      mark('hook_lut');
      e16(0x4602);
      e16(encLdrPc(cur(), lbl('c_lut'), 1)); e32(0xF851, 0x0020);
      e16(0xB501); e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e16(0x4601); e32(0xE8BD, 0x4001);
      if (scope24En) {
        const scope24LutIdx = (scope24Qid === 0xF3) ? 0x25 : 0x26;
        e16(0x2900 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('lut_chk48'), 1));
        e16(0x2A00 | scope24LutIdx); e16(encBcond(cur(), lbl('lut_ret'), 1));
        e16(0x200B); e16(0x4770);
      }
      mark('lut_chk48');
      if (scope48En) {
        e16(0x2900 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl(anyOg ? 'lut_chkog' : 'lut_ret'), 1));
        e16(0x280D); e16(encBcond(cur(), lbl('lut_ret'), 1));
        e16(0x200B);
        if (anyOg) e16(0x4770);
      }
      if (anyOg) {
        mark('lut_chkog');
        emitMatchAny(1, ogQids, 'lut_og_m18', 'lut_ret');
        mark('lut_og_m18');
        e16(0x2812); e16(encBcond(cur(), lbl('lut_ret'), 1));
        e16(0x2007);
      }
      mark('lut_ret'); e16(0x4770);

      if (anyOg) {
        const w2Rules = (og48En ? [[0x9D, [0x22, 0x42], 0x2E]] : []).concat(normOgc4k);
        mark('hook_w2');
        e16(0x5808); e16(0x4602);
        e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
        for (let idx = 0; idx < w2Rules.length; idx++) {
          const [rq, ins, tgt] = w2Rules[idx];
          const nxt = (idx + 1 < w2Rules.length) ? `w2_r${idx + 1}` : 'w2_ret';
          mark(`w2_r${idx}`);
          e16(0x2800 | (rq & 0xFF)); e16(encBcond(cur(), lbl(nxt), 1));
          for (let k = 0; k < ins.length - 1; k++) {
            e16(0x2A00 | ins[k]); e16(encBcond(cur(), lbl(`w2_s${idx}`), 0));
          }
          e16(0x2A00 | ins[ins.length - 1]); e16(encBcond(cur(), lbl('w2_ret'), 1));
          mark(`w2_s${idx}`);
          e16(0x2200 | (tgt & 0xFF));
          if (idx + 1 < w2Rules.length) e16(encB(cur(), lbl('w2_ret')));
        }
        mark('w2_ret'); e16(0x4610); e16(0xBD38);
      }

      mark('hook_lv');
      e16(0xB50D);
      e16(encLdrPc(cur(), lbl('c_uist'), 2)); e16(0x8812);
      e16(0x0B12); e16(0x2A01); e16(encBcond(cur(), lbl('lv_done'), 1));
      e16(encLdrPc(cur(), lbl('c_169'), 2)); e16(0x4291); e16(encBcond(cur(), lbl('lv_is_vid'), 0));
      e16(encLdrPc(cur(), lbl('c_256'), 2)); e16(0x4291);
      e16(encBcond(cur(), lbl('lv_done'), 1));
      mark('lv_is_vid');
      e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e16(0x4602);
      if (scope24En && scope24Aspect) {
        e16(0x2A00 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('lv_chk48'), 1));
        e16(encLdrPc(cur(), lbl('c_asp24'), 1)); e16(encB(cur(), lbl('lv_done')));
      }
      mark('lv_chk48');
      if (scope48En && scope48Aspect) {
        e16(0x2A00 | (scope48Qid & 0xFF));
        const nxtLv = anyOg ? 'lv_chkog' : 'lv_done';
        e16(encBcond(cur(), lbl(nxtLv), 1));
        e16(encLdrPc(cur(), lbl('c_asp48'), 1));
        if (anyOg) e16(encB(cur(), lbl('lv_done')));
      }
      if (anyOg) {
        mark('lv_chkog');
        emitMatchAny(2, ogQids, 'lv_set32', 'lv_done');
        mark('lv_set32');
        e16(encLdrPc(cur(), lbl('c_asp32'), 1));
      }
      mark('lv_done');
      e32(0xE8BD, 0x400D); e32(0xE92D, 0x41F0); e32(...encodeBw(cur(), 0x0679FA9E));

      if (cur() & 3) e16(0xBF00);
      mark('c_lut');   eu32(0x06FB0820);
      mark('c_uist');  eu32(0x08A9288C);
      mark('c_169');   eu32(0x00090010);
      mark('c_256');   eu32(0x00870100);
      if (scope24En && scope24Aspect) { mark('c_asp24'); eu32(scope24Aspect); }
      if (scope48En && scope48Aspect) { mark('c_asp48'); eu32(scope48Aspect); }
      if (anyOg) { mark('c_asp32'); eu32(0x00020003); }

      if (scope24En || scope48En || anyOg) {
        const emitCropHook = (name, wReg, hReg, preInst, postInst, resumeAddr) => {
          mark(name);
          if (preInst) e32(preInst[0], preInst[1]);
          e16(0xB50C); e16(0xB401);
          e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          e16(0x4602); e16(0xBC01);
          const nextAfter = stage => {
            const order = [['s24', scope24En], ['s48', scope48En], ['og48', og48En], ['ogc4k', ogc4kEn]];
            let seen = false;
            for (const [k, en] of order) { if (seen && en) return `${name}_chk_${k}`; if (k === stage) seen = true; }
            return `${name}_done`;
          };
          if (scope24En) {
            mark(`${name}_chk_s24`);
            e16(0x2A00 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl(nextAfter('s24')), 1));
            e32(...encodeMovw(3, 5888)); e16(0x4298 | wReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e32(...encodeMovw(3, 3312)); e16(0x4298 | hReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e16(encB(cur(), lbl(`${name}_set_cs`)));
          }
          if (scope48En) {
            mark(`${name}_chk_s48`);
            e16(0x2A00 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl(nextAfter('s48')), 1));
            e32(...encodeMovw(3, 3984)); e16(0x4298 | wReg); e16(encBcond(cur(), lbl(`${name}_s48_c4k`), 1));
            e32(...encodeMovw(3, 2240)); e16(0x4298 | hReg); e16(encBcond(cur(), lbl(`${name}_set_cs`), 0));
            mark(`${name}_s48_c4k`);
            e32(...encodeMovw(3, 4128)); e16(0x4298 | wReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e32(...encodeMovw(3, 2176)); e16(0x4298 | hReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e16(encB(cur(), lbl(`${name}_set_cs`)));
          }
          if (og48En) {
            mark(`${name}_chk_og48`);
            e16(0x2A9D); e16(encBcond(cur(), lbl(nextAfter('og48')), 1));
            e32(...encodeMovw(3, 3984)); e16(0x4298 | wReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e32(...encodeMovw(3, 2240)); e16(0x4298 | hReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e16(encB(cur(), lbl(`${name}_set_og`)));
          }
          if (ogc4kEn) {
            mark(`${name}_chk_ogc4k`);
            emitMatchAny(2, c4kQids, `${name}_ogc4k_wh`, nextAfter('ogc4k'));
            mark(`${name}_ogc4k_wh`);
            e32(...encodeMovw(3, 4128)); e16(0x4298 | wReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e32(...encodeMovw(3, 2176)); e16(0x4298 | hReg); e16(encBcond(cur(), lbl(`${name}_done`), 1));
            e16(encB(cur(), lbl(`${name}_set_og`)));
          }
          if (anyOg) {
            mark(`${name}_set_og`);
            e32(...encodeMovw(wReg, 6000)); e32(...encodeMovw(hReg, 4000));
            if (scope24En || scope48En) e16(encB(cur(), lbl(`${name}_done`)));
          }
          if (scope24En || scope48En) {
            mark(`${name}_set_cs`);
            e32(...encodeMovw(wReg, 6000)); e32(...encodeMovw(hReg, 2436));
          }
          mark(`${name}_done`);
          e32(0xE8BD, 0x400C);
          if (postInst) e32(postInst[0], postInst[1]);
          e32(...encodeBw(cur(), resumeAddr));
        };
        emitCropHook('hook_59k_crop',  0, 1, [0xE9D5, 0x0146], null,             0x0653D244);
        emitCropHook('hook_59k_crop2', 1, 0, [0xE9D0, 0x1046], null,             0x0653DB80);
        emitCropHook('hook_59k_crop3', 0, 1, null,             [0xE9C5, 0x0100], 0x0653D6D4);

        if (og48En) {
          mark('hook_ff3k_crop');
          e16(0xB504); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          e16(0x289D); e16(encBcond(cur(), lbl('ff3k_stk'), 1));
          e32(...encodeMovw(1, 6000)); e32(...encodeMovw(0, 4000)); e16(encB(cur(), lbl('ff3k_end')));
          mark('ff3k_stk'); e32(...encodeMovw(1, 3984)); e32(...encodeMovw(0, 2240));
          mark('ff3k_end'); e32(0xE8BD, 0x4004); e32(...encodeBw(cur(), 0x0653D64C));
        }

        if (scope24En || scope48En) {
          mark('hook_m11_vstart');
          e16(0xB502); e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e32(0xE8BD, 0x4002);
          if (scope24En) { e16(0x2800 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('m11_vs_zero'), 0)); }
          if (scope48En) { e16(0x2800 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl('m11_vs_zero'), 0)); }
          e32(0xF8D8, 0x0054); e32(...encodeBw(cur(), 0x06709AAC));
          mark('m11_vs_zero');
          e16(0x2000); e32(...encodeBw(cur(), 0x06709AAC));
        }
      }

      if (scope24En) {
        mark('hook_s3_59k');
        e16(0xB502); e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e32(0xE8BD, 0x4002);
        e16(0x2800 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('s3_59k_stk'), 1));
        e32(...encodeMovw(0, scope24Fw)); e16(0x6028); e32(...encodeMovw(0, scope24Fh)); e32(...encodeBw(cur(), 0x0656E0EE));
        mark('s3_59k_stk');
        e32(...encodeMovw(0, 5888)); e16(0x6028); e32(...encodeMovw(0, 3312)); e32(...encodeBw(cur(), 0x0656E0EE));

        mark('hook_s4_59k');
        e16(0xB502); e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e32(0xE8BD, 0x4002);
        e16(0x2800 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('s4_59k_stk'), 1));
        e32(...encodeMovw(0, scope24Fw)); e16(0x8010); e32(...encodeMovw(0, scope24Fh)); e16(0x8050); e32(...encodeBw(cur(), 0x066DF8A2));
        mark('s4_59k_stk');
        e32(...encodeMovw(0, 5888)); e16(0x8010); e32(...encodeMovw(0, 3312)); e16(0x8050); e32(...encodeBw(cur(), 0x066DF8A2));

        mark('hook_vcl_59k');
        e16(0xB403); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
        e16(0x2800 | (scope24Qid & 0xFF)); e16(encBcond(cur(), lbl('vcl_59k_stk'), 1));
        e32(...encodeMovw(14, scope24Fw)); e32(...encodeMovw(11, scope24Fh)); e16(encB(cur(), lbl('vcl_59k_end')));
        mark('vcl_59k_stk');
        e32(...encodeMovw(14, 5888)); e32(...encodeMovw(11, 3312));
        mark('vcl_59k_end');
        e32(0xF381, 0x8800); e16(0xBC03); e32(...encodeBw(cur(), 0x077C1EA6));
      }

      const emitCondMovwMulti = (name, rd, stockVal, pairs, resumeAddr) => {
        mark(name);
        e16(0xB503); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
        for (let idx = 0; idx < pairs.length; idx++) {
          const [mq, mv] = pairs[idx];
          const nxt = (idx + 1 < pairs.length) ? `${name}_p${idx + 1}` : `${name}_stk`;
          mark(`${name}_p${idx}`);
          e16(0x2800 | (mq & 0xFF)); e16(encBcond(cur(), lbl(nxt), 1));
          e32(...encodeMovw(rd, mv)); e16(encB(cur(), lbl(`${name}_end`)));
        }
        mark(`${name}_stk`); e32(...encodeMovw(rd, stockVal));
        mark(`${name}_end`); e32(0xF381, 0x8800); e32(0xE8BD, 0x4003); e32(...encodeBw(cur(), resumeAddr));
      };

      if (scope48En || anyOg) {
        if (scope48En || ogc4kEn) {
          mark('hook_c4k_crop');
          e16(0xB502); e32(...encodeBl(cur(), lbl('get_eff_mov_qid'))); e32(0xE8BD, 0x4002);
          if (scope48En) {
            e16(0x2800 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl(ogc4kEn ? 'c4k_crop_og' : 'c4k_crop_stk'), 1));
            e32(...encodeMovw(0, 6000)); e16(0x6020); e32(...encodeMovw(0, 2436)); e16(0x6060); e32(...encodeBw(cur(), 0x0653D23E));
          }
          if (ogc4kEn) {
            mark('c4k_crop_og');
            emitMatchAny(0, c4kQids, 'c4k_crop_og_set', 'c4k_crop_stk');
            mark('c4k_crop_og_set');
            e32(...encodeMovw(0, 6000)); e16(0x6020); e32(...encodeMovw(0, 4000)); e16(0x6060); e32(...encodeBw(cur(), 0x0653D23E));
          }
          mark('c4k_crop_stk');
          e32(...encodeMovw(0, 4128)); e16(0x6020); e32(...encodeMovw(0, 2176)); e16(0x6060); e32(...encodeBw(cur(), 0x0653D23E));
        }

        const hPairs = [];
        if (scope48En) hPairs.push([scope48Qid, scope48H]);
        if (og48En)    hPairs.push([0x9D, 1920]);
        for (const q of c4kQids) hPairs.push([q, 1920]);
        emitCondMovwMulti('hook_s3_h', 7,  2160, hPairs, 0x0656E02A);
        emitCondMovwMulti('hook_s4_h', 10, 2160, hPairs, 0x066DF86A);

        if (og48En) {
          mark('hook_sel_wh');
          e16(0xB503); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          e32(...encodeMovw(4, 3840)); e32(...encodeMovw(11, 2160));
          if (scope48En) {
            e16(0x2800 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl('sel_wh_og48'), 1));
            e32(...encodeMovw(11, scope48H)); e16(encB(cur(), lbl('sel_wh_end')));
          }
          mark('sel_wh_og48');
          e16(0x289D); e16(encBcond(cur(), lbl(ogc4kEn ? 'sel_wh_ogc4k' : 'sel_wh_end'), 1));
          e32(...encodeMovw(4, 2880)); e32(...encodeMovw(11, 1920));
          if (ogc4kEn) {
            e16(encB(cur(), lbl('sel_wh_end')));
            mark('sel_wh_ogc4k');
            emitMatchAny(0, c4kQids, 'sel_wh_ogc4k_set', 'sel_wh_end');
            mark('sel_wh_ogc4k_set');
            e32(...encodeMovw(11, 1920));
          }
          mark('sel_wh_end'); e32(0xF381, 0x8800); e32(0xE8BD, 0x4003); e32(...encodeBw(cur(), 0x06794EB8));

          mark('hook_vcl_wh');
          e16(0xB503); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          e32(...encodeMovw(2, 1080)); e32(...encodeMovw(6, 1920));
          if (scope48En) {
            e16(0x2800 | (scope48Qid & 0xFF)); e16(encBcond(cur(), lbl('vcl_wh_og48'), 1));
            e32(...encodeMovw(2, scope48H >>> 1)); e16(encB(cur(), lbl('vcl_wh_end')));
          }
          mark('vcl_wh_og48');
          e16(0x289D); e16(encBcond(cur(), lbl(ogc4kEn ? 'vcl_wh_ogc4k' : 'vcl_wh_end'), 1));
          e32(...encodeMovw(2, 960)); e32(...encodeMovw(6, 1440));
          if (ogc4kEn) {
            e16(encB(cur(), lbl('vcl_wh_end')));
            mark('vcl_wh_ogc4k');
            emitMatchAny(0, c4kQids, 'vcl_wh_ogc4k_set', 'vcl_wh_end');
            mark('vcl_wh_ogc4k_set');
            e32(...encodeMovw(2, 960));
          }
          mark('vcl_wh_end'); e32(0xF381, 0x8800); e32(0xE8BD, 0x4003); e32(...encodeBw(cur(), 0x077C1828));

          for (const [wname, wres] of [['hook_s3_w', 0x0656E030], ['hook_s4_w', 0x066DF8EA]]) {
            mark(wname);
            e16(0xB502); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
            e16(0x289D); e16(encBcond(cur(), lbl(`${wname}_stk`), 1));
            e32(...encodeMovw(0, 2880)); e16(encB(cur(), lbl(`${wname}_end`)));
            mark(`${wname}_stk`); e32(...encodeMovw(0, 3840));
            mark(`${wname}_end`); e32(0xF381, 0x8800); e32(0xE8BD, 0x4002); e32(...encodeBw(cur(), wres));
          }
        } else {
          const vPairs = hPairs.map(([mq, mv]) => [mq, mv >>> 1]);
          emitCondMovwMulti('hook_sel_h', 11, 2160, hPairs, 0x06794EB8);
          emitCondMovwMulti('hook_vcl_h', 2,  1080, vPairs, 0x077C1824);
        }

        if (ogc4kEn) {
          for (const [wname, wres] of [['hook_s3_c4k_w', 0x0656E062], ['hook_s4_c4k_w', 0x066DF942]]) {
            mark(wname);
            e16(0xB502); e32(0xF3EF, 0x8100); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
            emitMatchAny(0, c4kQids, `${wname}_mod`, `${wname}_stk`);
            mark(`${wname}_mod`);
            e32(...encodeMovw(0, 2880)); e16(encB(cur(), lbl(`${wname}_end`)));
            mark(`${wname}_stk`); e32(...encodeMovw(0, 4096));
            mark(`${wname}_end`); e32(0xF381, 0x8800); e32(0xE8BD, 0x4002); e32(...encodeBw(cur(), wres));
          }
          emitCondMovwMulti('hook_sel_c4k_w', 4, 4096, c4kQids.map(q => [q, 2880]), 0x06794F3A);
          mark('hook_vcl_c4k_w');
          e16(0xB505); e32(0xF3EF, 0x8200); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          emitMatchAny(0, c4kQids, 'vcl_c4k_w_mod', 'vcl_c4k_w_stk');
          mark('vcl_c4k_w_mod');
          e32(...encodeMovw(1, 2880)); e16(encB(cur(), lbl('vcl_c4k_w_end')));
          mark('vcl_c4k_w_stk'); e32(...encodeMovw(1, 4096));
          mark('vcl_c4k_w_end'); e32(0xF382, 0x8800); e32(0xE8BD, 0x4005); e32(...encodeBw(cur(), 0x077C20E8));
          emitCondMovwMulti('hook_c4k_crop_h', 2, 3168, c4kQids.map(q => [q, 4000]), 0x0653D5EC);
          emitCondMovwMulti('hook_c4k_w2ae',   6, 4096, c4kQids.map(q => [q, 2880]), 0x0653D2B2);
          mark('hook_c4k_lvh');
          e16(0xB501); e32(...encodeBl(cur(), lbl('get_eff_mov_qid')));
          emitMatchAny(0, c4kQids, 'c4k_lvh_mod', 'c4k_lvh_stk');
          mark('c4k_lvh_mod');
          e16(0x463C); e16(encB(cur(), lbl('c4k_lvh_end')));
          mark('c4k_lvh_stk'); e32(...encodeMovw(4, 1088));
          mark('c4k_lvh_end'); e32(0xE8BD, 0x4001); e32(...encodeBw(cur(), 0x0653D962));
        }

        if (scope48En) {
          emitCondMovwMulti('hook_lvc1', 7, 1844, [[scope48Qid, 1328]], 0x06794F12);
          emitCondMovwMulti('hook_lvc2', 7, 1844, [[scope48Qid, 1328]], 0x06794F22);
        }
      }

      mark('get_eff_mov_qid');
      e16(encLdrPc(cur(), lbl('c_ovrf'), 0)); e16(0x7800); e16(0x2801); e16(encBcond(cur(), lbl('eff_chk_fmt'), 1));
      e16(encLdrPc(cur(), lbl('c_ovrq'), 0)); e16(encB(cur(), lbl('eff_load_q')));
      mark('eff_chk_fmt');
      e16(encLdrPc(cur(), lbl('c_fmt'), 0)); e16(0x7800); e16(0x2806); e16(encBcond(cur(), lbl('eff_mov'), 0));
      e16(0x2000); e16(0x4770);
      mark('eff_mov');
      e16(encLdrPc(cur(), lbl('c_qid'), 0));
      mark('eff_load_q');
      e16(0x8800); e16(0x0440); e16(0x0C40); e16(0x4770);

      if (cur() & 3) e16(0xBF00);
      mark('c_qid');  eu32(0x08CC553A);
      mark('c_fmt');  eu32(0x08CC4B76);
      mark('c_ovrf'); eu32(0x08CC59E6);
      mark('c_ovrq'); eu32(0x08CC5A06);
    }
    if (hws.length * 2 > L.HOOKS_MAX_LEN) throw new Error('Runtime hooks overflow: ' + (hws.length * 2));
    const out = new Uint8Array(L.HOOKS_MAX_LEN); out.fill(0xFF);
    const dv = new DataView(out.buffer);
    for (let i = 0; i < hws.length; i++) dv.setUint16(i * 2, hws[i], true);
    return { hooksBlob: out, labels };
  }

  function buildCopyBlob(pal25, hooksBlob = null, uiList = null, m7Clones = null, og25 = false) {
    const cb = new Uint8Array(L.COPY_BLOB_LEN); cb.fill(0xFF);
    const dv = new DataView(cb.buffer);
    let off = 0x000;
    for (const q of UI.NTSC_UI_NEW) { dv.setUint16(off, q, true); dv.setUint16(off + 2, 0x0101, true); dv.setUint32(off + 4, 0, true); off += 8; }
    dv.setUint16(off, 0xFFFF, true); dv.setUint16(off + 2, 0, true); dv.setUint32(off + 4, 0, true);
    const palUi = pal25 ? UI.PAL_UI_PAL25 : UI.PAL_UI_NEW;
    off = 0x160;
    for (const q of palUi) { dv.setUint16(off, q, true); dv.setUint16(off + 2, 0x0101, true); dv.setUint32(off + 4, 0, true); off += 8; }
    dv.setUint16(off, 0xFFFF, true); dv.setUint16(off + 2, 0, true); dv.setUint32(off + 4, 0, true);
    off = 0x240;
    for (const q of UI.NTSC_WL_NEW) { dv.setUint16(off, q, true); off += 2; }
    dv.setUint16(off, 0xFFFF, true);
    const palWl = pal25 ? (og25 ? [...UI.PAL_WL_PAL25, 0x008E, 0x808E] : UI.PAL_WL_PAL25) : UI.PAL_WL_NEW;
    off = pal25 ? 0x2BC : 0x2C0;
    for (const q of palWl) { dv.setUint16(off, q, true); off += 2; }
    dv.setUint16(off, 0xFFFF, true);
    if (hooksBlob) {
      if (hooksBlob.length !== L.HOOKS_MAX_LEN) throw new Error('Invalid hooksBlob length');
      cb.set(hooksBlob, L.HOOKS_OFF_IN_BLOB);
    }
    if (uiList) {
      off = L.ALLI_UI_OFF_IN_BLOB;
      for (const q of uiList) { dv.setUint16(off, q, true); dv.setUint16(off + 2, 0x0101, true); dv.setUint32(off + 4, 0, true); off += 8; }
      dv.setUint16(off, 0xFFFF, true); dv.setUint16(off + 2, 0, true); dv.setUint32(off + 4, 0, true);
      off = L.ALLI_WL_OFF_IN_BLOB;
      for (const q of (pal25 ? UI.NTSC_WL_V24 : UI.NTSC_WL_V26)) { dv.setUint16(off, q, true); off += 2; }
      dv.setUint16(off, 0xFFFF, true);
      off = L.DIR1_EXTRA_OFF_IN_BLOB;
      for (const [k, w1, w2, w3, ptr] of UI.DIR1_V23_EXTRA) {
        dv.setUint32(off, k >>> 0, true);
        dv.setUint32(off + 4, w1 >>> 0, true);
        dv.setUint32(off + 8, w2 >>> 0, true);
        dv.setUint32(off + 12, w3 >>> 0, true);
        dv.setUint32(off + 16, ptr >>> 0, true);
        off += 20;
      }
    }
    const clones = m7Clones || [D.PB2.m7_clones.default_48p];
    off = L.M7_CLONE_TBL_OFF_IN_BLOB;
    for (const [dst, nomVd, vdPer, h0h1, vmax] of clones) {
      dv.setUint32(off, dst >>> 0, true);
      dv.setUint32(off + 4, nomVd >>> 0, true);
      dv.setUint32(off + 8, vdPer >>> 0, true);
      dv.setUint32(off + 12, h0h1 >>> 0, true);
      dv.setUint32(off + 16, vmax >>> 0, true);
      off += 20;
    }
    dv.setUint32(off, 0, true);
    return cb;
  }

  function buildRamCommandBuffer(direction, u32List, u16List, copyBytes) {
    const copyLen = copyBytes ? copyBytes.length : 0;
    const totalLen = D.RAM_CMD_COPY_OFF + copyLen;
    if (totalLen > D.RAM_CMD_TOTAL_LEN) throw new Error('RAM command buffer overflow: ' + totalLen);
    const buf = new Uint8Array(totalLen);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, D.RAM_MAGIC, true);
    dv.setUint32(4, direction ? 1 : 0, true);
    dv.setUint32(8, copyLen, true);
    dv.setUint32(12, 0, true);
    let off = D.RAM_CMD_U32_OFF;
    for (const [a, v] of u32List) { dv.setUint32(off, a >>> 0, true); dv.setUint32(off + 4, v >>> 0, true); off += 8; }
    dv.setUint32(off, 0, true);
    off = D.RAM_CMD_U16_OFF;
    for (const [a, v] of u16List) { dv.setUint32(off, a >>> 0, true); dv.setUint16(off + 4, v & 0xFFFF, true); dv.setUint16(off + 6, 0, true); off += 8; }
    dv.setUint32(off, 0, true);
    if (copyBytes) buf.set(copyBytes, D.RAM_CMD_COPY_OFF);
    return buf;
  }

  function utf16DiffU16(addr, stockStr, newStr) {
    if (newStr.length > stockStr.length) throw new Error('T4 label too long: ' + newStr);
    const out = [];
    for (let i = 0; i <= newStr.length; i++) {
      const sv = (i < stockStr.length) ? stockStr.charCodeAt(i) : 0;
      const nv = (i < newStr.length) ? newStr.charCodeAt(i) : 0;
      if (sv !== nv) out.push([addr + i * 2, sv, nv]);
    }
    return out;
  }
  function formatOgT4Label(resKey, bitrate, fps) {
    const [fw, fh] = RS.OG_RES[resKey];
    return bitrate !== '200m' ? `${fw}x${fh},${bitrate.toUpperCase()},${fps}` : `${fw}x${fh}(3:2),${fps}`;
  }
  function formatScope24T4Label(mode, resKey, bitrate, pal25 = false) {
    const [fw, fh, , , , , tag] = RS.SCOPE24_RES[resKey];
    const fps = pal25 ? '25.00p' : (mode === 'scope_2400' ? '24.00p' : '23.98p');
    return bitrate !== '200m' ? `${fw}x${fh},${bitrate.toUpperCase()},${fps}` : `${fw}x${fh}(${tag}),${fps}`;
  }
  function formatScope48T4Label(bitrate, rate = '4795p') {
    const fpsMap = {
      '4795p': ['3840x1600', '47.95p'],
      '4800p': ['3840x1600', '48.00p'],
      '5994p': ['3840x1664', '59.94p'],
      '5000p': ['3840x1664', '50.00p'],
    };
    const [dim, fps] = fpsMap[rate];
    return bitrate !== '200m' ? `${dim},${bitrate.toUpperCase()},${fps}` : `${dim}(CS4K),${fps}`;
  }
  function appendBitrate(p32, bases, br) {
    if (br === '200m') return;
    const [tgt, mx, avg] = RS.HEVC_BITRATES[br];
    for (const b of bases) p32.push([b + 0x18, 200000000, tgt], [b + 0x1C, 200000000, mx], [b + 0x48, 192000000, avg]);
  }

  function collectV24Patches(opts = {}) {
    const mode = opts.mode || 'standard', resKey = opts.res_key || '6k', bitrate = opts.bitrate || '200m';
    const cinema = !!opts.cinema, hdmi1080 = !!opts.hdmi1080, fhd120 = !!opts.fhd120;
    const scope24 = !!opts.scope24, scope24Mode = opts.scope24_mode || 'scope_2398';
    const scope24Res = opts.scope24_res || '6k_scope', scope24Bitrate = opts.scope24_bitrate || '200m';
    const scope48 = !!opts.scope48, scope48Bitrate = opts.scope48_bitrate || '200m';
    const scope48Exact = !!opts.scope48_exact, openGateTrue24 = !!opts.open_gate_true24;
    const lvLetterbox = opts.lv_letterbox !== false, t4Labels = opts.t4_labels !== false;
    const anaDesqueeze = opts.ana_desqueeze !== false;

    const pal25 = (mode === 'pal_standard' || mode === 'pal_cinema');
    if (scope48Exact && (!scope48 || pal25)) throw new Error('Exact 48p requires NTSC CinemaScope 48p');
    if (openGateTrue24 && pal25) throw new Error('PAL Open Gate uses 25p');
    let effRate = opts.scope48_rate;
    if (!effRate) effRate = pal25 ? '5000p' : (scope48Exact ? '4800p' : '4795p');
    else if (scope48) {
      if (pal25 && effRate !== '5000p') throw new Error('PAL high-FPS CinemaScope uses 5000p');
      if (!pal25 && effRate !== '4795p' && effRate !== '4800p' && effRate !== '5994p') throw new Error('Unsupported NTSC high-FPS rate: ' + effRate);
    }
    const true24 = !pal25 && (openGateTrue24 || (mode === 'true_cinema'));
    const wantCinema = cinema || (mode === 'cinema' || mode === 'true_cinema' || mode === 'pal_cinema');
    const s35Uhd48 = !pal25 && !!opts.s35_uhd48;
    const s35Uhd48Br = opts.s35_uhd48_bitrate || '200m';
    const effOg24 = !pal25 && !!opts.og24;
    const og24Br = opts.og24_bitrate || '200m';
    const effOg25 = pal25 && !!opts.og25;
    const og25Br = opts.og25_bitrate || '200m';
    let rawOg48 = !!opts.og48, rawOg60 = !!opts.og60;
    const og48Fps = pal25 ? '50.00p' : (opts.og48_fps || '48.00p');
    if (!pal25 && rawOg48 && !rawOg60 && og48Fps === '59.94p') { rawOg48 = false; rawOg60 = true; }
    const effOg48 = !pal25 && rawOg48;
    const effOg60 = !pal25 && rawOg60;
    const effOg50 = pal25 && (rawOg48 || rawOg60);
    const og48Br = opts.og48_bitrate || '200m';
    const ogc4kList = [];
    if (effOg60) ogc4kList.push([0x8B, [0x20, 0x40], 0x2C]);
    if (effOg50) ogc4kList.push([0x8C, [0x21, 0x41], 0x2D]);
    if (effOg24) ogc4kList.push([0x8D, [0x26, 0x46], 0x2F]);
    if (effOg25) ogc4kList.push([0x8E, [0x25, 0x21, 0x41], 0x2F]);
    const effOgc4k = ogc4kList.length > 0;
    const true24_4k = !pal25 && !!opts.true24_4k;
    const true24_c4k = !pal25 && !!opts.true24_c4k;
    const ana4kLg = !pal25 && !!opts.ana4k_lg;
    const alliKeys = pal25 ? [] : (Array.isArray(opts.alli_keys) ? opts.alli_keys : (opts.all_i ? UI.V23_ALLI_CATALOG.map(x => x[0]) : []));
    const wantAllI = alliKeys.length > 0;

    let all32, all16;
    if (pal25) {
      all32 = [
        [0x86462C34, 0x06F15E30, L.NEW_NTSC_WL],
        [0x86462C40, 0x06F15E9A, L.NEW_PAL_WL_PAL25],
        [0x866931B8, 0x08A68B6C, L.NEW_NTSC_UI],
        [0x866931D4, 0x08A68C84, (L.COPY_DST_UNCACHED + L.ALLI_UI_OFF_IN_BLOB) >>> 0],
      ];
      all16 = [...TB.BASE_U16, ...TB.PLAYBACK_24P_PAL_U16];
    } else {
      all32 = [
        [0x86462C34, 0x06F15E30, (L.COPY_DST_UNCACHED + L.ALLI_WL_OFF_IN_BLOB) >>> 0],
        [0x86462C40, 0x06F15E9A, L.NEW_PAL_WL],
        [0x866931B8, 0x08A68B6C, (L.COPY_DST_UNCACHED + L.ALLI_UI_OFF_IN_BLOB) >>> 0],
        [0x866931D4, 0x08A68C84, L.NEW_PAL_UI],
      ];
      all16 = [...TB.BASE_U16, ...TB.NTSC_FPS_ADMIT_V23_U16, ...TB.PLAYBACK_24P_PAL_U16];
    }
    if (anaDesqueeze) all16.push(...TB.ANA_DESQUEEZE_U16);
    if (true24_4k) all32.push(...TB.TRUE24_4K_U32);
    if (ana4kLg) all32.push(...TB.ANA4K_LG_U32);
    if (wantAllI) {
      const aset = new Set(alliKeys);
      for (const [k, , fmtAddr] of UI.V23_ALLI_CATALOG) {
        if (aset.has(k)) all32.push([fmtAddr, 0x000003FA, 0x000003FC]);
      }
    }
    if (wantCinema) all16.push(...TB.CINEMA_U16);
    if (hdmi1080) all16.push(...TB.HDMI1080_U16);
    if (fhd120 && !pal25) { all32.push(...TB.FHD120_U32); all16.push(...TB.FHD120_U16); }

    if (pal25) { all16.push(...TB.PAL25_U16); all32.push(...TB.PAL25_U32); }
    else if (true24) all16.push(...TB.TRUE24_U16);
    if (resKey !== '6k') {
      const [fw, fh, w0, w1] = RS.OG_RES[resKey];
      const h32 = fh >>> 5, mbs = ((fw >>> 4) * (fh >>> 4)) >>> 1;
      const f00 = (((w0 >>> 5) << 16) | 2) >>> 0, qh = (fh >>> 5) >>> 2, f44 = ((qh << 16) | qh) >>> 0;
      const sf00 = (((3072 >>> 5) << 16) | 2) >>> 0, sqh = (3968 >>> 5) >>> 2, sf44 = ((sqh << 16) | sqh) >>> 0;
      for (const b of (pal25 ? [DS.DESC24_BASE] : [DS.DESC24_BASE, DS.DESC2398_BASE]))
        all32.push([b + 0x20, 5952, fw], [b + 0x24, 3968, fh], [b + 0x54, 124, h32], [b + 0x5C, 124, h32], [b + 0x60, 46128, mbs]);
      for (const b of [DS.TILE1_BASE, DS.TILE2_BASE])
        all32.push([b + 0x000, sf00, f00], [b + 0x044, sf44, f44], [b + 0x048, sqh, qh],
          [b + 0x0D8, 3072, w0], [b + 0x0DC, 3968, fh], [b + 0x0E0, 5952, fw], [b + 0x0E4, 3968, fh],
          [b + 0x0F8, 3072, w0], [b + 0x100, 2880, w1], [b + 0x104, 3968, fh], [b + 0x108, 5952, fw], [b + 0x10C, 3968, fh],
          [b + 0x160, 3072, w0], [b + 0x164, 3968, fh], [b + 0x168, 2880, w1], [b + 0x16C, 3968, fh]);
      const [sw0r0, sw1r0] = encodeMovw(0, 5952), [sh0r0, sh1r0] = encodeMovw(0, 3968);
      const [sw0r1, sw1r1] = encodeMovw(1, 5952), [sh0r1, sh1r1] = encodeMovw(1, 3968);
      const [nw0r0, nw1r0] = encodeMovw(0, fw), [nh0r0, nh1r0] = encodeMovw(0, fh);
      const [nw0r1, nw1r1] = encodeMovw(1, fw), [nh0r1, nh1r1] = encodeMovw(1, fh);
      all16.push([0x877C20BE, sw0r0, nw0r0], [0x877C20C0, sw1r0, nw1r0], [0x877C20C4, sh0r0, nh0r0], [0x877C20C6, sh1r0, nh1r0],
        [0x8656E0F0, sw0r0, nw0r0], [0x8656E0F2, sw1r0, nw1r0], [0x8656E0F6, sh0r0, nh0r0], [0x8656E0F8, sh1r0, nh1r0],
        [0x866DF88A, sw0r1, nw0r1], [0x866DF88C, sw1r1, nw1r1], [0x866DF890, sh0r1, nh0r1], [0x866DF892, sh1r1, nh1r1]);
    }
    appendBitrate(all32, pal25 ? [DS.DESC24_BASE] : [DS.DESC24_BASE, DS.DESC2398_BASE], bitrate);
    if (t4Labels) {
      const fps = pal25 ? '25.00p' : (true24 ? '24.00p' : '23.98p');
      all16.push(...utf16DiffU16(T4['6k'][0], T4['6k'][1], formatOgT4Label(resKey, bitrate, fps)));
    }

    let scope24Aspect = 0, scope24Fw = 5952, scope24Fh = 2432;
    const scope24Qid = pal25 ? 0xF3 : 0xF1;
    if (scope24) {
      const true24Sc = !pal25 && (scope24Mode === 'scope_2400');
      const [fw, fh, w0, w1, aspW, aspH] = RS.SCOPE24_RES[scope24Res];
      scope24Fw = fw; scope24Fh = fh;
      const h32 = fh >>> 5, mbs = ((fw >>> 4) * (fh >>> 4)) >>> 1;
      const f00 = (((w0 >>> 5) << 16) | 2) >>> 0, qh = ((fh + 127) / 128) | 0, f44 = ((qh << 16) | qh) >>> 0;
      let db, tb;
      if (pal25) {
        db = DS.DESC59K_2500_BASE; tb = DS.TILE59K_2500_BASE;
        all32.push(...TB.SCOPE25_PAL_TG_U32);
        all16.push(...TB.SCOPE25_PAL_TG_U16);
      } else {
        db = true24Sc ? DS.DESC59K_2400_BASE : DS.DESC59K_2398_BASE;
        tb = true24Sc ? DS.TILE59K_2400_BASE : DS.TILE59K_2398_BASE;
        all32.push(...TB.SCOPE24_NTSC_TG_BASE_U32, [0x86FBDD98, 3240, true24Sc ? 6750 : 6825]);
        if (!true24Sc) all32.push(...TB.SCOPE24_2398_EXTRA_U32);
        all16.push([0x86FC03F0, 5000, 2398]);
        if (true24Sc) all16.push(...TB.SCOPE24_TRUE24_U16);
      }
      all32.push(
        [db + 0x20, 5888, fw], [db + 0x24, 3312, fh], [db + 0x54, 103, h32], [db + 0x5C, 104, h32], [db + 0x60, 37904, mbs],
        [tb + 0x000, 0x005C0002, f00], [tb + 0x044, 0x001A001A, f44], [tb + 0x048, 0x0000001A, qh],
        [tb + 0x0D8, 2944, w0], [tb + 0x0DC, 3312, fh], [tb + 0x0E0, 5888, fw], [tb + 0x0E4, 3312, fh],
        [tb + 0x0F8, 2944, w0], [tb + 0x100, 2944, w1], [tb + 0x104, 3312, fh], [tb + 0x108, 5888, fw], [tb + 0x10C, 3312, fh],
        [tb + 0x160, 2944, w0], [tb + 0x164, 3312, fh], [tb + 0x168, 2944, w1], [tb + 0x16C, 3312, fh]);
      appendBitrate(all32, [db], scope24Bitrate);
      scope24Aspect = lvLetterbox ? ((((aspH & 0xFFFF) << 16) | (aspW & 0xFFFF)) >>> 0) : 0;
      if (t4Labels) {
        const t4 = pal25 ? T4['59k25'] : T4['59k'];
        all16.push(...utf16DiffU16(t4[0], t4[1], formatScope24T4Label(scope24Mode, scope24Res, scope24Bitrate, pal25)));
      }
    }

    if (!pal25 && (s35Uhd48 || scope48 || effOg48)) all16.push(...TB.TRUE48_LUT_U16);
    if (s35Uhd48 || effOg48) {
      all32.push(...TB.S35_UHD48_DIR1_U32);
      all16.push(...TB.S35_UHD48_ROUTE_U16);
    }
    if (s35Uhd48) {
      all32.push(...TB.S35_UHD48_FMT_U32);
      appendBitrate(all32, [DS.DESC4K_4800_BASE], s35Uhd48Br);
      if (t4Labels && s35Uhd48Br !== '200m') {
        all16.push(...utf16DiffU16(T4['4k48'][0], T4['4k48'][1], `3840x2160,${s35Uhd48Br.toUpperCase()},48.00p`));
      }
    }
    if (effOg24) {
      all32.push(...TB.OG24_U32);
      all16.push(...TB.OG24_U16);
      appendBitrate(all32, [DS.DESC_OG24_BASE], og24Br);
      if (t4Labels) {
        const lbl = og24Br !== '200m' ? `2880x1920,${og24Br.toUpperCase()},24.00p` : '2880x1920(3:2),24.00p';
        all16.push(...utf16DiffU16(T4['og24'][0], T4['og24'][1], lbl));
      }
    }
    if (effOg25) {
      all32.push(...TB.OG25_U32);
      all16.push(...TB.OG25_U16);
      appendBitrate(all32, [DS.DESC_OG25_BASE], og25Br);
      if (t4Labels) {
        const lbl = og25Br !== '200m' ? `2880x1920,${og25Br.toUpperCase()},25.00p` : '2880x1920(3:2),25.00p';
        all16.push(...utf16DiffU16(T4['og25'][0], T4['og25'][1], lbl));
      }
    }
    if (effOg48) {
      all32.push(...TB.OG48_U32);
      all32.push(...TB.OG48_FULL_AREA_U32);
      appendBitrate(all32, [DS.DESC_OG48_BASE], og48Br);
      if (t4Labels) {
        const lbl = og48Br !== '200m' ? `2880x1920,${og48Br.toUpperCase()},48.00p` : '2880x1920(3:2),48.00p';
        all16.push(...utf16DiffU16(T4['og48'][0], T4['og48'][1], lbl));
      }
    }
    if (effOg60) {
      all32.push(...TB.OG60_U32);
      all32.push(...TB.OG60_FULL_AREA_U32);
      appendBitrate(all32, [DS.DESC_OG60_BASE], og48Br);
      if (t4Labels) {
        const lbl = og48Br !== '200m' ? `2880x1920,${og48Br.toUpperCase()},59.94p` : '2880x1920(3:2),59.94p';
        all16.push(...utf16DiffU16(T4['og60'][0], T4['og60'][1], lbl));
      }
    }
    if (effOg50) {
      all32.push(...TB.OG50_PAL_U32);
      all32.push(...TB.OG50_FULL_AREA_U32);
      all16.push(...TB.OG50_PAL_U16);
      appendBitrate(all32, [DS.DESC_OG50_BASE], og48Br);
      if (t4Labels) {
        const lbl = og48Br !== '200m' ? `2880x1920,${og48Br.toUpperCase()},50.00p` : '2880x1920(3:2),50.00p';
        all16.push(...utf16DiffU16(T4['og50'][0], T4['og50'][1], lbl));
      }
    }

    let scope48Aspect = 0, scope48Qid = 0x8E;
    const scope48H = 1664;
    if (scope48) {
      if (pal25) {
        scope48Qid = 0x9C;
        const db = DS.DESC4K_5000_BASE, tb = DS.TILE4K_5000_BASE;
        for (const [o, s, p] of TB.SCOPE48_DESC_1664_OFFSETS_U32) all32.push([db + o, s, p]);
        for (const [o, s, p] of TB.SCOPE48_TILE_1664_OFFSETS_U32) all32.push([tb + o, s, p]);
        appendBitrate(all32, [db], scope48Bitrate);
        scope48Aspect = lvLetterbox ? (((13 << 16) | 30) >>> 0) : 0;
        if (t4Labels) {
          all16.push(...utf16DiffU16(T4['4k50'][0], T4['4k50'][1], formatScope48T4Label(scope48Bitrate, '5000p')));
        }
      } else {
        scope48Qid = 0x8E;
        all32.push(...TB.CS_C4K48_FMT_U32);
        all16.push(...TB.CS_C4K48_ROUTE_U16);
        all32.push(...TB.SCOPE48_EXACT_U32);
        const db = DS.DESC_C4K48_BASE, tb = DS.TILE_C4K48_BASE;
        for (const [o, s, p] of TB.CS_C4K48_DESC_1664_U32) all32.push([db + o, s, p]);
        for (const [o, s, p] of TB.CS_C4K48_TILE_1664_U32) all32.push([tb + o, s, p]);
        appendBitrate(all32, [db], scope48Bitrate);
        scope48Aspect = lvLetterbox ? (((13 << 16) | 32) >>> 0) : 0;
        if (t4Labels) {
          const clbl = scope48Bitrate !== '200m' ? `4096x1664,${scope48Bitrate.toUpperCase()},48.00p` : '4096x1664(CS4K),48.00p';
          all16.push(...utf16DiffU16(T4['c4k48'][0], T4['c4k48'][1], clbl));
        }
      }
    }

    let hooksBlob = new Uint8Array(L.HOOKS_MAX_LEN); hooksBlob.fill(0xFF);
    const anyOg = effOg48 || effOgc4k;
    if (scope24 || scope48 || anyOg) {
      const built = buildRuntimeHooks(
        scope24, scope24Aspect, scope48, scope48Aspect,
        scope24Qid, scope24Fw, scope24Fh, scope48Qid, scope48H,
        effOg48, ogc4kList
      );
      hooksBlob = built.hooksBlob;
      const hl = built.labels;
      let [bw0, bw1] = encodeBw(0x0649F870, hl.hook_lut);
      all16.push([0x8649F870, 0x4916, bw0], [0x8649F872, 0xF851, bw1]);
      if (lvLetterbox || anyOg) {
        [bw0, bw1] = encodeBw(0x0679FA9A, hl.hook_lv);
        all16.push([0x8679FA9A, 0xE92D, bw0], [0x8679FA9C, 0x41F0, bw1]);
      }
      for (const [site, stk0, stk1, lblName] of TB.SCOPE_CROP_HOOK_SITES) {
        if (lblName === 'hook_m11_vstart' && !(scope24 || scope48)) continue;
        [bw0, bw1] = encodeBw((site & 0x7FFFFFFF) >>> 0, hl[lblName]);
        all16.push([site, stk0, bw0], [site + 2, stk1, bw1]);
      }
      if (scope24) {
        for (const [site, stk0, stk1, lblName] of TB.SCOPE24_ISOLATION_HOOK_SITES) {
          [bw0, bw1] = encodeBw((site & 0x7FFFFFFF) >>> 0, hl[lblName]);
          all16.push([site, stk0, bw0], [site + 2, stk1, bw1]);
        }
      }
      const hookSites = [];
      if (anyOg) hookSites.push([0x8649E096, 0x5808, 0xBD38, 'hook_w2']);
      if (scope48 || anyOg) {
        hookSites.push([0x8656E026, 0xF640, 0x0770, 'hook_s3_h'], [0x866DF866, 0xF640, 0x0A70, 'hook_s4_h']);
        if (scope48 || effOgc4k) hookSites.push([0x8653D232, 0xF241, 0x0020, 'hook_c4k_crop']);
        if (effOg48) {
          hookSites.push(
            [0x8653D644, 0xF640, 0x7190, 'hook_ff3k_crop'],
            [0x8656E02C, 0xF640, 0x7000, 'hook_s3_w'],
            [0x866DF8E6, 0xF640, 0x7000, 'hook_s4_w'],
            [0x86794EB0, 0xF640, 0x7400, 'hook_sel_wh'],
            [0x877C1820, 0xF240, 0x4238, 'hook_vcl_wh'],
          );
        } else {
          hookSites.push(
            [0x86794EB4, 0xF640, 0x0B70, 'hook_sel_h'],
            [0x877C1820, 0xF240, 0x4238, 'hook_vcl_h'],
          );
        }
        if (effOgc4k) {
          hookSites.push(
            [0x8656E05E, 0xF241, 0x0000, 'hook_s3_c4k_w'],
            [0x866DF93E, 0xF241, 0x0000, 'hook_s4_c4k_w'],
            [0x86794F36, 0xF241, 0x0400, 'hook_sel_c4k_w'],
            [0x877C20E4, 0xF241, 0x0100, 'hook_vcl_c4k_w'],
            [0x8653D5E8, 0xF640, 0x4260, 'hook_c4k_crop_h'],
            [0x8653D2AE, 0xF241, 0x0600, 'hook_c4k_w2ae'],
            [0x8653D95E, 0xF240, 0x4440, 'hook_c4k_lvh'],
          );
        }
        if (scope48) {
          hookSites.push([0x86794F0E, 0xF240, 0x7734, 'hook_lvc1'], [0x86794F1E, 0xF240, 0x7734, 'hook_lvc2']);
        }
      }
      for (const [site, stk0, stk1, lblName] of hookSites) {
        [bw0, bw1] = encodeBw((site & 0x7FFFFFFF) >>> 0, hl[lblName]);
        all16.push([site, stk0, bw0], [site + 2, stk1, bw1]);
      }
    }

    let uiList;
    if (pal25) {
      uiList = [0x00ED, 0x80ED];
      if (effOg25) uiList.push(0x008E, 0x808E);
      if (effOg50) uiList.push(0x008C, 0x808C);
      uiList.push(...UI.PAL_UI_NEW);
      if (uiList.length > 88) throw new Error('PAL menu list overflow: ' + uiList.length);
    } else {
      const pairs = [0x00ED];
      if (effOg24) pairs.push(0x008D);
      if (effOg48) pairs.push(0x009D);
      if (effOg60) pairs.push(0x008B);
      if (scope24) pairs.push(0x00F1);
      if (scope48) pairs.push(0x008E);
      if (s35Uhd48) pairs.push(0x009E);
      if (true24_c4k) pairs.push(0x0099);
      if (true24_4k) pairs.push(0x00AB);
      if (ana4kLg) pairs.push(0x00BA);
      const aset = new Set(alliKeys);
      for (const [k, qid] of UI.V23_ALLI_CATALOG) { if (aset.has(k)) pairs.push(qid); }
      for (const [qid] of UI.V24_STOCK_NTSC) {
        if (qid === 0x00F1 && scope24) continue;
        pairs.push(qid);
      }
      uiList = [];
      for (const q of pairs) uiList.push(q, q | 0x8000);
      if (uiList.length > 88) throw new Error('Menu list overflow: ' + uiList.length);
    }
    const m7Clones = effOg24
      ? [D.PB2.m7_clones.default_48p, D.PB2.m7_clones.clone_24p]
      : (effOg25 ? [D.PB2.m7_clones.default_48p, D.PB2.m7_clones.clone_25p] : [D.PB2.m7_clones.default_48p]);
    const copyBlob = buildCopyBlob(pal25, hooksBlob, uiList, m7Clones, effOg25);

    const dedup = arr => {
      const seen = new Map(), out = [];
      for (const [a, s, p] of arr) {
        const k = a >>> 0;
        if (seen.has(k)) {
          const [ps, pp] = seen.get(k);
          if ((ps >>> 0) !== (s >>> 0) || (pp >>> 0) !== (p >>> 0)) throw new Error('Conflicting patch @ 0x' + k.toString(16));
          continue;
        }
        seen.set(k, [s, p]); out.push([k, s >>> 0, p >>> 0]);
      }
      return out;
    };
    const d32 = dedup(all32), d16 = dedup(all16);
    if (d32.length > L.MAX_U32_ENTRIES) throw new Error('u32 table overflow: ' + d32.length);
    if (d16.length > L.MAX_U16_ENTRIES) throw new Error('u16 table overflow: ' + d16.length);
    return { all32: d32, all16: d16, pal25, hooksBlob, copyBlob };
  }

  // Pure JS SHA-256 (for PB2 / hook verification)
  const SHA256_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  function sha256Hex(bytes) {
    const len = bytes.length, bitLenHi = Math.floor((len * 8) / 0x100000000) >>> 0, bitLenLo = (len * 8) >>> 0;
    const paddedLen = (len + 9 + 63) & ~63, msg = new Uint8Array(paddedLen);
    msg.set(bytes); msg[len] = 0x80;
    const dv = new DataView(msg.buffer);
    dv.setUint32(paddedLen - 8, bitLenHi, false); dv.setUint32(paddedLen - 4, bitLenLo, false);
    let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    const w = new Uint32Array(64), rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>>3);
        const s1 = rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>>10);
        w[i] = (w[i-16]+s0+w[i-7]+s1) >>> 0;
      }
      let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (let i = 0; i < 64; i++) {
        const S1=rotr(e,6)^rotr(e,11)^rotr(e,25), ch=(e&f)^((~e)&g), t1=(h+S1+ch+SHA256_K[i]+w[i])>>>0;
        const S0=rotr(a,2)^rotr(a,13)^rotr(a,22), maj=(a&b)^(a&c)^(b&c), t2=(S0+maj)>>>0;
        h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
      }
      h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
      h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
    }
    return [h0,h1,h2,h3,h4,h5,h6,h7].map(v => v.toString(16).padStart(8,'0')).join('');
  }

  // App state
  let dev = null, epOut = 1, epIn = 2, busy = false, ramMutating = false;
  let pb2Kind = 'stock', commitPhase = 'idle', flashDirty = false;
  let pendingAction = '', ramSession = null, pendingRamMeta = null;
  let activePresetId = 'builtin_6k24';
  let prepExpanded = true;
  let lcdFocus = 'og';
  let svcHighlighted = true;
  let fcPreview = false;

  let st = {
    region: 'ntsc',
    ogFps: '24.00p',
    lookNr0: false,
    resKey: '6k',
    ogBr: '200m',
    scope24: true,
    sc24Fps: '24.00p',
    sc24Res: '6k_scope',
    sc24Br: '200m',
    scope48: false,
    sc48Br: '200m',
    s35_48: false,
    s35Br: '200m',
    og24: false,
    og24Br: '200m',
    og48: false,
    og48Fps: 'both',
    og48Br: '200m',
    true24_c4k: true,
    true24_4k: true,
    ana4kLg: false,
    hdmi1080: false,
    allI: false,
    alliFmts: { c4k: true, '4k': true, '4ka': true, fhd: true },
    alliRate: '2400',
  };

  function log(m) {
    const el = $('logBox');
    if (el) el.textContent += '\n' + m;
  }
  function setStatus(txt, cls = '') {
    $('statusText').textContent = txt;
    $('statusPill').className = 'status-pill' + (cls ? ' ' + cls : '');
  }
  function setHint(id, text, kind = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint-box' + (kind ? ' ' + kind : '');
    el.classList.toggle('hidden', !text);
  }
  function setProg(pct) {
    if (pct === null) {
      $('ramProgWrap').classList.add('hidden');
      $('ramProgBar').style.width = '0%';
    } else {
      $('ramProgWrap').classList.remove('hidden');
      $('ramProgBar').style.width = Math.max(0, Math.min(100, pct)) + '%';
    }
  }
  function showBanner(text, kind = 'warn') {
    $('cameraBannerText').innerHTML = text;
    $('cameraBanner').className = 'banner ' + kind;
    $('cameraBanner').classList.remove('hidden');
  }
  function hideBanner() {
    $('cameraBanner').classList.add('hidden');
  }

  function makeErr(techMsg, userMsg) {
    const err = new Error(techMsg);
    err.userMsg = userMsg;
    return err;
  }
  function friendlyError(e, fallback = 'Something went wrong while talking to your camera. Check USB-C and try again.') {
    if (e && typeof e.userMsg === 'string' && e.userMsg) return e.userMsg;
    const msg = (e && e.message) ? String(e.message) : '';
    if (!msg) return fallback;
    if (/0x[0-9a-fA-F]+|wrc=|rrc=|ran=|ptr_|vcl_|s3_|s4_|rtos_|model_|dcache|icache|enc_|tile/i.test(msg)) return fallback;
    return msg;
  }

  function isDirtyMarker(dm) {
    return (dm >>> 0) === D.DIRTY_MARKER_VAL ||
           (dm & 0xFFFF) === (D.DIRTY_MARKER_VAL & 0xFFFF) ||
           ((dm >>> 16) & 0xFFFF) === ((D.DIRTY_MARKER_VAL >>> 16) & 0xFFFF);
  }

  // USB transport
  function frameSum(a, len = a.length) { let s = 0; for (let i = 1; i + 2 < len; i++) s = (s + a[i]) & 0xFF; return s; }
  async function closeUsbQuietly(target = dev) {
    const d = target;
    if (d && d === dev) { dev = null; epOut = 0; epIn = 0; }
    try { if (d && d.opened && typeof d.close === 'function') await d.close(); } catch (_) {}
  }
  async function clearHaltQuietly(direction, ep) {
    try { if (dev && dev.opened && typeof dev.clearHalt === 'function') await dev.clearHalt(direction, ep); } catch (_) {}
  }
  async function usbCall(fn, label) {
    if (!dev || !dev.opened) throw makeErr('USB device closed before ' + label, 'Lost connection to your camera over USB-C.');
    const curDev = dev;
    const p = Promise.resolve().then(fn);
    p.catch(() => {});
    let tid = null;
    try {
      return await Promise.race([
        p,
        new Promise((_, reject) => {
          tid = setTimeout(() => {
            const err = makeErr(
              `USB timeout (${D.USB_TIMEOUT_MS}ms) in ${label}`,
              'Camera stopped responding over USB-C. Unplug USB-C, take the battery out for 5 seconds, and reconnect.'
            );
            err.isUsbTimeout = true;
            reject(err);
          }, D.USB_TIMEOUT_MS);
        }),
      ]);
    } catch (e) {
      if (e && e.isUsbTimeout) await closeUsbQuietly(curDev);
      throw e;
    } finally {
      if (tid !== null) clearTimeout(tid);
    }
  }
  async function prepare(index, ctx = '') {
    const lbl = (ctx ? ctx + ':' : '') + 'prepare(' + index + ')';
    const r = await usbCall(() => dev.controlTransferOut({ requestType: 'vendor', recipient: 'device', request: 0, value: 0, index }), lbl);
    if (r.status !== 'ok') throw makeErr('USB prepare failed (' + r.status + ')', 'Could not talk to your camera over USB-C.');
  }
  async function readHalf(addr) {
    const uaddr = addr >>> 0, tag = 'readHalf(' + hex8(uaddr) + ')';
    const tx = new Uint8Array(16); tx[0] = 8; tx[2] = 0xFF; tx[3] = 0x9B;
    tx[4] = uaddr & 255; tx[5] = (uaddr >>> 8) & 255; tx[6] = (uaddr >>> 16) & 255; tx[7] = (uaddr >>> 24) & 255; tx[14] = frameSum(tx);
    await prepare(0, tag);
    const wr = await usbCall(() => dev.transferOut(epOut, tx), tag + ':out');
    if (wr.status !== 'ok') { if (wr.status === 'stall') await clearHaltQuietly('out', epOut); throw makeErr('USB write failed (' + wr.status + ')', 'Lost connection to your camera.'); }
    await prepare(1, tag + ':t');
    const t = await usbCall(() => dev.transferIn(epIn, D.BULK_IN_PKT), tag + ':in_type');
    if (t.status !== 'ok') { if (t.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Bad read response', 'Could not read from your camera.'); }
    if (t.data.byteLength !== 1 || t.data.getUint8(0) !== 8) throw makeErr('Bad read response', 'Could not read from your camera.');
    await prepare(1, tag + ':b');
    const r = await usbCall(() => dev.transferIn(epIn, D.BULK_IN_PKT), tag + ':in_body');
    if (r.status !== 'ok') { if (r.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Bad read length', 'Could not read from your camera.'); }
    if (r.data.byteLength !== 16) throw makeErr('Bad read length', 'Could not read from your camera.');
    const rx = new Uint8Array(r.data.buffer, r.data.byteOffset, 16);
    if (rx[3] !== 0x36 || rx[14] !== frameSum(rx) || rx[15] !== 0) throw makeErr('Bad read checksum', 'Camera sent an unreadable reply.');
    return rx[4] | (rx[5] << 8);
  }
  async function writeHalf(addr, val) {
    const uaddr = addr >>> 0, tag = 'writeHalf(' + hex8(uaddr) + ')';
    const tx = new Uint8Array(16); tx[0] = 8; tx[2] = 0xFF; tx[3] = 0x9C;
    tx[4] = uaddr & 255; tx[5] = (uaddr >>> 8) & 255; tx[6] = (uaddr >>> 16) & 255; tx[7] = (uaddr >>> 24) & 255;
    tx[8] = val & 255; tx[9] = (val >>> 8) & 255; tx[14] = frameSum(tx);
    await prepare(0, tag);
    const wr = await usbCall(() => dev.transferOut(epOut, tx), tag + ':out');
    if (wr.status !== 'ok') { if (wr.status === 'stall') await clearHaltQuietly('out', epOut); throw makeErr('USB write failed (' + wr.status + ')', 'Lost connection to your camera.'); }
    await prepare(1, tag + ':t');
    const t = await usbCall(() => dev.transferIn(epIn, D.BULK_IN_PKT), tag + ':in_type');
    if (t.status !== 'ok') { if (t.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Bad ack response', 'Camera did not confirm the change.'); }
    if (t.data.byteLength !== 1) throw makeErr('Bad ack response', 'Camera did not confirm the change.');
    await prepare(1, tag + ':b');
    const r = await usbCall(() => dev.transferIn(epIn, D.BULK_IN_PKT), tag + ':in_body');
    if (r.status !== 'ok') { if (r.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Short ack response', 'Camera did not confirm the change.'); }
    if (r.data.byteLength < 6) throw makeErr('Short ack response', 'Camera did not confirm the change.');
    const rx = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    if (rx[0] !== 8 || rx[2] !== 0xFF || rx[rx.length - 2] !== frameSum(rx) || rx[rx.length - 1] !== 0 || (rx[3] !== 0 && rx[3] !== 1)) {
      throw makeErr('Camera rejected write', 'Your camera did not accept the change.');
    }
  }
  async function readU32(a) { const lo = await readHalf(a), hi = await readHalf(a + 2); return (lo | (hi << 16)) >>> 0; }
  async function writeU32(a, v) { await writeHalf(a, v & 0xFFFF); await writeHalf(a + 2, (v >>> 16) & 0xFFFF); }
  async function readBlock(addr) {
    const uaddr = addr >>> 0, tag = 'readBlock(' + hex8(uaddr) + ')';
    const tx = new Uint8Array(D.BLOCK_FRAME); tx[0] = 1; tx[2] = 0xFF; tx[3] = 0x5C;
    const dv = new DataView(tx.buffer); dv.setUint32(4, uaddr, true); dv.setUint32(8, (uaddr + D.BLOCK_BYTES) >>> 0, true);
    tx[D.BLOCK_FRAME - 2] = frameSum(tx, D.BLOCK_FRAME);
    await prepare(0, tag);
    const wr = await usbCall(() => dev.transferOut(epOut, tx), tag + ':out');
    if (wr.status !== 'ok') { if (wr.status === 'stall') await clearHaltQuietly('out', epOut); throw makeErr('Block write failed', 'Lost connection to your camera.'); }
    await prepare(1, tag + ':t');
    const t = await usbCall(() => dev.transferIn(epIn, D.BULK_IN_PKT), tag + ':in_type');
    if (t.status !== 'ok') { if (t.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Bad block response', 'Could not read camera memory.'); }
    if (t.data.byteLength !== 1 || t.data.getUint8(0) !== 1) throw makeErr('Bad block response', 'Could not read camera memory.');
    await prepare(1, tag + ':b');
    const r = await usbCall(() => dev.transferIn(epIn, D.BLOCK_FRAME), tag + ':in_body');
    if (r.status !== 'ok') { if (r.status === 'stall') await clearHaltQuietly('in', epIn); throw makeErr('Bad block length', 'Could not read camera memory.'); }
    if (r.data.byteLength !== D.BLOCK_FRAME) throw makeErr('Bad block length', 'Could not read camera memory.');
    const rx = new Uint8Array(r.data.buffer, r.data.byteOffset, D.BLOCK_FRAME);
    if (rx[0] !== 1 || rx[1] !== 0 || rx[2] !== 0xFF || rx[3] !== 0x05 || rx[D.BLOCK_FRAME - 2] !== frameSum(rx, D.BLOCK_FRAME) || rx[D.BLOCK_FRAME - 1] !== 0) {
      throw makeErr('Bad block checksum', 'Camera sent an unreadable reply.');
    }
    return rx.slice(4, 4 + D.BLOCK_BYTES);
  }
  async function readRange(base, total, onProg) {
    const out = new Uint8Array(total), n = total / D.BLOCK_BYTES;
    for (let i = 0; i < n; i++) { out.set(await readBlock((base + i * D.BLOCK_BYTES) >>> 0), i * D.BLOCK_BYTES); if (onProg) onProg((i + 1) / n); }
    return out;
  }
  async function stageBufferVerified(baseAddr, data, onProg, errPrefix = 'Staging verify failed', userErrMsg = 'Could not prepare your camera. Check USB-C and try again.') {
    if ((baseAddr & (D.BLOCK_BYTES - 1)) !== 0 || (data.length & 1) !== 0) throw makeErr('Unaligned staging buffer', userErrMsg);
    const alignedLen = (data.length + D.BLOCK_BYTES - 1) & ~(D.BLOCK_BYTES - 1);
    const cur = await readRange(baseAddr, alignedLen, f => onProg && onProg(f * 8));
    const diffs = [];
    for (let off = 0; off < data.length; off += 2) {
      if (cur[off] !== data[off] || cur[off + 1] !== data[off + 1]) diffs.push(off);
    }
    const totalDiffs = diffs.length;
    if (onProg) onProg(totalDiffs === 0 ? 88 : 8);
    for (let idx = 0; idx < totalDiffs; idx++) {
      const off = diffs[idx];
      const v = data[off] | (data[off + 1] << 8);
      await writeHalf((baseAddr + off) >>> 0, v);
      if (onProg && (((idx & 31) === 0) || idx + 1 === totalDiffs)) onProg(8 + ((idx + 1) / totalDiffs) * 80);
    }
    const rb = await readRange(baseAddr, alignedLen, f => onProg && onProg(88 + f * 12));
    for (let i = 0; i < data.length; i++) {
      if (rb[i] !== data[i]) throw makeErr(errPrefix + ' at +' + hex4(i), userErrMsg);
    }
    return { totalHws: data.length >>> 1, writtenHws: totalDiffs };
  }

  async function verifySignatures() {
    for (const [addr, allowed, name] of D.SIG_CHECKS) {
      const v = await readHalf(addr);
      if (!allowed.includes(v)) {
        throw makeErr(`Camera check failed (${name}: ${hex8(addr)}=${hex4(v)})`, 'This camera does not match an original Lumix S5 or S5D on Firmware 2.9.');
      }
    }
    if ((await readHalf(0x866930E6)) !== 0xD00A || (await readHalf(0x866930F0)) !== 0x2805) {
      throw makeErr('Camera firmware hook boundary check failed', 'This camera does not match an original Lumix S5 or S5D on Firmware 2.9.');
    }
  }
  async function detectActiveTempRam() {
    for (const [addr] of TB.BASE_U32) {
      const v = await readU32(addr);
      if (((v >>> 16) & 0xFFFF) === 0x870D) return true;
    }
    return (await readHalf(0x868261B6)) === 0x2000;
  }
  async function detectLoadedPlugins() {
    const reasons = [];
    const sdRan = await readU32(0x876EA7E0);
    const sdRc = await readU32(0x876EA7E4);
    const sdSlot = await readU32(0x876EA7E8);
    if (sdRan === 1 && (sdRc === 0 || sdSlot === 1 || sdSlot === 2)) reasons.push('sd_loader');
    if ((await readU32(0x87F060D0)) === 0x31553553) reasons.push('runtime_mailbox');
    for (const off of D.PLUGIN_HOOK_OFFSETS) {
      if ((await readU32(D.LOADER_ADDR + off)) === 0xF000F8DF) {
        const w1 = await readU32(D.LOADER_ADDR + off + 4);
        if (w1 !== 0xFFFFFFFF && (w1 & 1) !== 0) { reasons.push('hook_cave'); break; }
      }
    }
    return { active: reasons.length > 0, reasons };
  }

  async function restoreHook() {
    await writeHalf(D.HOOK_ADDR, D.HOOK_STOCK[0]);
    if ((await readHalf(D.HOOK_ADDR)) !== D.HOOK_STOCK[0]) throw makeErr('Hook stock restore verify mismatch 0', 'Could not undo camera setup cleanly.');
    await writeHalf(D.HOOK_ADDR + 2, D.HOOK_STOCK[1]);
    if ((await readHalf(D.HOOK_ADDR + 2)) !== D.HOOK_STOCK[1]) throw makeErr('Hook stock restore verify mismatch 1', 'Could not undo camera setup cleanly.');
  }
  async function eraseStubAndStatus() {
    for (let k = 0; k < D.RAM_STUB_HWS.length; k++) await writeHalf(D.LOADER_ADDR + k * 2, 0xFFFF);
    for (let k = 0; k < 12; k++) await writeHalf(D.STATUS_ADDR + k * 2, 0xFFFF);
  }
  async function readStatusStable() {
    const snap = async () => [
      await readU32(D.STATUS_ADDR),
      await readU32(D.STATUS_ADDR + 4),
      await readU32(D.STATUS_ADDR + 8),
      await readU32(D.STATUS_ADDR + 12),
      await readU32(D.STATUS_ADDR + 16),
      await readU32(D.STATUS_ADDR + 20),
    ];
    const s1 = await snap(), s2 = await snap();
    return { stable: s1.every((v, i) => v === s2[i]), ran: s2[0], wrc: s2[1], rrc: s2[2] };
  }

  function resolveAllIKeys() {
    if (!st.allI || st.region === 'pal') return [];
    const rates = st.alliRate === '2400' ? ['2400']
      : (st.alliRate === '24' ? ['2398', '2400'] : ['2398', '2400', '2997', '5994']);
    const out = [];
    for (const [k] of UI.V23_ALLI_CATALOG) {
      const [fmt, rt] = k.split('_');
      if (st.alliFmts[fmt] && rates.includes(rt)) out.push(k);
    }
    return out;
  }

  function buildOptions() {
    const pal = st.region === 'pal';
    const alliKeys = resolveAllIKeys();
    return {
      mode: pal ? 'pal_standard' : 'standard',
      res_key: st.resKey,
      bitrate: st.ogBr,
      cinema: st.lookNr0,
      open_gate_true24: !pal && st.ogFps === '24.00p',
      hdmi1080: st.hdmi1080,
      fhd120: !pal,
      ana_desqueeze: true,
      true24_c4k: !pal && st.true24_c4k,
      true24_4k: !pal && st.true24_4k,
      ana4k_lg: !pal && st.ana4kLg,
      all_i: alliKeys.length > 0,
      alli_keys: alliKeys,
      s35_uhd48: !pal && st.s35_48,
      s35_uhd48_bitrate: st.s35Br,
      og24: !pal && st.og24,
      og24_bitrate: st.og24Br,
      og25: pal && st.og24,
      og25_bitrate: st.og24Br,
      og48: st.og48 && (pal || st.og48Fps === '48.00p' || st.og48Fps === 'both'),
      og60: !pal && st.og48 && (st.og48Fps === '59.94p' || st.og48Fps === 'both'),
      og48_fps: pal ? '50.00p' : st.og48Fps,
      og48_bitrate: st.og48Br,
      scope24: st.scope24,
      ...(st.scope24 && {
        scope24_mode: (!pal && st.sc24Fps === '24.00p') ? 'scope_2400' : 'scope_2398',
        scope24_res: st.sc24Res,
        scope24_bitrate: st.sc24Br,
      }),
      scope48: st.scope48,
      ...(st.scope48 && {
        scope48_rate: pal ? '5000p' : '4800p',
        scope48_exact: !pal,
        scope48_bitrate: st.sc48Br,
      }),
    };
  }

  // Presets persistence
  function loadCustomPresets() {
    try {
      const raw = localStorage.getItem(PRESETS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  function saveCustomPresets(list) {
    try { localStorage.setItem(PRESETS_KEY, JSON.stringify(list)); } catch (_) {}
  }
  function applyPresetState(preset) {
    Object.assign(st, JSON.parse(JSON.stringify(preset.state)));
    activePresetId = preset.id;
    syncUI();
  }
  function renderPresets() {
    const strip = $('presetStrip');
    const all = [...BUILTIN_PRESETS, ...loadCustomPresets()];
    strip.innerHTML = '';
    for (const p of all) {
      const chip = document.createElement('div');
      chip.className = 'preset-chip' + (activePresetId === p.id ? ' active' : '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = p.name;
      btn.style.cssText = 'background:none;border:none;padding:0;color:inherit;font:inherit;';
      btn.onclick = () => applyPresetState(p);
      chip.appendChild(btn);
      if (!p.builtin) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'preset-del';
        del.title = 'Delete profile';
        del.textContent = '×';
        del.onclick = e => {
          e.stopPropagation();
          const next = loadCustomPresets().filter(x => x.id !== p.id);
          saveCustomPresets(next);
          if (activePresetId === p.id) activePresetId = '';
          renderPresets();
        };
        chip.appendChild(del);
      }
      strip.appendChild(chip);
    }
  }

  function syncUI() {
    const pal = st.region === 'pal';
    const og = D.OG_SPECS[st.resKey];
    const sc = D.SC24_SPECS[st.sc24Res];
    const opts = buildOptions();

    $('btnRegionNtsc').classList.toggle('active', !pal);
    $('btnRegionPal').classList.toggle('active', pal);
    $('blockOgFps').classList.toggle('hidden', pal);
    $('btnOg2398').classList.toggle('active', st.ogFps === '23.98p');
    $('btnOg2400').classList.toggle('active', st.ogFps === '24.00p');
    $('btnLookStd').classList.toggle('active', !st.lookNr0);
    $('btnLookNr0').classList.toggle('active', st.lookNr0);

    $('ogDensityMeta').textContent = `${og.dim} · ${og.mult} data/px`;
    for (const [id, k] of [['btnRes6k','6k'],['btnRes46k','46k'],['btnRes42k','42k'],['btnRes384k','384k'],['btnRes288k','288k']]) {
      $(id).classList.toggle('active', st.resKey === k);
    }
    for (const [id, b] of [['ogBr200','200m'],['ogBr150','150m'],['ogBr100','100m'],['ogBr72','72m']]) {
      $(id).classList.toggle('active', st.ogBr === b);
    }

    $('sc24Title').textContent = pal ? 'CinemaScope 25p' : 'CinemaScope 24p';
    $('btnToggleScope24').classList.toggle('on', st.scope24);
    $('bodyScope24').classList.toggle('hidden', !st.scope24);
    $('sc24FpsRow').classList.toggle('hidden', pal);
    $('sc24Summary').textContent = st.scope24
      ? `Full width · ${sc.label} · ${pal ? '25.00p' : st.sc24Fps} · ${st.sc24Br.toUpperCase()}`
      : 'Off';
    $('sc24Dim').textContent = sc.dim;
    $('sc24_2398').classList.toggle('active', st.sc24Fps === '23.98p');
    $('sc24_2400').classList.toggle('active', st.sc24Fps === '24.00p');
    for (const [id, k] of [['scRes6k','6k_scope'],['scRes4k','4k_scope'],['scResUhd','uhd_scope'],['scRes288k','288k_scope']]) {
      $(id).classList.toggle('active', st.sc24Res === k);
    }
    for (const [id, b] of [['sc24Br200','200m'],['sc24Br150','150m'],['sc24Br100','100m'],['sc24Br72','72m']]) {
      $(id).classList.toggle('active', st.sc24Br === b);
    }

    $('sc48Title').textContent = pal ? 'CinemaScope 50p' : 'CinemaScope C4K 48.00p';
    $('btnToggleScope48').classList.toggle('on', st.scope48);
    $('bodyScope48').classList.toggle('hidden', !st.scope48);
    $('sc48Summary').textContent = st.scope48
      ? `${pal ? '3840x1664 · 50.00p · Replaces 4K 50p' : '4096x1664 · 48.00p · Full width'} · ${st.sc48Br.toUpperCase()}`
      : `${pal ? '3840x1664 · Replaces 4K 50p' : '4096x1664 · Full width'}`;
    for (const [id, b] of [['sc48Br200','200m'],['sc48Br150','150m'],['sc48Br100','100m'],['sc48Br72','72m']]) {
      $(id).classList.toggle('active', st.sc48Br === b);
    }

    $('og24Title').textContent = pal ? '3K Open Gate 25.00p' : '3K Open Gate 24.00p';
    $('btnToggleOg24').classList.toggle('on', st.og24);
    $('bodyOg24').classList.toggle('hidden', !st.og24);
    $('og24Summary').textContent = st.og24
      ? `2880x1920 · ${pal ? '25.00p' : '24.00p'} · ${st.og24Br.toUpperCase()}`
      : '2880x1920 · 3:2 · Fast readout (15.5 ms)';
    for (const [id, b] of [['og24Br200','200m'],['og24Br150','150m'],['og24Br100','100m'],['og24Br72','72m']]) {
      $(id).classList.toggle('active', st.og24Br === b);
    }

    $('og48Title').textContent = pal ? '3K Open Gate 50p' : '3K Open Gate 48p / 60p';
    $('og48FpsRow').classList.toggle('hidden', pal);
    $('btnToggleOg48').classList.toggle('on', st.og48);
    $('bodyOg48').classList.toggle('hidden', !st.og48);
    const og48Disp = pal ? '50.00p' : (st.og48Fps === 'both' ? '48p & 59.94p' : st.og48Fps);
    $('og48Summary').textContent = st.og48 ? `2880x1920 · ${og48Disp} · ${st.og48Br.toUpperCase()}` : '2880x1920 · 3:2 · Full width';
    $('og48Fps48').classList.toggle('active', st.og48Fps === '48.00p');
    $('og48Fps60').classList.toggle('active', st.og48Fps === '59.94p');
    $('og48FpsBoth').classList.toggle('active', st.og48Fps === 'both');
    for (const [id, b] of [['og48Br200','200m'],['og48Br150','150m'],['og48Br100','100m'],['og48Br72','72m']]) {
      $(id).classList.toggle('active', st.og48Br === b);
    }

    $('rowS35_48').classList.toggle('hidden', pal);
    $('btnToggleS35_48').classList.toggle('on', st.s35_48);
    $('bodyS35_48').classList.toggle('hidden', pal || !st.s35_48);
    $('s35_48Summary').textContent = st.s35_48 ? `3840x2160 · 48.00p · ${st.s35Br.toUpperCase()}` : '3840x2160 · APS-C · 16:9';
    for (const [id, b] of [['s35Br200','200m'],['s35Br150','150m'],['s35Br100','100m'],['s35Br72','72m']]) {
      $(id).classList.toggle('active', st.s35Br === b);
    }

    $('rowTrue24_c4k').classList.toggle('hidden', pal);
    $('btnToggleTrue24_c4k').classList.toggle('on', st.true24_c4k);
    $('rowTrue24_4k').classList.toggle('hidden', pal);
    $('btnToggleTrue24_4k').classList.toggle('on', st.true24_4k);
    $('rowAna4kLg').classList.toggle('hidden', pal);
    $('btnToggleAna4kLg').classList.toggle('on', st.ana4kLg);
    $('btnToggleHdmi').classList.toggle('on', st.hdmi1080);

    $('rowAllI').classList.toggle('hidden', pal);
    $('btnToggleAllI').classList.toggle('on', st.allI);
    $('bodyAllI').classList.toggle('hidden', pal || !st.allI);
    const alliKeys = opts.alli_keys || [];
    $('allISummary').textContent = st.allI
      ? `${alliKeys.length} ALL-I mode(s) selected · 400M needs V60/V90`
      : 'Requires V60/V90 SD cards for 400M';
    for (const [id, k] of [['alliFmtC4k','c4k'],['alliFmt4k','4k'],['alliFmt4ka','4ka'],['alliFmtFhd','fhd']]) {
      $(id).classList.toggle('active', st.alliFmts[k]);
    }
    for (const [id, r] of [['alliRate2400','2400'],['alliRate24','24'],['alliRateAll','all']]) {
      $(id).classList.toggle('active', st.alliRate === r);
    }

    // Live Summary
    const rows = [
      ['Install Mode', 'Temporary (RAM only)'],
      ['Open Gate', `${og.label} · ${pal ? '25.00p' : (opts.open_gate_true24 ? '24.00p' : '23.98p')} · ${st.ogBr.toUpperCase()}`],
      ['Texture', st.lookNr0 ? '0% NR & Sharpening' : 'Standard'],
      ['CinemaScope', st.scope24 ? `${sc.label} · ${pal ? '25.00p' : st.sc24Fps} · ${st.sc24Br.toUpperCase()}` : 'Off'],
    ];
    if (st.scope48) rows.push([pal ? 'CinemaScope 50p' : 'CinemaScope 48p', `${pal ? '50.00p' : '48.00p'} · ${st.sc48Br.toUpperCase()}`]);
    if (st.og24) rows.push([pal ? '3K Open Gate 25p' : '3K Open Gate 24p', st.og24Br.toUpperCase()]);
    if (st.og48) rows.push(['3K Open Gate Hi-FPS', `${og48Disp} · ${st.og48Br.toUpperCase()}`]);
    if (!pal && st.s35_48) rows.push(['Super35 4K 48p', st.s35Br.toUpperCase()]);
    if (!pal && alliKeys.length) rows.push(['ALL-I', `${alliKeys.length} modes`]);
    if (st.hdmi1080) rows.push(['HDMI Output', 'Forced 1080p']);
    rows.push(['Anamorphic', '1.65x & 1.25x De-Squeeze']);
    rows.push(['Rec Limit', 'Unlimited (thermal active)']);

    $('summaryList').innerHTML = rows.map(([k, v]) =>
      `<li class="summary-item"><span class="summary-k">${k}</span><span class="summary-v">${v}</span></li>`
    ).join('');

    const connected = !!(dev && dev.opened);
    const canApply = connected && !busy && !flashDirty && commitPhase === 'idle' && pb2Kind === 'stock' && ramSession === null;
    $('btnApplyRam').disabled = !canApply;
    $('btnVerify').disabled = !connected || busy || commitPhase !== 'armed';
    $('btnCancelCommit').disabled = !connected || busy || commitPhase !== 'armed';
    $('btnRestoreRam').disabled = !connected || busy || commitPhase !== 'idle' || ramSession === null;
    $('btnForceRestoreRam').disabled = $('btnRestoreRam').disabled;

    $('actionIdle').classList.toggle('hidden', commitPhase === 'armed' || ramSession !== null);
    $('commitBox').classList.toggle('hidden', commitPhase !== 'armed');
    $('armedBox').classList.toggle('hidden', commitPhase === 'armed' || ramSession === null);

    updateCameraLcd(pal, og, sc, opts, og48Disp);
    renderPresets();
  }

  function updateCameraLcd(pal, og, sc, opts, og48Disp) {
    const box = $('lcdSensorBox');
    if (!box) return;

    const ogFps = pal ? '25.00p' : (opts.open_gate_true24 ? '24.00p' : '23.98p');
    let modeTitle = `${og.label} OPEN GATE`;
    let modeSub = `${og.dim} · 3:2 · ${og.mult} data/px`;
    let fmtTag = `${og.label} ${ogFps} ${st.ogBr.toUpperCase()}`;
    let wPct = 86, hPct = 78;

    if (lcdFocus === 'sc24' && st.scope24) {
      const scFps = pal ? '25.00p' : st.sc24Fps;
      modeTitle = `CINEMASCOPE ${sc.label}`;
      modeSub = `${sc.dim} · 2.4:1 Full Width`;
      fmtTag = `${sc.label} ${scFps} ${st.sc24Br.toUpperCase()}`;
      wPct = 90; hPct = 48;
    } else if (lcdFocus === 'sc48' && st.scope48) {
      const sc48Dim = pal ? '3840×1664' : '4096×1664';
      const sc48Fps = pal ? '50.00p' : '48.00p';
      modeTitle = pal ? 'CINEMASCOPE 50P' : 'CINEMASCOPE 48P';
      modeSub = `${sc48Dim} · 2.4:1 Full Width`;
      fmtTag = `CS4K ${sc48Fps} ${st.sc48Br.toUpperCase()}`;
      wPct = 90; hPct = 48;
    } else if (lcdFocus === 'og24' && st.og24) {
      const f = pal ? '25.00p' : '24.00p';
      modeTitle = '3K OPEN GATE';
      modeSub = `2880×1920 · 3:2 · 15.5 ms readout`;
      fmtTag = `3K OG ${f} ${st.og24Br.toUpperCase()}`;
      wPct = 82; hPct = 74;
    } else if (lcdFocus === 'og48' && st.og48) {
      modeTitle = '3K OPEN GATE HI-FPS';
      modeSub = `2880×1920 · ${og48Disp} · Full Width`;
      fmtTag = `3K OG ${og48Disp} ${st.og48Br.toUpperCase()}`;
      wPct = 82; hPct = 74;
    } else if (lcdFocus === 's35' && !pal && st.s35_48) {
      modeTitle = 'SUPER35 4K 48P';
      modeSub = `3840×2160 · 16:9 APS-C Crop`;
      fmtTag = `S35 48.00p ${st.s35Br.toUpperCase()}`;
      wPct = 62; hPct = 48;
    }

    box.style.width = wPct + '%';
    box.style.height = hPct + '%';
    box.style.borderColor = (commitPhase === 'armed' || ramSession !== null) ? 'rgba(255, 31, 48, 0.85)' : 'rgba(255, 255, 255, 0.42)';

    $('lcdModeBig').textContent = modeTitle;
    $('lcdDimsSmall').textContent = modeSub;
    $('lcdTagFmt').textContent = fmtTag;
    $('lcdTagNr').textContent = st.lookNr0 ? '0% NR' : 'STD NR';
    $('lcdTagNr').className = 'lcd-tag' + (st.lookNr0 ? ' red' : '');

    if (ramSession !== null) {
      $('lcdTagRec').textContent = 'ACTIVE';
      $('lcdTagRec').className = 'lcd-tag green';
    } else if (commitPhase === 'armed') {
      $('lcdTagRec').textContent = 'STEP 1/2';
      $('lcdTagRec').className = 'lcd-tag red';
    } else {
      $('lcdTagRec').textContent = 'RAM';
      $('lcdTagRec').className = 'lcd-tag red';
    }

    const extraBadges = [];
    if (st.scope24) extraBadges.push(`+${sc.label}`);
    if (st.og48) extraBadges.push(`+3K ${pal ? '50p' : '48/60p'}`);
    else if (st.og24) extraBadges.push(`+3K ${pal ? '25p' : '24p'}`);
    $('lcdTagScope').textContent = extraBadges.length ? extraBadges.join(' ') : 'OPEN GATE';
  }

  async function inspectAndRoute(readOnlyOnly) {
    await verifySignatures();
    const dm = await readU32(D.DIRTY_MARKER_ADDR);
    if (isDirtyMarker(dm)) {
      flashDirty = true;
      showBanner('<strong>Camera memory is not clean.</strong> Take the battery out for 5 seconds, turn the camera back on in Service Mode, and click Recheck camera.', 'err');
      setStatus('Pull battery', 'armed');
      return;
    }
    flashDirty = false;
    const buf = await readRange(D.PB2_RAM_BASE, D.PB2_SIZE);
    const digest = sha256Hex(buf);
    const isStockPb2 = (digest === D.STOCK_PB2_SHA256);
    pb2Kind = isStockPb2 ? 'stock' : 'modified';

    const curHookBytes = new Uint8Array(8);
    for (let k = 0; k < 4; k++) {
      const h = await readHalf(0x866930E8 + k * 2);
      curHookBytes[k * 2] = h & 0xFF;
      curHookBytes[k * 2 + 1] = (h >>> 8) & 0xFF;
    }
    const isStockHook = (sha256Hex(curHookBytes) === D.STOCK_HOOK_SHA256);
    if (isStockPb2 && !isStockHook) {
      flashDirty = true;
      showBanner('<strong>Unexpected RAM hook state.</strong> Take the battery out for 5 seconds, turn the camera back on in Service Mode, and reconnect.', 'err');
      setStatus('Pull battery', 'armed');
      return;
    }

    const tempActive = isStockPb2 ? await detectActiveTempRam() : false;
    const pluginState = await detectLoadedPlugins();

    if (readOnlyOnly) {
      let msg = !isStockPb2
        ? 'Lumix S5 / S5D (FW 2.9) detected, but Always On Mode is currently installed. This console only runs Temporary Mode on stock firmware.'
        : (tempActive
          ? 'Lumix S5 / S5D (FW 2.9) compatible — Temporary unlock is already active in RAM. Pull battery for 5 seconds to reset.'
          : 'Lumix S5 / S5D (FW 2.9) compatible and ready for Temporary Mode.');
      if (pluginState.active) msg += ' SD plugins are active — remove SD card and pull battery before modifying RAM.';
      setHint('connectHint', msg, isStockPb2 && !pluginState.active ? 'safe' : '');
      log(`Compat check: pb2=${pb2Kind}, tempActive=${tempActive}, plugins=${pluginState.active}`);
      setStatus(tempActive ? 'Temp active' : 'Connected', tempActive ? 'unlocked' : 'ready');
      return;
    }

    setHint('connectHint', '');
    if (!isStockPb2) {
      showBanner('<strong>Always On Mode is installed on this camera.</strong> For safety, this RAM-only console does not modify or uninstall flash-based installs. Use stock firmware to apply Temporary Mode.', 'warn');
      setStatus('Always On detected', 'armed');
      return;
    }
    if (pluginState.active) {
      flashDirty = true;
      showBanner('<strong>SD plugins are running in RAM.</strong> Power off, remove plugin SD cards, pull the battery for 5 seconds, and reconnect.', 'warn');
      setStatus('Remove SD card', 'armed');
      return;
    }
    if (tempActive) {
      flashDirty = true;
      showBanner('<strong>Temporary unlock is already active.</strong> To apply new settings, take the battery out for 5 seconds, re-enter Service Mode, and click Recheck camera.', 'warn');
      setStatus('Temp active', 'unlocked');
      return;
    }

    hideBanner();
    prepExpanded = false;
    $('prepSteps').classList.add('hidden');
    $('btnTogglePrep').textContent = 'Show steps';
    setStatus('Connected', 'ready');
    log('Camera verified (Lumix DC-S5 / DC-S5D FW 2.9, stock RAM ready).');
  }

  async function applyRam(unlock) {
    if (busy || !dev?.opened || flashDirty || commitPhase !== 'idle') return;
    if (unlock && (pb2Kind !== 'stock' || ramSession !== null)) return;
    if (!unlock && !(ramSession && ramSession.dev === dev)) return;

    busy = true; commitPhase = 'staging'; syncUI();
    setHint('actionHint', ''); setHint('armedHint', ''); setHint('commitHint', '');
    if (unlock) setProg(2);
    let mutated = false;

    try {
      await verifySignatures();
      const pluginState = await detectLoadedPlugins();
      if (pluginState.active) {
        commitPhase = 'idle';
        showBanner('<strong>SD plugins detected in RAM.</strong> Pull SD card and battery for 5 seconds before making RAM changes.', 'warn');
        return;
      }
      const recFlags0 = await readHalf(D.REC_FLAGS_ADDR);
      if (recFlags0 & 0x0006) throw makeErr('Recording active', 'Stop recording on your camera first.');

      let cmdBuf = null, meta = null;
      if (unlock) {
        const options = buildOptions();
        const { all32, all16, copyBlob } = collectV24Patches(options);
        const pre32 = [], pre16 = [];
        for (const [a, s, p] of all32) {
          const cur = await readU32(a);
          if (cur !== (s >>> 0)) throw makeErr(`Preflight mismatch at ${hex8(a)}`, 'Camera RAM is not in a clean starting state. Pull the battery for 5 seconds and reconnect.');
          pre32.push([a, cur, p]);
        }
        for (const [a, s, p] of all16) {
          const cur = await readHalf(a);
          if (cur !== (s & 0xFFFF)) throw makeErr(`Preflight mismatch at ${hex8(a)}`, 'Camera RAM is not in a clean starting state. Pull the battery for 5 seconds and reconnect.');
          pre16.push([a, cur, p]);
        }
        const snapBase = (L.COPY_DST_UNCACHED & ~(D.BLOCK_BYTES - 1)) >>> 0;
        const snapLead = (L.COPY_DST_UNCACHED >>> 0) - snapBase;
        const snapAligned = (snapLead + D.RAM_SCRATCH_RESTORE_LEN + D.BLOCK_BYTES - 1) & ~(D.BLOCK_BYTES - 1);
        const snapRaw = await readRange(snapBase, snapAligned);
        const snapScratch = snapRaw.slice(snapLead, snapLead + D.RAM_SCRATCH_RESTORE_LEN);
        if (snapScratch.length !== D.RAM_SCRATCH_RESTORE_LEN) throw makeErr('Scratch snapshot mismatch', 'Could not read camera memory over USB-C.');

        cmdBuf = buildRamCommandBuffer(0, pre32.map(([a, , w]) => [a, w]), pre16.map(([a, , w]) => [a, w]), copyBlob);
        meta = { dev, options, priorScratch: snapScratch, prior32: pre32.map(([a, p]) => [a, p]), prior16: pre16.map(([a, p]) => [a, p]) };
      } else {
        cmdBuf = buildRamCommandBuffer(1, ramSession.prior32.slice().reverse(), ramSession.prior16.slice().reverse(), ramSession.priorScratch);
        meta = ramSession;
      }

      const recFlags1 = await readHalf(D.REC_FLAGS_ADDR);
      if (recFlags1 & 0x0006) throw makeErr('Recording started', 'Stop recording on your camera first.');

      ramMutating = true;
      mutated = true;
      if (unlock) setProg(10);

      const stats = await stageBufferVerified(D.SRC_RAM, cmdBuf, unlock ? (p => setProg(10 + p * 0.75)) : null);
      log(`Staged RAM command (${stats.writtenHws}/${stats.totalHws} hw verified).`);
      await writeU32(D.STATUS_ADDR + 0, 0x00000000);
      await writeU32(D.STATUS_ADDR + 4, 0xFFFFFFFF);
      for (let off = 8; off <= 20; off += 4) await writeU32(D.STATUS_ADDR + off, 0x00000000);

      for (let k = 0; k < D.RAM_STUB_HWS.length; k++) {
        await writeHalf(D.LOADER_ADDR + k * 2, D.RAM_STUB_HWS[k]);
        if ((await readHalf(D.LOADER_ADDR + k * 2)) !== D.RAM_STUB_HWS[k]) throw makeErr('RAM stub verify failed', 'Could not stage RAM helper.');
      }

      if ((await readHalf(D.REC_FLAGS_ADDR)) & 0x0006) {
        await eraseStubAndStatus();
        mutated = false;
        throw makeErr('Camera started recording', 'Stop recording and try again.');
      }

      await writeHalf(D.HOOK_ADDR, D.HOOK_PATCH[0]);
      if ((await readHalf(D.HOOK_ADDR)) !== D.HOOK_PATCH[0]) throw makeErr('Hook hw0 mismatch', 'Could not arm camera hook.');
      await writeHalf(D.HOOK_ADDR + 2, D.HOOK_PATCH[1]);
      if ((await readHalf(D.HOOK_ADDR + 2)) !== D.HOOK_PATCH[1]) throw makeErr('Hook hw1 mismatch', 'Could not arm camera hook.');

      ramMutating = false;
      setProg(null);
      pendingRamMeta = meta;
      pendingAction = unlock ? 'ram_apply' : 'ram_restore';
      commitPhase = 'armed';
      $('commitTitle').textContent = unlock ? 'Step 1 of 2 — Trigger Temporary Unlock' : 'Step 1 of 2 — Restore Stock RAM';
      $('commitDesc').innerHTML = unlock
        ? 'On your camera, open <strong>Menu → Video → Rec Quality</strong> once (you don’t need to pick a mode yet). Keep USB-C plugged in, then click <strong>Finish &amp; Verify</strong>.'
        : 'On your camera, open <strong>Menu → Video → Rec Quality</strong> once to restore stock RAM. Keep USB-C plugged in, then click <strong>Finish &amp; Verify</strong>.';
      setStatus('Step 1 of 2', 'armed');
      log(`RAM stub armed (${pendingAction}).`);
    } catch (e) {
      ramMutating = false;
      setProg(null);
      log('ERROR: ' + e.message);
      $('logDetails').open = true;
      if (mutated) {
        let cleaned = false;
        try { if (dev && dev.opened) { await restoreHook(); await eraseStubAndStatus(); cleaned = true; } } catch (_) {}
        pendingAction = ''; pendingRamMeta = null;
        if (cleaned) {
          commitPhase = 'idle';
          setHint(unlock ? 'actionHint' : 'armedHint', friendlyError(e), 'err');
          setStatus('Error', 'armed');
        } else {
          commitPhase = 'unknown'; flashDirty = true; ramSession = null;
          showBanner('<strong>Connection interrupted.</strong> Take the battery out for 5 seconds to return to normal.', 'err');
          setStatus('Pull battery', 'armed');
        }
      } else {
        commitPhase = 'idle';
        setHint(unlock ? 'actionHint' : 'armedHint', friendlyError(e), 'err');
      }
    } finally {
      busy = false;
      syncUI();
    }
  }

  async function verifyAndFinish() {
    if (busy || commitPhase !== 'armed') return;
    busy = true; commitPhase = 'verifying'; syncUI();
    setHint('commitHint', '');
    try {
      const stNow = await readStatusStable();
      if (!stNow.stable) { commitPhase = 'armed'; throw makeErr('Unstable status', 'Almost done on camera — wait 2 seconds and click Finish again.'); }
      if (stNow.ran === 0) { commitPhase = 'armed'; throw makeErr('Stub ran=0', 'Open Menu → Video → Rec Quality on your camera first, then click Finish.'); }
      if (stNow.ran === 1 && stNow.wrc === 0xFFFFFFFF) { commitPhase = 'armed'; throw makeErr('Stub running', 'Almost done on camera — wait 2 seconds and click Finish again.'); }
      if (stNow.ran !== 1 || stNow.wrc !== 0 || stNow.rrc !== D.RAM_MAGIC) {
        flashDirty = true;
        try { await restoreHook(); await eraseStubAndStatus(); } catch (_) {}
        commitPhase = 'unknown'; pendingAction = ''; pendingRamMeta = null; ramSession = null;
        showBanner('<strong>Memory update failed.</strong> Take the battery out for 5 seconds to return to stock.', 'err');
        setStatus('Pull battery', 'armed');
        return;
      }

      if ((await readHalf(D.HOOK_ADDR)) !== D.HOOK_STOCK[0] || (await readHalf(D.HOOK_ADDR + 2)) !== D.HOOK_STOCK[1]) {
        await restoreHook();
      }
      await eraseStubAndStatus();

      const wasApply = (pendingAction === 'ram_apply');
      const meta = pendingRamMeta;
      pendingAction = ''; pendingRamMeta = null; commitPhase = 'idle';
      if (wasApply) {
        ramSession = meta;
        setStatus('Temp unlocked', 'unlocked');
        log(`Temporary unlock verified in RAM (u32=${meta.prior32.length}, u16=${meta.prior16.length}).`);
      } else {
        ramSession = null;
        setStatus('Stock restored', 'ready');
        log('Stock RAM restored cleanly.');
      }
    } catch (e) {
      if (commitPhase === 'verifying') commitPhase = (dev && dev.opened) ? 'armed' : 'unknown';
      log('ERROR: ' + e.message);
      $('logDetails').open = true;
      if (commitPhase === 'unknown') {
        showBanner('<strong>Lost connection during verify.</strong> Take the battery out for 5 seconds to reset.', 'err');
        setStatus('Pull battery', 'armed');
      } else {
        setHint('commitHint', friendlyError(e), 'err');
      }
    } finally {
      busy = false;
      syncUI();
    }
  }

  async function cancelCommit() {
    if (busy || !dev?.opened || commitPhase !== 'armed') return;
    busy = true; syncUI();
    setHint('commitHint', '');
    try {
      const st0 = await readStatusStable();
      if (!st0.stable || st0.ran !== 0) {
        busy = false;
        return verifyAndFinish();
      }
      await restoreHook();
      await eraseStubAndStatus();
      pendingAction = ''; pendingRamMeta = null; commitPhase = 'idle';
      setStatus(ramSession ? 'Temp unlocked' : 'Connected', ramSession ? 'unlocked' : 'ready');
      log('Cancelled staged RAM operation cleanly.');
    } catch (e) {
      flashDirty = true; commitPhase = 'unknown'; pendingAction = ''; pendingRamMeta = null;
      showBanner('<strong>Could not confirm cancel.</strong> Pull the battery for 5 seconds to return to normal.', 'err');
      setStatus('Pull battery', 'armed');
      log('ERROR: ' + e.message);
    } finally {
      busy = false;
      syncUI();
    }
  }

  async function isUnlockedQidActive() {
    $('btnForceRestoreRam').classList.add('hidden');
    if (!(dev && dev.opened) || busy) return false;
    try {
      const qid = (await readHalf(0x08CC553A)) & 0x7FFF;
      if (D.UNLOCKED_QIDS.has(qid)) {
        setHint('armedHint', 'Your camera is currently set to an unlocked mode. Switch to a stock mode in Rec Quality first, or click Restore anyway.', 'err');
        $('btnForceRestoreRam').classList.remove('hidden');
        return true;
      }
    } catch (e) {
      setHint('armedHint', 'Could not verify active Rec Quality mode. Click Restore anyway if you are sure a stock mode is selected.', 'err');
      $('btnForceRestoreRam').classList.remove('hidden');
      return true;
    }
    return false;
  }

  async function handleConnect(readOnlyOnly) {
    if (!navigator.usb || busy) return;
    busy = true; syncUI();
    setHint('connectHint', '');
    let openedDev = null;
    try {
      const d = await navigator.usb.requestDevice({ filters: [{ vendorId: D.VID, productId: D.PID }] });
      if (dev && dev !== d) await closeUsbQuietly(dev);
      if (d.opened && typeof d.close === 'function') { try { await d.close(); } catch (_) {} }
      openedDev = d; dev = d; epOut = 0; epIn = 0;
      if (!dev.opened) await dev.open();
      if (!dev.configuration) await dev.selectConfiguration(1);
      await dev.claimInterface(0);
      for (const ep of (dev.configuration?.interfaces?.[0]?.alternate?.endpoints || [])) {
        if (ep.type === 'bulk' && ep.direction === 'out' && !epOut) epOut = ep.endpointNumber;
        if (ep.type === 'bulk' && ep.direction === 'in' && !epIn) epIn = ep.endpointNumber;
      }
      if (!epOut || !epIn) throw makeErr('USB endpoints missing', 'Could not connect. Make sure you held Playback + AF ON while turning the camera on.');
      commitPhase = 'idle'; pendingAction = ''; pendingRamMeta = null;
      await inspectAndRoute(readOnlyOnly);
    } catch (e) {
      if (openedDev && (!epOut || !epIn)) await closeUsbQuietly(openedDev);
      log('ERROR: ' + e.message);
      $('logDetails').open = true;
      const noDev = (e && e.name === 'NotFoundError') || /no device selected|not found|cancel/i.test(String(e?.message || ''));
      setHint('connectHint', noDev ? 'No Lumix camera selected. Make sure Service Mode is active and USB-C is plugged in.' : friendlyError(e), 'err');
    } finally {
      busy = false;
      syncUI();
    }
  }

  // Wire UI interactions
  function mutate(fn, focusArea = null) {
    fn();
    if (focusArea) lcdFocus = focusArea;
    activePresetId = '';
    syncUI();
  }

  if (!navigator.usb) $('browserWarn').classList.remove('hidden');

  $('btnHighlightSvc').onclick = () => {
    svcHighlighted = !svcHighlighted;
    $('cameraFrameWrap').classList.toggle('highlight-service', svcHighlighted);
    $('btnHighlightSvc').textContent = svcHighlighted ? 'Hide button highlights' : 'Highlight Service Mode buttons';
  };

  $('btnPreviewFc').onclick = () => {
    fcPreview = !fcPreview;
    $('lcdSensorBox').classList.toggle('fc-preview', fcPreview);
    $('btnPreviewFc').textContent = fcPreview ? 'Exit False Color preview' : 'Preview on LCD';
  };

  $('btnTogglePrep').onclick = () => {
    prepExpanded = !prepExpanded;
    $('prepSteps').classList.toggle('hidden', !prepExpanded);
    $('btnTogglePrep').textContent = prepExpanded ? 'Hide steps' : 'Show steps';
  };
  $('btnConnect').onclick = () => handleConnect(false);
  $('btnCompat').onclick = () => handleConnect(true);
  $('btnBannerReconnect').onclick = () => handleConnect(false);

  $('btnSavePreset').onclick = () => {
    const name = window.prompt('Name this Temporary Mode profile:', 'My S5 Setup');
    if (!name || !name.trim()) return;
    const list = loadCustomPresets();
    const id = 'custom_' + Date.now();
    list.push({ id, name: name.trim().slice(0, 28), builtin: false, state: JSON.parse(JSON.stringify(st)) });
    saveCustomPresets(list);
    activePresetId = id;
    renderPresets();
  };

  $('btnRegionNtsc').onclick = () => mutate(() => { st.region = 'ntsc'; }, 'og');
  $('btnRegionPal').onclick = () => mutate(() => { st.region = 'pal'; }, 'og');
  $('btnOg2398').onclick = () => mutate(() => { st.ogFps = '23.98p'; }, 'og');
  $('btnOg2400').onclick = () => mutate(() => { st.ogFps = '24.00p'; }, 'og');
  $('btnLookStd').onclick = () => mutate(() => { st.lookNr0 = false; }, 'og');
  $('btnLookNr0').onclick = () => mutate(() => { st.lookNr0 = true; }, 'og');
  for (const [id, k] of [['btnRes6k','6k'],['btnRes46k','46k'],['btnRes42k','42k'],['btnRes384k','384k'],['btnRes288k','288k']]) {
    $(id).onclick = () => mutate(() => { st.resKey = k; }, 'og');
  }
  for (const [id, b] of [['ogBr200','200m'],['ogBr150','150m'],['ogBr100','100m'],['ogBr72','72m']]) {
    $(id).onclick = () => mutate(() => { st.ogBr = b; }, 'og');
  }

  $('btnToggleScope24').onclick = () => mutate(() => { st.scope24 = !st.scope24; }, st.scope24 ? 'og' : 'sc24');
  $('sc24_2398').onclick = () => mutate(() => { st.sc24Fps = '23.98p'; }, 'sc24');
  $('sc24_2400').onclick = () => mutate(() => { st.sc24Fps = '24.00p'; }, 'sc24');
  for (const [id, k] of [['scRes6k','6k_scope'],['scRes4k','4k_scope'],['scResUhd','uhd_scope'],['scRes288k','288k_scope']]) {
    $(id).onclick = () => mutate(() => { st.sc24Res = k; }, 'sc24');
  }
  for (const [id, b] of [['sc24Br200','200m'],['sc24Br150','150m'],['sc24Br100','100m'],['sc24Br72','72m']]) {
    $(id).onclick = () => mutate(() => { st.sc24Br = b; }, 'sc24');
  }

  $('btnToggleScope48').onclick = () => mutate(() => { st.scope48 = !st.scope48; }, st.scope48 ? 'og' : 'sc48');
  for (const [id, b] of [['sc48Br200','200m'],['sc48Br150','150m'],['sc48Br100','100m'],['sc48Br72','72m']]) {
    $(id).onclick = () => mutate(() => { st.sc48Br = b; }, 'sc48');
  }
  $('btnToggleOg24').onclick = () => mutate(() => { st.og24 = !st.og24; }, st.og24 ? 'og' : 'og24');
  for (const [id, b] of [['og24Br200','200m'],['og24Br150','150m'],['og24Br100','100m'],['og24Br72','72m']]) {
    $(id).onclick = () => mutate(() => { st.og24Br = b; }, 'og24');
  }
  $('btnToggleOg48').onclick = () => mutate(() => { st.og48 = !st.og48; }, st.og48 ? 'og' : 'og48');
  $('og48Fps48').onclick = () => mutate(() => { st.og48Fps = '48.00p'; }, 'og48');
  $('og48Fps60').onclick = () => mutate(() => { st.og48Fps = '59.94p'; }, 'og48');
  $('og48FpsBoth').onclick = () => mutate(() => { st.og48Fps = 'both'; }, 'og48');
  for (const [id, b] of [['og48Br200','200m'],['og48Br150','150m'],['og48Br100','100m'],['og48Br72','72m']]) {
    $(id).onclick = () => mutate(() => { st.og48Br = b; }, 'og48');
  }
  $('btnToggleS35_48').onclick = () => mutate(() => { st.s35_48 = !st.s35_48; }, st.s35_48 ? 'og' : 's35');
  for (const [id, b] of [['s35Br200','200m'],['s35Br150','150m'],['s35Br100','100m'],['s35Br72','72m']]) {
    $(id).onclick = () => mutate(() => { st.s35Br = b; }, 's35');
  }
  $('btnToggleTrue24_c4k').onclick = () => mutate(() => { st.true24_c4k = !st.true24_c4k; });
  $('btnToggleTrue24_4k').onclick = () => mutate(() => { st.true24_4k = !st.true24_4k; });
  $('btnToggleAna4kLg').onclick = () => mutate(() => { st.ana4kLg = !st.ana4kLg; });
  $('btnToggleHdmi').onclick = () => mutate(() => { st.hdmi1080 = !st.hdmi1080; });
  $('btnToggleAllI').onclick = () => mutate(() => { st.allI = !st.allI; });
  for (const [id, k] of [['alliFmtC4k','c4k'],['alliFmt4k','4k'],['alliFmt4ka','4ka'],['alliFmtFhd','fhd']]) {
    $(id).onclick = () => mutate(() => { st.alliFmts[k] = !st.alliFmts[k]; });
  }
  for (const [id, r] of [['alliRate2400','2400'],['alliRate24','24'],['alliRateAll','all']]) {
    $(id).onclick = () => mutate(() => { st.alliRate = r; });
  }

  $('btnApplyRam').onclick = () => applyRam(true);
  $('btnVerify').onclick = verifyAndFinish;
  $('btnCancelCommit').onclick = cancelCommit;
  $('btnRestoreRam').onclick = async () => {
    if (await isUnlockedQidActive()) return;
    return applyRam(false);
  };
  $('btnForceRestoreRam').onclick = () => {
    $('btnForceRestoreRam').classList.add('hidden');
    setHint('armedHint', '');
    return applyRam(false);
  };

  navigator.usb?.addEventListener('disconnect', e => {
    if (dev && e.device === dev) {
      const interrupted = (commitPhase !== 'idle' || !!pendingAction || ramMutating);
      dev = null; pendingAction = ''; pendingRamMeta = null;
      commitPhase = 'idle'; ramMutating = false; ramSession = null;
      $('btnForceRestoreRam').classList.add('hidden');
      if (interrupted) {
        flashDirty = true;
        showBanner('<strong>USB-C unplugged during Temporary RAM update.</strong> Pull the battery for 5 seconds to return to stock.', 'err');
        setStatus('Pull battery', 'armed');
      } else {
        setStatus('Unplugged', '');
      }
      syncUI();
    }
  });

  syncUI();
})();
