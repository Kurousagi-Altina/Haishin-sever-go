// 批量核对：规则库每个法术 → spellActionFromRule 的解析结果（施放时实际用的行动）
//   node scripts/tt-audit/spells.js            # 打印有疑点的法术（按疑点分组）
//   node scripts/tt-audit/spells.js --all      # 另外写出全部法术的解析表 scripts/tt-audit/out/spells.tsv
//   node scripts/tt-audit/spells.js 火球术 缓慢术   # 只看这几个法术的完整解析
'use strict';
const fs = require('fs');
const path = require('path');
const { load, rules } = require('./harness');

const tt = load({ quiet: true });
if (tt.errors.length) console.log('脚本加载错误：\n  ' + tt.errors.join('\n  '));
const SPELLS = rules('法术.json');
const RULE_AREA = tt.get('RULE_AREA');
const STATUS_BY_ID = tt.get('STATUS_BY_ID');
const SPELL_FIX = tt.get('SPELL_FIX');
const MARK_SPELLS = tt.get('MARK_SPELLS');
const AREA_PICK = tt.get('AREA_PICK');
tt.run('(ttAsk = function() { return Promise.resolve(null); }, notice = function() {})');

// 施放时 castFromSheet 先问 wsCast（tabletop-wspell.js）：武器戏法、斩击类、武器增益由它接管，不走规则库解析
function wsTakes(r) {
    let got = null;
    const sh = { level: 5, attacks: [{ name: '长剑', atk: '+5', damage: '1d8+3', type: '挥砍' }] };
    const ok = tt.run('wsCast({ name: r.name, level: r.level }, sh, null, r, function(a) { got.a = a; })', { r: r, sh: sh, got: (got = {}) });
    return ok ? (got.a || {}) : null;
}

function cast(r, lv) {
    return tt.run('spellActionFromRule(r, sh, null)', { r: r, sh: { level: lv || 5 } });
}
function upcastAt(a, slot) {
    const b = JSON.parse(JSON.stringify(a));
    tt.run('applySlotLevel(b, n)', { b: b, n: slot });
    return b;
}
function areaText(ar) {
    if (!ar || !ar.shape) return '';
    return ar.shape + ar.size + (ar.width && ar.width !== 5 ? '×' + ar.width : '') + (ar.self ? '·自身' : '');
}
function ruleArea(r) {
    const a = r.area;
    if (!a || !a.shape) return '';
    return a.shape + a.size + (a.width ? '×' + a.width : '') + (a.origin ? '·' + a.origin : '');
}

const flags = {};
function flag(key, name, why) { (flags[key] = flags[key] || []).push(name + (why ? '：' + why : '')); }
const FLAG_TITLE = {
    specialScale:'升环改变范围、时长、门槛、随从或后续段（复查实际提示及操作）',
    specialDamage:'首段外另有判定或提示（与规则逐项对照）',
    saveKind: '规则有豁免，解析却不是豁免',
    attackKind: '规则是法术攻击，解析却不是攻击',
    healKind: '规则有治疗 / 临时生命，解析却不是',
    dmgLost: '规则有伤害，解析没有伤害骰',
    partsDropped: '规则有多段伤害，只用了第一段（需人工看是不是二选一 / 后续回合伤害）',
    condUnmapped: '规则里的状态没有对应的房间状态（施放后不会挂状态）',
    condMulti: '规则有多个状态，只挂第一个',
    areaUnmapped: '规则范围形状不认识（会当成单体）',
    noUpcast: '规则写了升环，解析没有升环',
    upcastNoEffect: '有升环但升一环后伤害 / 目标不变',
    cantrip: '伤害戏法没有强化表',
    effectEmpty: '「仅附加状态」却没有状态也没有伤害（施放只记录，不改任何东西）',
    zoneReview: '持续范围法术会在地图上留区域（检查是否该留）',
    chooseMissed: '摘要写了「选择 / 任意数量」又有范围，但没有按选目标处理',
    pickNoArea: '多个目标没有范围（多目标点选）',
    selfArea: '自身为中心的范围（是否包含施法者自己要看法术）',
    fixed: '被 SPELL_FIX / MARK_SPELLS 改写过（复查改写是否仍正确）',
    ws: '由 tabletop-wspell.js 接管（武器戏法 / 斩击 / 武器增益，不走规则库解析）'
};

const rows = [];
const only = process.argv.slice(2).filter(function(s) { return !/^--/.test(s); });
SPELLS.forEach(function(r) {
    if (only.length && only.indexOf(r.name) < 0) return;
    let a;
    try { a = cast(r, 5); } catch (e) { flag('crash', r.name, String(e && e.message || e)); return; }
    const nm = r.name;
    const sum = String(r.summary || '');
    const ws = wsTakes(r);
    if (ws) { flag('ws', nm, ws.kind ? ws.kind + (ws.status ? '+' + ws.status : '') : '（选武器后再生成）'); rows.push({ r: r, a: a, up1: null, ws: true }); return; }
    const fixed = !!(SPELL_FIX[nm] || MARK_SPELLS[nm]);
    if (fixed) flag('fixed', nm, a.kind + (a.status ? '+' + a.status : ''));
    if (r.save && a.kind !== 'save' && !fixed) flag('saveKind', nm, '规则 ' + r.save + '，解析 ' + a.kind);
    if (r.attack && a.kind !== 'attack' && !fixed) flag('attackKind', nm, '解析 ' + a.kind);
    if ((r.heal || r.tempHp) && !r.save && !r.attack && a.kind !== 'heal' && a.kind !== 'temp') flag('healKind', nm, '解析 ' + a.kind);
    const dmg = (r.damage || []);
    if (dmg.length && !a.damage && a.kind !== 'heal' && a.kind !== 'temp' && !fixed) flag(a.detail?'specialDamage':'dmgLost', nm, (a.detail||'')+' ｜ '+dmg.map(function(d) { return d.dice + d.type; }).join('、'));
    if (dmg.length > 1 && (a.parts || []).length < dmg.length - 1 && a.damage) {
        const used = [a.damage + (a.dtype || '')].concat((a.parts || []).map(function(p) { return p.dice + p.type; }));
        flag(a.detail?'specialDamage':'partsDropped', nm, (a.detail||'')+' ｜ 规则 ' + dmg.map(function(d) { return d.dice + d.type; }).join(' / ') + ' → 用了 ' + used.join('+') + ' ｜ ' + sum.slice(0, 60));
    }
    const conds = r.conditions || [];
    const unm = conds.filter(function(c) { return !STATUS_BY_ID[c]; });
    if (unm.length) flag('condUnmapped', nm, unm.join(','));
    if (conds.filter(function(c) { return STATUS_BY_ID[c]; }).length > 1) flag('condMulti', nm, conds.join(',') + ' → ' + a.status);
    if (r.area && r.area.shape && !RULE_AREA[r.area.shape]) flag('areaUnmapped', nm, r.area.shape);
    const up = r.upcast || {};
    const upText = String(up.text || '');
    if (r.level > 0 && upText && !a.upcast) {
        const high=upcastAt(a,9);
        if(high.detail && high.detail!==a.detail) flag('specialScale',nm,a.detail+' → 9 环 '+high.detail);
        else flag('noUpcast', nm, upText.slice(0, 50));
    }
    let up1 = null;
    if (a.upcast) {
        up1 = upcastAt(a, (a.spellLevel || 1) + (a.upcast.step || 1));
        if (up1.damage === a.damage && up1.targets === a.targets) flag('upcastNoEffect', nm, JSON.stringify(a.upcast) + ' ｜ ' + upText.slice(0, 40));
    }
    if (r.level === 0 && a.damage && !r.cantripScaling) flag('cantrip', nm, a.damage);
    if (a.kind === 'effect' && !a.status && !a.damage) flag('effectEmpty', nm, sum.slice(0, 50));
    if (a.zone) flag('zoneReview', nm, areaText(a.area) + ' ｜ ' + sum.slice(0, 50));
    if (r.area && r.area.shape && /选择|任意数量|任意数目|指定/.test(sum) && !a.pick && !a.choose) flag('chooseMissed', nm, sum.slice(0, 70));
    if (!(a.area && a.area.shape) && (a.targets || 1) > 1) flag('pickNoArea', nm, a.kind + ' ×' + a.targets);
    if (a.area && a.area.self && a.area.shape) flag('selfArea', nm, areaText(a.area) + (a.enemiesOnly ? ' 仅敌人' : '') + (a.pick ? ' pick' : a.choose ? ' choose' : ' 全部'));
    rows.push({ r: r, a: a, up1: up1 });
});

function cell(v) { return v === undefined || v === null ? '' : String(v).replace(/\t|\n/g, ' '); }
if (only.length) {
    rows.forEach(function(x) {
        const a = x.a;
        console.log('== ' + x.r.name + '（' + x.r.level + ' 环）' + x.r.summary);
        console.log(JSON.stringify({ kind: a.kind, save: a.save, half: a.half, damage: a.damage, dtype: a.dtype, parts: a.parts, status: a.status, also: a.also, dmgEnd: a.dmgEnd, dmgSave: a.dmgSave,
            area: areaText(a.area), targets: a.targets, range: a.range, reach: a.reach, conc: a.conc, cost: a.cost, pick: a.pick, choose: a.choose,
            zone: a.zone, lasting: a.lasting, enemiesOnly: a.enemiesOnly, zoneWhen: a.zoneWhen, upcast: a.upcast, up1: x.up1 && { damage: x.up1.damage, targets: x.up1.targets }, detail:a.detail, note: a.scaleNote }, null, 1));
    });
} else {
    Object.keys(flags).forEach(function(k) {
        console.log('\n## ' + (FLAG_TITLE[k] || k) + '（' + flags[k].length + '）');
        flags[k].forEach(function(s) { console.log('- ' + s); });
    });
    console.log('\n共 ' + SPELLS.length + ' 个法术，解析 ' + rows.length + ' 个');
}
if (process.argv.indexOf('--all') >= 0) {
    const outDir = path.join(__dirname, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const head = ['法术', '环', '规则豁免', '规则伤害', '规则范围', '规则目标', '规则状态', '解析类型', '豁免', '减半', '伤害', '附加', '状态', '范围', '目标', '射程', '专注', '选目标', '留区域', '升一环'];
    const lines = [head.join('\t')].concat(rows.map(function(x) {
        const r = x.r, a = x.a;
        return [r.name, r.level, (r.save || '') + (r.onSave ? '/' + r.onSave : ''), (r.damage || []).map(function(d) { return d.dice + d.type; }).join(' '), ruleArea(r), r.targets || '',
            (r.conditions || []).join(','), a.kind, a.save || '', a.half ? '半' : '', (a.damage || '') + (a.dtype || ''), (a.parts || []).map(function(p) { return p.dice + p.type; }).join('+'),
            a.status || '', areaText(a.area), a.targets, a.range || (a.reach ? '触' + a.reach : ''), a.conc ? '专注' : '', a.pick ? '至多' + a.targets : a.choose ? '任选' : '',
            a.zone ? '区域' : '', x.ws ? 'wspell 接管' : x.up1 ? (x.up1.damage || '') + (x.up1.targets !== a.targets ? ' ×' + x.up1.targets : '') : ''].map(cell).join('\t');
    }));
    fs.writeFileSync(path.join(outDir, 'spells.tsv'), '﻿' + lines.join('\n'), 'utf8');
    console.log('已写出 ' + path.join(outDir, 'spells.tsv'));
}
