// 专长模块（见 www/js/tabletop-feats.js 顶部的说明）：combat 组
// 劈砍者 / 穿刺者 / 粉碎者 / 冲锋手 / 法术射手 / 念动力 / 毒师 / 骑乘战斗，战斗风格（守护 / 盲斗 / 投掷武器战斗 / 箭术 / 对决 / 防御），
// 以及传奇恩惠（无敌攻势之恩惠 / 英勇战斗之恩惠）。2024 玩家手册规则。
// 约定：属性值提升、箭术 +2、对决 +2、防御 +1 AC 这些数值导入的人物卡上已经算好，这里不重复加。
// 命中之后才知道的效果（每回合一次的附加效果、重击附加效果）做成记录里的按钮；服务器已经掷好的骰子不能回头改，只能提示 / 补伤害。
// 依赖：tabletop-class.js（cxBase / markOnce / onceBtnUsed / cxSpend / cxDropStatus）、tabletop-fight.js（pushToken / masteryDone / mineTok / canReact）、
// tabletop-status.js、tabletop-combat.js、tabletop-action.js（openActionDialog / act）

// ===== 共用小工具（前缀 fcb） =====
// 这次攻击（对这个目标）有没有造成这种类型的伤害：主伤害、附加伤害、实际结算的类型里出现就算
function fcbTypeHas(r, t, type) {
    var has = function(s) { return String(s || '').indexOf(type) >= 0; };
    if (has(r.damageType)) return true;
    if ((r.dmgParts || []).some(function(p) { return has(p.type); })) return true;
    return Object.keys(t.types || {}).some(has);
}
// 一个掷骰结果里所有没被丢掉的非常数骰子 [{v, sides}]
function fcbDice(res) {
    var out = [];
    ((res && res.terms) || []).forEach(function(tm) {
        if (!tm.sides) return;
        (tm.rolls || []).forEach(function(rl) { if (!rl.d) out.push({ v: rl.v, sides: tm.sides }); });
    });
    return out;
}
// 这个目标这次攻击的所有伤害骰（主伤害 + 各附加伤害）
function fcbAllDice(t) {
    var out = fcbDice(t.damage);
    (t.parts || []).forEach(function(p) { out = out.concat(fcbDice(p)); });
    return out;
}
// d20 有没有掷出自然 20（取用的那一颗）
function fcbNat20(t) {
    return ((t.attack && t.attack.terms) || []).some(function(tm) {
        return tm.sides === 20 && (tm.rolls || []).some(function(rl) { return !rl.d && rl.v === 20; });
    });
}
// 体型等级：微型 0 / 小型 1 / 中型 2 / 大型 3 / 巨型 4 / 超巨型 5（先看角色卡文字，没有再按占格推）
function fcbSizeRank(tok) {
    var sh = tok && tok.sheet && sheets[tok.sheet], text = sh ? (sh.size || '') + ' ' + (sh.meta || '') : '';
    var names = ['微型', '小型', '中型', '大型', '巨型', '超巨型'];
    if (text) {
        if (text.indexOf('超巨型') >= 0) return 5;
        for (var i = 0; i < 5; i++) if (text.indexOf(names[i]) >= 0) return i;
    }
    var c = tokenCells(tok);
    return c <= 0.5 ? 0 : c <= 1 ? 2 : c <= 2 ? 3 : c <= 3 ? 4 : 5;
}
// 角色卡上的属性值（没有分值就按调整值反推）
function fcbAbilScore(sh, key) {
    var cn = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[key];
    var ab = (sh && sh.abilities || []).filter(function(x) { return x.key === key || x.name === cn; })[0];
    if (ab && num(ab.score, 0) > 0) return num(ab.score, 10);
    return 10 + 2 * abilMod(sh, key);
}
// 出手的是这张卡的主人，目标命中（给「每回合一次」「重击」这类按钮用）
function fcbOwnHit(e, t, r, ctx) {
    return r.kind === 'attack' && !!t && !!t.id && !!ctx.hit && !!ctx.mine && !!ctx.c && !!ctx.csh && !!ctx.osh && ctx.csh.id === ctx.osh.id &&
        !!ctx.tok && !outOfPlay(ctx.tok);
}
// 去掉记录里同一目标的几个同组按钮（点了其中一个，其余作废）
function fcbDrop(el, key, subs, logId, tokId) {
    var p = el.parentNode;
    if (p) p.querySelectorAll('[data-fm]').forEach(function(x) {
        if (x.dataset.log !== logId || x.dataset.tok !== tokId) return;
        if (subs.some(function(s) { return x.dataset.fm === key + ':' + s; })) x.remove();
    });
    el.remove();
}
function fcbTarget(r, id) { return (r.targets || []).filter(function(x) { return x.id === id; })[0] || {}; }
// 太久以前的记录不再出反应按钮（守护这类反应只对刚发生的攻击有意义）
function fcbFresh(e) { var i = logEntries.indexOf(e); return i >= 0 && i >= logEntries.length - 4; }
// 给目标加一项命中加伤（服务器 ttTargetBonus 最多收四项）
function fcbAddBonus(o, dice, type, note) {
    if ((o.bonus || []).length >= 4) { fmNote(o, note + '（加伤已满四项，没有自动加上，请手动 +' + dice + '）'); return; }
    o.bonus = (o.bonus || []).concat([{ dice: dice, type: type || '' }]);
    fmNote(o, note);
}
// 拉近：沿目标 → 施加者的方向拉 ft 尺，不超过两者之间的空隙
function fcbPull(tok, c, ft) {
    var a = tokenCenter(c), b = tokenCenter(tok), dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy) || 1;
    var mv = Math.min(ft, creatureDist(c, tok));
    if (!(mv > 0)) { notice('「' + (tok.label || '目标') + '」已经贴着你了，拉不动', true); return; }
    var px = ftToPx(mv);
    patchItems([{ id: tok.id, x: r1((tok.x || 0) + dx / d * px), y: r1((tok.y || 0) + dy / d * px) }]);
    notice('已把「' + (tok.label || '目标') + '」拉近 ' + mv + ' 尺（Ctrl+Z 撤销）');
}
// 在 econ 里记一个「到下个自己回合开始前」的标记（服务器在棋子自己的回合开始时清空 econ）；不在战斗中返回 false
function fcbMarkUntilTurn(c, key) {
    if (!combatState()) return false;
    var e2 = JSON.parse(JSON.stringify(c.econ || {}));
    e2[key] = true;
    patchItems([{ id: c.id, econ: e2 }]);
    return true;
}

// ----- 目标的劣势来源：用来精确去掉「某一项」劣势（法术射手的近身、盲斗的隐形目标） -----
var fcbMem = { o: null, gone: {} };
function fcbDisSources(a, caster, tgt) {
    var dist = creatureDist(caster, tgt), out = { adj: false, invis: false, other: false };
    var fx = featAttackAdjust(a, caster, tgt, dist);
    var cond = hintOn('autoCond');
    var sm = cond ? statusAttackMods(caster, tgt, dist) : { dis: [] };
    out.invis = cond && hasStatus(tgt, 'invisible');
    out.other = sm.dis.length - (out.invis ? 1 : 0) > 0;
    var v = rangeVerdict({ normal: a.range, long: a.rangeLong, reach: a.reach }, dist);
    if (v && v.dis && !fx.noLong) out.other = true; // 远距离射程
    if (a.range && !(a.reach && dist <= a.reach) && hostileAdjacent(caster) && !fx.noAdj) out.adj = true; // 远程攻击时近身有敌人
    return out;
}
// 去掉 key（adj / invis）这一项劣势：如果它是唯一的劣势来源，劣势变成没有（原来优势劣势互相抵消的变成优势）
function fcbFixDis(o, a, caster, tgt, key, note) {
    if (fcbMem.o !== o) fcbMem = { o: o, gone: {} };
    if (o.mode === 'adv' || fcbMem.gone[key]) return;
    var s = fcbDisSources(a, caster, tgt);
    if (!s[key]) return;
    fcbMem.gone[key] = true;
    var left = s.other || (s.adj && !fcbMem.gone.adj) || (s.invis && !fcbMem.gone.invis);
    if (!left) o.mode = o.mode === 'dis' ? '' : 'adv';
    fmNote(o, note);
}

// ----- 无视抗性：服务器的 a.pierce 只能写一种伤害类型（毒师 / 无敌攻势之恩惠共用，每次读行动框都重算） -----
function fcbPierceApply(a, sh) {
    if (a.fcbPierce != null && a.pierce === a.fcbPierce) a.pierce = '';
    a.fcbPierce = null;
    var poison = featActive(sh, 'poisoner'), boon = featActive(sh, 'boonoffense'), want = '';
    var phys = ['挥砍', '穿刺', '钝击'].filter(function(x) { return String(a.dtype || '').indexOf(x) >= 0; })[0] || '';
    var partsPoison = (a.parts || []).some(function(p) { return String(p.type || '').indexOf('毒素') >= 0; });
    if (poison && String(a.dtype || '').indexOf('毒素') >= 0) want = '毒素';
    else if (boon && phys) want = phys;
    else if (poison && partsPoison) want = '毒素';
    if (want && !a.pierce) { a.pierce = want; a.fcbPierce = want; }
}

// ================= 通用专长 =================

// ----- 劈砍者 -----
registerFeat({
    key: 'slasher', name: '劈砍者', en: 'Slasher', cat: '通用',
    summary: '力量或敏捷 +1；每回合一次，挥砍伤害命中使目标速度 −10 尺；挥砍重击使目标攻击检定劣势，持续到你的下回合开始。',
    auto: '挥砍命中后记录里出「伤筋」按钮（每回合一次，打开行动框给目标挂「缓速」）；挥砍重击出「强化重击」按钮（挂「劣势」状态，1 轮）。',
    manual: '「缓速」状态按目标自己的回合结束时消退，近似「持续到你的下回合开始」；属性值提升已在人物卡上。',
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || !fcbTypeHas(r, t, '挥砍')) return '';
        var h = '', k = e.id + ':' + t.id;
        if (!onceBtnUsed(ctx.c, 'slKey') && !masteryDone[k + ':slham'])
            h += fmLogBtn('slasher', 'ham', e, t, '伤筋 −10 尺', '劈砍者·伤筋（每回合一次）：挥砍伤害命中，目标速度 −10 尺，持续到你的下回合开始');
        if (t.hit === 'crit' && !masteryDone[k + ':slcrit'])
            h += fmLogBtn('slasher', 'crit', e, t, '强化重击：劣势', '劈砍者·强化重击：挥砍重击后，目标的所有攻击检定具有劣势，持续到你的下回合开始');
        return h;
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok;
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        if (sub === 'ham') {
            if(onceBtnUsed(c,'slKey')) return;
            openActionDialog(cxBase({ afterOk:function(){ masteryDone[ent.id+':'+d.tok+':slham']=true; fcbDrop(el,'slasher',['ham'],d.log,d.tok); markOnce(c,'slKey'); }, name: '伤筋（劈砍者）', kind: 'effect', status: 'slowed', rounds: 1, cost: 'n',
                scaleNote: '劈砍者·伤筋：目标速度 −10 尺，持续到你的下回合开始（用「缓速」状态，按目标自己回合结束时消退）' }), c, csh);
            act.presetTargets = [tok.id];
        } else if (sub === 'crit') {
            masteryDone[ent.id + ':' + d.tok + ':slcrit'] = true;
            fcbDrop(el, 'slasher', ['crit'], d.log, d.tok);
            openActionDialog(cxBase({ name: '强化重击（劈砍者）', kind: 'effect', status: 'disadvantage', rounds: 1, cost: 'n',
                scaleNote: '劈砍者·强化重击：目标的攻击检定具有劣势，持续到你的下回合开始（用「劣势」状态，按目标自己回合结束时消退）' }), c, csh);
            act.presetTargets = [tok.id];
        }
    }
});

// ----- 穿刺者 -----
registerFeat({
    key: 'piercer', name: '穿刺者', en: 'Piercer', cat: '通用',
    summary: '力量或敏捷 +1；每回合一次，穿刺伤害命中可重骰其中一枚伤害骰（必须采用新结果）；穿刺重击多投一枚伤害骰。',
    auto: '穿刺命中后记录里出「穿透伤」按钮（每回合一次，挑出最值得重骰的那颗骰子，替你掷一次同面数的骰子）；穿刺重击出「强化重击」按钮（打开行动框补一颗武器伤害骰）。',
    manual: '重骰的结果要自己换算：新点数 − 旧点数，大于 0 用行动框补伤害，小于 0 请 GM 回复相应生命值。',
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || !fcbTypeHas(r, t, '穿刺')) return '';
        var h = '', k = e.id + ':' + t.id;
        if (!onceBtnUsed(ctx.c, 'prcKey') && !masteryDone[k + ':pcre'] && fcbAllDice(t).length)
            h += fmLogBtn('piercer', 're', e, t, '穿透伤：重骰', '穿刺者·穿透伤（每回合一次）：穿刺伤害命中，重骰这次攻击伤害的其中一枚伤害骰，必须采用新结果');
        if (t.hit === 'crit' && !masteryDone[k + ':pccrit'])
            h += fmLogBtn('piercer', 'crit', e, t, '强化重击 +1 骰', '穿刺者·强化重击：穿刺重击时，计算额外伤害多投一枚伤害骰');
        return h;
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok, r = ent.act, t = fcbTarget(r, d.tok);
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        if (sub === 're') {
            var pool = fcbAllDice(t);
            if (!pool.length) { notice('这次攻击没有可以重骰的伤害骰', true); return; }
            // 挑「期望收益最大」的一颗：(面数 + 1) / 2 − 当前点数
            var best = pool.reduce(function(m, x) { return ((x.sides + 1) / 2 - x.v) > ((m.sides + 1) / 2 - m.v) ? x : m; });
            masteryDone[ent.id + ':' + d.tok + ':pcre'] = true;
            fcbDrop(el, 'piercer', ['re'], d.log, d.tok);
            markOnce(c, 'prcKey');
            sheetRoll(csh, '穿透伤重骰 d' + best.sides, '1d' + best.sides);
            notice('穿透伤：重骰这次伤害里点数最低的 d' + best.sides + '（原来掷出 ' + best.v + '）。必须采用新点数：新 − ' + best.v + ' 为正就用行动框补这个差值的穿刺伤害，为负请 GM 回复差值的生命', false, 9000);
        } else if (sub === 'crit') {
            // 额外骰子的面数：穿刺那部分伤害里第一颗骰子的面数
            var sides = 0;
            if (String(r.damageType || '').indexOf('穿刺') >= 0) sides = (fcbDice(t.damage)[0] || {}).sides || 0;
            if (!sides) (r.dmgParts || []).forEach(function(p, i) { if (!sides && String(p.type || '').indexOf('穿刺') >= 0) sides = (fcbDice((t.parts || [])[i])[0] || {}).sides || 0; });
            masteryDone[ent.id + ':' + d.tok + ':pccrit'] = true;
            fcbDrop(el, 'piercer', ['crit'], d.log, d.tok);
            openActionDialog(cxBase({ name: '强化重击（穿刺者）', kind: 'auto', damage: sides ? '1d' + sides : '', dtype: '穿刺', cost: 'n',
                scaleNote: '穿刺者·强化重击：多投一枚伤害骰（面数取武器伤害骰）' + (sides ? '' : '，没认出骰子面数，请自己填') }), c, csh);
            act.presetTargets = [tok.id];
        }
    }
});

// ----- 粉碎者 -----
registerFeat({
    key: 'crusher', name: '粉碎者', en: 'Crusher', cat: '通用',
    summary: '力量或体质 +1；每回合一次，钝击伤害命中可将体型不超过你一级的目标移动 5 尺；钝击重击使对它的攻击检定优势，持续到你的下回合开始。',
    auto: '钝击命中后记录里出「推动 5 尺」按钮（每回合一次，检查体型，直接把目标棋子推开 5 尺）；钝击重击出「强化重击」按钮（在聊天里公告优势）。',
    manual: '推动方向默认远离你（5 尺内想往别处移请手动拖动）；强化重击的「对它的攻击检定优势」不会自动算，攻击者手动勾优势。',
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || !fcbTypeHas(r, t, '钝击')) return '';
        var h = '', k = e.id + ':' + t.id;
        if (!onceBtnUsed(ctx.c, 'crKey') && !masteryDone[k + ':crpush'] && fcbSizeRank(ctx.tok) <= fcbSizeRank(ctx.c) + 1)
            h += fmLogBtn('crusher', 'push', e, t, '推动 5 尺', '粉碎者·推动（每回合一次）：钝击伤害命中体型不比你大超过一级的生物，把它移动 5 尺到未占据空间（默认推离你）');
        if (t.hit === 'crit' && !masteryDone[k + ':crcrit'])
            h += fmLogBtn('crusher', 'crit', e, t, '强化重击：优势', '粉碎者·强化重击：钝击重击后，到你的下回合开始前，以该生物为目标的攻击检定都具有优势');
        return h;
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, tok = ctx.tok;
        if (!c || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        if (sub === 'push') {
            if (onceBtnUsed(c,'crKey')) return;
            if (fcbSizeRank(tok) > fcbSizeRank(c) + 1) { notice('目标体型比你大超过一级，推不动', true); return; }
            masteryDone[ent.id + ':' + d.tok + ':crpush'] = true;
            fcbDrop(el, 'crusher', ['push'], d.log, d.tok);
            markOnce(c, 'crKey');
            pushToken(tok.id, c.id, 5);
        } else if (sub === 'crit') {
            masteryDone[ent.id + ':' + d.tok + ':crcrit'] = true;
            fcbDrop(el, 'crusher', ['crit'], d.log, d.tok);
            op({ op: 'chat', text: '💥 ' + (c.label || '') + ' 的钝击重击（粉碎者·强化重击）：到 ' + (c.label || '他') + ' 的下回合开始前，所有以「' + (tok.label || '目标') + '」为目标的攻击检定都具有优势（请攻击者手动勾优势）' });
        }
    }
});

// ----- 冲锋手 -----
registerFeat({
    key: 'charger', name: '冲锋手', en: 'Charger', cat: '通用',
    summary: '力量或敏捷 +1；疾走时速度 +10 尺；近战攻击命中前直线向目标移动了 10+ 尺，每回合一次可追加 1d8 伤害，或把目标推离 10 尺。',
    auto: '近战攻击命中后记录里出「冲锋攻击」按钮（每回合一次）：提示本回合已移动的距离，选「+1d8」（重击自动 2d8，打开行动框）或「推离 10 尺」（检查体型，直接推棋子）。',
    manual: '进阶疾走（疾走时速度 +10 尺）；「向目标直线移动 10 尺以上」是自己确认的。',
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || !r.melee || r.spell || onceBtnUsed(ctx.c, 'chKey') || masteryDone[e.id + ':' + t.id + ':charge']) return '';
        return fmLogBtn('charger', 'charge', e, t, '冲锋攻击', '冲锋手·冲锋攻击（每回合一次）：攻击前直线向目标移动了 10 尺以上，伤害 +1d8，或把目标推离 10 尺（体型不比你大超过一级）');
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok, r = ent.act, t = fcbTarget(r, d.tok);
        if (sub !== 'charge') return;
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        var crit = t.hit === 'crit', canPush = fcbSizeRank(tok) <= fcbSizeRank(c) + 1;
        var moved = typeof movedThisTurn === 'function' ? movedThisTurn(c) : 0;
        var choices = [{ label: '+' + (crit ? '2d8（重击翻倍）' : '1d8') + ' 伤害', value: 'dmg' }];
        if (canPush) choices.push({ label: '把目标推离 10 尺', value: 'push' });
        ttAsk({ title: '⚡ 冲锋攻击', text: '确认你在这次攻击前立即向着目标直线移动了至少 10 尺（本回合棋子记录的已移动距离：' + moved + ' 尺）。' + (canPush ? '' : '目标体型比你大超过一级，不能推离。'), choices: choices }).then(function(v) {
            if (v !== 'dmg' && v !== 'push') return;
            masteryDone[ent.id + ':' + d.tok + ':charge'] = true;
            el.remove();
            markOnce(c, 'chKey');
            if (v === 'push') { pushToken(tok.id, c.id, 10); return; }
            openActionDialog(cxBase({ name: '冲锋攻击（' + r.name + '）', kind: 'auto', damage: crit ? '2d8' : '1d8', dtype: r.damageType || '', cost: 'n',
                scaleNote: '冲锋手·冲锋攻击：伤害掷骰 +1d8' + (crit ? '（重击，骰子已翻倍）' : '') + '，类型和这次攻击相同' }), c, csh);
            act.presetTargets = [tok.id];
        });
    }
});

// ----- 法术射手 -----
registerFeat({
    key: 'spellsniper', name: '法术射手', en: 'Spell Sniper', cat: '通用',
    summary: '智力、感知或魅力 +1；法术攻击检定无视半身 / 四分之三掩护；近身有敌人时法术攻击不劣势；射程 10 尺以上的攻击检定法术射程 +60 尺。',
    auto: '带攻击检定的法术：确认目标时掩护按 0 算、去掉近身敌人造成的劣势；行动框读取时射程 +60 尺（原射程至少 10 尺）。',
    manual: '这个专长要求施法 / 契约魔法特性，没有检查；法术的射程显示框里仍是原射程，实际按加后的射程判定。',
    apply: function(a, on, caster, sh) {
        if (a.ssRange) return; // 已经加过（「修改」后重新读行动框时，射程框里已经是加过的数）
        if (a.kind !== 'attack' || !a.isSpell || !(a.range >= 10) || a.rangeLong > 0) return;
        a.range += 60;
        a.ssRange = true;
    },
    target: function(a, caster, tgt, o, sh) {
        if (a.kind !== 'attack' || !a.isSpell) return;
        if (o.cover > 0) { o.cover = 0; fmNote(o, '法术射手：无视掩护'); }
        if (a.ssRange) fmNote(o, '法术射手：射程 +60 尺');
        fcbFixDis(o, a, caster, tgt, 'adj', '法术射手：近身射击法术不劣势');
    }
});

// ----- 念动力 -----
function fcbTkDC(sh) {
    var c = sheetCasting(sh), dc = c && parseInt(c.dc, 10);
    return dc > 0 ? dc : 8 + sheetProf(sh) + Math.max(abilMod(sh, 'int'), abilMod(sh, 'wis'), abilMod(sh, 'cha'));
}
registerFeat({
    key: 'telekinetic', name: '念动力', en: 'Telekinetic', cat: '通用',
    summary: '智力、感知或魅力 +1；习得法师之手（无成分、可隐形、射程更远）；附赠动作念力推撞：30 尺内生物力量豁免，失败被你拉近或推离 5 尺。',
    auto: '属性面板「念力推撞」按钮（附赠动作，30 尺内一个目标，力量豁免，DC 取卡上施法 DC）；豁免失败后记录里出「推开 5 尺」「拉近 5 尺」按钮，直接移动棋子。',
    manual: '次级心灵遥控（法师之手的改动）手动处理；DC 取卡上的施法 DC，和你用这个专长提升的属性不同时请在行动框里改。',
    panel: function(it, sh) {
        return [fmBtn('telekinetic', 'shove', '🧠 念力推撞（' + fcbTkDC(sh) + '）', '念动力·念力推撞（附赠动作）：30 尺内你看得见的一个生物力量豁免（DC ' + fcbTkDC(sh) + '），失败被你拉近或推离 5 尺')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'shove') return;
        openActionDialog(cxBase({ name: '念力推撞', kind: 'save', save: 'str', dc: fcbTkDC(sh), range: 30, cost: 'b', casterId: it.id,
            scaleNote: '念动力·念力推撞：目标力量豁免，失败被拉近或推离 5 尺（结算后在记录里点「推开 / 拉近 5 尺」）。DC = 8 + 施法属性调整值 + 熟练加值' }), it, sh);
    },
    logBtns: function(e, t, r, ctx) {
        if (r.kind !== 'save' || !/念力推撞/.test(r.name || '') || !t.id || !ctx.mine || !ctx.c || !ctx.csh || !ctx.osh || ctx.csh.id !== ctx.osh.id || !ctx.tok) return '';
        if (!(t.saved === 'no' || t.saved === 'auto') || masteryDone[e.id + ':' + t.id + ':tkmove']) return '';
        return fmLogBtn('telekinetic', 'push', e, t, '推开 5 尺', '念力推撞：豁免失败，把目标推离你 5 尺') +
            fmLogBtn('telekinetic', 'pull', e, t, '拉近 5 尺', '念力推撞：豁免失败，把目标拉向你 5 尺');
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, tok = ctx.tok;
        if (!c || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        masteryDone[ent.id + ':' + d.tok + ':tkmove'] = true;
        fcbDrop(el, 'telekinetic', ['push', 'pull'], d.log, d.tok);
        if (sub === 'push') pushToken(tok.id, c.id, 5);
        else if (sub === 'pull') fcbPull(tok, c, 5);
    }
});

// ----- 毒师 -----
function fcbPoisonDC(sh) { return 8 + sheetProf(sh) + Math.max(abilMod(sh, 'dex'), abilMod(sh, 'int')); }
var FCB_RE_DOSE = /毒药剂数|涂毒|poison\s*dose/i;
registerFeat({
    key: 'poisoner', name: '毒师', en: 'Poisoner', cat: '通用',
    summary: '敏捷或智力 +1；你的毒素伤害无视毒素抗性；可酿毒，附赠动作为武器 / 弹药涂毒，造成伤害的目标体质豁免，失败受 2d8 毒素伤害并中毒到你的下回合结束。',
    auto: '行动框读取时：伤害类型是毒素的行动无视毒素抗性；属性面板「涂毒」按钮（附赠动作，扣棋子上的毒药剂数资源，给自己挂「涂毒武器」）；带毒武器命中后记录里出「涂毒效果」按钮（体质豁免 DC 取敏捷 / 智力较高者，2d8 毒素 + 中毒）。',
    manual: '酿毒（1 小时、50 GP、剂数 = 熟练加值，剂数资源可在棋子资源里改）；无视抗性每次只能写一种伤害类型（物理伤害主类型与毒素并存时优先毒素行动本身）；中毒按目标自己回合结束时消退。',
    panel: function(it, sh) {
        var pb = sheetProf(sh);
        if (hasStatus(it, 'poisonedwpn')) return [fmBtn('poisoner', 'wipe', '☠ 擦去毒药', '毒师：武器上的毒药不用了，去掉「涂毒武器」标记（已经消耗的剂数不退）')];
        return [fmBtn('poisoner', 'coat', '☠ 涂毒（' + cxLeft(it, FCB_RE_DOSE, '毒药剂数', pb) + '）', '毒师·涂毒（附赠动作）：给一把武器或一枚弹药涂一剂毒药，维持 1 分钟，造成伤害后消耗；目标体质豁免（DC ' + fcbPoisonDC(sh) + '），失败受 2d8 毒素并中毒')];
    },
    act: function(sub, it, sh) {
        if (sub === 'wipe') { cxDropStatus(it, 'poisonedwpn'); notice('已擦去武器上的毒药'); return; }
        if (sub !== 'coat') return;
        if (!cxSpend(it, FCB_RE_DOSE, '毒药剂数', sheetProf(sh))) return;
        econAfterAction({ cost: 'b' }, it);
        addStatusTo(it, { id: 'poisonedwpn', name: '涂毒武器', icon: '☠', color: '#7cb342', rounds: 10 });
        notice('已涂毒：下一次这把武器造成伤害后，在记录里点「涂毒效果」');
    },
    apply: function(a, on, caster, sh) { fcbPierceApply(a, sh); },
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || r.spell || !hasStatus(ctx.c, 'poisonedwpn') || masteryDone[e.id + ':' + t.id + ':dose']) return '';
        return fmLogBtn('poisoner', 'dose', e, t, '涂毒效果', '毒师·酿毒：带毒的武器造成了伤害，目标体质豁免（DC ' + fcbPoisonDC(ctx.csh) + '），失败受 2d8 毒素伤害并中毒，毒药用掉');
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok;
        if (sub !== 'dose') return;
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        masteryDone[ent.id + ':' + d.tok + ':dose'] = true;
        el.remove();
        cxDropStatus(c, 'poisonedwpn');
        openActionDialog(cxBase({ name: '涂毒效果（毒师）', kind: 'save', save: 'con', dc: fcbPoisonDC(csh), damage: '2d8', dtype: '毒素', status: 'poisoned', rounds: 1, cost: 'n',
            scaleNote: '毒师·酿毒：失败受 2d8 毒素伤害并中毒到你的下回合结束（按 1 轮算）。DC = 8 + 敏捷 / 智力调整值 + 熟练加值，毒素伤害无视抗性' }), c, csh);
        act.presetTargets = [tok.id];
    }
});

// ----- 骑乘战斗 -----
registerFeat({
    key: 'mountedcombatant', name: '骑乘战斗', en: 'Mounted Combatant', cat: '通用',
    summary: '力量、敏捷或感知 +1；骑乘时对坐骑 5 尺内、体型比坐骑至少小一级、未被骑乘的生物攻击有优势；坐骑敏捷豁免半伤改免伤 / 减半；可让命中坐骑的攻击改为命中你。',
    auto: '属性面板「骑乘」按钮选坐骑（给自己挂「骑乘」标记），之后确认目标时：目标在坐骑 5 尺内、体型至少小坐骑一级、自己没有「骑乘」标记就自动优势（劣势互相抵消）；「下马」按钮去掉标记。',
    manual: '侧跃躲闪（坐骑敏捷豁免：成功免伤、失败半伤）和我身作盾（命中坐骑的攻击改为命中你）请手动处理；骑乘时坐骑和你的位置需要自己一起移动。',
    panel: function(it, sh) {
        return [hasStatus(it, 'mounted') ? fmBtn('mountedcombatant', 'dismount', '🐴 下马', '骑乘战斗：去掉「骑乘」标记') :
            fmBtn('mountedcombatant', 'mount', '🐴 骑乘…', '骑乘战斗：选一个 10 尺内的友方棋子作为坐骑，之后的攻击自动判断「骑乘突击」优势')];
    },
    act: function(sub, it, sh) {
        if (sub === 'dismount') { cxDropStatus(it, 'mounted'); notice('已下马'); return; }
        if (sub !== 'mount') return;
        var near = sortedItems().filter(function(o) {
            return o.kind === 'token' && o.id !== it.id && isCreatureToken(o) && !outOfPlay(o) && !hostileTo(it, o) && creatureDist(it, o) <= 10;
        });
        if (!near.length) { notice('10 尺内没有可以当坐骑的友方棋子', true); return; }
        ttAsk({ title: '🐴 骑乘', text: '选一个坐骑（体型要比你大一级才合规，请自己确认）：', choices: near.map(function(o) { return { label: o.label || '未命名', value: o.id }; }) }).then(function(v) {
            var m = v && scene.items[v];
            if (!m) return;
            addStatusTo(it, { id: 'mounted', name: '骑乘', icon: '🐴', color: '#a1887f', vs: m.id, vsName: m.label || '' });
            notice('已骑上「' + (m.label || '坐骑') + '」');
        });
    },
    target: function(a, caster, tgt, o, sh) {
        if (a.kind !== 'attack') return;
        var st = statusList(caster).filter(function(s) { return s.id === 'mounted' && s.vs; })[0], mount = st && scene.items[st.vs];
        if (!mount || mount.id === tgt.id || hasStatus(tgt, 'mounted')) return;
        if (creatureDist(mount, tgt) > 5 || fcbSizeRank(tgt) > fcbSizeRank(mount) - 1) return;
        o.mode = o.mode === 'dis' ? '' : 'adv';
        fmNote(o, '骑乘突击：目标在坐骑 5 尺内且体型更小，攻击优势');
    }
});

// ================= 战斗风格 =================

// ----- 守护 -----
registerFeat({
    key: 'protection', name: '守护', en: 'Protection', cat: '战斗风格',
    summary: '持盾时，可见生物攻击你 5 尺内的其他目标，你用反应对这次攻击检定施加劣势，且在你的下回合开始前，只要你仍在目标 5 尺内，其他对该目标的攻击检定也具有劣势。',
    auto: '你 5 尺内的非你目标被攻击后，记录里出「守护」按钮（需要还有反应）：扣你的反应，在聊天里公告劣势。',
    manual: '攻击已经由服务器一次结算完，无法回头给这次攻击加劣势，请 GM 视情况让攻击者重掷取低；持盾、可见攻击者要自己确认；之后对目标的攻击劣势需要攻击者手动勾。',
    logBtns: function(e, t, r, ctx) {
        var o = ctx.owner;
        if (r.kind !== 'attack' || !t.id || !o || !ctx.tok || !ctx.c || o.id === t.id || o.id === r.casterId || !mineTok(o) || !canReact(o)) return '';
        if (!fcbFresh(e) || masteryDone[e.id + ':' + t.id + ':prot:' + o.id] || creatureDist(o, ctx.tok) > 5) return '';
        return fmLogBtn('protection', 'guard', e, t, '🛡 守护（' + escapeHtml(chipName(o.label)) + '）',
            '守护（战斗风格，反应，需持盾）：把盾牌挡在目标身前，对这次攻击检定施加劣势；你下回合开始前，只要你在目标 5 尺内，其他对它的攻击检定也具有劣势', ' data-by="' + escapeHtml(o.id) + '"');
    },
    click: function(sub, el, d, ent, ctx) {
        var o = d.by && scene.items[d.by], tok = ctx.tok;
        if (sub !== 'guard') return;
        if (!o || !tok) { notice('守护者或目标不在当前场景', true); return; }
        if (!canReact(o)) { notice('「' + (o.label || '') + '」这一轮已经没有反应了', true); return; }
        masteryDone[ent.id + ':' + d.tok + ':prot:' + o.id] = true;
        el.remove();
        var e2 = JSON.parse(JSON.stringify(o.econ || {}));
        e2.r = true;
        patchItems([{ id: o.id, econ: e2 }]);
        op({ op: 'chat', text: '🛡 ' + (o.label || '') + ' 用反应守护「' + (tok.label || '目标') + '」：这次攻击检定具有劣势（已结算的攻击请 GM 视情况让攻击者重掷取低）；到 ' + (o.label || '他') +
            ' 的下回合开始前，只要在目标 5 尺内，其他所有对「' + (tok.label || '目标') + '」的攻击检定也具有劣势' });
    }
});

// ----- 盲斗 -----
registerFeat({
    key: 'blindfighting', name: '盲斗', en: 'Blind Fighting', cat: '战斗风格',
    summary: '你具有 10 尺盲视。',
    auto: '10 尺内攻击隐形目标时，确认目标时去掉「目标隐形」造成的劣势。',
    manual: '盲视本身不影响动态视野（需要的话在棋子「视野」里自己填 10 尺）；目盲状态下你自己的攻击劣势、对躲藏生物的感知等不处理。',
    target: function(a, caster, tgt, o, sh) {
        if (a.kind !== 'attack' || !hasStatus(tgt, 'invisible') || creatureDist(caster, tgt) > 10) return;
        fcbFixDis(o, a, caster, tgt, 'invis', '盲斗：10 尺盲视，看得见隐形目标，不劣势');
    }
});

// ----- 投掷武器战斗 -----
registerFeat({
    key: 'thrownweapon', name: '投掷武器战斗', en: 'Thrown Weapon Fighting', cat: '战斗风格',
    summary: '用具有投掷词条的武器进行远程攻击检定并命中时，该次伤害掷骰 +2。',
    auto: '确认目标时，投掷武器（武器词条里有「投掷」）的远程攻击（目标在触及范围外）命中后伤害自动 +2（重击不翻倍）。',
    manual: '武器词条里没写「投掷」的话没法识别，请在角色卡武器词条里补上；服务器每个目标最多收两项命中加伤。',
    target: function(a, caster, tgt, o, sh) {
        if (a.kind !== 'attack' || !/投掷|thrown/i.test(a.props || '') || !(a.range > 0)) return;
        if (a.reach && creatureDist(caster, tgt) <= a.reach) return; // 在触及范围内是近战挥出去的，不算远程
        fcbAddBonus(o, '2', a.dtype, '投掷武器战斗：命中 +2');
    }
});

// ----- 箭术 / 对决 / 防御：数值已经在人物卡上 -----
registerFeat({
    key: 'archery', name: '箭术', en: 'Archery', cat: '战斗风格', passive: true,
    summary: '使用远程武器进行的攻击检定 +2。',
    auto: '+2 攻击加值已经算在导入的人物卡上，不会重复加。'
});
registerFeat({
    key: 'dueling', name: '对决', en: 'Dueling', cat: '战斗风格', passive: true,
    summary: '单手持用一把近战武器且没有持用其他武器时，该武器的伤害掷骰 +2。',
    auto: '+2 伤害加值已经算在导入的人物卡上，不会重复加。',
    manual: '改用双手武器或副手另持武器时人物卡上的 +2 不会自动去掉，请自己扣。'
});
registerFeat({
    key: 'defense', name: '防御', en: 'Defense', cat: '战斗风格', passive: true,
    summary: '着装轻甲、中甲或重甲期间，护甲等级 +1。',
    auto: '+1 AC 已经算在导入的人物卡上，不会重复加。'
});

// ================= 传奇恩惠 =================

// ----- 无敌攻势之恩惠 -----
registerFeat({
    key: 'boonoffense', name: '无敌攻势之恩惠', en: 'Boon of Irresistible Offense', cat: '传奇恩惠',
    summary: '力量或敏捷 +1（至多 30）；你造成的钝击、挥砍与穿刺伤害无视抗性；攻击检定 d20 掷出 20 时，额外伤害 = 你用本专长提升的属性值，类型同这次攻击。',
    auto: '行动框读取时：伤害类型是钝击 / 挥砍 / 穿刺的行动无视该类型抗性；自然 20 命中后记录里出「无阻打击」按钮（打开行动框补伤害，数值取力量和敏捷里较高的属性值）。',
    manual: '无视抗性每次只能写一种类型（武器主伤害类型优先，附加伤害的其他物理类型仍受抗性）；与毒师并存时按主伤害类型选；如果你提升的是较低的那项属性，请在行动框里改伤害数值。',
    apply: function(a, on, caster, sh) { fcbPierceApply(a, sh); },
    logBtns: function(e, t, r, ctx) {
        if (!fcbOwnHit(e, t, r, ctx) || !fcbNat20(t) || masteryDone[e.id + ':' + t.id + ':strike']) return '';
        var n = Math.max(fcbAbilScore(ctx.csh, 'str'), fcbAbilScore(ctx.csh, 'dex'));
        return fmLogBtn('boonoffense', 'strike', e, t, '无阻打击 +' + n, '无敌攻势之恩惠·无阻打击：d20 掷出 20，额外伤害 = 你提升的属性值（力量和敏捷里取较高的 ' + n + '），类型同这次攻击');
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok, r = ent.act;
        if (sub !== 'strike') return;
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        masteryDone[ent.id + ':' + d.tok + ':strike'] = true;
        el.remove();
        var n = Math.max(fcbAbilScore(csh, 'str'), fcbAbilScore(csh, 'dex'));
        openActionDialog(cxBase({ name: '无阻打击（' + r.name + '）', kind: 'auto', damage: String(n), dtype: r.damageType || '', cost: 'n',
            scaleNote: '无敌攻势之恩惠·无阻打击：额外伤害 = 提升的属性值（按力量 / 敏捷较高者 ' + n + ' 估算），类型同这次攻击' }), c, csh);
        act.presetTargets = [tok.id];
    }
});

// ----- 英勇战斗之恩惠 -----
registerFeat({
    key: 'booncombat', name: '英勇战斗之恩惠', en: 'Boon of Combat Prowess', cat: '传奇恩惠',
    summary: '一项属性 +1（至多 30）；攻击检定失手时可改为命中，用后要到下个你的回合开始才能再用。',
    auto: '自己的攻击失手后记录里出「无双锁定」按钮：公告把失手改为命中，打开行动框按原攻击的伤害骰补伤害，并记下「到下个自己回合开始前用过」（战斗中；服务器在你的回合开始时自动清除）。',
    manual: '改为命中后原攻击上依赖命中的附加效果（每回合一次的专长、武器精通、目标专属加伤如咒剑诅咒）不会自动触发；不在战斗中无法自动记次数。',
    logBtns: function(e, t, r, ctx) {
        if (r.kind !== 'attack' || !t.id || !(t.hit === 'miss' || t.hit === 'fumble') || !ctx.mine || !ctx.c || !ctx.csh || !ctx.osh || ctx.csh.id !== ctx.osh.id || !ctx.tok) return '';
        if (masteryDone[e.id + ':' + t.id + ':aim'] || (ctx.c.econ && ctx.c.econ.pgKey)) return '';
        return fmLogBtn('booncombat', 'aim', e, t, '无双锁定：改为命中', '英勇战斗之恩惠·无双锁定：这次攻击检定失手，改为命中；用后要到下个你的回合开始才能再用');
    },
    click: function(sub, el, d, ent, ctx) {
        var c = ctx.c, csh = ctx.csh, tok = ctx.tok, r = ent.act;
        if (sub !== 'aim') return;
        if (!c || !csh || !tok) { notice('出手的棋子或目标不在当前场景', true); return; }
        if (c.econ && c.econ.pgKey) { notice('无双锁定要到你的下个回合开始才能再用', true); return; }
        masteryDone[ent.id + ':' + d.tok + ':aim'] = true;
        el.remove();
        var tracked = fcbMarkUntilTurn(c, 'pgKey');
        op({ op: 'chat', text: '🎯 ' + (c.label || '') + ' 使用无双锁定（英勇战斗之恩惠）：把对「' + (tok.label || '目标') + '」失手的 ' + (r.name || '攻击') + ' 改为命中' });
        openActionDialog(cxBase({ name: (r.name || '攻击') + '（无双锁定：改为命中）', kind: 'auto', damage: r.dmgExpr || '', dtype: r.damageType || '',
            parts: (r.dmgParts || []).map(function(p) { return { dice: p.dice, type: p.type }; }), cost: 'n', magic: !!r.magic,
            scaleNote: '无双锁定：失手改为命中，按原攻击的伤害骰补伤害（普通命中，非重击；原伤害里的固定加值如果没带上请自己补）' +
                (tracked ? '。已记下本次使用，到你的下个回合开始前不会再出按钮' : '。不在战斗中，请自己记住用过了') }), c, csh);
        act.presetTargets = [tok.id];
    }
});
