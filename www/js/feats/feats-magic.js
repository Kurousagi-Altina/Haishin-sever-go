// 专长模块（见 www/js/tabletop-feats.js 顶部的说明）：magic 组
// 妖精触碰 / 影界触碰 / 魔法学徒 / 心灵感应：授予的法术每长休可免费施放一次（棋子资源记次数，actPreset noSlot 施法）
// 仪式施法者：快速仪式每长休一次（资源记次数，仪式本身手动）；警戒：先攻互换按钮
// 其余多为被动 / 数值已经在导入的人物卡上（技能熟练、护甲受训、先攻加值、属性提升等），只登记不重复加值

function fmRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 角色卡上属于这个专长的条目（名字 + 说明合成一段文字，魔法学徒可能有多条）
function fmFeatText(sh, key) {
    var f = FEAT_BY_KEY[key], out = [];
    if (!f || !sh) return '';
    var add = function(x) {
        if (!x) return;
        var k = featNameKey(x.name);
        if (f.names.indexOf(k) >= 0 || f.names.indexOf(k.replace(/[（(].*$/, '')) >= 0) out.push(String(x.name || '') + ' ' + String(x.text || ''));
    };
    (sh.features || []).forEach(add);
    (sh.sections || []).forEach(function(sec) { (sec.entries || []).forEach(add); });
    return out.join('\n');
}
function fmSpellIdx(sh, name) {
    var sp = sh.spells || [];
    for (var i = 0; i < sp.length; i++) if (String(sp[i].name || '').replace(/\s/g, '') === String(name).replace(/\s/g, '')) return i;
    return -1;
}
function fmSpellByRe(sh, re) {
    var sp = sh.spells || [];
    for (var i = 0; i < sp.length; i++) if (re.test(String(sp[i].name || ''))) return i;
    return -1;
}
// 「选的那道一环法术」：先看角色卡上记住的选择，再看专长说明里点了名、又在法术列表里的一环法术
function fmChosenSpells(sh, key, fixedRe) {
    var out = [], seen = {}, sp = sh.spells || [], ch = sh['featChoice_' + key];
    var push = function(i) { if (i >= 0 && !seen[i] && !(fixedRe && fixedRe.test(sp[i].name || ''))) { seen[i] = 1; out.push(i); } };
    if (ch) push(fmSpellIdx(sh, ch));
    if (out.length) return out;
    var text = fmFeatText(sh, key);
    sp.forEach(function(s, i) {
        if (num(s.level, 0) === 1 && s.name && text.indexOf(String(s.name)) >= 0) push(i);
    });
    return out;
}
function fmFreeRe(name) { return new RegExp('^免费·' + fmRe(name)); }
function fmFreeName(name) { return '免费·' + name; }

// 授予法术的按钮：fixed = [{re}] 固定法术（迷踪步等），choice = true 时还有一道自选的一环法术
function fmGrantBtns(key, it, sh, fixed, choice, tip) {
    var b = [], i;
    fixed.forEach(function(x) {
        i = fmSpellByRe(sh, x.re);
        if (i < 0) return;
        var n = String(sh.spells[i].name);
        b.push(fmBtn(key, 'c' + i, '✨ ' + escapeHtml(n) + '（' + cxLeft(it, fmFreeRe(n), fmFreeName(n), 1) + '）', tip));
    });
    if (choice) {
        var fre = fixed.length ? new RegExp(fixed.map(function(x) { return x.re.source; }).join('|')) : null;
        var ch = fmChosenSpells(sh, key, fre);
        ch.forEach(function(j) {
            var n2 = String(sh.spells[j].name);
            b.push(fmBtn(key, 'c' + j, '✨ ' + escapeHtml(n2) + '（' + cxLeft(it, fmFreeRe(n2), fmFreeName(n2), 1) + '）', tip));
        });
        if (!ch.length && canEditSheet(sh)) b.push(fmBtn(key, 'pick', '✨ 选择专长法术', '没能从卡上认出专长选的一环法术：从法术列表里选一道，记在角色卡上'));
    }
    return b;
}
// 免费施放一次（每长休一次，资源在棋子上）；法术必须在角色卡法术列表里
function fmFreeCast(it, sh, idx, tag) {
    var s = sh.spells && sh.spells[idx];
    if (!s) return;
    var n = String(s.name);
    if (!cxSpend(it, fmFreeRe(n), fmFreeName(n), 1)) return;
    op({ op: 'chat', text: '🔹 ' + (it.label || sh.name) + ' 以「' + tag + '」免费施放 ' + n + '（每长休一次，施法属性为专长提升的属性）' });
    actPreset = { caster: it, noSlot: true, at: Date.now() };
    castFromSheet(sh, { kind: 'spell', idx: String(idx) });
}
function fmPickSpell(key, it, sh) {
    if (!canEditSheet(sh)) { notice('只有角色卡的主人 / GM 能记录专长选的法术', true); return; }
    var ch = [];
    (sh.spells || []).forEach(function(s) { if (num(s.level, 0) === 1 && s.name) ch.push({ label: String(s.name), value: String(s.name) }); });
    if (!ch.length) { notice('角色卡法术列表里没有一环法术', true); return; }
    ttAsk({ title: FEAT_BY_KEY[key].name + '：选择的一环法术', text: '选这个专长授予的那道一环法术（会记在角色卡上）', choices: ch, cancel: '取消' }).then(function(v) {
        if (!v) return;
        var tmp = {};
        tmp.id = sh.id;
        tmp['featChoice_' + key] = v;
        sh['featChoice_' + key] = v;
        op({ op: 'sheet', sheet: tmp });
        renderSelPanel();
    });
}
function fmGrantAct(key, tag, sub, it, sh) {
    if (sub === 'pick') { fmPickSpell(key, it, sh); return; }
    var m = /^c(\d+)$/.exec(sub);
    if (m) fmFreeCast(it, sh, +m[1], tag);
}

// ===== 妖精触碰 / 影界触碰 =====
registerFeat({
    key: 'feytouched', name: '妖精触碰', en: 'Fey-Touched', cat: '通用',
    summary: '智力 / 感知 / 魅力 +1；始终准备迷踪步和一道一环预言 / 惑控法术，各可免费施放一次（长休恢复），也可用法术位施放',
    auto: '属性面板按钮：迷踪步 / 所选一环法术各一次免费施放（棋子资源记次数，不扣法术位）',
    manual: '属性提升已在卡上；施法属性是你用此专长提升的属性（检查卡上法术的施法属性）；需要法术在角色卡法术列表里',
    panel: function(it, sh) { return fmGrantBtns('feytouched', it, sh, [{ re: /迷踪步/ }], true, '妖精触碰：每长休各一次免费施放，不扣法术位'); },
    act: function(sub, it, sh) { fmGrantAct('feytouched', '妖精触碰', sub, it, sh); }
});
registerFeat({
    key: 'shadowtouched', name: '影界触碰', en: 'Shadow Touched', aliases: ['Shadow-Touched'], cat: '通用',
    summary: '智力 / 感知 / 魅力 +1；始终准备隐形术和一道一环幻术 / 死灵法术，各可免费施放一次（长休恢复），也可用法术位施放',
    auto: '属性面板按钮：隐形术 / 所选一环法术各一次免费施放（棋子资源记次数，不扣法术位）',
    manual: '属性提升已在卡上；施法属性是你用此专长提升的属性；需要法术在角色卡法术列表里',
    panel: function(it, sh) { return fmGrantBtns('shadowtouched', it, sh, [{ re: /隐形术/ }], true, '影界触碰：每长休各一次免费施放，不扣法术位'); },
    act: function(sub, it, sh) { fmGrantAct('shadowtouched', '影界触碰', sub, it, sh); }
});

// ===== 魔法学徒（起源） =====
registerFeat({
    key: 'magicinit', name: '魔法学徒', en: 'Magic Initiate', cat: '起源',
    summary: '选一个法术列表（牧师 / 德鲁伊 / 法师）习得两道戏法和一道一环法术；该一环法术每长休可免费施放一次',
    auto: '属性面板按钮：专长授予的一环法术免费施放一次（棋子资源记次数）；法术名取自卡上专长说明，认不出时可选一道记在卡上',
    manual: '戏法正常施放；可重复选取（不同列表）时，第二个专长的法术请手动处理；施法属性是专长所选属性',
    panel: function(it, sh) { return fmGrantBtns('magicinit', it, sh, [], true, '魔法学徒：一环法术每长休免费施放一次'); },
    act: function(sub, it, sh) { fmGrantAct('magicinit', '魔法学徒', sub, it, sh); }
});

// ===== 心灵感应 =====
registerFeat({
    key: 'telepathic', name: '心灵感应', en: 'Telepathic', cat: '通用',
    summary: '智力 / 感知 / 魅力 +1；60 尺内可见生物心灵感应交流；始终准备侦测思想，可免费且无需法术成分施放一次（长休恢复）',
    auto: '属性面板按钮：侦测思想免费施放一次（棋子资源记次数）',
    manual: '传心呢喃是纯叙事；侦测思想的「无需法术成分」请自己掌握；需要侦测思想在角色卡法术列表里',
    panel: function(it, sh) { return fmGrantBtns('telepathic', it, sh, [{ re: /侦测思想/ }], false, '心灵感应：侦测思想每长休一次免费施放（无需法术成分）'); },
    act: function(sub, it, sh) { fmGrantAct('telepathic', '心灵感应', sub, it, sh); }
});

// ===== 仪式施法者 =====
var FM_QR = /快速仪式/;
registerFeat({
    key: 'ritualcaster', name: '仪式施法者', en: 'Ritual Caster', cat: '通用',
    summary: '智力 / 感知 / 魅力 +1；始终准备熟练加值数量的一环仪式法术（仪式需 10 分钟）；快速仪式：以通常施法时间施放仪式法术，不耗法术位，每长休一次',
    auto: '属性面板「快速仪式」按钮：记录每长休一次（棋子资源 + 聊天提示）',
    manual: '仪式施法本身（延长 10 分钟）和快速仪式施放的法术请手动处理（在角色卡里施放时自己跳过扣位）',
    panel: function(it, sh) {
        return [fmBtn('ritualcaster', 'qr', '📜 快速仪式（' + cxLeft(it, FM_QR, '快速仪式', 1) + '）', '快速仪式：以通常施法时间施放一道仪式法术，不耗法术位；每长休一次')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'qr') return;
        if (!cxSpend(it, FM_QR, '快速仪式', 1)) return;
        op({ op: 'chat', text: '🔹 ' + (it.label || sh.name) + ' 使用「快速仪式」：以通常施法时间施放一道仪式法术，不消耗法术位（每长休一次）' });
        notice('快速仪式：请手动处理那道仪式法术，不扣法术位', false, 5000);
    }
});

// ===== 警戒（起源）：先攻互换 =====
var FM_INCAP = ['incapacitated', 'unconscious', 'paralyzed', 'stunned', 'petrified', 'dead'];
function fmIncap(t) { return FM_INCAP.some(function(id) { return hasStatus(t, id); }); }
registerFeat({
    key: 'alert', name: '警戒', en: 'Alert', cat: '起源',
    summary: '掷先攻时可加熟练加值；掷完先攻后可与同场战斗中自愿的盟友交换先攻（任一方失能则不可）',
    auto: '战斗中属性面板「先攻互换」按钮：选一名盟友棋子交换先攻值（能同时编辑两个棋子或 GM 才直接换，否则在聊天里请 GM 处理）',
    manual: '先攻加熟练加值已在人物卡的先攻上，不重复加；互换只能在刚掷完先攻时用；盟友是否自愿请自己确认',
    panel: function(it, sh) {
        if (!combatState() || it.init == null || it.init === '') return [];
        return [fmBtn('alert', 'swap', '🔄 先攻互换', '警戒：掷完先攻后，与一名自愿的盟友交换先攻（任一方失能则不能）')];
    },
    act: function(sub, it, sh) {
        if (sub !== 'swap') return;
        if (!combatState()) { notice('只有战斗中才能互换先攻', true); return; }
        if (fmIncap(it)) { notice('你处于失能状态，不能交换先攻', true); return; }
        var side = tokenSide(it), cand = initOrder().filter(function(t) { return t.id !== it.id && tokenSide(t) === side && !fmIncap(t) && !isDeadToken(t); });
        if (!cand.length) { notice('先攻里没有可以交换的盟友', true); return; }
        ttAsk({
            title: '警戒：先攻互换', text: '选一名自愿的盟友交换先攻（你现在是 ' + it.init + '）',
            choices: cand.map(function(t) { return { label: (t.label || '棋子') + '（先攻 ' + t.init + '）', value: t.id }; }), cancel: '取消'
        }).then(function(id) {
            var o = id && scene.items[id];
            if (!o) return;
            var myInit = it.init, myTie = it.initTie != null ? it.initTie : null, oTie = o.initTie != null ? o.initTie : null;
            if (me.gm || (canEdit(it) && canEdit(o))) {
                patchItems([{ id: it.id, init: o.init, initTie: oTie }, { id: o.id, init: myInit, initTie: myTie }]);
                op({ op: 'chat', text: '🔄 警戒：' + (it.label || sh.name) + ' 与 ' + (o.label || '盟友') + ' 交换先攻（' + myInit + ' 与 ' + o.init + '）' });
            } else {
                op({ op: 'chat', text: '🔄 警戒：' + (it.label || sh.name) + '（先攻 ' + myInit + '）想与 ' + (o.label || '盟友') + '（先攻 ' + o.init + '）交换先攻，请 GM 帮忙调整' });
                notice('你不能编辑对方棋子，已在聊天里请 GM 处理', false, 5000);
            }
        });
    }
});

// ===== 其余：被动 / 手动，只登记 =====
// [key, 中文名, 英文名, 分类, 摘要, auto, manual, passive]
[
    ['keenmind', '敏锐心灵', 'Keen Mind', '通用', '智力 +1；奥秘 / 历史 / 调查 / 自然 / 宗教选一项获得熟练（已有则专精）；附赠动作进行研究动作', '', '技能熟练 / 专精和属性已在人物卡上；附赠动作研究自己掌握', true],
    ['observant', '观察力', 'Observant', '通用', '智力或感知 +1；洞悉 / 调查 / 察觉选一项获得熟练（已有则专精）；附赠动作进行搜索动作', '', '技能熟练 / 专精已在人物卡上；附赠动作搜索自己掌握', true],
    ['skulker', '隐伏者', 'Skulker', '通用', '敏捷 +1；10 尺盲视；战斗中躲藏的敏捷（隐匿）检定优势；躲藏中攻击未命中不暴露位置', '', '盲视 10 尺、隐匿优势（战斗中躲藏）和未命中不暴露请手动处理，隐匿检定时自己勾优势', false],
    ['speedy', '飙速跑者', 'Speedy', '通用', '敏捷或体质 +1；速度 +10 尺；疾走回合困难地形不额外耗移动力；对你的借机攻击具有劣势', '', '速度 +10 一般已在人物卡的速度里（请核对卡上速度是否包含）；疾走无视困难地形、借机劣势请手动处理', false],
    ['athlete', '运动精英', 'Athlete', '通用', '力量或敏捷 +1；攀爬速度等于速度；倒地起身只花 5 尺；助跑跳只需移动 5 尺', '', '攀爬速度、起身、跳跃距离请手动处理', false],
    ['actor', '演员', 'Actor', '通用', '魅力 +1；伪装成某人时魅力（欺瞒 / 表演）检定优势；可拟声，听者感知（洞悉）DC 8 + 魅力调整值 + 熟练加值', '', '伪装检定优势、拟声 DC 请手动处理', false],
    ['crafter', '巧匠', 'Crafter', '起源', '三项工匠工具熟练；购买非魔法物品 20% 折扣；每次长休可快速制作一件物品（到下次长休解体）', '', '工具熟练在卡上；折扣和快速制作为叙事内容，手动处理', false],
    ['skilled', '熟习', 'Skilled', '起源', '共计三项自选的技能或工具熟练；可重复选取', '', '', true],
    ['skillexpert', '技艺专家', 'Skill Expert', '通用', '一项属性 +1；一个技能获得熟练；一个已熟练的技能获得专精', '', '', true],
    ['mediumarmormaster', '中甲大师', 'Medium Armor Master', '通用', '力量或敏捷 +1；穿中甲且敏捷 16+ 时 AC 加敏捷调整值上限由 +2 变 +3', '', 'AC 已在人物卡上', true],
    ['moderatelyarmored', '中甲运用', 'Moderately Armored', '通用', '力量或敏捷 +1；获得中甲受训', '', '', true],
    ['lightlyarmored', '轻甲运用', 'Lightly Armored', '通用', '力量或敏捷 +1；获得轻甲和盾牌受训', '', '', true],
    ['heavilyarmored', '重甲运用', 'Heavily Armored', '通用', '体质或力量 +1；获得重甲受训', '', '', true],
    ['martialtraining', '军用武器训练', 'Martial Weapon Training', '通用', '力量或敏捷 +1；获得军用武器熟练', '', '', true],
    ['asi', '属性值提升', 'Ability Score Improvement', '通用', '一项属性 +2 或两项属性各 +1，不超过 20；可重复选取', '', '', true]
].forEach(function(x) {
    registerFeat({ key: x[0], name: x[1], en: x[2], cat: x[3], summary: x[4], auto: x[5] || (x[7] ? '数值已在人物卡上' : ''), manual: x[6] || undefined, passive: !!x[7] });
});

// 别的译名 / 旧代码里认的写法：集中登记到模块的名字表里（专长栏能识别、能停用）。放在最后加载的专长文件末尾
[['telepathic', ['心电感应']], ['xbow', ['弩炮专家']], ['grappler', ['擒抱手']], ['warcaster', ['战争施法者']], ['defduelist', ['防御决斗']],
    ['brawler', ['酒馆斗士']], ['mageslayer', ['法师杀手']], ['gwm', ['巨型武器大师']], ['pam', ['长柄大师']]].forEach(function(x) {
    var f = FEAT_BY_KEY[x[0]];
    if (f) x[1].forEach(function(n) { var k = featNameKey(n); if (k && f.names.indexOf(k) < 0) f.names.push(k); });
});
