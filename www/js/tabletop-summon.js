// 跑团桌面：随从 / 召唤物（角色卡 kind = "summon"）
// - 卡上的 master = 主控角色卡 id。没有自己施法数据的随从，法术攻击 / 法术 DC / 施法属性 / 熟练加值都跟随主控
//   （finishAction → sheetCasting / castingMod / sheetProf 会取主控的）
// - 卡上文字可以写【…】占位，按主控实时换算：
//   【法术攻击】【法术DC】【熟练】【等级】【施法属性】【力量】…【魅力】【奇械师等级】
//   【奇械师等级×5】（乘）、【智力≥1】（至少）、【奇械师9级：3d8｜2d8】（职业等级达到时取前者）
// - 只掷骰的条目（noCast）不显示 ⚡，不会自动结算（例如临时生命按房规自己调）
// - 随从倒下就是摧毁 / 消失，没有死亡豁免；在先攻外行动时，消耗记在主控身上
// 依赖 tabletop.js / tabletop-sheets.js / tabletop-action.js / tabletop-fight.js 的全局状态与函数

function isSummonSheet(sh) { return !!sh && sh.kind === 'summon'; }
// 属性检定 / 豁免跟随主控的随从（魔能炮台：卡上 cannon / abilFollow，或名字含「魔能炮台」的旧卡）
function abilFollows(sh) { return isSummonSheet(sh) && !!(sh.abilFollow || sh.cannon || /魔能炮台|eldritch\s*cannon/i.test(sh.name || '')) && !!masterSheet(sh); }
function abilSheet(sh) { return sh && abilFollows(sh) ? masterSheet(sh) : sh; }
function masterSheet(sh) { return sh && sh.master && sh.master !== sh.id && sheets[sh.master] || null; }

// 主控的某个数值：{ v, s }（s = 写成带正负号的加值）
function summonVal(m, key) {
    var c = sheetCasting(m);
    if (key === '法术攻击') return c ? { v: num(String(c.atk || '0').replace('+', ''), 0), s: true } : null;
    if (key === '法术DC' || key === '法术豁免DC' || key === 'DC') return c ? { v: parseInt(c.dc, 10) || 0, s: false } : null;
    if (key === '熟练' || key === '熟练加值') return { v: sheetProf(m), s: true };
    if (key === '等级') return { v: parseInt(m.level, 10) || 1, s: false };
    if (key === '施法属性') return { v: castingMod(m), s: true };
    if (ABIL_KEY[key]) return { v: sheetAbilityMod(m, ABIL_KEY[key]), s: true };
    var cm = key.match(/^(.+?)等级$/);
    if (cm) return { v: classLevel(m, cm[1]), s: false };
    return null;
}

function summonToken(m, body) {
    body = body.replace(/\s/g, '');
    var c = body.match(/^(.*?)(\d+)级[：:](.*?)[｜|](.*)$/);
    if (c) return (c[1] ? classLevel(m, c[1]) : parseInt(m.level, 10) || 1) >= +c[2] ? c[3] : c[4];
    var mm = body.match(/^(.+?)(?:[×xX*](\d+))?(?:≥(-?\d+))?$/);
    var r = mm && summonVal(m, mm[1]);
    if (!r) return null;
    var v = r.v * (mm[2] ? +mm[2] : 1);
    if (mm[3] != null) v = Math.max(v, +mm[3]);
    return { v: v, s: r.s && !mm[2] };
}

function summonText(sh, text) {
    var m = masterSheet(sh);
    if (!m || text == null || String(text).indexOf('【') < 0) return text;
    return String(text).replace(/([+＋]\s*)?【([^】]{1,40})】/g, function(all, plus, body) {
        var r = summonToken(m, body);
        if (r == null) return all;
        if (typeof r === 'string') return (plus || '') + r;
        return plus || r.s ? (r.v >= 0 ? '+' : '') + r.v : String(r.v);
    });
}

// 显示 / 结算用的随从卡：占位都换成主控的数值（原卡不动）
function viewSheet(sh) {
    if (isSummonSheet(sh) && !masterSheet(sh) && gearHas(sh)) return gearApply(sh, JSON.parse(JSON.stringify(sh))); // 没有主控也要算装备
    if (!isSummonSheet(sh) || !masterSheet(sh)) return sh;
    var c = JSON.parse(JSON.stringify(sh)), f = function(s) { return summonText(sh, s); };
    (c.sections || []).forEach(function(sec) { (sec.entries || []).forEach(function(en) { en.text = f(en.text); }); });
    (c.features || []).forEach(function(x) { x.text = f(x.text); });
    (c.props || []).forEach(function(p) { p.value = f(p.value); });
    (c.attacks || []).forEach(function(a) { a.atk = f(a.atk); a.damage = f(a.damage); a.props = f(a.props); });
    c.ac = f(c.ac);
    if (abilFollows(sh)) c.abilities = JSON.parse(JSON.stringify(masterSheet(sh).abilities || [])); // 魔能炮台：属性跟随主控
    var hm = summonHpMax(sh);
    if (hm > 0) { c.hp = c.hp || {}; c.hp.max = hm; if (c.hp.cur == null || num(c.hp.cur, hm) > hm) c.hp.cur = hm; }
    return gearApply(sh, c); // 装备槽：武器 / AC / 法术（tabletop-gear.js）
}

// 生命上限：hpRule（数字或【奇械师等级×5】）按主控换算
function summonHpMax(sh) {
    if (!sh || !sh.hpRule) return 0;
    return parseInt(summonText(sh, sh.hpRule), 10) || 0;
}

// 主控的棋子（当前场景，优先自己能控制的）
function masterToken(sh) {
    var m = masterSheet(sh);
    if (!m) return null;
    var list = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === m.id; });
    return list.filter(function(t) { return canEdit(t); })[0] || list[0] || null;
}

// 可以选作主控的角色卡：GM = 所有角色卡；玩家 = 自己的
function masterChoices() {
    return Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(s) {
        return s.kind === 'pc' && (me.gm || canEditSheet(s));
    }).sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });
}

function masterOptions(sel) {
    return '<option value="">（未设置）</option>' + masterChoices().map(function(s) {
        return '<option value="' + escapeHtml(s.id) + '"' + (s.id === sel ? ' selected' : '') + '>' + escapeHtml(s.name) + '</option>';
    }).join('');
}

// 随从卡顶部：主控选择 + 跟随主控的数值
function summonHeadHtml(sh, edit) {
    var raw = sheets[sh.id] || sh, m = masterSheet(raw), h = '';
    if (isSummonSheet(raw)) {
        h += '<div class="lobby-row" style="gap:6px;flex-wrap:wrap;"><span class="tt-hint">主控</span>' +
            (edit ? '<select class="tt-select" data-summonmaster="' + escapeHtml(sh.id) + '">' + masterOptions(raw.master) + '</select>'
                : '<b>' + escapeHtml(m ? m.name : '（未设置）') + '</b>') +
            (edit ? '<button class="tt-btn small" data-act="smedit" data-id="' + escapeHtml(sh.id) + '">' + (sheetView.edit ? '完成编辑' : '✏ 编辑') + '</button>' : '') + '</div>';
        if (m) {
            var c = sheetCasting(m);
            h += '<div class="tt-hint">跟随主控：' + [c ? '法术攻击 ' + (normBonus(c.atk) || '+0') : '', c ? '法术 DC ' + escapeHtml(c.dc) : '', '熟练 +' + sheetProf(m),
                c ? '施法属性 ' + (castingMod(m) >= 0 ? '+' : '') + castingMod(m) : ''].filter(Boolean).join(' · ') + (c ? '' : '（主控卡上没有施法数据）') + '</div>';
        } else h += '<div class="tt-hint">还没有设置主控：卡上的【…】数值和法术攻击 / DC 无法换算。</div>';
        h += '<div class="lobby-row" style="gap:6px;flex-wrap:wrap;"><span class="tt-hint">行动方式</span>' +
            (edit ? '<select class="tt-select" data-summoninit="' + escapeHtml(sh.id) + '">' +
                '<option value=""' + (raw.initMode !== 'own' ? ' selected' : '') + '>跟随主控（在主控回合行动）</option>' +
                '<option value="own"' + (raw.initMode === 'own' ? ' selected' : '') + '>独立先攻（自己的回合）</option></select>'
                : '<b>' + (raw.initMode === 'own' ? '独立先攻' : '跟随主控') + '</b>') + '</div>';
        h += summonIconHtml(raw, edit);
    } else if (me.gm && (raw.kind === 'monster' || (raw.kind === 'pc' && !String(raw.class || '').trim()))) { // 怪物卡；没有职业的玩家卡（伙伴、人工生命体）
        h += '<div class="lobby-row" style="gap:6px;"><span class="tt-hint">设为随从，主控</span><select class="tt-select" data-summonmaster="' + escapeHtml(sh.id) + '">' +
            masterOptions('') + '</select></div>';
    }
    return h;
}

// 设置 / 更换主控。怪物卡被设为随从时改成 summon，归主控的玩家
function setSummonMaster(id, mid) {
    var sh = sheets[id];
    if (!sh) return;
    var m = mid && sheets[mid];
    var patch = { id: id, master: mid || null };
    if (me.gm && m && sh.kind !== 'summon') { patch.kind = 'summon'; patch.owner = m.owner || null; }
    else if (me.gm && m && m.owner && !sh.owner) patch.owner = m.owner;
    op({ op: 'sheet', sheet: patch });
    if (patch.owner) {
        var toks = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === id && t.owner !== patch.owner; });
        if (toks.length) patchItems(toks.map(function(t) { return { id: t.id, owner: patch.owner }; }));
    }
    notice(m ? '「' + sh.name + '」的主控设为「' + m.name + '」' : '已清除主控');
}

// ===== 模板 =====
var CANNON_COMMON = {
    meta: '小型或微型 魔法物品 · 奇械师（魔炮师）', ac: '18', hpRule: '【奇械师等级×5】', speed: '15 尺（有腿时，可攀爬）',
    props: [{ label: '伤害免疫', value: '毒素、心灵' }, { label: '状态免疫', value: '所有状态' },
        { label: '说明', value: '属性检定和豁免用主控的属性和豁免加值。被修复术修理时恢复 2d6 生命值。生命值降到 0 或 1 小时后消失；主控可以用魔法动作提前解散。15 级起可以同时有两门。' }]
};
var CANNON_DMG = '【奇械师9级：3d8｜2d8】';
var CANNON_KINDS = {
    flame: { name: '喷火器', icon: '🔥', brief: function(lv) { return '15 尺锥形，敏捷豁免，' + (lv >= 9 ? '3d8' : '2d8') + ' 火焰'; },
        entry: { name: '火焰喷射', text: '主控的附赠动作。炮台向相邻的 15 尺锥形区域喷火，区域内每个生物进行一次敏捷豁免，DC【法术DC】，失败受到 ' + CANNON_DMG + ' 点火焰伤害，成功减半。区域内未被穿戴或携带的易燃物被点燃。' } },
    ballista: { name: '力场弩炮', icon: '🎯', brief: function(lv) { return '120 尺法术攻击，' + (lv >= 9 ? '3d8' : '2d8') + ' 力场，推离 5 尺'; },
        entry: { name: '力场弩炮', text: '主控的附赠动作。从炮台对 120 尺内一个生物或物体进行一次远程法术攻击，射程 120 尺，命中【法术攻击】，命中后目标受到 ' + CANNON_DMG + ' 点力场伤害；目标是生物时被推离炮台至多 5 尺。' } },
    protector: { name: '护卫', icon: '🛡', brief: function(lv) { return '10 尺内选定生物 ' + (lv >= 9 ? '2d8' : '1d8') + '+智力 临时生命'; },
        entry: { name: '护卫', text: '主控的附赠动作。炮台和它周围 10 尺内任意数量主控选择的生物获得 【奇械师9级：2d8｜1d8】+【智力≥1】 点临时生命值（已有临时生命值时取较高者，不叠加）。' } }
};
// 一门炮台、三种模式：每次激活（主控的附赠动作）选喷火器 / 力场弩炮 / 护卫之一
function cannonMake() {
    return Object.assign(JSON.parse(JSON.stringify(CANNON_COMMON)), { name: '魔能炮台', cannon: true, abilities: tplAbilities(),
        sections: [{ title: '激活（主控在 60 尺内用附赠动作，三种模式选一种；可顺带让炮台移动 15 尺）', entries: [CANNON_KINDS.flame.entry, CANNON_KINDS.ballista.entry, CANNON_KINDS.protector.entry,
            { name: '引爆（奇械师 9 级起）', text: '炮台受到伤害时，主控（60 尺内）可以用反应让它引爆：炮台摧毁，20 尺半径内每个生物进行一次敏捷豁免，DC【法术DC】，失败受到 3d10 点力场伤害，成功减半。' }] }] });
}

// 人工生命仆从（艾伯伦：奇械锻炉，二环法术）：数据按施放的法术环阶 L；豁免已加上主人的熟练加值（魔法连结）
function homunculusMake(m, L) {
    L = Math.max(2, Math.min(9, parseInt(L, 10) || 2));
    var pb = m ? sheetProf(m) : 2, sc = { str: 4, dex: 15, con: 12, int: 10, wis: 10, cha: 7 };
    var sg = function(n) { return (n >= 0 ? '+' : '') + n; };
    return { name: '人工生命仆从', meta: '微型构装 · 奇械师（' + L + ' 环施放）', ac: '13', hpRule: String(5 + 5 * L), speed: '20 尺，飞行 30 尺', size: '微型', slotLv: L,
        abilities: ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(function(k) {
            var mod = Math.floor((sc[k] - 10) / 2);
            return { key: k, name: ABILITY_NAMES[k], score: String(sc[k]), mod: sg(mod), save: sg(mod + pb), saveProf: true };
        }),
        props: [{ label: '免疫', value: '毒素；力竭、中毒' }, { label: '感官', value: '黑暗视觉 60 尺，被动察觉 10' }, { label: '语言', value: '心灵感应 1 里（只与主人）' },
            { label: '说明', value: '战斗中用主人的先攻，在主人回合结束后立即行动；服从主人的命令（不用主人的动作），没有命令时采取回避动作并避开危险。豁免已加上主人的熟练加值 +' + pb + '（魔法连结），属性检定请自己加上；主人熟练加值变了请重新「套用模板」。' }],
        features: [
            { name: '反射闪避', text: '当人工生命体受到一个允许其进行敏捷豁免来只承受一半伤害的效应影响时，其豁免成功时不受伤害，豁免失败时只承受一半伤害。其无法在失能期间使用此特性。' },
            { name: '魔法连结', text: '将主人的熟练加值（【熟练】）加入人工生命体进行的任何属性检定与豁免检定。' }],
        sections: [{ title: '动作', entries: [
            { name: '力场打击', text: '近战或远程法术攻击，触及 5 尺或射程 30 尺，命中【法术攻击】，命中后目标受到 1d6+' + L + ' 点力场伤害。' }] },
        { title: '反应', entries: [
            { name: '传递法术', noCast: true, text: '触发：人工生命体位于你 120 尺内期间，你施展了一道施法距离为触碰的法术。响应：人工生命体通过其触碰传递法术。' }] }] };
}

// make(m, L)：m = 主控角色卡，L = 法术环阶（askLevel 的模板）
var SUMMON_TEMPLATES = {
    cannon: { label: '魔能炮台（奇械师·魔炮师：喷火器 / 力场弩炮 / 护卫）', make: function() { return cannonMake(); } },
    homunculus: { label: '人工生命仆从（奇械师，按法术环阶）', askLevel: true, make: function(m, L) { return homunculusMake(m, L); } },
    blank: { label: '空白随从（自己填）', make: function() {
        return { name: '随从', meta: '召唤物', ac: '10', hpRule: '10', speed: '30 尺', abilities: tplAbilities(),
            sections: [{ title: '动作', entries: [
                { name: '攻击', text: '近战法术攻击，触及 5 尺，命中【法术攻击】，命中后造成 1d8+【施法属性】 点力场伤害。（按需要改写；【…】会按主控换算）' }
            ] }] };
    } }
};

// 这张角色卡的魔能炮台（随从卡），当前场景里有棋子的优先
function cannonsOf(m) {
    var list = Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(x) { return x.kind === 'summon' && x.master === m.id && (x.cannon || /魔能炮台|eldritch\s*cannon/i.test(x.name || '')); });
    var onMap = function(x) { return sortedItems().some(function(t) { return t.kind === 'token' && t.sheet === x.id; }); };
    return list.sort(function(a, b) { return onMap(b) - onMap(a); });
}

// 选法术环阶（人工生命仆从）：仪式（2 环，不扣法术位）或用某一环的法术位；返回 Promise<{ L, slot }>
function askSummonLevel(m, title) {
    var choices = [{ label: '仪式施放（2 环，不扣法术位）', value: 'r' }];
    for (var lv = 2; lv <= 5; lv++) {
        var s = m && typeof slotOf === 'function' ? slotOf(m, lv) : null;
        if (!m || !(m.slots || []).length || s) choices.push({ label: lv + ' 环法术位' + (s ? '（剩 ' + s.cur + '/' + s.max + '）' : ''), value: String(lv) });
    }
    return ttAsk({ title: title || '人工生命仆从', text: '用几环施放？数据按环阶算：生命值 5 + 5×环阶，力场打击 1d6 + 环阶', choices: choices, cancel: '取消' }).then(function(v) {
        if (!v) return null;
        return v === 'r' ? { L: 2, slot: 0 } : { L: +v, slot: +v };
    });
}

// 直接给某张角色卡建随从（炮台按钮、施放人工生命仆从）
function createSummonFor(m, key, L) {
    var tpl = SUMMON_TEMPLATES[key];
    if (!tpl || !m) return;
    var sh = tpl.make(m, L);
    sh.id = genId();
    sh.kind = 'summon';
    sh.master = m.id;
    if (m.owner) sh.owner = m.owner;
    var hm = summonHpMax(Object.assign({}, sh));
    sh.hp = { max: hm > 0 ? hm : 10, cur: hm > 0 ? hm : 10 };
    sheetView = { mode: 'list' };
    switchPane('sheets');
    importSheet(sh);
    notice('已建好「' + sh.name + '」（主控：' + m.name + '）：在角色卡上点「放置棋子」放到地图上，会放在主控旁边', false, 7000);
}

// 已有的随从卡套用模板：换掉 AC、生命值、属性、动作，保留名字、头像、体型和模板里没有的特性（如背景描述）
function applySummonTemplate(raw, key, L) {
    var tpl = SUMMON_TEMPLATES[key], m = masterSheet(raw);
    if (!tpl) return;
    var t = tpl.make(m, L), names = {};
    (t.features || []).forEach(function(f) { names[f.name] = 1; });
    var keep = (raw.features || []).filter(function(f) { return f && f.name && !names[f.name]; });
    var hm = summonHpMax(Object.assign({}, raw, { hpRule: t.hpRule })) || parseInt(t.hpRule, 10) || 10;
    var patch = { id: raw.id, meta: t.meta, ac: t.ac, hpRule: t.hpRule, speed: t.speed, abilities: t.abilities, props: t.props || null,
        sections: t.sections, features: (t.features || []).concat(keep), attacks: null, casting: null, skills: raw.skills || null,
        slotLv: t.slotLv || null, cannon: t.cannon || null, hp: { max: hm, cur: Math.min(hm, num(raw.hp && raw.hp.cur, hm)), temp: raw.hp && raw.hp.temp || 0 } };
    if (!raw.size && t.size) patch.size = t.size;
    op({ op: 'sheet', sheet: patch }).then(function(ok) {
        if (!ok) return;
        Object.assign(sheets[raw.id], patch);
        var toks = sortedItems().filter(function(x) { return x.kind === 'token' && x.sheet === raw.id && canEdit(x); });
        if (toks.length) patchItems(toks.map(function(x) { return { id: x.id, ac: parseFloat(viewSheet(sheets[raw.id]).ac) || num(x.ac, 0), hpMax: hm, hp: Math.min(hm, num(x.hp, hm)) }; }));
        sheetView.edit = false;
        notice('「' + raw.name + '」已套用「' + tpl.label + '」' + (L ? '（' + L + ' 环）' : '') + '：名字、头像和其他特性保留', false, 6000);
        renderSheets();
    });
}

function tplAbilities() {
    return ['str', 'dex', 'con', 'int', 'wis', 'cha'].map(function(k) { return { key: k, name: ABILITY_NAMES[k], score: '10', mod: '+0', save: '+0' }; });
}

function newSummonHtml() {
    var ms = masterChoices();
    return '<div class="sheet-head"><button class="tt-btn small" data-act="back">←</button><div class="title"><div class="name">新建随从 / 召唤物</div>' +
        '<div class="sub">没有独立怪物卡的召唤物：攻击和 DC 跟随主控</div></div></div>' +
        '<div class="side-section"><div class="rd-row"><span class="rd-key">模板</span><select class="tt-select" id="smTpl">' +
        Object.keys(SUMMON_TEMPLATES).map(function(k) { return '<option value="' + k + '">' + escapeHtml(SUMMON_TEMPLATES[k].label) + '</option>'; }).join('') + '</select></div>' +
        '<div class="rd-row"><span class="rd-key">主控</span><select class="tt-select" id="smMaster">' + masterOptions(ms.length === 1 ? ms[0].id : '') + '</select></div>' +
        '<div class="lobby-row" style="gap:6px;margin-top:8px;"><button class="tt-btn primary" data-act="mksummon">创建</button></div>' +
        '<div class="tt-hint" style="margin-top:8px;">有怪物卡的召唤物（魔宠、钢铁卫士等）：从图鉴导入后在卡上「设为随从」选主控即可。' +
        '随从卡可以自己编辑，文字里的【法术攻击】【法术DC】【智力】【奇械师等级×5】之类会按主控实时换算。</div></div>';
}

function createSummon(L) {
    var key = $('smTpl').value, tpl = SUMMON_TEMPLATES[key] || SUMMON_TEMPLATES.blank, mid = $('smMaster').value;
    if (tpl.askLevel && L == null) { askSummonLevel(mid && sheets[mid]).then(function(r) { if (r) createSummon(r.L); }); return; }
    var sh = tpl.make(mid && sheets[mid], L);
    sh.id = genId();
    sh.kind = 'summon';
    if (mid) sh.master = mid;
    var m = mid && sheets[mid];
    if (me.gm && m && m.owner) sh.owner = m.owner;
    var hm = summonHpMax(Object.assign({}, sh, { id: sh.id }));
    sh.hp = { max: hm > 0 ? hm : 10 };
    sheetView = { mode: 'list' };
    importSheet(sh);
}

// ===== 编辑随从卡 =====
function summonEditHtml(sh) {
    var raw = sheets[sh.id] || sh, h = '<div class="side-section sm-edit"><h5>编辑随从卡</h5>';
    var row = function(label, key, val, ph) {
        return '<div class="rd-row"><span class="rd-key">' + label + '</span><input class="tt-input" data-smf="' + key + '" value="' + escapeHtml(val == null ? '' : val) + '" placeholder="' + escapeHtml(ph || '') + '"></div>';
    };
    h += '<div class="rd-row"><span class="rd-key">套用模板</span><select class="tt-select" id="smApplyTpl" style="flex:1;min-width:0;"><option value="">（不套用）</option>' +
        Object.keys(SUMMON_TEMPLATES).filter(function(k) { return k !== 'blank'; }).map(function(k) { return '<option value="' + k + '">' + escapeHtml(SUMMON_TEMPLATES[k].label) + '</option>'; }).join('') +
        '</select><button class="tt-btn small" data-act="smapply" data-id="' + escapeHtml(raw.id) + '" title="换掉 AC、生命值、属性、动作，保留名字、头像和模板里没有的特性">套用</button></div>';
    h += row('名字', 'name', raw.name) + row('描述', 'meta', raw.meta) + row('AC', 'ac', raw.ac, '18 或【…】') +
        row('生命上限', 'hpRule', raw.hpRule || (raw.hp && raw.hp.max), '数字或【奇械师等级×5】') + row('速度', 'speed', raw.speed);
    (raw.sections || []).forEach(function(sec, si) {
        h += '<div class="rd-row"><span class="rd-key">分组</span><input class="tt-input" data-smsec="' + si + '" value="' + escapeHtml(sec.title || '') + '"></div>';
        (sec.entries || []).forEach(function(en, ei) {
            h += '<div class="sm-entry" data-sec="' + si + '" data-idx="' + ei + '" style="margin:6px 0;padding:6px;border:1px solid rgba(255,255,255,.12);border-radius:6px;">' +
                '<div class="rd-row"><input class="tt-input" data-sme="name" value="' + escapeHtml(en.name || '') + '" placeholder="名字">' +
                '<label class="tt-hint" title="只显示掷骰按钮，不出现 ⚡ 自动结算"><input type="checkbox" data-sme="noCast"' + (en.noCast ? ' checked' : '') + '> 只掷骰</label>' +
                '<button class="tt-btn small danger" data-act="smdel" data-sec="' + si + '" data-idx="' + ei + '">✕</button></div>' +
                '<textarea class="tt-input" data-sme="text" rows="3" style="width:100%;">' + escapeHtml(en.text || '') + '</textarea></div>';
        });
        h += '<button class="tt-btn small" data-act="smadd" data-sec="' + si + '">＋ 条目</button>';
    });
    if (!(raw.sections || []).length) h += '<button class="tt-btn small" data-act="smadd" data-sec="0">＋ 条目</button>';
    return h + '<div class="lobby-row" style="gap:6px;margin-top:8px;"><button class="tt-btn primary" data-act="smsave" data-id="' + escapeHtml(raw.id) + '">保存</button></div></div>';
}

// 从编辑框读出来（addSec / delEntry：增删条目时先保留已经填的内容）
function readSummonEdit(raw, addSec, del) {
    var pane = $('sheetPane'), out = { id: raw.id };
    pane.querySelectorAll('[data-smf]').forEach(function(el) { out[el.dataset.smf] = el.value.trim(); });
    var secs = JSON.parse(JSON.stringify(raw.sections || []));
    if (!secs.length) secs = [{ title: '动作', entries: [] }];
    pane.querySelectorAll('[data-smsec]').forEach(function(el) { var s = secs[+el.dataset.smsec]; if (s) s.title = el.value.trim(); });
    pane.querySelectorAll('.sm-entry').forEach(function(box) {
        var s = secs[+box.dataset.sec], en = s && s.entries[+box.dataset.idx];
        if (!en) return;
        en.name = box.querySelector('[data-sme="name"]').value.trim();
        en.text = box.querySelector('[data-sme="text"]').value;
        if (box.querySelector('[data-sme="noCast"]').checked) en.noCast = true; else delete en.noCast;
    });
    if (del) secs[del.sec].entries.splice(del.idx, 1);
    if (addSec != null) (secs[addSec] || secs[0]).entries.push({ name: '新条目', text: '' });
    out.sections = secs;
    var hp = out.hpRule;
    delete out.hpRule;
    if (/^\d+$/.test(hp)) { out.hpRule = null; out.hp = { max: +hp }; }
    else if (hp) { out.hpRule = hp; var hm = summonHpMax(Object.assign({}, raw, { hpRule: hp })); if (hm > 0) out.hp = { max: hm }; }
    return out;
}

function saveSummonEdit(raw, addSec, del) {
    var patch = readSummonEdit(raw, addSec, del);
    if (!patch.name) { notice('名字不能为空', true); return; }
    op({ op: 'sheet', sheet: patch }).then(function(ok) {
        if (!ok) return;
        Object.assign(sheets[raw.id], patch);
        if (addSec == null && !del) { sheetView.edit = false; notice('已保存「' + patch.name + '」'); }
        renderSheets();
    });
}

function onSummonClick(b, sh) {
    if (gearClick(b, sh)) return true; // 装备槽（tabletop-gear.js）
    switch (b.dataset.act) {
    case 'newsummon': sheetView = { mode: 'newsummon', back: { mode: 'list' } }; renderSheets(); return true;
    case 'mksummon': createSummon(); return true;
    case 'smedit': sheetView.edit = !sheetView.edit; renderSheets(); return true;
    case 'smsave': saveSummonEdit(sheets[b.dataset.id]); return true;
    case 'smapply': {
        var raw = sheets[b.dataset.id], key = $('smApplyTpl') && $('smApplyTpl').value, tp = SUMMON_TEMPLATES[key];
        if (!raw || !tp) { notice('先选一个模板', true); return true; }
        var go = function(L) {
            ttAsk({ title: '套用模板', text: '「' + raw.name + '」会换成「' + tp.label + '」' + (L ? '（' + L + ' 环）' : '') + '的 AC、生命值、属性和动作；名字、头像、体型和其他特性描述保留。', ok: '套用' })
                .then(function(v) { if (v) applySummonTemplate(raw, key, L); });
        };
        if (tp.askLevel) askSummonLevel(masterSheet(raw), '套用：' + tp.label).then(function(r) { if (r) go(r.L); });
        else go(null);
        return true;
    }
    case 'smadd': if (sh && sheets[sh.id]) saveSummonEdit(sheets[sh.id], +b.dataset.sec); return true;
    case 'smdel': if (sh && sheets[sh.id]) saveSummonEdit(sheets[sh.id], null, { sec: +b.dataset.sec, idx: +b.dataset.idx }); return true;
    case 'smiconup': uploadSummonIcon(b.dataset.id); return true;
    case 'smiconclr': setSummonIcon(b.dataset.id, ''); return true;
    }
    return false;
}

// 放置随从棋子：放在主控旁边，归主控的玩家，生命上限按主控换算；跟随主控的战斗中不自动掷先攻（在主控回合行动）
function summonPlaceAdjust(sh, it) {
    if (!isSummonSheet(sh)) return;
    it.color = '#43a047';
    var hm = summonHpMax(sh);
    if (hm > 0) { it.hpMax = hm; it.hp = hm; }
    var gac = gearAc(sheets[sh.id] || sh); // 装备槽算出来的 AC（tabletop-gear.js）
    if (gac != null) it.ac = gac;
    if (me.gm && sh.owner) it.owner = sh.owner;
    var mt = masterToken(sh);
    if (mt) { it.x = r1((mt.x || 0) + (mt.w || gridSize())); it.y = r1(mt.y || 0); }
}

// 先攻外的随从：动作消耗记在主控棋子上
function econOwner(caster) {
    if (!followsMaster(caster)) return caster;
    var mt = masterToken(sheets[caster.sheet]);
    return mt && inInit(mt) ? mt : caster;
}

// ===== 棋子图标 =====
function summonIconHtml(raw, edit) {
    var img = raw.tokenImg ? '<img src="' + escapeHtml(assetURL(raw.tokenImg)) + '" alt="" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid #43a047;">'
        : '<span class="tt-hint">（默认圆点）</span>';
    if (!edit) return raw.tokenImg ? '<div class="lobby-row" style="gap:6px;"><span class="tt-hint">棋子图标</span>' + img + '</div>' : '';
    var assets = (room.assets || []).filter(function(a) { return a.kind === 'token'; });
    return '<div class="lobby-row" style="gap:6px;flex-wrap:wrap;align-items:center;"><span class="tt-hint">棋子图标</span>' + img +
        '<select class="tt-select" data-summonicon="' + escapeHtml(raw.id) + '" title="从资产库选一张图" style="max-width:150px;"><option value="">从资产库选…</option>' +
        assets.map(function(a) { return '<option value="' + escapeHtml(a.id) + '"' + (a.id === raw.tokenImg ? ' selected' : '') + '>' + escapeHtml(a.name || a.id) + '</option>'; }).join('') + '</select>' +
        '<button class="tt-btn small" data-act="smiconup" data-id="' + escapeHtml(raw.id) + '">上传图片</button>' +
        (raw.tokenImg ? '<button class="tt-btn small" data-act="smiconclr" data-id="' + escapeHtml(raw.id) + '">恢复默认</button>' : '') + '</div>';
}

// 换图标：卡上记 tokenImg + 圆形铺满的裁剪 tokenCrop（以后放置都用它），已放置的棋子一起换；放置过的话打开头像调整
function setSummonIcon(id, asset) {
    var sh = sheets[id];
    if (!sh) return;
    var crop = { circle: true, color: '#43a047', iz: 1, ix: 0, iy: 0 };
    op({ op: 'sheet', sheet: { id: id, tokenImg: asset || null, tokenCrop: asset ? crop : null } }).then(function(ok) {
        if (!ok) return;
        sh.tokenImg = asset || undefined;
        sh.tokenCrop = asset ? crop : undefined;
        var toks = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === id && canEdit(t); });
        if (toks.length) patchItems(toks.map(function(t) { return asset ? Object.assign({ id: t.id, asset: asset }, crop) : { id: t.id, asset: null, circle: true, iz: null, ix: null, iy: null }; }));
        renderSheets();
        if (!asset) { notice('已恢复默认图标'); return; }
        if (toks.length && typeof openAvatarEditor === 'function') { // 直接调整位置 / 缩放（编辑器里「同时设为角色卡头像」默认勾着，存回卡上）
            setTimeout(function() { if (scene.items[toks[0].id]) openAvatarEditor(scene.items[toks[0].id]); }, 50);
            notice('已换成圆形头像' + (toks.length > 1 ? '（已放置的 ' + toks.length + ' 个棋子一起换了）' : '') + '：拖动图片调整位置，滚轮缩放');
        } else notice('已换成圆形头像：放到地图上后，可以在棋子属性面板「🖼 换头像 / 调整」里调整位置和缩放', false, 6000);
    });
}

function uploadSummonIcon(id) {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.onchange = function() {
        var f = inp.files[0];
        if (!f) return;
        notice('正在上传图片…');
        uploadAsset(f, 'token').then(function(a) { if (a && a.id) setSummonIcon(id, a.id); }).catch(apiError);
    };
    inp.click();
}

// ===== 跟随主控：在主控的回合行动 =====
function followsMaster(t) {
    var sh = t && t.kind === 'token' && t.sheet && sheets[t.sheet];
    return isSummonSheet(sh) && !!sh.master && sh.initMode !== 'own' && !inInit(t);
}

// 这个棋子的随从（跟随主控、不在先攻里）
function companionsOf(tok) {
    if (!tok || !tok.sheet) return [];
    return sortedItems().filter(function(t) { return followsMaster(t) && sheets[t.sheet].master === tok.sheet && visibleToMe(t); });
}

// 现在是它主控的回合：移动计入本回合、可以自由行动
function summonActsNow(t) {
    var c = combatState(), cur = c && scene.items[c.turn];
    return !!cur && followsMaster(t) && sheets[t.sheet].master === cur.sheet;
}

// 先攻条：主控后面挂上随从的小头像
function companionChipsHtml(master, portrait, active) {
    return companionsOf(master).map(function(t) {
        var down = (t.hpMax > 0 && num(t.hp, t.hpMax) <= 0) || hasStatus(t, 'dead');
        var cls = 'init-chip comp' + (portrait ? ' pt' : '') + (active ? ' active' : '') + (down ? ' down' : '');
        var tip = escapeHtml((t.label || '随从') + ' · 跟随主控，在「' + (master.label || '主控') + '」的回合行动');
        var col = escapeHtml(t.color || '#43a047');
        var face = t.asset ? '<img src="' + escapeHtml(assetURL(t.asset)) + '" alt="" draggable="false">' : '<i style="background:' + col + '">' + escapeHtml((t.label || '?').slice(0, 1)) + '</i>';
        if (portrait) return '<span class="' + cls + '" data-focus="' + escapeHtml(t.id) + '" title="' + tip + '"><span class="pt-img" style="border-color:' + col + '">' + face + '</span><span class="nm">' + escapeHtml(chipName(t.label)) + '</span></span>';
        return '<span class="' + cls + '" data-focus="' + escapeHtml(t.id) + '" title="' + tip + '">' + (t.asset ? face.replace('<img ', '<img class="ci" ') : face) + '<span class="nm">' + escapeHtml(chipName(t.label)) + '</span></span>';
    }).join('');
}

function initSummon() {
    initGear(); // 装备槽表格（tabletop-gear.js）
    $('sheetPane').addEventListener('change', function(e) {
        var d = e.target.dataset || {};
        if (d.summonmaster) setSummonMaster(d.summonmaster, e.target.value);
        if (d.summoninit && sheets[d.summoninit]) {
            op({ op: 'sheet', sheet: { id: d.summoninit, initMode: e.target.value || null } });
            notice(e.target.value === 'own' ? '改为独立先攻：在先攻栏把它加进去、掷先攻' : '改为跟随主控：不进先攻条，在主控的回合行动');
        }
        if (d.summonicon && e.target.value) setSummonIcon(d.summonicon, e.target.value);
    });
}
