// 专长模块（见 www/js/tabletop-feats.js 顶部的说明）：defense 组
// 重甲大师 / 耐性 / 健壮 / 强健身心 / 医疗师 / 大厨 / 领袖之证 / 音乐家，以及 10 个传奇恩惠（超凡强韧、能量抗性、强力恢复、扭曲命运、神行无拘、
// 次元旅行、法术溯回、暗夜精魂、真实视觉、博学多才）。2024 玩家手册规则。
// 约定：属性值提升、生命值上限、豁免熟练、技能熟练这些数值导入的人物卡上已经算好，这里不重复加。

// ===== 共用 =====
var FD_DONE = {};            // 记录按钮这一次已经点过：'<记录id>:<棋子id>:<按钮>'
var FD_RECALL = null;        // 法术溯回：刚掷出的 1d4 在等记录回来 {sheet, level, at}
var RE_FD_KIT = /医疗包|healer'?s?\s*kit/i;
var RE_FD_SNACK = /应急零嘴|bolstering\s*treats/i;
var RE_FD_FATE = /时来运转|improve\s*fate/i;
var RE_FD_LAST = /背水一战|last\s*stand/i;
var RE_FD_POOL = /重获生机|recover\s*vitality/i;
var FD_ENERGY = ['强酸', '寒冷', '火焰', '闪电', '暗蚀', '毒素', '心灵', '光耀', '雷鸣'];

function fdSgn(n) { return n >= 0 ? '+' + n : String(n); }
function fdLevel(sh) { return Math.max(1, parseInt(sh && sh.level, 10) || 1); }
function fdTypeKey(s) { return String(s || '').replace(/伤害$/, '').replace('黯蚀', '暗蚀'); }

// 生命骰：角色卡 hd 写成「3/5 d8」
function fdHd(sh) {
    var m = sh && String(sh.hd || '').match(/(\d+)\s*\/\s*(\d+)\s*(?:d(\d+))?/i);
    return { cur: m ? parseInt(m[1], 10) : 0, max: m ? parseInt(m[2], 10) : 0, die: m && m[3] ? parseInt(m[3], 10) : 0, known: !!m };
}
// 问生命骰面数（卡上没写时），返回 Promise<面数 或 0>
function fdAskDie(sh, title) {
    var hd = fdHd(sh);
    if (hd.die) return Promise.resolve(hd.die);
    return ttAsk({ title: title, text: '角色卡上没写生命骰的面数。生命骰是几面骰？（如 8 表示 d8）', input: { value: '8', maxlength: 3 }, ok: '确定' }).then(function(d) {
        d = parseInt(d, 10);
        if (!(d >= 4 && d <= 12)) { if (d) notice('生命骰面数不对', true); return 0; }
        return d;
    });
}
// 扣一枚自己的生命骰（卡上写了才扣）；没有了返回 false
function fdSpendHd(sh) {
    var hd = fdHd(sh);
    if (hd.known && hd.cur <= 0) { notice('没有剩余的生命骰了', true); return false; }
    if (hd.known && canEditSheet(sh)) {
        sh.hd = (hd.cur - 1) + '/' + hd.max + (hd.die ? ' d' + hd.die : '');
        op({ op: 'sheet', sheet: { id: sh.id, hd: sh.hd } });
    }
    return true;
}
function fdSelfTarget(it) { if (act) act.presetTargets = [it.id]; }

// 能量抗性所选的两种类型：优先用玩家在棋子面板里选的（存在角色卡 featChoice_energyres），其次从专长条目的文字里读（只认写了一两种的）
function fdEnergyTypes(sh) {
    var c = sh && sh.featChoice_energyres;
    if (c && c.length) return c.slice(0, 2).map(fdTypeKey);
    var texts = [];
    (sh && sh.features || []).concat((sh && sh.sections || []).reduce(function(a, sec) { return a.concat(sec.entries || []); }, [])).forEach(function(x) {
        if (/能量抗性|energyresistance/i.test(String(x.name || '').replace(/\s/g, ''))) texts.push(String(x.text || x.desc || ''));
    });
    var found = [];
    texts.forEach(function(t) {
        if (/从下列伤害类型中选择|选择两种/.test(t)) return; // 规则原文（九种类型全列出来了），不是玩家的选择
        FD_ENERGY.forEach(function(d) { if (t.indexOf(d) >= 0 && found.indexOf(d) < 0) found.push(d); });
    });
    return found.length >= 1 && found.length <= 2 ? found : [];
}
// 选两种能量抗性（长休后可以改）
function fdChooseEnergy(it, sh) {
    if (!canEditSheet(sh)) return;
    var pick = function(skip, n) {
        return ttAsk({ title: '⚡ 能量抗性：选第 ' + n + ' 种', text: '获得所选伤害类型的抗性，每次长休后可以改选。', choices: FD_ENERGY.filter(function(d) { return d !== skip; }).map(function(d) { return { label: d, value: d }; }) });
    };
    pick('', 1).then(function(a) {
        if (!a) return;
        return pick(a, 2).then(function(b) {
            if (!b) return;
            sh.featChoice_energyres = [a, b];
            op({ op: 'sheet', sheet: { id: sh.id, featChoice_energyres: [a, b] } });
            fmSyncMods(sh);
            notice('能量抗性：' + a + '、' + b + '（已写进角色卡，抗性由服务器结算）');
            renderSelPanel();
        });
    });
}

// ===== 重甲大师 =====
registerFeat({
    key: 'heavyarmor', name: '重甲大师', en: 'Heavy Armor Master', cat: '通用',
    summary: '穿着重甲时，被攻击命中受到的钝击 / 穿刺 / 挥砍伤害每次减去熟练加值',
    auto: '服务器结算：物理伤害每次命中减去熟练加值（始终生效，会在受伤记录里注明）',
    manual: '只有穿着重甲时才有效：脱下重甲时请在角色卡「专长」里点「停用」；非攻击来源的物理伤害（坠落、陷阱）也会被减，请自行留意',
    mods: function(sh) {
        var pb = sheetProf(sh);
        return pb > 0 ? [{ t: 'dr', dt: '物理', v: pb }] : [];
    }
});

// ===== 耐性 =====
registerFeat({
    key: 'durable', name: '耐性', en: 'Durable', cat: '通用',
    summary: '死亡豁免优势；附赠动作花一枚生命骰恢复等于骰面的生命值',
    auto: '属性面板「高速恢复」：附赠动作扣一枚生命骰并打开自疗行动框（恢复值 = 骰点，不加体质）',
    manual: '死亡豁免优势：服务器掷死亡豁免时无法自动带上，请手动掷两次取高',
    panel: function(it, sh) {
        var hd = fdHd(sh);
        if (hd.known && hd.cur <= 0) return [];
        return [fmBtn('durable', 'speedy', '❤ 高速恢复' + (hd.known ? '（骰 ' + hd.cur + '/' + hd.max + '）' : ''), '耐性·高速恢复（附赠动作）：消耗并投掷一枚生命骰，恢复等于投掷结果的生命值（不加体质调整值）')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'speedy' || !canEditSheet(sh)) return;
        fdAskDie(sh, '❤ 高速恢复').then(function(die) {
            if (!die || !fdSpendHd(sh)) return;
            openActionDialog(cxBase({ name: '高速恢复', kind: 'heal', damage: '1d' + die, cost: 'b', scaleNote: '耐性·高速恢复：已扣 1 枚生命骰；恢复等于骰点（不加体质调整值）' }), it, sh);
            fdSelfTarget(it);
        });
    }
});

// ===== 健壮 / 强健身心：数值都已经在卡上 =====
registerFeat({
    key: 'tough', name: '健壮', en: 'Tough', cat: '起源', passive: true,
    summary: '生命值上限提升 2 × 角色等级，之后每升一级再 +2',
    auto: '生命值上限已经算在人物卡上，不重复加'
});
registerFeat({
    key: 'resilient', name: '强健身心', en: 'Resilient', cat: '通用', passive: true,
    summary: '所选属性 +1，并获得该属性的豁免熟练',
    auto: '属性值与豁免熟练已经在人物卡上，不重复加'
});

// ===== 医疗师 =====
registerFeat({
    key: 'healer', name: '医疗师', en: 'Healer', cat: '起源',
    summary: '战地医师：用医疗包的一次使用，让 5 尺内的生物花一枚生命骰，你来掷，恢复 骰点 + 熟练加值；治疗时可重掷 1',
    auto: '属性面板「战地医师」：扣医疗包次数，打开治疗行动框（伤害骰 1 自动重掷一次，+ 熟练加值）',
    manual: '目标自己要扣一枚生命骰（请对方在自己的角色卡上改）；法术治疗时的「重掷 1」请手动重掷',
    panel: function(it, sh) {
        return [fmBtn('healer', 'medic', '🩹 战地医师（医疗包 ' + cxLeft(it, RE_FD_KIT, '医疗包使用次数', 10) + '）', '医疗师·战地医师（操作动作）：消耗医疗包 1 次使用，救治 5 尺内一个生物：它花一枚生命骰，你来掷，恢复 骰点 + 熟练加值（' + sheetProf(sh) + '），掷出 1 可重掷一次')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'medic') return;
        var pb = sheetProf(sh);
        ttAsk({ title: '🩹 战地医师', text: '受治疗的生物花的是哪种生命骰？（医疗包剩 ' + cxLeft(it, RE_FD_KIT, '医疗包使用次数', 10) + '）', choices: [6, 8, 10, 12].map(function(d) { return { label: 'd' + d, value: d }; }) }).then(function(die) {
            if (!die || !cxSpend(it, RE_FD_KIT, '医疗包使用次数', 10)) return;
            openActionDialog(cxBase({ name: '战地医师', kind: 'heal', damage: '1d' + die + 'r<=1+' + pb, reach: 5, cost: 'a', scaleNote: '医疗师·战地医师：骰点 1 重掷一次（必须用新结果），+ 熟练加值 ' + pb + '；受治疗的生物要自己扣一枚生命骰' }), it, sh);
        });
    }
});

// ===== 大厨 =====
registerFeat({
    key: 'chef', name: '大厨', en: 'Chef', cat: '通用',
    summary: '短休时烹饪美食：4+熟练加值 个生物花生命骰时额外 +1d8；零嘴：熟练加值 份，附赠动作吃掉得 熟练加值 点临时生命值',
    auto: '属性面板：「大补食膳」（行动框给吃了的生物各 +1d8）、「烹饪零嘴」（补满零嘴份数）、「吃零嘴」（扣一份，给目标临时生命值）',
    manual: '食材与厨师工具、零嘴八小时后变质请自行把握；大补食膳只给「这次短休花了生命骰」的生物',
    panel: function(it, sh) {
        var pb = sheetProf(sh), left = cxLeft(it, RE_FD_SNACK, '应急零嘴', pb);
        return [
            fmBtn('chef', 'meal', '🍲 大补食膳（' + (4 + pb) + ' 人）', '大厨·大补食膳（短休）：最多 ' + (4 + pb) + ' 个吃了美食并在这次短休花生命骰的生物，额外恢复 1d8'),
            fmBtn('chef', 'cook', '🍪 烹饪零嘴', '大厨·应急零嘴：花 1 小时或随长休烹饪，得到 ' + pb + ' 份零嘴（保存 8 小时）；这里把份数补满'),
            fmBtn('chef', 'snack', '🍪 吃零嘴（' + left + '）', '大厨·应急零嘴：附赠动作吃一份，获得 ' + pb + ' 点临时生命值')
        ];
    },
    act: function(sub, it, sh) {
        var pb = sheetProf(sh);
        if (sub === 'meal') {
            openActionDialog(cxBase({ name: '大补食膳', kind: 'heal', damage: '1d8', targets: 4 + pb, cost: 'n', scaleNote: '大厨·大补食膳：只选这次短休里吃了食物并花了生命骰的生物，每人额外恢复 1d8（最多 ' + (4 + pb) + ' 人）' }), it, sh);
        } else if (sub === 'cook') {
            var g = cxGain(it, RE_FD_SNACK, '应急零嘴', pb, pb);
            notice('烹饪好了零嘴：' + cxLeft(it, RE_FD_SNACK, '应急零嘴', pb) + '（保存 8 小时）');
        } else if (sub === 'snack') {
            if (!cxSpend(it, RE_FD_SNACK, '应急零嘴', pb)) return;
            openActionDialog(cxBase({ name: '应急零嘴', kind: 'temp', damage: String(pb), cost: 'b', scaleNote: '大厨·应急零嘴：吃零嘴的生物获得 ' + pb + ' 点临时生命值（默认选自己，可改选别人）' }), it, sh);
            fdSelfTarget(it);
        }
    }
});

// ===== 领袖之证 =====
registerFeat({
    key: 'inspiringleader', name: '领袖之证', en: 'Inspiring Leader', cat: '通用',
    summary: '短休 / 长休结束时表演：至多 6 名 30 尺内的盟友（可含自己）获得临时生命值 = 角色等级 + 所提升属性（感知或魅力）的调整值',
    auto: '属性面板「激励演出」：打开临时生命值行动框（6 个目标，30 尺）；感知 / 魅力调整值不同时会问你提升的是哪个',
    panel: function(it, sh) {
        return [fmBtn('inspiringleader', 'perform', '🎺 激励演出', '领袖之证·激励演出（短休 / 长休结束时）：至多 6 名 30 尺内观看的盟友获得 角色等级 + 感知或魅力调整值 点临时生命值')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'perform') return;
        var lv = fdLevel(sh), w = abilMod(sh, 'wis'), c = abilMod(sh, 'cha');
        var go = function(mod, ab) {
            var n = Math.max(0, lv + mod);
            openActionDialog(cxBase({ name: '激励演出', kind: 'temp', damage: String(n), targets: 6, range: 30, cost: 'n', scaleNote: '领袖之证·激励演出：角色等级 ' + lv + ' ' + fdSgn(mod) + '（' + ab + '）= ' + n + ' 点临时生命值；至多 6 名观看的盟友（可含自己）' }), it, sh);
            fdSelfTarget(it);
        };
        if (w === c) { go(w, '感知 / 魅力'); return; }
        ttAsk({ title: '🎺 激励演出', text: '你用这个专长提升的是哪项属性？', choices: [{ label: '感知 ' + fdSgn(w), value: 'wis' }, { label: '魅力 ' + fdSgn(c), value: 'cha' }] }).then(function(v) {
            if (v) go(v === 'wis' ? w : c, v === 'wis' ? '感知' : '魅力');
        });
    }
});

// ===== 音乐家 =====
registerFeat({
    key: 'musician', name: '音乐家', en: 'Musician', cat: '起源',
    summary: '短休 / 长休时演奏乐曲：至多 熟练加值 名听到的盟友获得英雄激励',
    auto: '属性面板「鼓舞之歌」：打开效果行动框，给目标加「英雄激励」状态（目标数 = 熟练加值）',
    manual: '需要自己熟练的乐器；英雄激励的重掷由持有者手动使用后去掉状态',
    panel: function(it, sh) {
        return [fmBtn('musician', 'song', '🎵 鼓舞之歌', '音乐家·鼓舞之歌（短休 / 长休时）：用熟练的乐器演奏，至多 ' + sheetProf(sh) + ' 名听到的盟友获得英雄激励')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'song') return;
        var pb = sheetProf(sh);
        openActionDialog(cxBase({ name: '鼓舞之歌', kind: 'effect', status: 'heroic', targets: pb, cost: 'n', scaleNote: '音乐家·鼓舞之歌：至多 ' + pb + ' 名听到歌曲的盟友获得英雄激励' }), it, sh);
    }
});

// ===== 超凡强韧之恩惠 =====
registerFeat({
    key: 'boonfortitude', name: '超凡强韧之恩惠', en: 'Boon of Fortitude', cat: '传奇恩惠',
    summary: '生命值上限 +40；每当恢复生命值时额外恢复等于体质调整值的生命值（到下个你的回合开始后才能再触发）',
    auto: '记录里你被治疗后出现「额外恢复 体质调整值」按钮，点了直接加血并记下本回合已用',
    manual: '生命值上限 +40 默认已算在卡上，若卡上没有请自己改；「下个回合开始后」的限制只在战斗中按回合记',
    logBtns: function(e, t, r, ctx) {
        var tok = ctx.owner;
        if (!tok || !ctx.osh || !featActive(ctx.osh, 'boonfortitude') || !mineTok(tok) || t.id !== tok.id || r.kind !== 'heal' || !(t.amount > 0)) return '';
        var mod = abilMod(ctx.osh, 'con');
        if (mod <= 0 || !(tok.hpMax > 0) || num(tok.hp, tok.hpMax) >= tok.hpMax || FD_DONE[e.id + ':' + t.id + ':fort'] || (tok.econ && tok.econ.bfKey)) return ''; // 用后到自己下回合开始（服务器清 econ）
        return fmLogBtn('boonfortitude', 'fort', e, t, '💪 额外 +' + mod, '超凡强韧之恩惠·身强体壮：恢复生命值时额外恢复体质调整值（' + mod + '）点，下个你的回合开始后才能再次触发');
    },
    click: function(sub, el, d, ent, ctx) {
        var tok = ctx.tok, sh = ctx.tsh;
        if (sub !== 'fort' || !tok || !sh || !featActive(sh, 'boonfortitude') || !mineTok(tok)) return;
        var key = ent.id + ':' + tok.id + ':fort', mod = abilMod(sh, 'con');
        if (FD_DONE[key] || mod <= 0) return;
        FD_DONE[key] = true;
        el.remove();
        patchItems([tokenHpPatch(tok, mod)]);
        if (!fcbMarkUntilTurn(tok, 'bfKey')) markOnce(tok, 'bfKey'); // 战斗中：到自己下回合开始；战斗外按回合标记
        notice('身强体壮：额外恢复 ' + mod + ' 点生命值');
    }
});

// ===== 能量抗性之恩惠 =====
registerFeat({
    key: 'boonenergy', name: '能量抗性之恩惠', en: 'Boon of Energy Resistance', cat: '传奇恩惠',
    summary: '选两种能量伤害类型获得抗性（长休后可改）；受到所选类型伤害时可以反应把同类型伤害（2d12+体质）传导给 60 尺内可见的生物（敏捷豁免，DC 8+体质+熟练）',
    auto: '属性面板选两种类型（存在角色卡上），抗性由服务器结算；受到所选类型伤害后，记录里出现「能量重导」按钮，打开敏捷豁免行动框',
    manual: '重导的伤害不会抵消你自己受到的伤害（规则如此）；「不能是全身掩护下的生物」请自己判断',
    mods: function(sh) {
        return fdEnergyTypes(sh).map(function(d) { return { t: 'resist', dt: d }; });
    },
    panel: function(it, sh) {
        var ty = fdEnergyTypes(sh);
        return [fmBtn('boonenergy', 'choose', '⚡ ' + (ty.length ? '能量抗性：' + ty.join('、') : '选择能量抗性'), '能量抗性之恩惠：从强酸、寒冷、火焰、闪电、暗蚀、毒素、心灵、光耀、雷鸣中选两种获得抗性，长休后可改选（点击' + (ty.length ? '改选' : '选择') + '）')];
    },
    act: function(sub, it, sh) { if (sub === 'choose') fdChooseEnergy(it, sh); },
    logBtns: function(e, t, r, ctx) {
        var tok = ctx.owner;
        if (!tok || !ctx.osh || !featActive(ctx.osh, 'boonenergy') || !mineTok(tok) || t.id !== tok.id || !(t.amount < 0) || !canReact(tok)) return '';
        var mine = fdEnergyTypes(ctx.osh), types = t.types || {}, h = '';
        if (!mine.length) return '';
        Object.keys(types).forEach(function(k) {
            var tk = fdTypeKey(k);
            if (mine.indexOf(tk) < 0 || !(Math.abs(num(types[k], 0)) > 0) || FD_DONE[e.id + ':' + t.id + ':redir']) return;
            h += fmLogBtn('boonenergy', 'redir', e, t, '⚡ 能量重导·' + escapeHtml(tk), '能量重导（反应）：把一次相同类型（' + tk + '）的伤害传导给 60 尺内可见的另一名生物，敏捷豁免失败受到 2d12 + 体质调整值', ' data-dt="' + escapeHtml(tk) + '"');
        });
        return h;
    },
    click: function(sub, el, d, ent, ctx) {
        var tok = ctx.tok, sh = ctx.tsh;
        if (sub !== 'redir' || !tok || !sh || !featActive(sh, 'boonenergy') || !mineTok(tok) || !canReact(tok)) return;
        var key = ent.id + ':' + tok.id + ':redir', dt = d.dt || '', con = abilMod(sh, 'con');
        if (FD_DONE[key]) return;
        FD_DONE[key] = true;
        el.remove();
        var dc = 8 + con + sheetProf(sh);
        openActionDialog(cxBase({ name: '能量重导（' + dt + '）', kind: 'save', save: 'dex', dc: dc, damage: '2d12' + (con ? fdSgn(con) : ''), dtype: dt, half: false, range: 60, cost: 'r', targets: 1,
            scaleNote: '能量抗性之恩惠·能量重导：反应；选 60 尺内可见、对你没有全身掩护的另一名生物，敏捷豁免（DC ' + dc + '）失败受到 2d12 + 体质调整值 的' + dt + '伤害' }), tok, sh);
    }
});

// ===== 强力恢复之恩惠 =====
registerFeat({
    key: 'boonrecovery', name: '强力恢复之恩惠', en: 'Boon of Recovery', cat: '传奇恩惠',
    summary: '背水一战：将降到 0 时改为降到 1 并恢复生命值上限一半的生命值（长休一次）；重获生机：10 枚 d10 的治疗池，附赠动作消耗任意枚恢复生命值（长休补满）',
    auto: '背水一战：生命降到 0 的那条记录上出现按钮，点了把生命设为 1 + 上限一半、去掉昏迷 / 死亡、扣次数；重获生机：属性面板按钮扣骰池并打开自疗行动框',
    manual: '背水一战是事后补救（先结算了 0 HP 再改回），期间的昏迷、专注被打断等不会还原；次数和骰池长休后请在棋子资源里手动恢复',
    panel: function(it, sh) {
        return [fmBtn('boonrecovery', 'pool', '🌿 重获生机（' + cxLeft(it, RE_FD_POOL, '重获生机（d10）', 10) + '）', '强力恢复之恩惠·重获生机（附赠动作）：消耗治疗池里任意枚 d10，投掷后相加恢复生命值，长休补满')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'pool') return;
        var left = cxCur(it, RE_FD_POOL, '重获生机（d10）', 10);
        if (left <= 0) { notice('治疗池里的 d10 用完了（长休后在棋子资源里补满）', true); return; }
        var miss = Math.max(0, (it.hpMax || 0) - num(it.hp, it.hpMax || 0));
        ttAsk({ title: '🌿 重获生机', text: '消耗几枚 d10？（池里剩 ' + left + ' 枚' + (miss ? '，缺 ' + miss + ' 点生命' : '') + '）', input: { value: String(Math.max(1, Math.min(left, Math.ceil(miss / 5.5) || 1))), maxlength: 2 }, ok: '恢复' }).then(function(s) {
            var n = parseInt(s, 10);
            if (!(n > 0)) return;
            if (n > left) { notice('治疗池里只剩 ' + left + ' 枚', true); return; }
            if (!cxSpendN(it, RE_FD_POOL, '重获生机（d10）', 10, n)) return;
            openActionDialog(cxBase({ name: '重获生机', kind: 'heal', damage: n + 'd10', cost: 'b', scaleNote: '强力恢复之恩惠·重获生机：已从治疗池扣 ' + n + ' 枚 d10' }), it, sh);
            fdSelfTarget(it);
        });
    },
    logBtns: function(e, t, r, ctx) {
        var tok = ctx.owner;
        if (!tok || !ctx.osh || !featActive(ctx.osh, 'boonrecovery') || !mineTok(tok) || t.id !== tok.id || !(t.amount < 0) || !(tok.hpMax > 0)) return '';
        if (num(tok.hp, tok.hpMax) > 0 || FD_DONE[e.id + ':' + t.id + ':last'] || !cxHas(tok, RE_FD_LAST, '背水一战', 1)) return '';
        return fmLogBtn('boonrecovery', 'last', e, t, '🛡 背水一战', '强力恢复之恩惠·背水一战（长休一次）：改为降至 1 生命并恢复生命值上限一半（' + Math.floor(tok.hpMax / 2) + '）的生命值');
    },
    click: function(sub, el, d, ent, ctx) {
        var tok = ctx.tok, sh = ctx.tsh;
        if (sub !== 'last' || !tok || !sh || !featActive(sh, 'boonrecovery') || !mineTok(tok) || !(tok.hpMax > 0)) return;
        var key = ent.id + ':' + tok.id + ':last';
        if (FD_DONE[key]) return;
        if (num(tok.hp, tok.hpMax) > 0) { notice('现在不在 0 生命值，用不上背水一战', true); return; }
        if (!cxSpend(tok, RE_FD_LAST, '背水一战', 1)) return;
        FD_DONE[key] = true;
        el.remove();
        var hp = Math.min(tok.hpMax, 1 + Math.floor(tok.hpMax / 2));
        var list = statusList(tok).filter(function(s) { return ['unconscious', 'dead', 'stable'].indexOf(s.id) < 0; });
        patchItems([{ id: tok.id, hp: hp, ds: null, status: list.length ? list : null }]);
        notice('背水一战：改为降至 1 生命并恢复上限一半，现在 ' + hp + ' 生命值');
    }
});

// ===== 扭曲命运之恩惠 =====
registerFeat({
    key: 'boonfate', name: '扭曲命运之恩惠', en: 'Boon of Fate', cat: '传奇恩惠',
    summary: '你或 60 尺内另一名生物的 d20 检定成功或失败时，投 2d4 作为加值或减值（掷先攻 / 短休 / 长休后才能再用）',
    auto: '属性面板「时来运转」：扣一次使用并掷 2d4（记录里可见）',
    manual: '把结果加到（或减去）那次 d20 上要手动算；掷先攻、短休、长休后点「↺」恢复次数',
    panel: function(it, sh) {
        var left = cxCur(it, RE_FD_FATE, '时来运转', 1);
        return [fmBtn('boonfate', 'roll', '🎲 时来运转（' + left + '/1）', '扭曲命运之恩惠·时来运转：你或 60 尺内另一名生物的 d20 检定后，投 2d4 加到或减到那个 d20 上。掷先攻、完成短休或长休后才能再用'),
            left <= 0 ? fmBtn('boonfate', 'reset', '↺', '掷过先攻 / 完成了短休或长休：恢复「时来运转」的使用次数') : ''];
    },
    act: function(sub, it, sh) {
        if (sub === 'reset') { cxGain(it, RE_FD_FATE, '时来运转', 1, 1); notice('时来运转：已恢复'); return; }
        if (sub !== 'roll' || !cxSpend(it, RE_FD_FATE, '时来运转', 1)) return;
        sheetRoll(sh, '扭曲命运·时来运转（2d4，可加可减到 d20 上）', '2d4');
    }
});

// ===== 神行无拘之恩惠 =====
registerFeat({
    key: 'boonspeed', name: '神行无拘之恩惠', en: 'Boon of Speed', cat: '传奇恩惠',
    summary: '逃脱大师：附赠动作执行撤离并结束受擒状态；风驰电掣：速度 +30 尺',
    auto: '属性面板「逃脱大师」：附赠动作，给自己加「撤离」状态并去掉「受擒」，记上附赠动作',
    manual: '速度 +30 尺没法自动加：请确认角色卡 / 棋子上的速度已包含它',
    panel: function(it, sh) {
        return [fmBtn('boonspeed', 'escape', '🏃 逃脱大师', '神行无拘之恩惠·逃脱大师（附赠动作）：执行撤离动作，并结束你陷入的受擒状态')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'escape') return;
        var list = statusList(it).filter(function(s) { return s.id !== 'grappled' && s.id !== 'disengaged'; }).concat([stdStatus('disengaged')]);
        patchItems([{ id: it.id, status: list }]);
        econAfterAction({ cost: 'b' }, it);
        notice('逃脱大师：撤离（本回合移动不引发借机），已结束受擒状态');
    }
});

// ===== 次元旅行之恩惠 =====
registerFeat({
    key: 'boondimension', name: '次元旅行之恩惠', en: 'Boon of Dimensional Travel', cat: '传奇恩惠',
    summary: '闪烁步：执行攻击动作或魔法动作后，可以立即传送至多 30 尺到你可见的未占据空间',
    auto: '',
    manual: '传送要自己把棋子拖到 30 尺内的可见空位（拖动会计入「已移动」距离，请自行忽略）；服务器无法区分传送与移动'
});

// ===== 法术溯回之恩惠 =====
registerFeat({
    key: 'boonspellrecall', name: '法术溯回之恩惠', en: 'Boon of Spell Recall', cat: '传奇恩惠',
    summary: '用 1~4 环法术位施法时投 1d4，结果等于所用法术位环阶则该法术位不消耗',
    auto: '行动框用 1~4 环法术位施法并结算后自动掷 1d4（记录里可见）；掷中则退还 1 个法术位',
    manual: '只有行动框里勾了「消耗法术位」才会触发；手动在卡上扣的法术位请自己掷',
    after: function(a, caster, sh) {
        if (!a || !a.useSlot || !(a.slotLevel >= 1 && a.slotLevel <= 4) || !sh || !canEditSheet(sh)) return;
        FD_RECALL = { sheet: sh.id, level: a.slotLevel, at: Date.now() };
        roll('1d4', '法术溯回·免费施法（' + a.slotLevel + ' 环）', false);
    },
    onLog: function(entry) {
        if (!FD_RECALL || !entry || entry.kind !== 'roll' || entry.who !== me.name || !entry.roll) return;
        var m = /法术溯回·免费施法（(\d)\s*环）/.exec(entry.label || '');
        if (!m || Date.now() - FD_RECALL.at > 20000) return;
        var pend = FD_RECALL, lv = parseInt(m[1], 10);
        if (lv !== pend.level) return;
        FD_RECALL = null;
        if (entry.roll.total !== lv) { notice('法术溯回：1d4 = ' + entry.roll.total + '，没有掷中 ' + lv + '，法术位照常消耗', false, 3500); return; }
        setTimeout(function() {
            var sh = sheets[pend.sheet], s = sh && slotOf(sh, lv);
            if (!sh || !s || !canEditSheet(sh)) return;
            changeSlot(sh, s.idx, 1);
            notice('法术溯回：1d4 掷中 ' + lv + '！已退还 1 个 ' + lv + ' 环法术位', false, 5000);
        }, 400);
    }
});

// ===== 暗夜精魂之恩惠 =====
registerFeat({
    key: 'boonnight', name: '暗夜精魂之恩惠', en: 'Boon of the Night Spirit', cat: '传奇恩惠',
    summary: '身处微光或黑暗时：附赠动作变为隐形（执行动作 / 附赠动作 / 反应后结束）；并具有除心灵和光耀外所有伤害的抗性',
    auto: '属性面板「融身入影」（附赠动作，加隐形状态）与「幽影化身」开关（开着时服务器结算除心灵 / 光耀外的伤害抗性）',
    manual: '系统不知道你站在什么光照里：只在微光 / 黑暗时才能点；隐形在你执行动作 / 附赠动作 / 反应后请手动去掉；离开微光 / 黑暗时记得关掉幽影化身',
    panel: function(it, sh) {
        var on = hasStatus(it, 'shadowform');
        return [fmBtn('boonnight', 'merge', '👻 融身入影', '暗夜精魂之恩惠·融身入影（附赠动作，需身处微光或黑暗）：获得隐形状态，直到你执行动作、附赠动作或反应'),
            fmBtn('boonnight', 'form', '🌑 幽影化身：' + (on ? '开' : '关'), '暗夜精魂之恩惠·幽影化身：身处微光或黑暗时，除心灵和光耀外所有伤害的抗性。进出微光 / 黑暗时点这里开关')];
    },
    act: function(sub, it, sh) {
        if (sub === 'merge') {
            if (hasStatus(it, 'invisible')) { notice('已经隐形了', true); return; }
            addStatusTo(it, stdStatus('invisible'));
            econAfterAction({ cost: 'b' }, it);
            notice('融身入影：隐形。执行动作 / 附赠动作 / 反应后请手动去掉隐形状态');
        } else if (sub === 'form') {
            if (hasStatus(it, 'shadowform')) { cxDropStatus(it, 'shadowform'); notice('幽影化身：已关闭'); return; }
            addStatusTo(it, { id: 'shadowform', name: '幽影化身', icon: '🌑', color: '#37474f', resist: DMG_TYPES.split('|').filter(function(t) { return t !== '心灵' && t !== '光耀'; }) });
            notice('幽影化身：除心灵、光耀外所有伤害的抗性（离开微光 / 黑暗时请关掉）');
        }
    }
});

// ===== 真实视觉之恩惠 =====
registerFeat({
    key: 'boontruesight', name: '真实视觉之恩惠', en: 'Boon of Truesight', cat: '传奇恩惠', passive: true,
    summary: '获得 60 尺真实视觉',
    auto: '没有自动效果：视野范围可在棋子的视野 / 光源设置里手动调整'
});

// ===== 博学多才之恩惠 =====
registerFeat({
    key: 'boonskill', name: '博学多才之恩惠', en: 'Boon of Skill', cat: '传奇恩惠', passive: true,
    summary: '获得所有技能的熟练，并选一项技能获得专精',
    auto: '技能熟练与专精已经在人物卡上，不重复加'
});
