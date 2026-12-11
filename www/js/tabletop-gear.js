// 跑团桌面：随从卡的装备槽（sheet.gear）
// - 默认 0 个槽，玩家 / GM 可以「＋ 装备槽」加任意多个；每个槽一行，像表格一样直接改每一格（名称、类型、命中 +、伤害、AC、豁免 +、法术、充能……）
// - 「🔍」从规则库（武器、护甲、魔法物品）或房间里的物品卡自动填好，填完照样能改
// - 装备后自动生效（viewSheet 里换算，原卡只存表格）：
//   武器 → 「武器攻击」多一条（随从的属性 + 熟练 + 命中加值，伤害骰 + 属性 + 伤害加值，额外伤害）
//   护甲 / 盾牌 / AC 加值 → AC（同步到已放置的棋子）
//   法术（魔杖、法杖…）→ 「施法」里多出法术，施放时扣这件装备的充能、不扣法术位，DC 按装备写的
//   豁免 + / 抗性 → 服务器掷豁免、算伤害时也生效（tabletop_action.go 的 ttGearSum / damageFactor）
// 依赖 tabletop-sheets.js / tabletop-summon.js / tabletop-action.js

var GEAR_TYPES = ['', '武器', '轻甲', '中甲', '重甲', '盾牌', '魔杖', '法杖', '权杖', '戒指', '奇物', '药水', '卷轴', '其他'];
var GEAR_COLS = [
    { k: 'name', l: '名称', w: 110 }, { k: 'type', l: '类型', w: 70, sel: GEAR_TYPES },
    { k: 'atk', l: '命中+', w: 46, num: true, tip: '武器：攻击检定额外加值（魔法武器 +1 等）' },
    { k: 'dice', l: '伤害骰', w: 54, ph: '1d8', tip: '武器的伤害骰（不含属性，属性按随从自动加）' },
    { k: 'dmg', l: '伤害+', w: 46, num: true, tip: '武器：伤害额外加值（魔法武器 +1 等）' },
    { k: 'dtype', l: '伤害类型', w: 56, ph: '挥砍' },
    { k: 'extra', l: '额外伤害', w: 78, ph: '1d6 火焰', tip: '命中时额外的伤害，可以写多段：1d6 火焰 + 1d4 寒冷' },
    { k: 'props', l: '武器属性', w: 90, ph: '灵巧、轻型', tip: '灵巧 = 力量 / 敏捷取高；写「精通：失衡」带上武器精通' },
    { k: 'range', l: '射程', w: 56, ph: '80/320', tip: '远程武器写射程（如 80/320），近战留空' },
    { k: 'ac', l: 'AC', w: 40, num: true, tip: '护甲：基础 AC（轻甲加敏捷，中甲敏捷最多 +2，重甲不加敏捷）；盾牌和其他：AC 加值' },
    { k: 'save', l: '豁免+', w: 44, num: true, tip: '所有豁免的加值（防护戒指 +1 等，服务器掷豁免时也算）' },
    { k: 'resist', l: '抗性', w: 60, ph: '火焰', tip: '伤害抗性（服务器结算伤害时也算）' },
    { k: 'spells', l: '法术', w: 120, ph: '魔法飞弹:1:1', tip: '能施放的法术：名称:环阶:每次消耗的充能，多个用逗号隔开' },
    { k: 'dc', l: 'DC', w: 40, num: true, tip: '装备法术的豁免 DC（留空 = 用主控的法术 DC）' },
    { k: 'chg', l: '充能', w: 54, ph: '7/7', tip: '当前 / 上限；施放装备上的法术时自动扣' },
    { k: 'note', l: '备注', w: 150 }
];

function gearRaw(sh) { return sh && sheets[sh.id] || sh; }
function gearList(sh) { var r = gearRaw(sh); return Array.isArray(r && r.gear) ? r.gear : []; }
function gearHas(sh) { return gearList(sh).some(function(g) { return g && g.name; }); }
function gearNum(v) { var n = parseInt(String(v == null ? '' : v).replace(/[＋+]/g, ''), 10); return isNaN(n) ? 0 : n; }
function gearChg(g) { var m = String(g && g.chg || '').match(/(\d+)\s*[\/／]\s*(\d+)/); return m ? { cur: +m[1], max: +m[2] } : null; }

// ---- 换算到显示 / 结算用的卡上（viewSheet 调用）----
function gearApply(raw, c) {
    var list = gearList(raw);
    if (!list.length) return c;
    var str = sheetAbilityMod(c, 'str'), dex = sheetAbilityMod(c, 'dex');
    var m = masterSheet(raw), prof = sheetProf(c) || (m ? sheetProf(m) : 2);
    var atks = [], spells = [], feats = [], armor = null, acBonus = 0, acNotes = [];
    list.forEach(function(g, i) {
        if (!g || !g.name) return;
        var t = g.type || '', bits = [];
        if (t === '武器' || (g.dice && !/甲|盾/.test(t))) {
            var txt = (g.name || '') + ' ' + (g.props || '');
            var ranged = !!String(g.range || '').trim() && !/投掷|thrown/.test(g.props || '') || /弹药|弓|弩|投石/.test(txt);
            var mod = /灵巧|finesse/i.test(g.props || '') ? Math.max(str, dex) : ranged ? dex : str;
            var mt = String(g.props || '').match(/精通[:：]\s*([^\s、，,]+)/);
            var at = { name: g.name, atk: signed(mod + prof + gearNum(g.atk)) || '+0', damage: (g.dice || '1') + (mod + gearNum(g.dmg) ? signed(mod + gearNum(g.dmg)) : ''),
                type: g.dtype || '', props: [String(g.props || '').replace(/[、，,]?\s*精通[:：]\s*[^\s、，,]+/, '').replace(/^[、，,]/, ''), g.range ? '射程 ' + g.range : '', /[+＋][1-3]/.test(g.name) || gearNum(g.atk) > 0 ? '魔法' : ''].filter(Boolean).join(' '), gear: i };
            if (mt) at.mastery = mt[1];
            var parts = gearParts(g.extra);
            if (parts.length) at.parts = parts;
            atks.push(at);
        }
        if (/甲$/.test(t) && gearNum(g.ac) > 0) {
            var base = gearNum(g.ac) + (t === '轻甲' ? dex : t === '中甲' ? Math.min(2, dex) : 0);
            if (!armor || base > armor.v) armor = { v: base, name: g.name };
        } else if (gearNum(g.ac)) { acBonus += gearNum(g.ac); acNotes.push(g.name + ' ' + signed(gearNum(g.ac))); }
        gearSpellList(g).forEach(function(s) { s.gear = i; spells.push(s); });
        if (gearNum(g.save)) bits.push('豁免 ' + signed(gearNum(g.save)));
        if (g.resist) bits.push(g.resist + '抗性');
        if (gearChg(g)) bits.push('充能 ' + g.chg);
        if (g.note) bits.push(g.note);
        if (bits.length || !atks.some(function(a) { return a.gear === i; })) feats.push({ name: '装备：' + g.name, text: bits.join('；') || (t || '装备') });
    });
    if (atks.length) c.attacks = (c.attacks || []).concat(atks);
    if (spells.length) c.spells = (c.spells || []).concat(spells);
    if (feats.length) c.features = (c.features || []).concat(feats);
    var ac = gearAcOf(raw, c, armor, acBonus);
    if (ac != null) { c.ac = String(ac); c.gearAcNote = [armor ? armor.name + ' ' + armor.v : '', acNotes.join('、')].filter(Boolean).join(' + '); }
    return c;
}
function gearAcOf(raw, c, armor, bonus) {
    if (!armor && !bonus) return null;
    var base = parseInt(summonText(raw, raw.ac), 10) || parseInt(c.ac, 10) || 10;
    return (armor ? armor.v : base) + bonus;
}
// 不经过 viewSheet 时也能算出 AC（同步棋子用）
function gearAc(raw) {
    var c = viewSheet(raw);
    return gearHas(raw) && c && c.gearAcNote != null ? parseInt(c.ac, 10) : null;
}
function gearParts(text) {
    var out = [];
    String(text || '').split(/[+＋、，,；;]/).forEach(function(p) {
        var m = p.trim().match(/^(\d*d\d+(?:[+\-]\d+)?|\d+)\s*(\S*)$/i);
        if (m) out.push({ dice: m[1], type: (m[2] || '').replace(/伤害$/, '') });
    });
    return out.slice(0, 3);
}
// 「魔法飞弹:1:1, 变形术:4」→ [{ name, level, gcost }]
function gearSpellList(g) {
    var out = [];
    String(g && g.spells || '').split(/[,，、;；]/).forEach(function(p) {
        var s = p.trim().split(/[:：]/);
        if (!s[0]) return;
        out.push({ name: s[0].trim(), level: s[1] != null && s[1] !== '' ? String(parseInt(s[1], 10) || 0) : '', gcost: Math.max(0, parseInt(s[2], 10) || 1), gdc: gearNum(g.dc) || 0, gname: g.name });
    });
    return out;
}

// ---- 施放装备上的法术：不扣法术位，扣充能；DC 用装备写的 ----
function gearSpell(a, sh, sp) {
    if (!a || !sp || sp.gear == null) return;
    var g = gearList(sh)[sp.gear], ch = gearChg(g);
    a.useSlot = false;
    if (a.spellLevel > 0) applySlotLevel(a, Math.max(a.spellLevel, parseInt(sp.level, 10) || 0)); // 按装备写的环阶（没写 = 本环），不按剩下的法术位升环
    a.gearUse = { sheet: gearRaw(sh).id, idx: sp.gear, cost: sp.gcost || 1 };
    if (sp.gdc && a.kind === 'save') a.dc = sp.gdc;
    a.scaleNote = ['装备「' + (sp.gname || '') + '」：' + (ch ? '消耗 ' + (sp.gcost || 1) + ' 充能（剩 ' + ch.cur + '/' + ch.max + '）' : '没写充能，不扣') + '，不扣法术位' + (sp.gdc ? '，DC ' + sp.gdc : ''), a.scaleNote].filter(Boolean).join(' · ');
    if (ch && ch.cur < (sp.gcost || 1)) setTimeout(function() { notice('「' + (sp.gname || '') + '」的充能不够了（' + ch.cur + '/' + ch.max + '），仍可施放，请自己确认', true, 5000); }, 300);
}
// 结算时扣充能（consumeSlot 调用）
function gearSpend(a) {
    var u = a && a.gearUse, raw = u && sheets[u.sheet];
    if (!raw || !canEditSheet(raw)) return;
    var list = JSON.parse(JSON.stringify(raw.gear || [])), g = list[u.idx], ch = gearChg(g);
    if (!g || !ch) return;
    var left = Math.max(0, ch.cur - u.cost);
    g.chg = left + '/' + ch.max;
    raw.gear = list;
    op({ op: 'sheet', sheet: { id: raw.id, gear: list } });
    notice('「' + g.name + '」消耗 ' + u.cost + ' 充能（剩 ' + left + '/' + ch.max + '）');
}

// ---- 表格 ----
function gearHtml(sh, edit) {
    var raw = gearRaw(sh);
    if (!isSummonSheet(raw)) return '';
    var list = gearList(raw);
    var h = '<div class="side-section gear-sec"><h5>🎒 装备槽（' + list.length + '）' +
        (edit ? ' <button class="tt-btn small" data-act="gearadd" data-id="' + escapeHtml(raw.id) + '" style="float:right;" title="加一个装备槽（不限数量）">＋ 装备槽</button>' : '') + '</h5>';
    if (!list.length) return h + '<div class="tt-hint">还没有装备槽。' + (edit ? '点「＋ 装备槽」加一个，再填装备（武器、护甲、魔杖、戒指……什么都可以）。' : '') + '</div></div>';
    h += '<div class="gear-wrap" data-gearwrap="' + escapeHtml(raw.id) + '"><table class="gear-tbl"><thead><tr><th>#</th>' + (edit ? '<th></th>' : '') +
        GEAR_COLS.map(function(c) { return '<th style="min-width:' + c.w + 'px" title="' + escapeHtml(c.tip || '') + '">' + c.l + '</th>'; }).join('') + '</tr></thead><tbody>';
    list.forEach(function(g, i) {
        g = g || {};
        h += '<tr data-gi="' + i + '"><td class="gear-no">' + (i + 1) + '</td>' +
            (edit ? '<td class="gear-ops"><button class="tt-btn small" data-act="gearfill" data-id="' + escapeHtml(raw.id) + '" data-gi="' + i + '" title="从规则库 / 物品卡填入">🔍</button>' +
                '<button class="tt-btn small danger" data-act="geardel" data-id="' + escapeHtml(raw.id) + '" data-gi="' + i + '" title="删除这个装备槽">✕</button></td>' : '') +
            GEAR_COLS.map(function(c) {
                var v = g[c.k] == null ? '' : String(g[c.k]);
                if (!edit) return '<td>' + escapeHtml(v) + '</td>';
                if (c.sel) return '<td><select class="gear-cell" data-gf="' + c.k + '">' + c.sel.map(function(o) { return '<option value="' + o + '"' + (o === v ? ' selected' : '') + '>' + (o || '—') + '</option>'; }).join('') + '</select></td>';
                return '<td><input class="gear-cell" data-gf="' + c.k + '" value="' + escapeHtml(v) + '" placeholder="' + escapeHtml(c.ph || '') + '"' + (c.num ? ' inputmode="numeric"' : '') + '></td>';
            }).join('') + '</tr>';
    });
    h += '</tbody></table></div>';
    var c = viewSheet(raw);
    h += '<div class="tt-hint">' + (c.gearAcNote ? 'AC ' + escapeHtml(c.ac) + '（' + escapeHtml(c.gearAcNote) + '）。' : '') +
        '武器会出现在「武器攻击」，装备上的法术在「施法」里（扣充能、不扣法术位）。' + (edit ? '直接改格子，离开格子自动保存；Enter 跳到下一行。' : '') + '</div>';
    return h + '</div>';
}

function gearSave(raw, list, quiet) {
    if (!raw || !canEditSheet(raw)) return;
    raw.gear = list;
    op({ op: 'sheet', sheet: { id: raw.id, gear: list.length ? list : null } });
    gearSyncTokens(raw);
    if (!quiet) renderSheets();
}
// AC 同步到这张卡已放置的棋子（服务器按棋子的 AC 判定命中）
function gearSyncTokens(raw) {
    var ac = gearAc(raw), base = parseInt(summonText(raw, raw.ac), 10);
    var want = ac != null ? ac : (isNaN(base) ? null : base);
    if (want == null) return;
    var toks = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === raw.id && canEdit(t) && String(t.ac) !== String(want); });
    if (toks.length) patchItems(toks.map(function(t) { return { id: t.id, ac: want }; }));
}

function gearClick(b, sh) {
    var act0 = b.dataset.act;
    if (!/^gear/.test(act0 || '')) return false;
    var raw = sheets[b.dataset.id];
    if (!raw || !canEditSheet(raw)) return true;
    var list = JSON.parse(JSON.stringify(raw.gear || [])), i = +b.dataset.gi;
    if (act0 === 'gearadd') {
        if (list.length >= 30) { notice('装备槽太多了（最多 30 个）', true); return true; }
        list.push({ name: '' });
        gearSave(raw, list);
        setTimeout(function() { var rows = document.querySelectorAll('[data-gearwrap] tr[data-gi]'); var last = rows[rows.length - 1]; var f = last && last.querySelector('[data-gf="name"]'); if (f) f.focus(); }, 50);
    } else if (act0 === 'geardel') {
        var g = list[i] || {};
        var go = function() { list.splice(i, 1); gearSave(raw, list); };
        if (g.name) ttAsk({ title: '删除装备槽', text: '删除第 ' + (i + 1) + ' 个装备槽（' + g.name + '）？', ok: '删除', danger: true }).then(function(ok) { if (ok) go(); });
        else go();
    } else if (act0 === 'gearfill') gearFill(raw, i);
    return true;
}

// 改了某一格：整行读出来保存（不重画，免得打断输入；离开表格时再重画）
function gearCellChange(el) {
    var wrap = el.closest('[data-gearwrap]'), tr = el.closest('tr[data-gi]');
    if (!wrap || !tr) return false;
    var raw = sheets[wrap.dataset.gearwrap];
    if (!raw || !canEditSheet(raw)) return true;
    var list = JSON.parse(JSON.stringify(raw.gear || [])), i = +tr.dataset.gi, g = list[i] || {};
    tr.querySelectorAll('[data-gf]').forEach(function(x) {
        var v = String(x.value || '').trim();
        if (v) g[x.dataset.gf] = v.slice(0, 200); else delete g[x.dataset.gf];
    });
    if (g.type === '盾牌' && !g.ac) g.ac = '2';
    list[i] = g;
    gearSave(raw, list, true);
    return true;
}

// ---- 🔍 从规则库 / 物品卡填入 ----
function gearFill(raw, i) {
    var cur = (raw.gear || [])[i] || {};
    ttAsk({ title: '🔍 填入装备', text: '输入装备名称的关键字（武器、护甲、魔法物品，或房间里的物品卡）', input: { value: cur.name || '', placeholder: '如 长剑、链甲、魔法飞弹魔杖、防护戒指', maxlength: 30 } }).then(function(q) {
        q = String(q || '').trim();
        if (!q) return;
        var cards = Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(s) { return s.kind === 'item' && (s.name || '').indexOf(q) >= 0; }).slice(0, 8);
        api('/api/tabletop/5e/rules?q=' + enc(q) + '&limit=60', 'GET').catch(function() { return { entries: [] }; }).then(function(d) {
            var rules = (d && d.entries || []).filter(function(e) { return /装备|物品/.test(e.type || ''); }).slice(0, 16);
            var choices = cards.map(function(s) { return { label: '📦 ' + s.name + '（物品卡）', value: 'card:' + s.id }; })
                .concat(rules.map(function(e, k) { return { label: e.name + '（' + (e.source || e.type || '') + '）', value: 'rule:' + k }; }));
            if (!choices.length) { notice('没找到「' + q + '」：可以直接在表格里手填', true); return; }
            ttAsk({ title: '选择装备', text: '填入第 ' + (i + 1) + ' 个装备槽（之后可以在表格里改）', choices: choices.slice(0, 20) }).then(function(v) {
                if (!v) return;
                var p = v.split(':');
                if (p[0] === 'card') { gearPut(raw, i, gearFromCard(sheets[p[1]])); return; }
                var e = rules[+p[1]];
                ruleLookup(e.type, e.name).then(function(full) { return gearFromRule(full || e); }).then(function(g) { gearPut(raw, i, g); });
            });
        });
    });
}
function gearPut(raw, i, g) {
    if (!g) return;
    raw = sheets[raw.id] || raw;
    var list = JSON.parse(JSON.stringify(raw.gear || []));
    list[i] = g;
    gearSave(raw, list);
    notice('第 ' + (i + 1) + ' 个装备槽：' + g.name);
}
var GEAR_ITEMTYPE = { '武器': '武器', '护甲': '中甲', '盾牌': '盾牌', '魔杖': '魔杖', '法杖': '法杖', '权杖': '权杖', '戒指': '戒指', '奇物': '奇物', '药水': '药水', '卷轴': '卷轴' };
function gearFromWeapon(e, g) {
    g.type = '武器';
    if (e.damage) { g.dice = e.damage.dice || ''; g.dtype = e.damage.type || ''; }
    var props = (e.properties || []).slice();
    if (e.versatile) props.push('双手 ' + e.versatile);
    if (e.mastery) props.push('精通：' + e.mastery);
    if (props.length) g.props = props.join('、');
    if (e.range && e.range.normal && !/投掷/.test(props.join(''))) g.range = e.range.normal + '/' + (e.range.long || e.range.normal);
    else if (e.range && e.range.normal) g.note = [g.note, '投掷 ' + e.range.normal + '/' + (e.range.long || e.range.normal)].filter(Boolean).join('；');
    return g;
}
function gearFromArmor(e, g) {
    var cat = e.category;
    g.type = cat === 'light' ? '轻甲' : cat === 'medium' ? '中甲' : cat === 'heavy' ? '重甲' : cat === 'shield' ? '盾牌' : '其他';
    var ac = e.ac || {};
    g.ac = String(cat === 'shield' ? (ac.bonus || ac.base || 2) : (ac.base || 10));
    return g;
}
function gearFromRule(e) {
    if (!e) return null;
    var g = { name: e.name };
    if (e.type === 'weapon') return Promise.resolve(gearFromWeapon(e, g));
    if (e.type === 'armor') return Promise.resolve(gearFromArmor(e, g));
    // 魔法物品
    g.type = GEAR_ITEMTYPE[e.itemType] || '奇物';
    var b = Array.isArray(e.bonus) ? e.bonus[0] : e.bonus, notes = [];
    if (Array.isArray(e.bonus) && e.bonus.length > 1) notes.push('加值按稀有度：' + e.bonus.map(function(x) { return (x.rarity || '') + ' +' + (x.attack || x.ac || x.save || 0); }).join(' / '));
    if (b && b.ac) g.ac = String(b.ac);
    if (b && b.save) g.save = String(b.save);
    if (b && b.attack) g.atk = String(b.attack);
    if (b && b.damage) g.dmg = String(b.damage);
    if ((e.extraDamage || []).length) g.extra = e.extraDamage.map(function(x) { return x.dice + ' ' + (x.type || ''); }).join(' + ');
    if ((e.resist || []).length) g.resist = e.resist.join('、');
    if ((e.spells || []).length) g.spells = e.spells.map(function(s) { return s.name + ':' + (s.level != null ? s.level : '') + ':' + (s.cost || 1); }).join(', ');
    if (e.charges && e.charges.max) g.chg = parseInt(e.charges.max, 10) + '/' + parseInt(e.charges.max, 10);
    if (e.save && e.save.dc) g.dc = String(e.save.dc);
    if (e.attunement && e.attunement.required) notes.push('需同调');
    if (e.summary) notes.push(String(e.summary).slice(0, 120));
    g.note = notes.join('；');
    // 有基础武器 / 护甲（「长剑」「链甲」）：补上伤害骰 / AC，魔法加值叠上去
    var base = String(e.baseItem || '').split(/[、或,，]/)[0].replace(/^任意/, '').trim();
    if (!base || /任意|简易|军用|弹药/.test(e.baseItem || '')) {
        if (g.type === '武器' && !g.dice) g.note = '基础武器：' + (e.baseItem || '自选') + '（伤害骰请自己填）；' + g.note;
        return Promise.resolve(g);
    }
    return ruleLookup('装备', base).then(function(w) {
        if (!w) return g;
        if (w.type === 'weapon') gearFromWeapon(w, g);
        else if (w.type === 'armor') { var bonus = gearNum(g.ac); gearFromArmor(w, g); g.ac = String(gearNum(g.ac) + (w.category === 'shield' ? 0 : 0) + bonus); }
        return g;
    });
}
function gearFromCard(s) {
    if (!s) return null;
    var meta = String(s.meta || ''), txt = String(s.text || '').replace(/\s+/g, ' ');
    var type = /魔杖/.test(meta) ? '魔杖' : /法杖/.test(meta) ? '法杖' : /权杖/.test(meta) ? '权杖' : /戒指/.test(meta) ? '戒指' : /药水/.test(meta) ? '药水' : /卷轴/.test(meta) ? '卷轴' :
        /盾牌/.test(meta) ? '盾牌' : /护甲/.test(meta) ? '中甲' : /武器/.test(meta) ? '武器' : '奇物';
    var g = { name: s.name, type: type, note: (meta ? meta + '：' : '') + txt.slice(0, 160) };
    var ch = txt.match(/(\d+)\s*(?:发|点)?\s*充能/);
    if (ch) g.chg = ch[1] + '/' + ch[1];
    var dc = txt.match(/DC\s*(\d+)/i);
    if (dc) g.dc = dc[1];
    var bonus = (s.name + meta).match(/[+＋]\s*([1-3])/);
    if (bonus && type === '武器') { g.atk = bonus[1]; g.dmg = bonus[1]; }
    else if (bonus && /甲|盾/.test(type)) g.note = '魔法加值 +' + bonus[1] + '（请把 AC 填成基础 AC + ' + bonus[1] + '）；' + g.note;
    return g;
}

function initGear() {
    var pane = $('sheetPane');
    if (!pane) return;
    pane.addEventListener('change', function(e) { if (e.target.dataset && e.target.dataset.gf) gearCellChange(e.target); });
    pane.addEventListener('keydown', function(e) { // Enter：保存并跳到下一行同一列（像表格一样）
        var el = e.target;
        if (e.key !== 'Enter' || !el.dataset || !el.dataset.gf || el.tagName !== 'INPUT') return;
        e.preventDefault();
        var tr = el.closest('tr[data-gi]'), next = tr && tr.nextElementSibling, f = next && next.querySelector('[data-gf="' + el.dataset.gf + '"]');
        gearCellChange(el);
        if (f) f.focus(); else el.blur();
    });
    pane.addEventListener('focusout', function(e) { // 离开表格：重画（新的攻击 / 法术 / AC 显示出来）
        var wrap = e.target.closest && e.target.closest('[data-gearwrap]');
        if (!wrap || (e.relatedTarget && wrap.contains(e.relatedTarget))) return;
        setTimeout(function() { var a = document.activeElement; if (!(a && a.closest && a.closest('[data-gearwrap]'))) renderSheets(); }, 150);
    });
}
