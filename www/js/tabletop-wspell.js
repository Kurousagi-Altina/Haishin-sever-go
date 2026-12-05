// 跑团桌面：附在武器攻击上的法术（按不全书 2024 / 塔莎的条文逐个处理，通用解析会算错的都在这里）
// 1. 武器戏法：轰雷剑、翠炎剑、克敌先击——选一把武器，用武器本身的命中和伤害，再加戏法的额外伤害 / 效果
// 2. 命中后施放（附赠动作）：炽焰斩、雷鸣斩、激愤斩、闪耀斩、致盲斩、惊惧斩、放逐斩、捕获打击、荆棘之雨
//    ——额外伤害随这次攻击直接造成（不受豁免影响，重击时骰子翻倍），豁免只决定状态
// 3. 闪电箭矢：用远程武器的命中，伤害换成 4d8 闪电（未命中受一半），之后对周围 10 尺结算溅射
// 4. 武器增益：神恩、元素武器、魔化武器、神圣武器、西风打击、十字军披风——挂在持有者身上（状态的 wb），
//    之后每次武器攻击自动加命中 / 伤害（见 wbTargetMods）；橡棍术改武器的属性和伤害骰（见 wsAdjustWeapon）
// 5. 灵体武器：补上 1d8 + 施法属性调整值 力场伤害
// 依赖 tabletop-action.js / tabletop-class.js / tabletop-class2.js / tabletop-status.js

var WS_RIDERS = { // 命中后施放的法术：kind = 结算方式；melee = 只限近战武器 / 徒手；ranged = 只限远程武器
    '炽焰斩': { melee: true, kind: 'auto', status: 'searing', dotType: '火焰', stSave: 'con', stWhen: 'start', rounds: 10 },
    '雷鸣斩': { melee: true, kind: 'save', save: 'str', status: 'prone', note: '豁免失败：倒地并被推离 10 尺（结算后在记录里点「推开」或手动移动）' },
    '激愤斩': { melee: true, kind: 'save', save: 'wis', status: 'frightened', repeat: true, rounds: 10 },
    '闪耀斩': { melee: true, kind: 'auto', status: 'shining', conc: true, rounds: 10 },
    '致盲斩': { melee: true, kind: 'auto', status: 'blinded', stSave: 'con', stWhen: 'end', rounds: 10 },
    '惊惧斩': { melee: true, kind: 'save', save: 'wis', status: 'stunned', until: 'srcEnd' },
    '放逐斩': { melee: true, kind: 'save', save: 'cha', status: 'banished', condHp: 50, conc: true, rounds: 10 },
    '捕获打击': { kind: 'save', save: 'str', status: 'restrained', noHitDmg: true, dotType: '穿刺', conc: true, rounds: 10,
        note: '大型或更大的生物豁免具有优势（请在目标上手动给优势）；束缚中的目标或触及内的生物可以用动作做力量（运动）检定对抗法术 DC 结束' },
    '荆棘之雨': { ranged: true, kind: 'save', save: 'dex', half: true, splash: 5, splashSelf: true }
};
var WS_RIDER_RE = /^(炽焰斩|雷鸣斩|激愤斩|闪耀斩|致盲斩|惊惧斩|放逐斩|捕获打击|荆棘之雨)$|searing\s*smite|thunderous\s*smite|wrathful\s*smite|shining\s*smite|blinding\s*smite|staggering\s*smite|banishing\s*smite|ensnaring\s*strike|hail\s*of\s*thorns/i;
var WS_EN = { 'searing smite': '炽焰斩', 'thunderous smite': '雷鸣斩', 'wrathful smite': '激愤斩', 'shining smite': '闪耀斩', 'blinding smite': '致盲斩',
    'staggering smite': '惊惧斩', 'banishing smite': '放逐斩', 'ensnaring strike': '捕获打击', 'hail of thorns': '荆棘之雨' };
function wsRiderName(n) {
    n = String(n || '').trim();
    if (WS_RIDERS[n]) return n;
    var low = n.toLowerCase().replace(/\s+/g, ' ');
    for (var k in WS_EN) if (low.indexOf(k) >= 0) return WS_EN[k];
    return '';
}
// 这次攻击之后可以施放的法术（角色卡上有的）：近战命中 → 斩击类 + 捕获打击；远程命中 → 荆棘之雨 + 捕获打击
function wsRiderList(csh, r, t) {
    var hit = t && (t.hit === 'hit' || t.hit === 'crit');
    if (!csh || !hit || !r || r.kind !== 'attack' || r.spell) return [];
    return (csh.spells || []).map(function(s, i) { return { s: s, i: i, key: wsRiderName(s.name) }; }).filter(function(x, k, all) {
        var d = x.key && WS_RIDERS[x.key];
        if (!d || all.findIndex(function(y) { return y.key === x.key; }) !== k) return false;
        if (d.melee && !r.melee) return false;
        if (d.ranged && r.melee) return false;
        return true;
    });
}

function wsLevel(sh) { return parseInt(sh && sh.level, 10) || 1; }
function wsTier(sh) { var lv = wsLevel(sh); return lv >= 17 ? 3 : lv >= 11 ? 2 : lv >= 5 ? 1 : 0; } // 戏法强化：5 / 11 / 17 级
// 远程武器：弹药 / 弓弩 / 投石索，或写了射程又不是投掷武器；其余算近战（投掷武器也能近战用）
function wsRanged(sh, at) {
    var txt = (at.name || '') + ' ' + (at.props || '');
    if (/投掷|thrown/i.test(at.props || '')) return false;
    return /弹药|ammunition|弓|弩|吹箭|投石|sling|bow/i.test(txt) || actionFromAttack(sh, at).range > 0 || /^\s*\d+\s*\/\s*\d+/.test(at.range || '');
}
function wsMelee(sh, at) { return !wsRanged(sh, at) && !/徒手|unarmed/i.test(at.name || '') || /投掷|thrown/i.test(at.props || ''); }

// 武器用的属性调整值（和「按当前属性重算」一样的判断：灵巧取高、远程用敏捷、契约武器可用魅力…）
function wsWeaponMod(sh, at) {
    var tmp = {};
    weaponRecalc(tmp, sh, at);
    var m = String(tmp.recalcNote || '').match(/（[^\s]+ ([+\-−]?\d+)/);
    return m ? parseInt(m[1].replace('−', '-'), 10) || 0 : 0;
}
// 把武器攻击的属性换成施法属性（克敌先击、橡棍术）：命中和伤害里的属性调整值换掉，卡上其他加值保留
function wsSwapAbility(a, sh, at, die) {
    var old = wsWeaponMod(sh, at), cm = castingMod(sh), c = sheetCasting(sh), d = cm - old;
    a.attack = signed(num(String(a.attack || '0').replace('+', ''), 0) + d) || '+0';
    var dm = String(a.damage || '').replace(/\s/g, ''), m = dm.match(/^(\d*d\d+)(.*?)([+\-]\d+)?$/);
    if (m) {
        var flat = (m[3] ? parseInt(m[3], 10) : 0) + d;
        a.damage = (die || m[1]) + m[2] + (flat ? signed(flat) : '');
    } else if (die) a.damage = die + (cm ? signed(cm) : '');
    return (c ? c.ability : '施法属性') + ' ' + (signed(cm) || '+0') + '（原来 ' + (signed(old) || '+0') + '）';
}

// 从卡上选一把武器（只有一把就直接用）
function wsPickWeapon(sh, filter, title) {
    var list = (sh.attacks || []).map(function(at, i) { return { at: at, i: i }; }).filter(function(x) { return filter(sh, x.at); });
    if (!list.length) return Promise.resolve(null);
    if (list.length === 1) return Promise.resolve(list[0]);
    return ttAsk({ title: title, text: '用哪把武器？', choices: list.map(function(x) { return { label: x.at.name + '（' + (x.at.atk || '') + '，' + (x.at.damage || '') + ' ' + (x.at.type || '') + '）', value: String(x.i) }; }) })
        .then(function(v) { return v == null ? null : list.filter(function(x) { return String(x.i) === v; })[0]; });
}

// 角色卡施放法术时的入口：处理了就返回 true（会自己打开行动框）
// open(a) = castFromSheet 里的「打标记 + 打开行动框」
function wsCast(sp, sh, caster, rule, open) {
    var n = String(sp && sp.name || '').trim();
    if (/轰雷剑|booming\s*blade/i.test(n)) return wsWeaponCantrip('boom', sp, sh, rule, open);
    if (/翠炎剑|翠焰剑|green.?flame\s*blade/i.test(n)) return wsWeaponCantrip('green', sp, sh, rule, open);
    if (/克敌先击|真击术|true\s*strike/i.test(n)) return wsWeaponCantrip('true', sp, sh, rule, open);
    if (/闪电箭矢|闪电箭|lightning\s*arrow/i.test(n)) return wsLightningArrow(sp, sh, rule, open);
    var rk = wsRiderName(n);
    if (rk) { open(wsRiderAction(rk, sp, sh, rule)); return true; }
    var b = wsBuffAction(n, sh, rule);
    if (b) { if (b.then) b.then(function(a) { if (a) open(a); }); else open(b); return true; }
    return false;
}

function wsBase(name, sh, rule) {
    var a = { name: name, kind: 'effect', range: 0, area: { shape: '', size: 0, width: 5, self: false }, targets: 1, isSpell: true, magic: true, fromRules: rule ? rule.source || true : '' };
    a.spellLevel = rule ? parseInt(rule.level, 10) || 0 : 0;
    a.slotLevel = a.spellLevel;
    a.school = rule ? rule.school || '' : '';
    a.cost = rule && rule.castingTime && rule.castingTime.unit === 'bonus' ? 'b' : 'a';
    a.conc = !!(rule && rule.duration && rule.duration.concentration);
    return a;
}

// ---- 1. 武器戏法 ----
function wsWeaponCantrip(kind, sp, sh, rule, open) {
    var name = kind === 'boom' ? '轰雷剑' : kind === 'green' ? '翠炎剑' : '克敌先击';
    wsPickWeapon(sh, kind === 'true' ? function() { return true; } : wsMelee, name).then(function(w) {
        if (!w) { notice('角色卡上没有' + (kind === 'true' ? '' : '近战') + '武器：先在「武器攻击」里添加一把（✏ / ＋ 武器）', true, 5000); return; }
        var a = actionFromAttack(sh, w.at), tier = wsTier(sh), notes = [];
        a.atkIdx = w.i;
        a.name = name + '（' + w.at.name + '）';
        a.cost = 'a';            // 魔法动作，不是攻击动作（不触发额外攻击）
        a.weaponSpell = kind;    // 仍是武器攻击：偷袭、斩击、武器精通照常
        a.spellLevel = 0;
        a.school = rule && rule.school || '';
        a.parts = (a.parts || []).slice();
        if (kind !== 'true') { a.range = 0; a.rangeLong = 0; a.reach = Math.max(5, a.reach || 0); } // 5 尺内的近战武器攻击（投掷武器也按近战用）
        if (kind === 'boom') {
            if (tier) a.parts.push({ dice: tier + 'd8', type: '雷鸣' });
            a.status = 'booming'; a.until = 'srcStart';
            a.mv = { dice: (tier + 1) + 'd8', type: '雷鸣' };
            notes.push('轰雷剑：武器伤害照常' + (tier ? '，额外 ' + tier + 'd8 雷鸣' : '') + '；命中后目标被能量笼罩到你下回合开始，期间主动移动 5 尺以上受到 ' + (tier + 1) + 'd8 雷鸣伤害（移动时记录里有按钮）');
        } else if (kind === 'green') {
            if (tier) a.parts.push({ dice: tier + 'd8', type: '火焰' });
            var cm = castingMod(sh);
            a.leap = (tier ? tier + 'd8' : '') + (cm || !tier ? signed(cm) || (tier ? '' : '0') : '');
            a.leap = a.leap.replace(/^\+/, '');
            notes.push('翠炎剑：武器伤害照常' + (tier ? '，额外 ' + tier + 'd8 火焰' : '') + '；命中后记录里有「翠炎跳跃」，对目标 5 尺内另一个生物造成 ' + a.leap + ' 火焰伤害');
        } else {
            var sw = wsSwapAbility(a, sh, w.at);
            if (tier) a.parts.push({ dice: tier + 'd6', type: '光耀' });
            notes.push('克敌先击：命中和伤害改用' + sw + (tier ? '，额外 ' + tier + 'd6 光耀' : '') + '；想造成光耀伤害就把伤害类型改成光耀');
        }
        a.scaleNote = notes.concat(rule && rule.source ? ['数据：' + rule.source] : []).join(' · ');
        open(a, 'wspell|' + name + '|' + w.at.name);
        fillMasteryFromRules(a, sh);
    });
    return true;
}

// ---- 2. 命中后施放 ----
function wsRiderAction(key, sp, sh, rule) {
    var d = WS_RIDERS[key], a = wsBase(key, sh, rule);
    var dmg = rule && (rule.damage || [])[0], dice = dmg ? String(dmg.dice).replace(/\s/g, '') : '', type = dmg ? String(dmg.type || '').replace(/^暗蚀$/, '黯蚀') : '';
    var up = rule && rule.upcast;
    a.kind = d.kind;
    a.cost = 'b';
    a.reach = d.ranged ? 0 : 5;
    a.range = d.ranged ? 600 : 0;
    a.dc = spellDCOf(sh);
    if (d.save) { a.save = d.save; a.half = !!d.half; }
    a.status = d.status || '';
    if (d.rounds) a.rounds = d.rounds;
    if (d.until) a.until = d.until;
    if (d.repeat) a.repeatSave = true;
    if (d.conc) a.conc = true;
    if (d.condHp) a.condHp = d.condHp;
    if (d.kind === 'save' && !d.half && !d.noHitDmg) a.keepDmg = true; // 额外伤害随攻击造成，豁免只防状态
    if (d.noHitDmg) { a.damage = ''; a.dotUp = { dice: dice || '1d6', type: d.dotType, from: a.spellLevel, inc: up && up.perLevelDice || '' }; }
    else { a.damage = dice; a.dtype = type; }
    if (d.dotType && !d.noHitDmg) a.dotUp = { dice: dice, type: d.dotType, from: a.spellLevel, inc: up && up.perLevelDice || '' }; // 炽焰斩：之后每回合同样的伤害
    if (d.stSave) a.stSave = { ab: d.stSave, dc: a.dc, when: d.stWhen };
    if (up && up.perLevelDice && !d.noHitDmg) a.upcast = { from: parseInt(up.from, 10) || a.spellLevel, dice: up.perLevelDice, step: up.step || 1 };
    a.baseDamage = a.damage;
    a.baseTargets = 1;
    var pre = actPreset && actPreset.at && Date.now() - actPreset.at < 180000 ? actPreset : null;
    if (pre && pre.crit && a.damage) { a.damage = doubleDice(a.damage); a.baseDamage = a.damage; if (a.upcast) a.upcast.dice = doubleDice(a.upcast.dice); a.critDoubled = true; }
    if (d.splash) { a.targets = 9; }
    var parts = [];
    parts.push(key + '：' + (d.noHitDmg ? '命中时不加伤害，' : '额外伤害随这次攻击造成' + (a.critDoubled ? '（重击，骰子已翻倍）' : '') + '，') +
        (d.kind === 'save' ? (a.keepDmg ? '豁免只决定「' + (STATUS_BY_ID[a.status] || {}).name + '」' : '豁免成功伤害减半') : '不用豁免，直接附加「' + (STATUS_BY_ID[a.status] || {}).name + '」'));
    if (d.stSave) parts.push('之后每回合' + (d.stWhen === 'start' ? '开始先受伤害再' : '结束时') + '进行' + ABILITY_NAMES[d.stSave] + '豁免，成功则结束');
    if (d.repeat) parts.push('每回合结束时重复豁免');
    if (d.condHp) parts.push('伤害后生命值 ≤ ' + d.condHp + ' 才进行魅力豁免（服务器判断）');
    if (d.splash) parts.push('目标和它周围 5 尺内的每个生物都要豁免（从记录里施放会自动选好）');
    if (d.note) parts.push(d.note);
    if (!pre) parts.push('通常在武器命中后从记录里的「⚡ 命中后施法」施放（会自动选好目标）');
    a.scaleNote = parts.concat(rule && rule.source ? ['数据：' + rule.source] : []).join(' · ');
    return a;
}

// ---- 3. 闪电箭矢 ----
function wsLightningArrow(sp, sh, rule, open) {
    wsPickWeapon(sh, wsRanged, '闪电箭矢').then(function(w) {
        if (!w) { notice('角色卡上没有远程武器', true); return; }
        var a = actionFromAttack(sh, w.at), base = wsBase('闪电箭矢', sh, rule);
        ['spellLevel', 'slotLevel', 'school', 'isSpell', 'magic'].forEach(function(k) { a[k] = base[k]; });
        a.isSpell = false; a.weaponSpell = 'arrow'; // 命中仍用武器攻击检定
        a.atkIdx = w.i;
        a.name = '闪电箭矢（' + w.at.name + '）';
        a.cost = 'b';
        a.damage = '4d8'; a.dtype = '闪电'; a.parts = []; a.mastery = '';
        a.missHalf = true;
        a.upcast = { from: 3, dice: '1d8', step: 1 }; a.baseDamage = a.damage;
        a.splashArrow = true;
        a.scaleNote = '闪电箭矢：用这把武器的攻击检定，伤害换成 4d8 闪电（代替武器伤害，未命中受一半）；结算后记录里有「⚡ 闪电溅射」：目标周围 10 尺内每个生物敏捷豁免，2d8 闪电，成功减半' + (rule && rule.source ? ' · 数据：' + rule.source : '');
        open(a, 'wspell|闪电箭矢|' + w.at.name);
    });
    return true;
}

// ---- 4. 武器增益 ----
var WS_BUFFS = {
    '神恩': { st: 'dfavor', self: true, rounds: 10, wb: { dice: '1d4', type: '光耀' }, note: '1 分钟内你的武器攻击命中时额外 1d4 光耀（自动加）' },
    '神圣武器': { st: 'holyweapon', touch: true, wb: { dice: '2d8', type: '光耀', magic: true }, note: '持有者用这把武器攻击命中时额外 2d8 光耀（自动加）；附赠动作结束法术引爆：30 尺内你选的生物体质豁免，4d8 光耀并目盲 1 分钟，成功减半不目盲（请用自定义行动结算）' },
    '西风打击': { st: 'zephyr', self: true, wb: { dice: '1d8', type: '力场', once: true, adv: true }, note: '下一次武器攻击检定自动优势、命中额外 1d8 力场（用掉后状态去掉）；持续时间内移动不引发借机攻击；那一回合步行速度 +30 尺' },
    '十字军披风': { st: 'crusader', self: true, wb: { dice: '1d4', type: '光耀', aura: 30, unarmed: true }, note: '你和 30 尺内的盟友用武器或徒手打击命中时额外 1d4 光耀（自动加，按攻击时的距离算）' },
    '橡棍术': { st: 'shillelagh', self: true, rounds: 10, note: '1 分钟内用短棒 / 长棍攻击：命中和伤害用施法属性，伤害骰变为 ' + '{die}' + '；从角色卡点这把武器时自动换好（可改成力场伤害）' }
};
function wsBuffAction(n, sh, rule) {
    var key = /元素武器|elemental\s*weapon/i.test(n) ? '元素武器' : /魔化武器|magic\s*weapon/i.test(n) ? '魔化武器' : /神恩|divine\s*favor/i.test(n) ? '神恩' :
        /神圣武器|holy\s*weapon/i.test(n) ? '神圣武器' : /西风打击|zephyr\s*strike/i.test(n) ? '西风打击' : /十字军披风|crusader'?s\s*mantle/i.test(n) ? '十字军披风' :
        /橡棍术|shillelagh/i.test(n) ? '橡棍术' : /灵体武器|spiritual\s*weapon/i.test(n) ? '灵体武器' : '';
    if (!key) return null;
    var a = wsBase(key, sh, rule);
    if (key === '灵体武器') { // 近战法术攻击 1d8 + 施法属性调整值 力场
        var cm = castingMod(sh), c = sheetCasting(sh);
        a.kind = 'attack'; a.spellAttack = true; a.attack = c && c.atk ? normBonus(c.atk) : signed(cm + sheetProf(sh));
        a.damage = '1d8' + (cm ? signed(cm) : ''); a.dtype = '力场'; a.range = 60; a.cost = 'b';
        a.upcast = { from: 2, dice: '1d8', step: 1 }; a.baseDamage = a.damage;
        a.scaleNote = '灵体武器：近战法术攻击，命中 1d8 + 施法属性调整值 力场（每高一环 +1d8）；之后的回合附赠动作移动 20 尺再攻击一次' + (rule && rule.source ? ' · 数据：' + rule.source : '');
        return a;
    }
    if (key === '元素武器' || key === '魔化武器') {
        var go = function(type) {
            a.kind = 'effect'; a.status = key === '元素武器' ? 'elemweapon' : 'magicweapon'; a.reach = 5;
            a.wbScale = key === '元素武器' ? 'elem' : 'magic'; a.wbType = type || '';
            a.scaleNote = key === '元素武器' ? '元素武器（' + type + '）：持有者用这把武器攻击 +1 命中、命中额外 1d4 ' + type + '（5–6 环 +2 / 2d4，7 环以上 +3 / 3d4），都自动加' :
                '魔化武器：持有者用这把武器攻击时命中和伤害 +1（3–5 环 +2，6 环以上 +3），按魔法武器算，都自动加';
            a.scaleNote += '。选持有这把武器的生物（可以是自己）' + (rule && rule.source ? ' · 数据：' + rule.source : '');
            return a;
        };
        if (key === '魔化武器') return go('');
        return ttAsk({ title: '元素武器', text: '选择伤害类型：', choices: ['强酸', '寒冷', '火焰', '闪电', '雷鸣'].map(function(t) { return { label: t, value: t }; }) }).then(function(t) { return t ? go(t) : null; });
    }
    var b = WS_BUFFS[key];
    a.kind = 'effect'; a.status = b.st;
    if (b.rounds) a.rounds = b.rounds;
    if (b.wb) a.wb = JSON.parse(JSON.stringify(b.wb));
    if (b.self) { a.selfOnly = true; a.range = 0; a.reach = 0; } else a.reach = 5;
    a.scaleNote = b.note.replace('{die}', wsShilDie(sh)) + (b.self ? '（目标选自己）' : '（选持有这把武器的生物）') + (rule && rule.source ? ' · 数据：' + rule.source : '');
    return a;
}
function wsShilDie(sh) { return ['d8', 'd10', 'd12', '2d6'][wsTier(sh)]; }

// 结算时把这些状态的附加信息带上（statusWithTurnEffects 调用）
function wsStatusExtras(st, a) {
    if (a.wb) st.wb = a.wb;
    if (a.wbScale) {
        var L = a.slotLevel || a.spellLevel || 1, n;
        if (a.wbScale === 'elem') { n = L >= 7 ? 3 : L >= 5 ? 2 : 1; st.wb = { dice: n + 'd4', type: a.wbType, hit: n, magic: true }; st.name = '元素武器·' + a.wbType; }
        else { n = L >= 6 ? 3 : L >= 3 ? 2 : 1; st.wb = { hit: n, flat: n, magic: true }; st.name = '魔化武器 +' + n; }
    }
    if (a.mv) st.mv = a.mv;
    if (a.stSave && a.stSave.dc) st.save = { ab: a.stSave.ab, dc: a.dc || a.stSave.dc, when: a.stSave.when === 'start' ? 'start' : 'end' };
    if (a.dotUp && a.dotUp.dice) {
        var nUp = Math.max(0, (a.slotLevel || a.spellLevel || 0) - (a.dotUp.from || 0)), dd = a.dotUp.inc ? addDice(a.dotUp.dice, a.dotUp.inc, nUp) : a.dotUp.dice;
        st.dot = { dice: dd, type: a.dotUp.type, when: 'start' };
    }
    return st;
}

// ---- 武器攻击时：增益状态加命中 / 伤害（x2TargetMods 调用）----
function wbWeaponAttack(a) { return a.kind === 'attack' && !a.spellAttack && a.weaponSpell !== 'arrow' && (!a.isSpell || a.weaponSpell); } // 闪电箭矢：伤害整个换掉，武器加成不算
function wbTargetMods(a, caster, tgt, o, notes) {
    if (!caster || !wbWeaponAttack(a)) return;
    var unarmed = /徒手|unarmed/i.test(a.name || ''), side = tokenSide(caster);
    var src = statusList(caster).filter(function(s) { return s.wb && !s.wb.aura; }).map(function(s) { return { s: s, by: caster }; });
    sortedItems().forEach(function(t) { // 光环（十字军披风）：盟友或自己在范围内
        if (t.kind !== 'token' || isDeadToken(t)) return;
        statusList(t).forEach(function(s) {
            if (!s.wb || !s.wb.aura) return;
            if (t.id !== caster.id && (tokenSide(t) !== side || creatureDist(t, caster) > s.wb.aura)) return;
            src.push({ s: s, by: t });
        });
    });
    src.forEach(function(x) {
        var wb = x.s.wb;
        if (unarmed && !wb.unarmed) return;
        if (wb.dice) o.bonus = (o.bonus || []).concat([{ dice: wb.dice, type: wb.type || a.dtype || '' }]);
        if (wb.flat) o.bonus = (o.bonus || []).concat([{ dice: String(wb.flat), type: a.dtype || '' }]);
        if (wb.hit) o.adj = (o.adj || 0) + wb.hit;
        if (wb.adv) o.mode = o.mode === 'dis' ? '' : 'adv';
        if (wb.magic) a.magic = true;
        if (wb.once) { a.wbOnce = a.wbOnce || []; if (a.wbOnce.indexOf(x.s.name) < 0) a.wbOnce.push(x.s.name); }
        notes.push(x.s.name + (x.by.id !== caster.id ? '（' + (x.by.label || '') + '）' : '') + '：' + [wb.hit ? '命中 +' + wb.hit : '', wb.adv ? '优势' : '', wb.dice ? '+' + wb.dice + ' ' + (wb.type || '') : '', wb.flat ? '伤害 +' + wb.flat : ''].filter(Boolean).join('，'));
    });
}
// 结算之后：用掉一次性的增益（西风打击）
function wbAfter(a, caster) {
    if (!caster || !a.wbOnce || !a.wbOnce.length) return;
    var names = a.wbOnce;
    a.wbOnce = null;
    patchItems([{ id: caster.id, status: statusList(caster).filter(function(s) { return names.indexOf(s.name) < 0; }) }]);
}

// ---- 橡棍术：从角色卡点短棒 / 长棍时换成施法属性和新的伤害骰 ----
function wsAdjustWeapon(a, sh, caster, at) {
    if (!caster || !hasStatus(caster, 'shillelagh') || !/短棒|长棍|木棍|棍棒|法杖|club|quarterstaff/i.test(at.name || '')) return;
    var die = wsShilDie(sh), sw = wsSwapAbility(a, sh, at, die.indexOf('d') === 0 ? '1' + die : die);
    a.magic = true;
    a.scaleNote = [a.scaleNote, '橡棍术：命中和伤害改用' + sw + '，伤害骰 ' + die + '（想造成力场伤害就把伤害类型改成力场）'].filter(Boolean).join('；');
}

// ---- 记录里的按钮：翠炎跳跃、闪电溅射 ----
function wsLogBtns(e, t, r, btn) {
    if (!r || r.kind !== 'attack' || !t || !t.id) return '';
    var c = r.casterId && scene.items[r.casterId];
    if (!c || !mineTok(c)) return '';
    var hit = t.hit === 'hit' || t.hit === 'crit', h = '';
    if (hit && /^翠炎剑（/.test(r.name || '') && !masteryDone[e.id + ':' + t.id + ':leap'])
        h += btn('wsleap', '🔥 翠炎跳跃', '翠炎剑：火焰跳到目标 5 尺内另一个你看得见的生物，造成火焰伤害（点了选第二个目标）');
    if (/^闪电箭矢（/.test(r.name || '') && !masteryDone[e.id + ':splash'])
        h += btn('wssplash', '⚡ 闪电溅射', '闪电箭矢：目标周围 10 尺内的每个生物敏捷豁免，2d8 闪电（升环每环 +1d8），成功减半');
    return h;
}
function wsLogClick(d, ent, c, csh, tgt, el) {
    var r = ent.act;
    if (d.cx === 'wsleap') {
        masteryDone[d.log + ':' + d.tok + ':leap'] = true;
        el.remove();
        var tier = wsTier(csh), cm = castingMod(csh), dmg = (tier ? tier + 'd8' : '') + (cm ? signed(cm) : '');
        dmg = dmg.replace(/^\+/, '') || '0';
        var near = sortedItems().filter(function(o) { return o.kind === 'token' && o.id !== tgt.id && o.id !== c.id && isCreature(o) && !isDeadToken(o) && creatureDist(o, tgt) <= 5; });
        openActionDialog(cxBase({ name: '翠炎剑·跳跃', kind: 'auto', damage: dmg, dtype: '火焰', cost: 'n', magic: true, range: 60,
            scaleNote: '翠炎剑：选「' + (tgt.label || '目标') + '」5 尺内另一个你看得见的生物（' + (near.length ? '附近：' + near.map(function(o) { return o.label || '未命名'; }).join('、') : '附近没有别的生物') + '）' }), c, csh);
        if (near.length === 1) act.presetTargets = [near[0].id];
        return true;
    }
    if (d.cx === 'wssplash') {
        masteryDone[d.log + ':splash'] = true;
        el.remove();
        var L = Math.max(3, parseInt(String(r.name || '').match(/(\d)\s*环/) ? RegExp.$1 : 3, 10));
        var around = sortedItems().filter(function(o) { return o.kind === 'token' && o.id !== tgt.id && isCreature(o) && !isDeadToken(o) && creatureDist(o, tgt) <= 10; });
        openActionDialog(cxBase({ name: '闪电箭矢·溅射', kind: 'save', save: 'dex', dc: spellDCOf(csh), half: true, damage: (2 + L - 3) + 'd8', dtype: '闪电', cost: 'n', magic: true, isSpell: true, range: 600, targets: Math.max(1, around.length),
            scaleNote: '闪电箭矢：「' + (tgt.label || '目标') + '」周围 10 尺内的每个生物（已选好 ' + around.length + ' 个，可以增减）；升环了请把伤害改成多几 d8' }), c, csh);
        act.presetTargets = around.map(function(o) { return o.id; });
        return true;
    }
    return false;
}

// ===== 免费施法：有免费次数时优先用（星图·光导箭、游侠宿敌·猎人印记、精类之触·迷踪步、影触·隐形术）=====
// 角色卡施法时自动不扣法术位、结算时扣免费次数；想升环就在行动框里勾「消耗法术位」，这次就不扣免费次数
var FREE_CASTS = [
    { spell: /光导箭|guiding\s*bolt/i, label: '星图', re: /免费光导箭|星图/i, name: '免费光导箭',
        ok: function(sh) { return druidLv(sh) >= 3 && isStars(sh); }, max: function(sh) { return Math.max(1, abilMod(sh, 'wis')); } },
    { spell: /猎人印记|hunter'?s\s*mark/i, label: '宿敌', re: /宿敌|favored\s*enemy/i, name: '宿敌',
        ok: function(sh) { return clsLv(sh, '游侠') >= 1 && sheetHasEntry(sh, /宿敌|favored\s*enemy/i); },
        max: function(sh) { var lv = Math.min(20, clsLv(sh, '游侠')); return lv >= 17 ? 6 : lv >= 13 ? 5 : lv >= 9 ? 4 : lv >= 5 ? 3 : 2; } },
    { spell: /迷踪步|misty\s*step/i, label: '精类之触', re: /精类之触|fey\s*touched/i, name: '精类之触·迷踪步',
        ok: function(sh) { return sheetHasEntry(sh, /精类之触|fey\s*touched/i); }, max: function() { return 1; } },
    { spell: /^隐形术$|^invisibility$/i, label: '影触', re: /影触|shadow\s*touched/i, name: '影触·隐形术',
        ok: function(sh) { return sheetHasEntry(sh, /影触|shadow\s*touched/i); }, max: function() { return 1; } }
];
function freeCastFor(sh, name) {
    for (var i = 0; i < FREE_CASTS.length; i++) if (FREE_CASTS[i].spell.test(String(name || '').trim()) && FREE_CASTS[i].ok(sh)) return i;
    return -1;
}
function wsFreeCast(a, sh, sp, caster) {
    if (!a || !caster || !sh || !(a.spellLevel > 0) || (sp && sp.gear != null)) return;
    var pre = actPreset && actPreset.noSlot && actPreset.at && Date.now() - actPreset.at < 180000; // 已经从职业按钮扣过免费次数
    if (pre) return;
    var i = freeCastFor(sh, sp && sp.name || a.name);
    if (i < 0) return;
    var d = FREE_CASTS[i], mx = d.max(sh);
    if (!cxHas(caster, d.re, d.name, mx)) return; // 用完了：照常扣法术位
    applySlotLevel(a, a.spellLevel);
    a.useSlot = false;
    a.freeUse = { i: i, tok: caster.id, sheet: sh.id };
    a.scaleNote = ['「' + d.label + '」免费施放（剩 ' + cxLeft(caster, d.re, d.name, mx) + '），不扣法术位；想升环就勾「消耗法术位」（这次不扣免费次数）', a.scaleNote].filter(Boolean).join(' · ');
}
// 结算时扣免费次数（consumeSlot 调用）
function wsFreeSpend(a) {
    var f = a && a.freeUse;
    if (!f || a.useSlot) return;
    var d = FREE_CASTS[f.i], tok = scene.items[f.tok], sh = sheets[f.sheet];
    if (!d || !tok || !sh || !canEdit(tok)) return;
    var left = num(String(cxLeft(tok, d.re, d.name, d.max(sh))).split('/')[0], 1) - 1;
    if (cxSpend(tok, d.re, d.name, d.max(sh))) notice('「' + d.label + '」免费施放：用掉 1 次（剩 ' + Math.max(0, left) + '）', false, 4000);
}
// 施法行动框打开前的统一处理：装备上的法术（扣充能）、免费次数
function spellPost(a, sh, sp, caster) {
    if (typeof gearSpell === 'function') gearSpell(a, sh, sp);
    wsFreeCast(a, sh, sp, caster);
}
