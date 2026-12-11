// 跑团桌面：专长模块框架（2024 玩家手册专长；房间设置 hintFeat 总开关）
// 每个专长是一个模块，用 registerFeat({...}) 注册（模块写在 www/js/feats/*.js）。角色卡上的特性 / 条目名字对上了就启用；
// 玩家也可以在角色卡「专长」里手动添加（sheet.featsAdd）或停用（sheet.featsOff）——停用的专长对旧的专长代码（sheetHasEntry）同样无效。
//
// 模块字段（除 key / name 外都可选）：
//   key      唯一英文 id（[a-z0-9]+）
//   name     中文名（和 2024 不全书一致），en 英文名，aliases 其他叫法；匹配时去掉空格、不分大小写
//   cat      起源 / 通用 / 战斗风格 / 传奇恩惠
//   summary  一句话规则摘要（角色卡专长列表里显示）
//   auto     自动化了什么（显示给玩家看）；manual 还需要手动处理什么（没有就省略）
//   passive  true = 纯被动、数值已经在人物卡上（比如护甲受训），只登记不做事
//   mods(sh) → [判定修正]：和角色卡「判定修正」同格式，交给服务器结算——
//              {t:'save', ab:'con'|'all', v:2, name} 豁免加值；{t:'saveAdv', ab:'wis'|'all', vs:''|'spell'|'magic'|状态id, name} 豁免优势；
//              {t:'resist'|'immune'|'vuln', dt:'寒冷'|'物理', name}；{t:'condImmune', id:'frightened', name}；{t:'ac', v:1, name}；
//              {t:'dr', dt:'物理'|'寒冷'|'全部', v:3, name} 受到这类伤害时每次减 v（重甲大师）
//   panel(it, sh) → [按钮 html]：棋子属性面板「专长」行，按钮用 fmBtn(key, sub, label, title)
//   act(sub, it, sh)：属性面板按钮被点
//   dialog(a, caster, sh) → [{id, label, title, checked}]：行动框「选项」行的勾选框
//   apply(a, on, caster, sh)：读行动框时（消耗已读完）；on(id) = 这个勾选框勾没勾；可改 a.damage / a.parts / a.cost / a.range …
//   target(a, caster, tgt, o, sh)：确认目标时逐个目标；可改 o.mode（'adv' / 'dis' / ''）、o.bonus（[{dice, type}] 命中加伤，重击翻倍）、
//              o.critOn、o.cover；写说明用 fmNote(o, '…')
//   logBtns(e, t, r, ctx) → html：行动记录每个目标后面的按钮；ctx = {c 出手棋子, csh, tok 目标棋子, tsh, hit, mine}；按钮用 fmLogBtn(key, sub, e, t, label, title)
//   click(sub, el, d, ent, ctx)：记录按钮被点（d = el.dataset，ent = 记录条目，ctx 同上）
//   after(a, caster, sh)：行动结算请求发出之后（扣资源）
//   onLog(entry)：任何记录到达时
// 常用的全局函数：featActive(sh, key)、cxRes / cxSpend / cxLeft / cxSpendN / cxGain（棋子资源）、openActionDialog(cxBase({...}), it, sh)、
// act.presetTargets、markOnce(tok, key) / onceBtnUsed(tok, key)（每回合一次）、sheetProf、abilMod、addStatusTo、hasStatus、statusList、
// econAfterAction、notice、ttAsk、op、creatureDist、hostileTo、tokenSide、mineTok、canReact、isDeadToken、sheetRoll。

var FEAT_MODS = [], FEAT_BY_KEY = {};

function featNameKey(s) { return String(s || '').replace(/[\s·・。]/g, '').toLowerCase(); }

function registerFeat(def) {
    if (!def || !/^[a-z0-9]+$/.test(def.key || '') || !def.name || FEAT_BY_KEY[def.key]) { console.warn('专长模块无效或重复', def && def.key); return; }
    def.names = [def.name].concat(def.en ? [def.en] : [], def.aliases || []).map(featNameKey).filter(Boolean);
    FEAT_MODS.push(def);
    FEAT_BY_KEY[def.key] = def;
}

// 这个名字对应哪个专长模块
function featByName(n) {
    var k = featNameKey(n);
    if (!k) return null;
    return FEAT_MODS.filter(function(f) { return f.names.some(function(x) { return k === x || k.replace(/[（(].*$/, '') === x; }); })[0] || null;
}

// 角色卡上停用 / 手动添加
function featOffList(sh) { return (sh && sh.featsOff || []).map(featNameKey); }
function featAddList(sh) { return (sh && sh.featsAdd || []).map(String); }
function featIsOff(sh, name) { return featOffList(sh).indexOf(featNameKey(name)) >= 0; }

// 角色有这个专长（卡上的名字或手动添加，且没停用）
function featHas(sh, key) {
    var f = FEAT_BY_KEY[key];
    if (!f || !sh) return false;
    if (featOffList(sh).some(function(o) { return f.names.indexOf(o) >= 0; })) return false;
    var names = [];
    (sh.features || []).forEach(function(x) { names.push(x.name); });
    (sh.sections || []).forEach(function(sec) { (sec.entries || []).forEach(function(x) { names.push(x.name); }); });
    names = names.concat(featAddList(sh));
    if (key === 'lucky' && typeof halflingLucky === 'function' && halflingLucky(sh)) return false; // 半身人的种族特性「幸运」
    return names.some(function(n) { var k = featNameKey(n); return f.names.indexOf(k) >= 0 || f.names.indexOf(k.replace(/[（(].*$/, '')) >= 0; });
}
// 生效：有这个专长，且房间的「专长」开关开着
function featActive(sh, key) { return hintOn('hintFeat') && featHas(sh, key); }
function featsOf(sh) { return FEAT_MODS.filter(function(f) { return featActive(sh, f.key); }); }

function fmBtn(key, sub, label, title) {
    return '<button class="tt-btn small" data-act="fm-' + key + '-' + sub + '" title="' + escapeHtml(title || '') + '">' + label + '</button>';
}
function fmLogBtn(key, sub, e, t, label, title, attrs) {
    return '<button class="tt-btn small react-btn" data-fm="' + key + ':' + sub + '" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '"' + (attrs || '') +
        ' title="' + escapeHtml(title || '') + '">' + label + '</button>';
}
function fmNote(o, s) { o.note = [o.note, s].filter(Boolean).join('；'); }
function fmTry(f, name, fn) { try { return fn(); } catch (err) { console.error('专长模块出错：' + f.key + '.' + name, err); return null; } }

// ===== 接到现有流程里的钩子 =====
function fmPanelBtns(it, sh) {
    var out = [];
    featsOf(sh).forEach(function(f) { if (f.panel) out = out.concat(fmTry(f, 'panel', function() { return f.panel(it, sh); }) || []); });
    return out.filter(Boolean);
}
function fmSelAct(act0, ids) {
    var m = /^fm-([a-z0-9]+)-(.+)$/.exec(act0 || '');
    if (!m) return false;
    var f = FEAT_BY_KEY[m[1]], it = scene.items[ids[0]], sh = it && it.sheet && sheets[it.sheet];
    if (f && f.act && it && sh) fmTry(f, 'act', function() { return f.act(m[2], it, sh); });
    $('selPanel').dataset.ids = '';
    renderSelPanel();
    renderCombatHud();
    return true;
}
function fmDialogOpts(a, caster, sh) {
    var out = [];
    if (!caster || !sh) return out;
    featsOf(sh).forEach(function(f) {
        if (!f.dialog) return;
        (fmTry(f, 'dialog', function() { return f.dialog(a, caster, sh); }) || []).forEach(function(o) {
            out.push({ key: 'fm-' + f.key + '-' + o.id, label: o.label, title: o.title || '', checked: !!o.checked });
        });
    });
    return out;
}
function fmDialogApply(a, row, caster, sh) {
    if (!caster || !sh) return;
    featsOf(sh).forEach(function(f) {
        if (!f.apply) return;
        var on = function(id) { var el = row && row.querySelector('[data-meta="fm-' + f.key + '-' + id + '"]'); return !!(el && el.checked); };
        fmTry(f, 'apply', function() { return f.apply(a, on, caster, sh); });
    });
}
function fmTargetMods(a, caster, tgt, o) {
    var sh = caster && caster.sheet && sheets[caster.sheet];
    if (!sh) return;
    featsOf(sh).forEach(function(f) { if (f.target) fmTry(f, 'target', function() { return f.target(a, caster, tgt, o, sh); }); });
}
function fmCtx(e, t, r) {
    var c = r.casterId && scene.items[r.casterId], tok = t && t.id && scene.items[t.id];
    return { c: c || null, csh: c && c.sheet && sheets[c.sheet] || null, tok: tok || null, tsh: tok && tok.sheet && sheets[tok.sheet] || null,
        hit: !!t && (t.hit === 'hit' || t.hit === 'crit'), mine: me.gm || e.who === me.name };
}
// 记录按钮：出手一方的专长，和其他在场棋子（被打的、旁边的）的专长都问一遍
function fmLogBtnsAll(e, t, r) {
    if (!e.id || !hintOn('hintFeat')) return '';
    var ctx = fmCtx(e, t, r), h = '', seen = {};
    sortedItems().forEach(function(o) {
        var osh = o.kind === 'token' && o.sheet && sheets[o.sheet];
        if (!osh || seen[osh.id] || isDeadToken(o)) return; // 死亡的角色：专长不再出按钮
        seen[osh.id] = true;
        featsOf(osh).forEach(function(f) { if (f.logBtns) h += fmTry(f, 'logBtns', function() { return f.logBtns(e, t, r, Object.assign({ owner: o, osh: osh }, ctx)); }) || ''; });
    });
    return h;
}
function fmLogClick(el) {
    var d = el.dataset, p = String(d.fm || '').split(':'), f = FEAT_BY_KEY[p[0]];
    var ent = logEntries.filter(function(x) { return x.id === d.log; })[0];
    if (!f || !f.click || !ent || !ent.act) return true;
    var t = (ent.act.targets || []).filter(function(x) { return x.id === d.tok; })[0] || {};
    fmTry(f, 'click', function() { return f.click(p.slice(1).join(':'), el, d, ent, fmCtx(ent, t, ent.act)); });
    return true;
}
function fmAfter(a, caster) {
    var sh = caster && caster.sheet && sheets[caster.sheet];
    if (sh) featsOf(sh).forEach(function(f) { if (f.after) fmTry(f, 'after', function() { return f.after(a, caster, sh); }); });
}
function fmOnLog(entry) {
    FEAT_MODS.forEach(function(f) { if (f.onLog) fmTry(f, 'onLog', function() { return f.onLog(entry); }); });
}

// ===== 被动判定修正：同步到角色卡 featMods，服务器和手动「判定修正」一起结算 =====
function fmModsFor(sh) {
    var out = [];
    featsOf(sh).forEach(function(f) {
        if (!f.mods) return;
        (fmTry(f, 'mods', function() { return f.mods(sh); }) || []).forEach(function(m) { if (m && m.t) out.push(Object.assign({ name: f.name }, m)); });
    });
    return out;
}
var fmSyncT = {};
// 按键名排序后再比：服务器（Go map）发回来的对象键是按字母排的，直接 JSON.stringify 比永远不相等，会无限重发
function fmCanon(v) {
    if (Array.isArray(v)) return '[' + v.map(fmCanon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function(k) { return JSON.stringify(k) + ':' + fmCanon(v[k]); }).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
}
function fmSyncMods(sh) {
    if (!sh || !canEditSheet(sh) || sh.kind === 'item') return;
    if (!hintOn('hintFeat')) return; // 专长开关关着：不要把 featMods 清空（服务器那边本来就不读）
    var want = fmModsFor(sh), have = sh.featMods || [];
    if (fmCanon(want) === fmCanon(have)) return;
    clearTimeout(fmSyncT[sh.id]);
    fmSyncT[sh.id] = setTimeout(function() {
        sh.featMods = want;
        op({ op: 'sheet', sheet: { id: sh.id, featMods: want.length ? want : null } });
    }, 400);
}

// ===== 角色卡「专长」：识别到的专长（可停用）、手动添加 =====
function featsBoxHtml(sh, edit) {
    if (!sh || sh.kind !== 'pc' || !FEAT_MODS.length) return '';
    if (edit) fmSyncMods(sh);
    var off = featOffList(sh), adds = featAddList(sh), found = [];
    FEAT_MODS.forEach(function(f) {
        var onCard = featHas(Object.assign({}, sh, { featsOff: [], featsAdd: [] }), f.key), added = adds.some(function(n) { return f.names.indexOf(featNameKey(n)) >= 0; });
        var isOff = off.some(function(o) { return f.names.indexOf(o) >= 0; });
        if (onCard || added || isOff) found.push({ f: f, onCard: onCard, added: added, off: isOff });
    });
    var h = '<details class="side-section feats-box"' + (found.length ? ' open' : '') + '><summary><b>🎖 专长</b> <span class="tt-hint">识别到 ' + found.length + ' 个' +
        (hintOn('hintFeat') ? '' : '（房间设置里「专长」自动化关着：在属性面板「其他特性」里手动使用）') + '</span></summary>';
    h += found.map(function(x) {
        var f = x.f, tip = [f.summary, f.auto ? '自动：' + f.auto : '', f.manual ? '手动：' + f.manual : ''].filter(Boolean).join('\n');
        return '<div class="feat-line' + (x.off ? ' off' : '') + '" title="' + escapeHtml(tip) + '"><b>' + escapeHtml(f.name) + '</b> <span class="tt-hint">' + escapeHtml(f.cat || '') +
            (x.added ? ' · 手动添加' : '') + (x.off ? ' · 已停用（在属性面板「其他特性」里手动使用）' : '') + (f.passive ? ' · 数值已在卡上' : '') + '</span>' +
            (edit ? (x.added && !x.onCard ? '<button class="tt-btn small" data-featdel="' + escapeHtml(f.name) + '">移除</button>' :
                '<button class="tt-btn small" data-feattoggle="' + escapeHtml(f.name) + '">' + (x.off ? '启用' : '停用') + '</button>') : '') +
            '<div class="tt-hint">' + escapeHtml(f.auto || f.summary || '') + (f.manual ? ' · 手动：' + escapeHtml(f.manual) : '') + '</div></div>';
    }).join('');
    if (edit) {
        var have = {};
        found.forEach(function(x) { have[x.f.key] = 1; });
        h += '<div class="lobby-row" style="gap:6px;margin-top:6px;"><select class="tt-select" data-featpick style="flex:1;min-width:0;"><option value="">＋ 添加专长…</option>' +
            ['起源', '通用', '战斗风格', '传奇恩惠'].map(function(c) {
                var fs = FEAT_MODS.filter(function(f) { return (f.cat || '通用') === c && !have[f.key]; });
                return fs.length ? '<optgroup label="' + c + '">' + fs.map(function(f) { return '<option value="' + escapeHtml(f.name) + '">' + escapeHtml(f.name) + '</option>'; }).join('') + '</optgroup>' : '';
            }).join('') + '</select></div><div class="tt-hint">卡上写了的专长自动识别；没写的可以在这里加，不想要自动处理的可以停用（只影响你这张卡，停用后在属性面板「其他特性」里手动使用）。</div>';
    }
    return h + '</details>';
}

function fmSheetChange(sh, mut) {
    var add = featAddList(sh).slice(), off = (sh.featsOff || []).slice();
    mut(add, off);
    sh.featsAdd = add; sh.featsOff = off;
    op({ op: 'sheet', sheet: { id: sh.id, featsAdd: add.length ? add : null, featsOff: off.length ? off : null } });
    renderSheets();
    $('selPanel').dataset.ids = '';
    renderSelPanel();
}

function initFeats() {
    var pane = $('sheetPane');
    if (!pane) return;
    pane.addEventListener('click', function(e) {
        var b = e.target.closest('[data-feattoggle],[data-featdel]');
        if (!b) return;
        var sh = currentSheet();
        if (!sh || !canEditSheet(sh)) return;
        if (b.dataset.featdel) { var dk = featNameKey(b.dataset.featdel); fmSheetChange(sh, function(add) { for (var i = add.length - 1; i >= 0; i--) if (featNameKey(add[i]) === dk) add.splice(i, 1); }); return; }
        var n = b.dataset.feattoggle, k = featNameKey(n);
        fmSheetChange(sh, function(add, off) {
            var i = off.map(featNameKey).indexOf(k);
            if (i >= 0) off.splice(i, 1); else off.push(n);
        });
    });
    pane.addEventListener('change', function(e) {
        var s = e.target.dataset && e.target.dataset.featpick !== undefined && e.target.value;
        if (!s) return;
        var sh = currentSheet();
        if (!sh || !canEditSheet(sh)) return;
        fmSheetChange(sh, function(add, off) {
            var k = featNameKey(s), i = off.map(featNameKey).indexOf(k);
            if (i >= 0) off.splice(i, 1);
            if (add.map(featNameKey).indexOf(k) < 0) add.push(s);
        });
        notice('已添加专长「' + s + '」');
    });
}

// ===== 已经在其他文件里适配好的专长：这里只登记（角色卡专长列表显示、可停用），逻辑在 tabletop-fight.js / tabletop-class2.js =====
[
    ['savage', '凶蛮打手', 'Savage Attacker', '起源', '每回合一次，武器命中时伤害掷两次取一', '⚡ 结算时行动框「选项」默认勾上，服务器取高；自己掷伤害时武器行有「凶蛮打手」按钮（掷两遍）'],
    ['dualwielder', '双持客', 'Dual Wielder', '通用', '攻击动作用轻型武器攻击后，附赠动作再用另一把非双手近战武器攻击', '记录里「副手攻击（附赠）」'],
    ['twf', '双武器战斗', 'Two-Weapon Fighting', '战斗风格', '追加攻击可以加属性调整值', '副手攻击时保留调整值'],
    ['sentinel', '哨兵', 'Sentinel', '通用', '撤离也能借机；打别人时借机；借机命中后速度 0', '借机提示、「哨兵：借机」、「阻拦」按钮'],
    ['gwm', '巨武器大师', 'Great Weapon Master', '通用', '重型武器命中加熟练加值；重击或击倒后附赠攻击', '行动框勾选加伤；记录里「顺势斩」'],
    ['gwf', '巨武器战斗', 'Great Weapon Fighting', '战斗风格', '双手 / 多用近战武器的伤害骰 1、2 按 3 算', '行动框勾选，伤害骰自动保底 3'],
    ['mageslayer', '巫师杀手', 'Mage Slayer', '通用', '被你伤害的专注者专注豁免劣势；每短休或长休一次把失败的智力 / 感知 / 魅力豁免改为成功', '专注豁免劣势自动；审慎护心请手动'],
    ['lucky', '幸运', 'Lucky', '起源', '幸运点 = 熟练加值：D20 检定优势或让攻击你的人劣势', '属性面板「🍀 幸运」：下一次攻击 / 服务器豁免自动优势'],
    ['xbow', '强弩专家', 'Crossbow Expert', '通用', '无视装填；近身射击不劣势；双持射击', '确认目标时自动去掉近身劣势'],
    ['unarmedfs', '徒手战斗', 'Unarmed Fighting', '战斗风格', '徒手打击 1d6（空手 1d8）+ 力量；擒抱的目标每回合 1d4', '属性面板徒手打击按这个算'],
    ['warcaster', '战地施法者', 'War Caster', '通用', '专注豁免优势；可用法术代替借机攻击', '借机提示里「🪄 用法术」'],
    ['interception', '拦截', 'Interception', '战斗风格', '5 尺内的盟友被命中时，反应减伤 1d10 + 熟练加值', '记录里「拦截」按钮，服务器结算'],
    ['grappler', '擒抱者', 'Grappler', '通用', '攻击自己擒住的目标有优势；连擒带打', '确认目标时自动优势'],
    ['weaponmaster', '武器大师', 'Weapon Master', '通用', '多掌握一种武器的精通词条', '武器精通判定按已精通处理'],
    ['shieldmaster', '盾牌大师', 'Shield Master', '通用', '盾击（推离或倒地）；介入盾牌（敏捷半伤豁免成功时不受伤）', '记录里「🛡 盾击」「介入盾牌」'],
    ['sharpshooter', '神射手', 'Sharpshooter', '通用', '远程攻击无视半身 / 四分之三掩护、远距离不劣势、近身不劣势', '确认目标时自动处理'],
    ['brawler', '酒馆斗殴者', 'Tavern Brawler', '起源', '徒手 1d4 + 力量，伤害骰 1 重掷，命中可推开 5 尺', '属性面板徒手打击按这个算'],
    ['pam', '长柄武器大师', 'Polearm Master', '通用', '附赠动作用长柄另一端攻击 1d4；敌人进入触及时反应攻击', '记录里「长柄打击」、进入触及的借机提示'],
    ['defduelist', '防御式决斗', 'Defensive Duelist', '通用', '持灵巧武器被近战命中时反应 AC + 熟练加值', '记录里「招架」按钮，服务器重新判定'],
    ['elemadept', '元素掌控', 'Elemental Adept', '通用', '所选元素的法术无视抗性，伤害骰 1 按 2 算', '行动框「选项」默认勾上，服务器无视抗性']
].forEach(function(x) { registerFeat({ key: x[0], name: x[1], en: x[2], cat: x[3], summary: x[4], auto: x[5] }); });
