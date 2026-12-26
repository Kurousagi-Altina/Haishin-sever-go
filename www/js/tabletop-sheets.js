// 跑团桌面：角色卡 / 怪物 / 物品
// - 玩家导入 Excel 人物卡（服务器解析 DND 5E2024 人物卡模板的「主要」工作表）
// - GM 从「DND5e 不全书」搜索并导入怪物、物品（服务器代理抓取页面，这里解析 HTML）
// - 角色卡上的属性、豁免、技能、攻击，以及描述文字里的骰子表达式都可以点击直接掷骰
// 依赖 tabletop.js 中的全局状态与函数（me, scene, op, roll, api, gridSize, createItems ...）

var sheets = {};
var sheetView = { mode: 'list', id: '', tokenId: '', tmp: null, back: null };
var lookup = { q: '', filter: 'all', results: null, page: null, loading: false, monsters: null, mLoading: false, mMore: false };

var ABILITY_NAMES = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
var ABILITY_KEYS = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' };
var SIZE_CELLS = [['超巨型', 4], ['巨型', 3], ['大型', 2], ['中型', 1], ['小型', 1], ['微型', 0.5]];

function onSheetsState(list) {
    sheets = {};
    list.forEach(function(sh) { sheets[sh.id] = sh; });
    if (sheetView.mode === 'sheet' && !sheets[sheetView.id]) sheetView.mode = 'list';
    renderSheets();
}

function canEditSheet(sh) { return me.gm || (sh.owner && sh.owner === me.name); }

function sheetSub(sh) {
    if (isCocSheet(sh)) return cocSheetSub(sh);
    if (sh.kind === 'pc') {
        return [sh.race, sh.class + (sh.subclass ? '（' + sh.subclass + '）' : '') + (sh.level ? ' ' + sh.level + '级' : ''), sh.player ? '玩家：' + sh.player : '']
            .filter(Boolean).join(' · ');
    }
    return sh.meta || '';
}

// ===== 掷骰 =====
function normBonus(b) {
    b = String(b == null ? '' : b).replace(/\s/g, '').replace(/＋/g, '+').replace(/[－−]/g, '-');
    if (!b || b === '+0' || b === '-0' || b === '0') return '';
    if (!/^[+-]/.test(b)) b = '+' + b;
    return /^[+-]\d+$/.test(b) ? b : '';
}

// d20 检定会消耗骰子栏里的优势 / 劣势开关
function d20Expr(bonus) {
    var base = advMode === 'adv' ? '2d20kh1' : advMode === 'dis' ? '2d20kl1' : '1d20';
    if (advMode) { advMode = ''; renderDiceButtons(); }
    return base + normBonus(bonus);
}

function sheetRoll(sh, label, expr) {
    roll(expr, (sh ? sh.name + '·' : '') + label, $('diceHidden').checked);
}

// 角色卡武器行的伤害按钮：普通伤害；有巨武器战斗时双手武器直接保底 3、多用武器多一个「双手」按钮（gwfSheetDamage，tabletop-class.js）；凶蛮打手掷两次
function attackDamageBtns(sh, a) {
    if (!a.damage) return '';
    var d = String(a.damage).replace(/\s/g, ''), ty = a.type ? '（' + a.type + '）' : '', tt = a.type ? ' ' + a.type : '';
    var gw = typeof gwfSheetDamage === 'function' ? gwfSheetDamage(sh, a) : null, main = gw && !gw.two ? gw.expr : d, h = '';
    h += rollBtn('roll', main, a.name + ' 伤害' + ty + (main !== d ? '·巨武器战斗' : ''), a.damage + tt + (main !== d ? ' · 1、2 按 3' : ''));
    if (gw && gw.two) h += rollBtn('roll', gw.expr, a.name + ' 双手伤害' + ty + '·巨武器战斗', '双手 ' + gw.shown + tt + ' · 1、2 按 3');
    if (sheetHasEntry(sh, /凶蛮打手|savageattacker/i)) h += rollBtn('roll', 'repeat(2,' + main + ')', a.name + ' 伤害（凶蛮打手：掷两次取一）' + (main !== d ? '·巨武器战斗' : ''), '凶蛮打手');
    return h;
}
function rollBtn(kind, value, label, text) {
    return '<button class="roll-btn" data-' + kind + '="' + escapeHtml(value) + '" data-label="' + escapeHtml(label) + '">' + escapeHtml(text) + '</button>';
}

// 把描述文字里的「命中+4」「攻击检定：+14」以及「1d6+2」之类变成可点击的掷骰按钮
function rollify(text, label) {
    var h = escapeHtml(text || '');
    var ranges = (String(text || '').match(/触及\s*\d+\s*尺|射程\s*\d+\s*[\/／]\s*\d+\s*尺?|射程\s*\d+\s*尺/g) || []).join(' ');
    h = h.replace(/(\d{0,3}[dD]\d{1,3}(?:\s*[+\-−]\s*\d+)?)(?![\w])/g, function(m) {
        var expr = m.replace(/\s/g, '').replace('−', '-').toLowerCase();
        return '<button class="roll-btn dmg" data-roll="' + expr + '" data-label="' + escapeHtml(label || '') + '">' + m + '</button>';
    });
    h = h.replace(/(命中|攻击检定[：:]?|攻击：)\s*([+＋\-－]\s*\d+)/g, function(m, a, b) {
        return a + '<button class="roll-btn atk" data-d20="' + b.replace(/\s/g, '') + '" data-atk="1" data-range="' + escapeHtml(ranges) + '" data-label="' + escapeHtml((label || '') + ' 命中') + '">' + b + '</button>';
    });
    return h.replace(/\n/g, '<br>');
}

function onSheetPaneClick(e) {
    var b = e.target.closest('button, [data-act]');
    if (!b) return;
    var sh = currentSheet();
    // 先弹出确认框（普通 / 优势 / 劣势、调整值、暴击、暗骰）；Shift+点击直接掷
    if (b.dataset.d20 != null) {
        var req = { who: sh && sh.name, label: b.dataset.label, bonus: b.dataset.d20 };
        if (b.dataset.atk != null) {
            req.attack = true;
            req.range = b.dataset.range != null ? parseAttackRange(b.dataset.range) : null;
        }
        if (sh) req.checkToken = casterFor(sh);
        if (e.shiftKey) quickRoll(req);
        else openRollDialog(req);
        return;
    }
    if (b.dataset.roll) {
        if (e.shiftKey) sheetRoll(sh, b.dataset.label, b.dataset.roll);
        else openRollDialog({ who: sh && sh.name, label: b.dataset.label, expr: b.dataset.roll });
        return;
    }
    if (onCocClick(b, sh, e)) return; // COC 人物卡（tabletop-coc.js）
    var id = b.dataset.id;
    if (onSummonClick(b, sh)) return;
    if (/^cx-(wz|so)-/.test(b.dataset.act || '')) { // 角色卡上的预兆 / 狂野魔法按钮：和属性面板的同一套（作用在这张卡的棋子上）
        var raw0 = sheets[sh.id] || sh, tk0 = (sheetView.tokenId && scene.items[sheetView.tokenId]) || x2Tok(raw0);
        if (b.dataset.act === 'cx-so-wmtable') surgeTableDialog(raw0);
        else if (tk0) { cxSelAct(b.dataset.act, [tk0.id]); setTimeout(renderSheets, 800); }
        else notice('先把角色放到地图上', true);
        return;
    }
    switch (b.dataset.act) {
    case 'back': sheetView = sheetView.back || { mode: 'list' }; renderSheets(); break;
    case 'open': openSheet(id, ''); break;
    case 'place': placeSheetToken(sheets[id] || sh); break;
    case 'share': op({ op: 'sheet', sheet: { id: id, shared: !sheets[id].shared || null } }); break;
    case 'del':
        ttAsk({ title: '删除角色卡', text: '删除「' + sheets[id].name + '」？已放置的棋子会保留，但不再关联这张卡。', ok: '删除', danger: true }).then(function(ok) {
            if (ok) op({ op: 'sheet.delete', ids: [id] });
        });
        break;
    case 'xlsx': $('xlsxFile').click(); break;
    case 'lookup': openLookup(''); break;
    case 'books': openBooks(); break;
    case 'bkpick': pickBook(b.dataset.src); break;
    case 'bkrun': runBookImport(); break;
    case 'bkstop': bookImp.stop = true; break;
    case 'bkretry': runBookImport(true); break;
    case 'dndget': dndResLoad('start'); break;
    case 'dndstop': dndResLoad('stop'); break;
    case 'bklist': if (!bookImp.running) { bookImp.src = ''; renderSheets(); } break;
    case 'spell':
        var own = sh && (sh.spells || []).filter(function(x) { return x.name === b.dataset.name && x.text; })[0];
        if (own) {
            var back = { mode: sheetView.mode, id: sheetView.id, tokenId: sheetView.tokenId, back: sheetView.back };
            sheetView = { mode: 'preview', tmp: { kind: 'item', name: own.name, en: own.en || '', meta: (own.level === '0' ? '戏法' : own.level + '环') + (own.meta ? ' · ' + own.meta : ''), text: own.text }, back: back };
            renderSheets();
        } else openSpell(b.dataset.name, b.dataset.level);
        break;
    case 'hp': changeHp(sh, parseInt(b.dataset.delta, 10)); break;
    case 'slot': changeSlot(sh, parseInt(b.dataset.idx, 10), parseInt(b.dataset.delta, 10)); break;
    case 'res': changeResource(sh, parseInt(b.dataset.idx, 10), parseInt(b.dataset.delta, 10)); break;
    case 'cast': e.preventDefault(); castFromSheet(sh, b.dataset); break;
    case 'viper-bite': openViperBite(casterFor(sh), sh); break;
    case 'wedit': weaponEditDialog(sheets[sh.id] || sh, parseInt(b.dataset.idx, 10)); break;
    case 'wadd': weaponEditDialog(sheets[sh.id] || sh, -1); break;
    case 'multi': e.preventDefault(); openMultiattack(sh, +b.dataset.sec, +b.dataset.idx); break;
    case 'search': runLookup(); break;
    case 'deploy': deployMonster(b.dataset.key, b); break;
    case 'lkfilter': lookup.filter = b.dataset.filter; renderSheets(); break;
    case 'lkpage': loadLookupPage(b.dataset.path, b.dataset.title); break;
    case 'lkback': lookup.page = null; renderSheets(); break;
    case 'lkview': previewEntry(parseInt(b.dataset.idx, 10)); break;
    case 'lkimport': importEntry(parseInt(b.dataset.idx, 10)); break;
    case 'lkpaste': parsePasted(); break;
    case 'import-tmp': importSheet(sheetView.tmp); break;
    case 'modadd': addSheetMod(sh); break;
    case 'moddel': delSheetMod(sh, parseInt(b.dataset.idx, 10)); break;
    case 'modoff': toggleAutoMod(sh, b.dataset.name, true); break;
    case 'modon': toggleAutoMod(sh, b.dataset.name, false); break;
    }
}

function currentSheet() {
    if (sheetView.mode === 'preview') return sheetView.tmp;
    return sheets[sheetView.id] || null;
}

// HP：从棋子打开时改棋子血量（同一怪物的多个棋子各自独立），否则改角色卡
function changeHp(sh, delta) {
    var tok = sheetView.tokenId && scene.items[sheetView.tokenId];
    if (tok && tok.hpMax > 0) {
        patchItems([tokenHpPatch(tok, delta)]);
        renderSheets();
        return;
    }
    if (!sh || !canEditSheet(sh) || !sh.hp) return;
    var r = applyHpDelta(sh.hp.cur, sh.hp.max, sh.hp.temp, delta);
    saveSheetHp(sh, { cur: String(r.hp), temp: String(r.temp) });
}

function setTempHp(sh, value) {
    var t = Math.max(0, parseInt(value, 10) || 0);
    var tok = sheetView.tokenId && scene.items[sheetView.tokenId];
    if (tok && tok.hpMax > 0) {
        patchItems([{ id: tok.id, hpTemp: t || null }]);
        renderSheets();
        return;
    }
    if (sh && canEditSheet(sh) && sh.hp) saveSheetHp(sh, { temp: String(t) });
}

function saveSheetHp(sh, change) {
    var hp = JSON.parse(JSON.stringify(sh.hp));
    for (var k in change) hp[k] = change[k];
    sh.hp = hp;
    op({ op: 'sheet', sheet: { id: sh.id, hp: hp } });
    renderSheets();
}

function changeSlot(sh, idx, delta) {
    if (!sh || !canEditSheet(sh)) return;
    var slots = JSON.parse(JSON.stringify(sh.slots || []));
    var s = slots[idx];
    if (!s) return;
    s.cur = String(Math.max(0, Math.min(num(s.max, 0), num(s.cur, 0) + delta)));
    sh.slots = slots;
    op({ op: 'sheet', sheet: { id: sh.id, slots: slots } }); // 棋子上的「N环法术位」由服务器同步（backend/tabletop_sync.go）
    renderSheets();
}

// ===== 武器：改名 / 改数值 / 新增 / 删除（玩家改自己的卡，GM 改所有卡）=====
var WEAPON_FIELDS = [['name', '名称', '如：长剑 +1', 40], ['atk', '命中加值', '如：+7', 12], ['damage', '伤害', '如：1d8+4（多段用 + 连起来：1d8+4+1d6）', 60],
    ['type', '伤害类型', '如：挥砍', 20], ['range', '射程', '如：80/320（近战留空）', 20], ['props', '武器属性', '如：灵巧、轻型、投掷', 80], ['mastery', '精通', '如：削弱', 12]];
function weaponEditDialog(sh, idx) {
    if (!sh || !canEditSheet(sh)) return;
    var cur = idx >= 0 ? (sh.attacks || [])[idx] : {};
    if (idx >= 0 && !cur) return;
    if (askCur) askCur(null);
    var el = document.createElement('div');
    el.className = 'roll-dialog ask-dialog';
    el.innerHTML = '<div class="roll-box ask-box"><div class="rd-who">' + (idx >= 0 ? '编辑武器：' + escapeHtml(cur.name || '') : '添加武器') + '</div>' +
        WEAPON_FIELDS.map(function(f) {
            return '<label class="wpn-row"><span>' + f[1] + '</span><input class="tt-input" data-wf="' + f[0] + '" maxlength="' + f[3] + '" placeholder="' + escapeHtml(f[2]) + '" value="' + escapeHtml(cur[f[0]] == null ? '' : String(cur[f[0]])) + '"></label>';
        }).join('') +
        '<div class="tt-hint" style="margin:4px 0 8px;">命中写加值（+7），伤害写骰子公式。改了命中 / 伤害后，这把武器之前「保存的判定」会清掉，按新数值来。</div>' +
        '<div class="rd-btns">' + (idx >= 0 ? '<button class="tt-btn danger" data-wa="del" style="margin-right:auto;">删除</button>' : '') +
        '<button class="tt-btn" data-wa="x">取消</button><button class="tt-btn primary" data-wa="ok">保存</button></div></div>';
    document.body.appendChild(el);
    var close = function() { if (askCur === close) askCur = null; el.remove(); };
    askCur = close;
    var save = function() {
        var real = sheets[sh.id] || sh, list = JSON.parse(JSON.stringify(real.attacks || [])), w = idx >= 0 ? list[idx] : {};
        if (!w) { close(); return; }
        var old = { name: w.name, atk: w.atk, damage: w.damage, type: w.type };
        WEAPON_FIELDS.forEach(function(f) {
            var v = el.querySelector('[data-wf="' + f[0] + '"]').value.trim();
            if (v) w[f[0]] = v; else delete w[f[0]];
        });
        if (!w.name) { notice('武器要有名称', true); return; }
        if (w.atk && w.atk !== old.atk && /^\d/.test(w.atk)) w.atk = '+' + w.atk;
        if (w.atk && w.atk !== old.atk && !/^[+-]?\d+$/.test(w.atk)) { notice('命中加值只写数字，如 +7', true); return; }
        if (w.damage && w.damage !== old.damage && !/^[0-9dD+\-\s()]+$/.test(w.damage)) { notice('伤害写骰子公式，如 1d8+4', true); return; }
        if (list.some(function(x, i) { return i !== idx && x.name === w.name; })) { notice('已经有一把叫「' + w.name + '」的武器了，换个名字', true); return; }
        if (idx < 0) list.push(w);
        var upd = { id: real.id, attacks: list }, saves = real.actSaves ? JSON.parse(JSON.stringify(real.actSaves)) : null, sk = 'atk|' + old.name, cleared = false;
        if (saves && idx >= 0 && saves[sk]) { // 这把武器保存过判定：只改名就跟着改名，改了数值就清掉
            var k = saves[sk];
            delete saves[sk];
            if (old.atk === w.atk && old.damage === w.damage && old.type === w.type) saves['atk|' + w.name] = k; else cleared = true;
            upd.actSaves = Object.keys(saves).length ? saves : null;
        }
        real.attacks = list;
        if ('actSaves' in upd) real.actSaves = upd.actSaves;
        op({ op: 'sheet', sheet: upd });
        close();
        renderSheets();
        notice((idx < 0 ? '添加了武器「' : '已保存武器「') + w.name + '」' + (cleared ? '（之前保存的判定已清掉）' : ''));
    };
    el.addEventListener('click', function(e) {
        var b = e.target.closest('[data-wa]');
        if (!b) return;
        if (b.dataset.wa === 'x') close();
        else if (b.dataset.wa === 'ok') save();
        else if (b.dataset.wa === 'del') {
            close();
            ttAsk({ title: '删除武器', text: '从角色卡上删除「' + (cur.name || '') + '」？', ok: '删除', danger: true }).then(function(ok) {
                if (!ok) return;
                var real = sheets[sh.id] || sh, list = JSON.parse(JSON.stringify(real.attacks || []));
                list.splice(idx, 1);
                var upd = { id: real.id, attacks: list };
                if (real.actSaves && real.actSaves['atk|' + cur.name]) {
                    var s2 = JSON.parse(JSON.stringify(real.actSaves));
                    delete s2['atk|' + cur.name];
                    upd.actSaves = Object.keys(s2).length ? s2 : null;
                    real.actSaves = upd.actSaves;
                }
                real.attacks = list;
                op({ op: 'sheet', sheet: upd });
                renderSheets();
            });
        }
    });
    el.addEventListener('keydown', function(e) {
        e.stopPropagation();
        if (e.key === 'Escape') close();
        else if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(); }
    });
    setTimeout(function() { var f = el.querySelector('[data-wf="name"]'); if (f) { f.focus(); f.select(); } }, 0);
}

function changeResource(sh, idx, delta) {
    if (!sh || !canEditSheet(sh)) return;
    var res = JSON.parse(JSON.stringify(sh.resources || []));
    var r = res[idx];
    if (!r) return;
    r.cur = String(Math.max(0, Math.min(num(r.max, 0), num(r.cur, 0) + delta)));
    sh.resources = res;
    op({ op: 'sheet', sheet: { id: sh.id, resources: res } });
    renderSheets();
}

// ===== 视图 =====
function openSheet(id, tokenId) {
    if (!sheets[id]) return;
    sheetView = { mode: 'sheet', id: id, tokenId: tokenId || '', back: { mode: 'list' } };
    switchPane('sheets');
    renderSheets();
}

// 只更新灵蛇按钮，避免棋子状态变化时重绘整张角色卡、打断输入。
function syncViperButton() {
    if (sheetView.mode !== 'sheet') return;
    var sh = currentSheet(), btn = $('sheetPane').querySelector('[data-act="viper-bite"]');
    if (!sh || !btn) return;
    var tok = casterFor(sh);
    btn.style.display = tok && tok.sheet === sh.id && canEdit(tok) && viperLevel(tok) ? '' : 'none';
}
function renderSheets() {
    var pane = $('sheetPane');
    if (!pane) return;
    var scroll = pane.scrollTop;
    if (sheetView.mode === 'sheet' && sheets[sheetView.id]) pane.innerHTML = sheetHtml(sheets[sheetView.id], false);
    else if (sheetView.mode === 'preview' && sheetView.tmp) pane.innerHTML = sheetHtml(sheetView.tmp, true);
    else if (sheetView.mode === 'lookup') pane.innerHTML = lookupHtml();
    else if (sheetView.mode === 'newsummon') pane.innerHTML = newSummonHtml();
    else if (sheetView.mode === 'books' && me.gm) pane.innerHTML = booksHtml();
    else { sheetView.mode = 'list'; pane.innerHTML = listHtml(); scroll = 0; }
    pane.scrollTop = scroll;
    renderCharQuick();
}

function listHtml() {
    var all = Object.keys(sheets).map(function(id) { return sheets[id]; });
    all.sort(function(a, b) { return (a.name || '').localeCompare(b.name || ''); });
    var groups = [['pc', '角色'], ['summon', '随从 / 召唤物'], ['monster', '怪物 / NPC'], ['item', '物品 / 资料']];
    var h = isCoc() ? cocListButtons() : '<div class="lobby-row" style="gap:6px;">' +
        '<button class="tt-btn primary" data-act="xlsx" title="DND 5E2024 人物卡（.xlsx），或 obr-suite 角色卡的 data.json">导入人物卡 (Excel / JSON)</button>' +
        '<button class="tt-btn" data-act="lookup">📖 不全书图鉴</button>' +
        (me.gm ? '<button class="tt-btn" data-act="books" title="选一本书或模组（如《凡戴尔之下：破碎方尖碑》），把里面所有怪物和 NPC 一次导成怪物卡（含棋子头像和立绘），不放到地图上">📚 整本导入</button>' : '') +
        (masterChoices().length ? '<button class="tt-btn" data-act="newsummon" title="魔能炮台这类没有独立怪物卡的召唤物：攻击和 DC 跟随主控">＋ 随从</button>' : '') + '</div>';
    groups.forEach(function(g) {
        var list = all.filter(function(sh) { return sh.kind === g[0]; });
        if (!list.length && g[0] !== 'pc') return;
        h += '<div class="side-section"><h5>' + g[1] + '</h5>';
        if (!list.length) h += '<div class="tt-hint">' + (isCoc() ? '还没有调查员。点「新建调查员」创建 COC 7 版人物卡。' : '还没有角色卡。点「导入人物卡」选择你的 Excel 人物卡，或 obr-suite 角色卡导出的 JSON。') + '</div>';
        list.forEach(function(sh) {
            h += '<div class="sheet-row"><div class="info" data-act="open" data-id="' + escapeHtml(sh.id) + '">' +
                '<div class="name">' + escapeHtml(sh.name) + (sh.shared && sh.kind !== 'pc' && sh.kind !== 'summon' ? ' <span class="tt-hint">已共享</span>' : '') + (masterSheet(sh) ? ' <span class="tt-hint">主控：' + escapeHtml(masterSheet(sh).name) + '</span>' : '') + '</div>' +
                '<div class="sub">' + escapeHtml(sheetSub(sh)) + '</div></div>' +
                (sh.kind !== 'item' && canEditSheet(sh) ? '<button class="tt-btn small" data-act="place" data-id="' + escapeHtml(sh.id) + '" title="在地图中央放置关联棋子">放置</button>' : '') +
                (me.gm && sh.kind !== 'pc' && sh.kind !== 'summon' ? '<button class="tt-btn small" data-act="share" data-id="' + escapeHtml(sh.id) + '" title="让玩家也能看到这张卡">' + (sh.shared ? '取消共享' : '共享') + '</button>' : '') +
                (canEditSheet(sh) ? '<button class="tt-btn small danger" data-act="del" data-id="' + escapeHtml(sh.id) + '">✕</button>' : '') +
                '</div>';
        });
        h += '</div>';
    });
    return h;
}

function chip(label, value) {
    return value === '' || value == null ? '' : '<div class="stat-chip"><span>' + label + '</span><b>' + value + '</b></div>';
}

function sheetHtml(sh, preview) {
    if (isCocSheet(sh)) return cocSheetHtml(sh, preview); // COC 7 版人物卡（tabletop-coc.js）
    var edit = !preview && canEditSheet(sh);
    if (!preview) sh = viewSheet(sh); // 随从：【…】按主控换算
    var tok = sheetView.tokenId && scene.items[sheetView.tokenId];
    var h = '<div class="sheet-head"><button class="tt-btn small" data-act="back">←</button>' +
        '<div class="title"><div class="name">' + escapeHtml(sh.name) + '</div><div class="sub">' + escapeHtml(sheetSub(sh)) + '</div></div></div>';
    if (sh.portrait) h += '<div class="sheet-portrait"><a href="' + escapeHtml(assetURL(sh.portrait)) + '" target="_blank" rel="noopener" title="查看大图">' +
        '<img src="' + escapeHtml(assetURL(sh.portrait)) + '" alt="' + escapeHtml(sh.name) + '"></a></div>';
    if (preview) {
        h += '<div class="lobby-row" style="gap:6px;">' + (me.gm ? '<button class="tt-btn primary" data-act="import-tmp">导入到房间</button>' : '') +
            '<span class="tt-hint">预览（未保存）· 点击数值可直接掷骰</span></div>';
    }
    if (!preview && me.gm && sh.kind === 'pc') {
        var players = users.filter(function(u) { return !u.gm; }).map(function(u) { return u.name; });
        if (sh.owner && players.indexOf(sh.owner) < 0) players.push(sh.owner);
        h += '<div class="lobby-row" style="gap:6px;"><span class="tt-hint">分配给</span><select class="tt-select" data-sheetowner="' + escapeHtml(sh.id) + '"><option value="">（未分配）</option>' +
            players.map(function(n) { return '<option value="' + escapeHtml(n) + '"' + (n === sh.owner ? ' selected' : '') + '>' + escapeHtml(n) + '</option>'; }).join('') +
            '</select><span class="tt-hint">关联的棋子也归他控制</span></div>';
    }
    if (preview) {
    } else if (sh.kind !== 'item' && edit) {
        h += '<div class="lobby-row" style="gap:6px;"><button class="tt-btn small" data-act="place" data-id="' + escapeHtml(sh.id) + '">放置棋子</button>' +
            (tok ? '<span class="tt-hint">正在查看棋子「' + escapeHtml(tok.label || '') + '」</span>' : '') + '</div>';
    }

    if (!preview) h += summonHeadHtml(sh, edit) + classHeadHtml(sh, edit) + classToolsHtml(sh, edit) + gearHtml(sh, edit); // 随从装备槽（tabletop-gear.js）
    if (!preview && edit && sheetView.edit && isSummonSheet(sh)) h += summonEditHtml(sh);

    if (sh.kind === 'item') {
        if (sh.meta) h += '<div class="item-meta">' + escapeHtml(sh.meta) + '</div>';
        h += '<div class="entry-text">' + rollify(sh.text, sh.name) + '</div>';
        return h + sourceHtml(sh);
    }

    // HP（从棋子打开时显示该棋子的血量）
    var hpCur, hpMax, hpTemp = 0;
    if (tok && tok.hpMax) { hpCur = num(tok.hp, tok.hpMax); hpMax = tok.hpMax; hpTemp = num(tok.hpTemp, 0); }
    else if (sh.hp) { hpCur = num(sh.hp.cur, num(sh.hp.max, 0)); hpMax = num(sh.hp.max, 0); hpTemp = num(sh.hp.temp, 0); }
    var canHp = tok ? canEdit(tok) : edit;
    h += '<div class="stat-chips">' + chip('AC', escapeHtml(sh.ac || '')) +
        (hpMax != null ? '<div class="stat-chip hp"><span>HP</span><b>' + hpCur + ' / ' + hpMax +
            (hpTemp > 0 ? ' <span class="temp-hp">+' + hpTemp + ' 临时</span>' : '') + '</b>' +
            (canHp ? '<div><button class="tt-btn small" data-act="hp" data-delta="-5">-5</button><button class="tt-btn small" data-act="hp" data-delta="-1">-1</button>' +
                '<button class="tt-btn small" data-act="hp" data-delta="1">+1</button><button class="tt-btn small" data-act="hp" data-delta="5">+5</button></div>' +
                '<div>临时 <input class="tt-input narrow" data-temp type="number" min="0" value="' + (hpTemp || '') + '" placeholder="0" title="临时生命值：受到伤害时先扣除"></div>' : '') +
            (sh.hp && sh.hp.formula ? '<div>' + rollBtn('roll', sh.hp.formula.replace(/\s/g, ''), '生命值', sh.hp.formula) + '</div>' : '') +
            (sh.hd ? '<div class="tt-hint" title="短休时花费，长休全部恢复">生命骰 ' + escapeHtml(String(sh.hd)) + '</div>' : '') + '</div>' : '') +
        chip('速度', escapeHtml(sh.speed || '')) +
        (sh.init != null && sh.init !== '' ? '<div class="stat-chip"><span>先攻</span>' + rollBtn('d20', sh.init, '先攻', normBonus(sh.init) || '+0') + '</div>' : '') +
        chip('熟练', escapeHtml(sh.prof || '')) + chip('被动察觉', escapeHtml(sh.passive || '')) + chip('CR', escapeHtml(sh.cr || '')) +
        '</div>';

    // 属性：点名字 = 检定，点「豁免」= 豁免
    if (sh.abilities && sh.abilities.length) {
        h += '<div class="abil-grid">' + sh.abilities.map(function(a) {
            var name = a.name || ABILITY_NAMES[a.key] || a.key;
            return '<div class="abil-cell' + (a.saveProf ? ' prof' : '') + '">' +
                '<button class="roll-btn big" data-d20="' + escapeHtml(a.mod || '') + '" data-label="' + escapeHtml(name + '检定') + '">' +
                '<span>' + escapeHtml(name) + '</span><b>' + escapeHtml(normBonus(a.mod) || '+0') + '</b><small>' + escapeHtml(a.score || '') + '</small></button>' +
                '<button class="roll-btn" data-d20="' + escapeHtml(a.save || a.mod || '') + '" data-label="' + escapeHtml(name + '豁免') + '">豁免 ' +
                escapeHtml(normBonus(a.save || a.mod) || '+0') + '</button></div>';
        }).join('') + '</div>';
    }

    if (sh.skills && sh.skills.length) {
        h += '<div class="side-section"><h5>技能</h5><div class="skill-grid">' + sh.skills.map(function(s) {
            return '<button class="roll-btn skill' + (s.prof ? ' prof' : '') + '" data-d20="' + escapeHtml(s.bonus) + '" data-label="' + escapeHtml(s.name) + '">' +
                '<span>' + escapeHtml(s.name) + '</span><b>' + escapeHtml(normBonus(s.bonus) || '+0') + '</b></button>';
        }).join('') + '</div></div>';
    }

    if ((sh.attacks && sh.attacks.length) || (edit && sh.kind === 'pc')) {
        h += '<div class="side-section"><h5>武器攻击' + (edit ? ' <button class="tt-btn small" data-act="wadd" title="添加一把武器（名称、命中、伤害……）" style="float:right;">＋ 武器</button>' : '') + '</h5>' + (sh.attacks || []).map(function(a, ai) {
            return '<div class="attack-row"><div class="name">' + escapeHtml(a.name) + '</div>' +
                (edit && a.gear == null ? '<button class="tt-btn small" data-act="wedit" data-idx="' + ai + '" title="改名 / 调整命中、伤害等数值 / 删除">✏</button>' : '') +
                (a.gear != null ? '<span class="tt-hint" title="来自装备槽，在装备表格里改">🎒</span>' : '') +
                (a.atk || a.damage ? '<button class="tt-btn small cast-btn" data-act="cast" data-kind="atk" data-idx="' + ai + '" title="选择目标、显示射程并自动结算命中与伤害">⚡</button>' : '') +
                (a.atk ? '<button class="roll-btn" data-d20="' + escapeHtml(a.atk) + '" data-atk="1" data-range="' + escapeHtml((a.props || '') + ' ' + (a.range || '')) +
                    '" data-label="' + escapeHtml(a.name + ' 命中') + '">命中 ' + escapeHtml(a.atk) + '</button>' : '') +
                attackDamageBtns(sh, a) +
                (a.props || a.mastery ? '<div class="tt-hint">' + escapeHtml([a.props, a.mastery ? '精通：' + a.mastery + (weaponMastered(sh, a) ? '' : '（未精通）') : ''].filter(Boolean).join(' · ')) + '</div>' : '') +
                '</div>';
        }).join('') + '</div>';
    }

    if ((sh.casting && sh.casting.length) || (sh.slots && sh.slots.length) || (sh.spells && sh.spells.length)) {
        h += '<div class="side-section"><h5>施法</h5>';
        var castMain = castPick(sh), castMany = (sh.casting || []).length > 1;
        if (castMany) h += '<div class="lobby-row" style="gap:6px;margin:2px 0 6px;"><span class="tt-hint">主施法属性</span>' + (edit ?
            '<select class="tt-select" data-castab style="flex:1;min-width:0;" title="施法时的法术攻击、法术 DC、「+施法属性调整值」都按这一行算"><option value="">自动（按职业：' + escapeHtml(castGuess(sh) || '取 DC 最高') + '）</option>' +
            sh.casting.map(function(c) { return '<option value="' + escapeHtml(c.ability) + '"' + (sh.castAbility === c.ability ? ' selected' : '') + '>' + escapeHtml(c.ability) + '</option>'; }).join('') + '</select>' :
            '<b>' + escapeHtml(castMain ? castMain.ability : '') + '</b>') + '</div>';
        (sh.casting || []).forEach(function(c) {
            var main = castMany && c === castMain;
            h += '<div class="attack-row"' + (castMany && !main ? ' style="opacity:.55;"' : '') + '><div class="name">' + escapeHtml(c.ability) + (main ? ' <span class="tt-hint" style="color:#ffd54f;">★ 主</span>' : '') + '</div><span class="tt-hint">DC ' + escapeHtml(c.dc) + '</span>' +
                '<button class="roll-btn" data-d20="' + escapeHtml(c.atk || '') + '" data-atk="1" data-label="' + escapeHtml(c.ability + '法术攻击') + '">法术攻击 ' +
                escapeHtml(normBonus(c.atk) || '+0') + '</button></div>';
        });
        (sh.slots || []).forEach(function(s, i) {
            h += '<div class="attack-row"><div class="name">' + escapeHtml(s.level) + '环法术位</div><b>' + escapeHtml(s.cur) + ' / ' + escapeHtml(s.max) + '</b>' +
                (edit ? '<button class="tt-btn small" data-act="slot" data-idx="' + i + '" data-delta="-1">用</button><button class="tt-btn small" data-act="slot" data-idx="' + i + '" data-delta="1">回</button>' : '') + '</div>';
        });
        if (sh.spells && sh.spells.length) {
            h += '<div class="spell-chips">' + sh.spells.map(function(s, si) {
                var viper = !preview && isViperSpell(s.name), caster = viper && casterFor(sh);
                var bite = caster && caster.sheet === sh.id && canEdit(caster) && viperLevel(caster);
                return '<span class="spell-pair"><button class="tt-btn small" data-act="spell" data-name="' + escapeHtml(s.name) + '" data-level="' + escapeHtml(String(s.level == null ? '' : s.level).trim()) + '" title="查看法术效果">' +
                    (s.level === '0' || s.level === 0 ? '戏法·' : s.level ? s.level + '环·' : '') + escapeHtml(s.name) + '</button>' +
                    '<button class="tt-btn small cast-btn" data-act="cast" data-kind="spell" data-idx="' + si + '" title="施放：显示范围 / 选择目标并自动结算">⚡</button>' +
                    (viper ? '<button class="tt-btn small" data-act="viper-bite"' + (bite ? '' : ' style="display:none"') + ' title="魔法动作，50 尺，不再扣法术位">毒牙撕咬</button>' : '') + '</span>';
            }).join('') + '</div>';
        }
        h += '</div>';
    }

    if (sh.resources && sh.resources.length) {
        h += '<div class="side-section"><h5>特殊资源</h5>' + sh.resources.map(function(r, i) {
            return '<div class="attack-row"><div class="name">' + escapeHtml(r.name) + '</div><b>' + escapeHtml(r.cur) + ' / ' + escapeHtml(r.max) + '</b>' +
                (edit ? '<button class="tt-btn small" data-act="res" data-idx="' + i + '" data-delta="-1">-</button><button class="tt-btn small" data-act="res" data-idx="' + i + '" data-delta="1">+</button>' : '') + '</div>';
        }).join('') + '</div>';
    }

    if (sh.props && sh.props.length) {
        h += '<div class="side-section">' + sh.props.map(function(p) {
            return '<div class="prop-line"><b>' + escapeHtml(p.label) + '</b> ' + rollify(p.value, p.label) + '</div>';
        }).join('') + '</div>';
    }

    h += modsHtml(sh, edit);
    if (!preview) h += autoStatusHtml(sh) + featsBoxHtml(sh, edit); // 哪些特性已自动化、哪些要手动（tabletop-class2.js）；专长列表（tabletop-feats.js）

    (sh.sections || []).forEach(function(sec, si) {
        h += '<div class="side-section"><h5>' + escapeHtml(sec.title) + '</h5>' + sec.entries.map(function(en, ei) {
            var label = (en.name || sec.title).replace(/。$/, '');
            var multiBtn = /多重攻击|multiattack/i.test(en.name || '') ? '<button class="tt-btn small cast-btn" data-act="multi" data-sec="' + si + '" data-idx="' + ei + '" title="列出这次多重攻击要做的攻击，逐个结算">⚡</button>' : '';
            var starry = !preview && isStarryEntry(sh, en.name);
            return '<div class="entry">' + (multiBtn || (!en.noCast && (starry || entryActionable(en.text)) ? '<button class="tt-btn small cast-btn" data-act="cast" data-kind="entry" data-sec="' + si + '" data-idx="' + ei + '" title="' + (starry ? '选择星座' : '选择目标、显示范围并自动结算') + '">' + (starry ? '选星座' : '⚡') + '</button>' : '')) +
                (en.name ? '<b>' + escapeHtml(en.name.replace(/。$/, '')) + '。</b>' : '') + rollify(en.text, label) + '</div>';
        }).join('') + '</div>';
    });

    if (sh.features && sh.features.length) {
        h += '<div class="side-section"><h5>特性与专长</h5>' + sh.features.map(function(f, fi) {
            var starry = !preview && isStarryEntry(sh, f.name);
            return '<details class="feature"><summary>' + escapeHtml(f.name) + (starry || entryActionable(f.text) ? ' <button class="tt-btn small cast-btn" data-act="cast" data-kind="feat" data-idx="' + fi + '" title="' + (starry ? '选择星座' : '选择目标并自动结算') + '">' + (starry ? '选星座' : '⚡') + '</button>' : '') +
                '</summary><div class="entry-text">' + rollify(f.text, f.name) + '</div></details>';
        }).join('') + '</div>';
    }
    return h + sourceHtml(sh);
}

function sourceHtml(sh) {
    if (!sh.source) return '';
    var text = /^bestiary\//.test(sh.source)
        ? '来源：Owlbear 怪物图鉴插件（不全书翻译）· ' + sh.source.replace(/^bestiary\//, '')
        : '来源：DND5e 不全书 · ' + sh.source.replace(/^topics\//, '').replace(/\.html?$/, '');
    return '<div class="tt-hint" style="margin-top:12px;">' + escapeHtml(text) + '</div>';
}

// ===== 放置棋子 =====
function sizeCells(sh) {
    var text = (sh.size || '') + ' ' + (sh.meta || '');
    for (var i = 0; i < SIZE_CELLS.length; i++) if (text.indexOf(SIZE_CELLS[i][0]) >= 0) return SIZE_CELLS[i][1];
    return 1;
}

// 队伍角色（pc 卡 / pc 的随从）放到地图上：先问服务器它在别的地图上最近的那枚棋子，沿用它的属性、头像、状态、资源和跟随物
function placeSheetToken(sh, asset) {
    if (!sh) return;
    if (sh.kind !== 'pc' && sh.kind !== 'summon') { placeSheetTokenNow(sh, asset, null); return; }
    api('/api/tabletop/carry?room=' + enc(roomId) + '&sheet=' + enc(sh.id) + (isDoor() ? '&name=' + enc(nickname) : ''), 'GET')
        .then(function(d) { placeSheetTokenNow(sh, asset, d && d.token ? d : null); }, function() { placeSheetTokenNow(sh, asset, null); });
}

// 不跟着换地图的字段：位置 / 层级 / 先攻 / 本回合的动作经济和移动 / 隐藏锁定 / 传送门、遭遇这类属于原地图的东西
var CARRY_SKIP = { id: 1, kind: 1, x: 1, y: 1, z: 1, w: 1, h: 1, sheet: 1, follow: 1, owner: 1, hidden: 1, locked: 1, hpPct: 1,
    init: 1, initMod: 1, initRolled: 1, initTie: 1, initHidden: 1, initD20: 1, initB: 1,
    econ: 1, moved: 1, movedKey: 1, turnStart: 1, portal: 1, enc: 1 };

function carryCopy(src, dst) {
    for (var k in src) if (!CARRY_SKIP[k] && src[k] != null) dst[k] = JSON.parse(JSON.stringify(src[k]));
}

// 把来源棋子 d.token 的东西搬到新棋子 it 上（保持 it 的中心，按两张图的格子大小缩放体型）；返回要一起建的跟随物
function carryInto(it, d) {
    var s = d.token, g = gridSize(), ratio = num(d.grid, 0) > 0 ? g / num(d.grid, g) : 1;
    var cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    carryCopy(s, it);
    if (me.gm && !it.owner && s.owner) it.owner = s.owner;
    var w = num(s.w, it.w) * ratio, h = num(s.h, it.h) * ratio;
    it.w = r1(w); it.h = r1(h); it.x = r1(cx - w / 2); it.y = r1(cy - h / 2);
    if (it.gmSize && ratio !== 1) { it.gmSize.w = r1(num(it.gmSize.w, 0) * ratio); it.gmSize.h = r1(num(it.gmSize.h, 0) * ratio); }
    // 别的地图上的人施加的「到它回合为止」/ 擒抱者留在原地图 → 这些状态不带过来
    if (Array.isArray(it.status)) it.status = it.status.filter(function(st) {
        return !(st.by && st.by !== s.id) && !(st.exp && st.exp.id && st.exp.id !== s.id);
    }).map(function(st) { if (st.exp && st.exp.id === s.id) st.exp.id = it.id; return st; });
    if (d.same) return []; // 来源就在这张图上：跟随物已经在了
    var scx = num(s.x, 0) + num(s.w, 0) / 2, scy = num(s.y, 0) + num(s.h, 0) / 2, out = [], z = it.z;
    (d.followers || []).forEach(function(f) {
        if (f.kind === 'draw' && !me.gm && !roomSetting('playerDraw', true)) return;
        if (f.kind === 'token' && f.sheet && sortedItems().some(function(t) { return t.kind === 'token' && t.sheet === f.sheet; })) return; // 这张图上已经有它了
        var c = { id: genId(), kind: f.kind };
        carryCopy(f, c);
        c.follow = it.id;
        c.x = r1(cx + (num(f.x, 0) - scx) * ratio);
        c.y = r1(cy + (num(f.y, 0) - scy) * ratio);
        ['w', 'h', 'r'].forEach(function(k) { if (c[k] != null) c[k] = r1(num(c[k], 0) * ratio); });
        if (Array.isArray(c.points) && ratio !== 1) c.points = c.points.map(function(p) { return [r1(p[0] * ratio), r1(p[1] * ratio)]; });
        if (c.zone) {
            if (c.zone.caster === s.id) c.zone.caster = it.id;
            if (c.zone.conc === s.id) c.zone.conc = it.id;
            delete c.zone.hits;
        }
        c.z = f.kind === 'token' ? ++z : num(f.z, 0);
        if (f.owner && me.gm) c.owner = f.owner;
        out.push(c);
    });
    return out;
}

function placeSheetTokenNow(sh, asset, carry) {
    asset = asset || sh.tokenImg || '';
    var g = gridSize(), cells = sizeCells(sh), w = g * cells;
    var c = toWorld(canvas.clientWidth / 2, canvas.clientHeight / 2);
    var pos = snapToGrid(c.x - w / 2, c.y - w / 2);
    var same = sortedItems().filter(function(it) { return it.sheet === sh.id; }).length;
    var it = { id: genId(), kind: 'token', x: pos.x, y: pos.y, w: w, h: w, circle: true, sheet: sh.id, z: nextZ(),
        color: sh.kind === 'pc' ? '#1e88e5' : '#c62828', label: sh.name + (sh.kind !== 'pc' && same ? ' ' + (same + 1) : '') };
    if (asset) { it.asset = asset; it.circle = false; } // 怪物图鉴的头像本身就是圆形棋子图
    avatarApplySheet(sh, it); // 角色卡上设过头像：用它的裁剪 / 形状 / 边框（tabletop-avatar.js）
    sheetTokenExtras(sh, it);
    if (it.fp) { it.w = it.h = it.fp * g; it.x = pos.x + (w - it.w) / 2; it.y = pos.y + (w - it.h) / 2; }
    var max = sh.hp ? num(sh.hp.max, 0) : 0;
    if (max > 0) { it.hpMax = max; it.hp = num(sh.hp.cur, max); }
    if (sh.hp && num(sh.hp.temp, 0) > 0) it.hpTemp = num(sh.hp.temp, 0);
    if (me.gm && sh.kind === 'pc' && sh.owner) it.owner = sh.owner;
    summonPlaceAdjust(sh, it);
    var extra = carry ? carryInto(it, carry) : [];
    if (carry) { if (me.gm && carry.token.hidden) it.hidden = true; } // 从别的地图带过来：原来公开就公开
    else if (me.gm && gmPref('ttPlaceHidden', true) && !it.owner && sh.kind !== 'summon') it.hidden = true; // GM 从资料拉出来的棋子默认先对玩家隐藏（已分配给玩家的角色除外）
    var joining = me.gm && combatState() && sh.kind !== 'item' && canEnterInitiative(it);
    var prevTok = sortedItems().filter(function(t) { return t.sheet === sh.id && t.kind === 'token'; })[0];
    if (prevTok && prevTok.manualInit) it.manualInit = true; // 同一角色的其他棋子设了自己掷先攻
    if (prevTok && prevTok.manualSave) it.manualSave = true;
    if (joining) { it.init = 0; it.initTie = Math.random(); }
    createItems([it].concat(extra));
    if (joining && !it.manualInit) setTimeout(function() { rollInit([it.id]); }, 600); // 战斗中放下的单位自动掷先攻加入
    else if (joining) sendFx({ t: 'initask' }); // 自己掷先攻的角色：提示玩家
    setTool('select');
    selectOnly([it.id]);
    if (carry) {
        notice('已放置「' + it.label + '」：沿用了它在「' + (carry.sceneName || '其他场景') + '」' + (carry.same ? '（本场景）' : '') + '的血量、状态、资源和头像' +
            (extra.length ? '，' + extra.length + ' 个跟随物（光环 / 跟随的棋子）也一起带过来了' : ''), false, 6000);
        return;
    }
    notice('已放置「' + it.label + '」' + (it.hidden ? '（对玩家隐藏，在属性面板取消勾选「对玩家隐藏」即可公开）' : '') + '，可在属性面板「🖼 换头像 / 调整」里换头像', false, 5000);
}

// ===== Excel 人物卡 =====
function importXlsx(input) {
    var file = input.files[0];
    input.value = '';
    if (!file) return;
    var fd = new FormData();
    fd.append('file', file);
    notice('正在解析 ' + file.name + '...');
    api('/api/tabletop/charsheet', 'POST', fd).then(function(data) {
        var sh = data.sheet;
        // 同名且属于自己的角色卡：直接更新（升级后重新导入）
        var existing = Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(x) {
            return x.kind === 'pc' && x.name === sh.name && canEditSheet(x);
        })[0];
        if (!existing) { sh.id = genId(); importSheet(sh); return; }
        ttAsk({ title: '导入角色卡', text: '已经有角色「' + sh.name + '」了。', cancel: '取消导入',
            choices: [{ label: '用新文件覆盖更新这张卡', value: 'over' }, { label: '另建一张新卡', value: 'new' }] }).then(function(v) {
            if (!v) return;
            var old = v === 'over' ? JSON.parse(JSON.stringify(existing)) : null;
            if (old && !sh.subclass && old.subclass) sh.subclass = old.subclass; // 卡上没写子职：保留手动填的
            sh.id = v === 'over' ? existing.id : genId();
            importSheet(sh, old);
        });
    }).catch(apiError);
}

function importSheet(sh, old) {
    if (!sh) return;
    sh = JSON.parse(JSON.stringify(sh));
    if (!sh.id || !/^[A-Za-z0-9_-]{1,40}$/.test(sh.id)) sh.id = genId();
    if (sheets[sh.id] && sheets[sh.id].kind !== sh.kind) sh.id = genId();
    op({ op: 'sheet', sheet: sh }).then(function(ok) {
        if (!ok) return;
        if (!sheets[sh.id]) sheets[sh.id] = sh; // 等服务器回显前先显示
        if (old) sheetReimportSync(old, sh); // 覆盖更新：棋子的血量上限 / AC / 资源跟着变，报告新特性（tabletop-class2.js）
        else notice('已导入「' + sh.name + '」');
        openSheet(sh.id, '');
    });
}

// ===== 不全书图鉴 =====
function openLookup(q) {
    var back = sheetView.mode === 'lookup' ? sheetView.back : JSON.parse(JSON.stringify({ mode: sheetView.mode, id: sheetView.id, tokenId: sheetView.tokenId }));
    sheetView = { mode: 'lookup', back: back.mode === 'preview' ? { mode: 'list' } : back };
    switchPane('sheets');
    if (q) { lookup.q = q; lookup.page = null; if ($('lkQ')) $('lkQ').value = q; runLookup(); } // 图鉴页已打开时输入框里是旧词
    renderSheets();
}

function lookupCategory(path) {
    if (/怪物图鉴|生物|怪物/.test(path)) return 'monster';
    if (/法术/.test(path)) return 'spell';
    if (/魔法物品|宝藏|装备|物品/.test(path)) return 'item';
    return 'other';
}

function lookupHtml() {
    var h = '<div class="sheet-head"><button class="tt-btn small" data-act="back">←</button><div class="title"><div class="name">📖 不全书图鉴</div>' +
        '<div class="sub">数据来自 5echm.kagangtuya.top（DND5e 不全书）</div></div></div>';
    if (lookup.page) return h + lookupPageHtml();
    h += '<div class="dice-row"><input class="tt-input" id="lkQ" placeholder="怪物 / 物品 / 法术名，如：地精、成年红龙、治疗药水" value="' + escapeHtml(lookup.q) + '">' +
        '<button class="tt-btn primary" data-act="search">搜索</button></div>';
    h += '<div class="filter-row">' + [['all', '全部'], ['monster', '怪物'], ['item', '物品'], ['spell', '法术']].map(function(f) {
        return '<button class="tt-btn small' + (lookup.filter === f[0] ? ' active' : '') + '" data-act="lkfilter" data-filter="' + f[0] + '">' + f[1] + '</button>';
    }).join('') + '</div>';
    if (me.gm && (lookup.monsters || lookup.mLoading) && (lookup.filter === 'all' || lookup.filter === 'monster')) h += bestiaryHtml();
    if (lookup.loading) h += '<div class="tt-hint">加载中...</div>';
    else if (lookup.results) {
        var list = lookup.results.filter(function(r) { return lookup.filter === 'all' || lookupCategory(r.path) === lookup.filter; });
        if (!list.length) h += '<div class="tt-hint">没有找到结果</div>';
        h += list.map(function(r) {
            var parts = r.path.replace(/^topics\//, '').split('/');
            return '<div class="sheet-row"><div class="info" data-act="lkpage" data-path="' + escapeHtml(r.path) + '" data-title="' + escapeHtml(r.title) + '">' +
                '<div class="name">' + escapeHtml(r.title) + '</div><div class="sub">' + escapeHtml(parts.slice(0, -1).join(' / ')) + '</div></div></div>';
        }).join('');
    }
    h += '<div class="side-section" style="margin-top:16px;"><h5>或粘贴文本</h5>' +
        '<textarea class="tt-input" id="lkPaste" rows="5" style="width:100%;" placeholder="从任意网页 / 文档复制一段怪物数据或物品描述粘贴到这里"></textarea>' +
        '<button class="tt-btn" data-act="lkpaste" style="margin-top:6px;">解析文本</button></div>';
    return h;
}

function lookupPageHtml() {
    var p = lookup.page;
    var h = '<div class="lobby-row" style="gap:6px;"><button class="tt-btn small" data-act="lkback">← 搜索结果</button><b>' + escapeHtml(p.title) + '</b></div>';
    if (p.loading) return h + '<div class="tt-hint">正在获取页面...</div>';
    if (!p.entries.length) return h + '<div class="tt-hint">这个页面里没有识别出怪物数据或物品条目。</div>';
    return h + p.entries.map(function(en, i) {
        return '<div class="sheet-row"><div class="info" data-act="lkview" data-idx="' + i + '"><div class="name">' +
            (en.kind === 'monster' ? '👹 ' : '📜 ') + escapeHtml(en.name) + '</div><div class="sub">' + escapeHtml(sheetSub(en).slice(0, 60)) + '</div></div>' +
            '<button class="tt-btn small" data-act="lkview" data-idx="' + i + '">查看</button>' +
            (me.gm ? '<button class="tt-btn small primary" data-act="lkimport" data-idx="' + i + '">导入</button>' : '') + '</div>';
    }).join('');
}

function runLookup() {
    var el = $('lkQ');
    if (el) lookup.q = el.value.trim();
    if (!lookup.q) return;
    lookup.loading = true;
    lookup.page = null;
    renderSheets();
    var q = lookup.q;
    if (me.gm) searchBestiary(q);
    api('/api/tabletop/5e/search?q=' + enc(q), 'GET').then(function(data) {
        var results = (data.results || []).map(function(r) { return { title: r.title || r.rawTitle, path: r.path }; })
            .filter(function(r) { return r.path && /^topics\//.test(r.path) && !is2014Core(r.path); });
        if (results.length || lookup.q !== q) return results;
        // 法术没有独立页面（按环阶放在一起），标题搜不到时去法术详述里找
        return findSpell(q, '').then(function(spell) {
            if (spell && lookup.q === q) lookup.page = { path: spell.source, title: spell.name, loading: false, entries: [spell] };
            return results;
        });
    }).then(function(results) {
        lookup.loading = false;
        lookup.results = results || [];
        renderSheets();
    }).catch(function(e) { lookup.loading = false; renderSheets(); apiError(e); });
}

// ===== 判定修正（反射闪避、豁免加值 / 优势、额外抗性免疫、状态免疫、额外 AC）=====
// 服务器结算行动时用（backend/tabletop_traits.go）：角色卡上按名字自动识别的特性 + 这里手动加的修正 + 狂暴 / 石化等状态。
// AUTO_TRAITS 要和 tabletop_traits.go 的 ttAutoTraits 保持一致（这里只用来显示）。
var MOD_TYPES = { evasion: '反射闪避', save: '豁免加值', saveAdv: '豁免优势', resist: '伤害抗性', immune: '伤害免疫', vuln: '伤害易伤', condImmune: '状态免疫', ac: '额外 AC' };
var MOD_FIELDS = { evasion: [], save: ['ab', 'v'], saveAdv: ['ab', 'vs'], resist: ['dt', 'nm'], immune: ['dt', 'nm'], vuln: ['dt'], condImmune: ['id'], ac: ['v'] };
var SPELL_SCHOOLS = ['防护', '咒法', '预言', '附魔', '塑能', '幻术', '死灵', '变化'];
var COND_IDS = ['blinded', 'charmed', 'deafened', 'exhaustion', 'frightened', 'grappled', 'incapacitated', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained', 'stunned', 'unconscious'];
var COND_CN = { '目盲': 'blinded', '魅惑': 'charmed', '耳聋': 'deafened', '力竭': 'exhaustion', '恐慌': 'frightened', '恐惧': 'frightened', '受擒': 'grappled', '擒抱': 'grappled',
    '失能': 'incapacitated', '隐形': 'invisible', '麻痹': 'paralyzed', '石化': 'petrified', '中毒': 'poisoned', '倒地': 'prone', '束缚': 'restrained', '震慑': 'stunned', '昏迷': 'unconscious' };
var AUTO_TRAITS = [
    { names: ['反射闪避', '引导闪避', 'evasion', 'leadingevasion'], skip: ['戒指', 'ring'], desc: '敏捷豁免的半伤效果：成功不受伤害，失败只受一半（失能时无效）' },
    { names: ['闪避'], exact: true, desc: '敏捷豁免的半伤效果：成功不受伤害，失败只受一半（失能时无效）' },
    { names: ['侏儒魔法抗性', '侏儒狡黠', 'gnomishcunning', 'gnomishmagicresistance'], desc: '智力、感知、魅力豁免优势（正文写了「对抗魔法」等就只在那时）', scope: true },
    { names: ['魔法抗性', 'magicresistance'], skip: ['侏儒', 'gnomish'], desc: '豁免优势，按正文识别范围（默认：对抗法术和魔法效应）', scope: true },
    { names: ['危机感应', 'dangersense'], desc: '敏捷豁免优势（失能时无效）' },
    { names: ['矮人体魄', '矮人抗性', '矮人韧性', 'dwarvenresilience'], desc: '毒素抗性；避免中毒的豁免优势' },
    { names: ['妖精血统', '精类血统', 'feyancestry'], desc: '避免魅惑的豁免优势' },
    { names: ['勇气', 'brave'], exact: true, desc: '避免恐慌的豁免优势' },
    { names: ['勇气灵光', '勇气光环', 'auraofcourage'], desc: '免疫恐慌' },
    { names: ['守护灵光', '守护光环', 'auraofprotection'], desc: '自己的豁免 + 魅力调整值（至少 +1）' },
    { names: ['传奇抗性', 'legendaryresistance'], desc: '豁免失败时提示可用传奇抗性' }
];

function traitKey(name) {
    return String(name || '').replace(/[（(\[【].*?[）)\]】]|[\s·・。．.，,：:0-9\/／]+/g, '').toLowerCase();
}
function traitMatch(key, names, exact) {
    return (names || []).some(function(n) {
        if (exact) return key === n || key.replace(/[\x00-\x7f]+$/, '') === n;
        return key.indexOf(n) >= 0;
    });
}

// 自动识别：[{name, desc, off, fixed}]
function autoMods(sh) {
    var out = [], names = [];
    (sh.features || []).forEach(function(f) { if (f.name) names.push(f.name); });
    (sh.sections || []).forEach(function(sec) { (sec.entries || []).forEach(function(e) { if (e.name) names.push(e.name); }); });
    var off = {};
    (sh.modsOff || []).forEach(function(n) { off[traitKey(n)] = true; });
    names.forEach(function(n) {
        var key = traitKey(n);
        AUTO_TRAITS.forEach(function(r) {
            if (traitMatch(key, r.names, r.exact) && !traitMatch(key, r.skip, false))
                out.push({ name: n.replace(/。$/, '').trim(), desc: r.desc, off: !!off[key] });
        });
    });
    (sh.props || []).forEach(function(p) {
        var label = p.label || '', value = p.value || '';
        if (label.indexOf('免疫') >= 0) {
            var cs = Object.keys(COND_CN).filter(function(cn) { return value.indexOf(cn) >= 0; });
            if (cs.length) out.push({ name: '免疫栏', desc: '状态免疫：' + cs.join('、'), fixed: true });
        } else if (label === '优势') {
            value.split(/[、，,；;]/).forEach(function(part) {
                if (part.indexOf('豁免') >= 0) out.push({ name: '优势栏', desc: part.trim(), fixed: true });
            });
        }
    });
    return out;
}

function modDesc(m) {
    var ab = m.ab && ABILITY_NAMES[m.ab] ? ABILITY_NAMES[m.ab] : '所有';
    var cond = function(id) { return (STATUS_BY_ID[id] || {}).name || id; };
    switch (m.t) {
    case 'evasion': return '反射闪避';
    case 'save': return ab + '豁免 ' + (m.v >= 0 ? '+' : '') + m.v;
    case 'saveAdv': return ab + '豁免优势' + (m.vs === 'spell' ? '（对抗法术）' : m.vs === 'magic' ? '（对抗法术和魔法效应）' :
        /^school:/.test(m.vs || '') ? '（对抗' + m.vs.slice(7) + '学派法术）' : m.vs ? '（避免' + cond(m.vs) + '）' : '');
    case 'resist': case 'immune': case 'vuln': return (m.nm ? '非魔法' : '') + (m.dt || '?') + MOD_TYPES[m.t].replace('伤害', '');
    case 'condImmune': return '免疫' + cond(m.id);
    case 'ac': return 'AC ' + (m.v >= 0 ? '+' : '') + m.v;
    }
    return m.t;
}

function modsHtml(sh, edit) {
    var auto = autoMods(sh), mods = Array.isArray(sh.mods) ? sh.mods : [];
    if (!auto.length && !mods.length && !edit) return '';
    var h = '<div class="side-section mods-box"><h5>判定修正 <span class="tt-hint">结算攻击 / 豁免 / 伤害时自动生效，日志里会注明</span></h5>';
    if (auto.length && !hintOn('autoTraits')) h += '<div class="tt-hint" style="color:#ffb74d;">房间设置里「按特性名自动识别判定修正」关着：下面标「自动」的不会生效，请按特性说明手动处理（手动加的照常生效）</div>';
    auto.forEach(function(m) {
        h += '<div class="mod-row' + (m.off ? ' off' : '') + '"><span class="mod-tag auto">自动</span><b>' + escapeHtml(m.name) + '</b> <span class="tt-hint">' + escapeHtml(m.desc) + '</span>' +
            (edit && !m.fixed ? '<button class="tt-btn small" data-act="' + (m.off ? 'modon' : 'modoff') + '" data-name="' + escapeHtml(m.name) + '" title="' +
                (m.off ? '重新启用' : '停用（角色卡上的数值已经算进去了 / 识别错了）') + '">' + (m.off ? '启用' : '停用') + '</button>' : '') + '</div>';
    });
    mods.forEach(function(m, i) {
        h += '<div class="mod-row"><span class="mod-tag">手动</span><b>' + escapeHtml(modDesc(m)) + '</b>' + (m.name ? ' <span class="tt-hint">' + escapeHtml(m.name) + '</span>' : '') +
            (edit ? '<button class="tt-btn small" data-act="moddel" data-idx="' + i + '" title="删除">✕</button>' : '') + '</div>';
    });
    if (edit) {
        var abOpts = '<option value="">所有</option>' + Object.keys(ABILITY_NAMES).map(function(k) { return '<option value="' + k + '">' + ABILITY_NAMES[k] + '</option>'; }).join('');
        var condName = function(id) { return escapeHtml((STATUS_BY_ID[id] || {}).name || id); };
        var dts = ['物理', '全部'].concat(DMG_TYPES.split('|').filter(function(d, i, arr) { return d !== '暗蚀' && arr.indexOf(d) === i; }));
        h += '<div class="mod-form" id="mdForm"><select class="tt-select" id="mdT">' + Object.keys(MOD_TYPES).map(function(k) { return '<option value="' + k + '">' + MOD_TYPES[k] + '</option>'; }).join('') + '</select>' +
            '<select class="tt-select" id="mdAb" data-f="ab" title="哪个属性的豁免" style="display:none">' + abOpts + '</select>' +
            '<select class="tt-select" id="mdVs" data-f="vs" title="什么时候有优势" style="display:none"><option value="">总是</option><option value="spell">对抗法术</option><option value="magic">对抗法术和魔法效应</option>' +
                SPELL_SCHOOLS.map(function(s) { return '<option value="school:' + s + '">对抗' + s + '学派法术</option>'; }).join('') +
                COND_IDS.map(function(id) { return '<option value="' + id + '">避免' + condName(id) + '</option>'; }).join('') + '</select>' +
            '<input class="tt-input narrow" id="mdV" data-f="v" type="number" min="-10" max="10" value="1" title="加值" style="display:none">' +
            '<select class="tt-select" id="mdDt" data-f="dt" title="伤害类型（物理 = 钝击、穿刺、挥砍）" style="display:none">' + dts.map(function(d) { return '<option>' + d + '</option>'; }).join('') + '</select>' +
            '<label data-f="nm" style="display:none" title="只对非魔法攻击有效（如「非魔法攻击造成的钝击、穿刺、挥砍伤害」）"><input type="checkbox" id="mdNm"> 仅非魔法</label>' +
            '<select class="tt-select" id="mdId" data-f="id" style="display:none">' + COND_IDS.map(function(id) { return '<option value="' + id + '">' + condName(id) + '</option>'; }).join('') + '</select>' +
            '<input class="tt-input" id="mdName" placeholder="来源（如 防护斗篷）" maxlength="20">' +
            '<button class="tt-btn small primary" data-act="modadd">添加</button></div>' +
            '<div class="tt-hint">装备 / 天赋 / 法术给的修正：只加角色卡数值里还没算进去的（比如人物卡的豁免已经含防护斗篷 +1，就别再加）</div>';
    }
    return h + '</div>';
}

function syncModForm() {
    var t = $('mdT'), form = $('mdForm');
    if (!t || !form) return;
    var need = MOD_FIELDS[t.value] || [];
    form.querySelectorAll('[data-f]').forEach(function(el) { el.style.display = need.indexOf(el.dataset.f) >= 0 ? '' : 'none'; });
}

function saveSheetMods(sh, mods, modsOff) {
    var upd = { id: sh.id };
    if (mods) { sh.mods = mods; upd.mods = mods.length ? mods : null; }
    if (modsOff) { sh.modsOff = modsOff; upd.modsOff = modsOff.length ? modsOff : null; }
    op({ op: 'sheet', sheet: upd });
    renderSheets();
}

function addSheetMod(sh) {
    if (!sh || !canEditSheet(sh) || !$('mdT')) return;
    var t = $('mdT').value, m = { t: t }, need = MOD_FIELDS[t] || [];
    if (need.indexOf('ab') >= 0 && $('mdAb').value) m.ab = $('mdAb').value;
    if (need.indexOf('vs') >= 0 && $('mdVs').value) m.vs = $('mdVs').value;
    if (need.indexOf('v') >= 0) {
        m.v = Math.max(-10, Math.min(10, parseInt($('mdV').value, 10) || 0));
        if (!m.v) { notice('加值不能是 0', true); return; }
    }
    if (need.indexOf('dt') >= 0) m.dt = $('mdDt').value;
    if (need.indexOf('nm') >= 0 && $('mdNm').checked) m.nm = true;
    if (need.indexOf('id') >= 0) m.id = $('mdId').value;
    var name = $('mdName').value.trim().slice(0, 20);
    if (name) m.name = name;
    var list = (Array.isArray(sh.mods) ? sh.mods : []).slice(0, 29);
    list.push(m);
    saveSheetMods(sh, list);
}

function delSheetMod(sh, idx) {
    if (!sh || !canEditSheet(sh) || !Array.isArray(sh.mods)) return;
    var list = sh.mods.slice();
    list.splice(idx, 1);
    saveSheetMods(sh, list);
}

function toggleAutoMod(sh, name, off) {
    if (!sh || !canEditSheet(sh) || !name) return;
    var key = traitKey(name);
    var list = (Array.isArray(sh.modsOff) ? sh.modsOff : []).filter(function(n) { return traitKey(n) !== key; });
    if (off) list.push(name);
    saveSheetMods(sh, null, list);
}

// ===== 怪物一键部署（5e.kiwee.top 中文 5etools，Owlbear 怪物图鉴插件同款数据）=====
// 搜到后点「部署」：服务器把怪物转成怪物卡、下载棋子头像和立绘存进房间，棋子放到镜头中心（GM 默认对玩家隐藏）
function searchBestiary(q) {
    lookup.mLoading = true;
    api('/api/tabletop/5e/bestiary?q=' + enc(q), 'GET').then(function(data) {
        if (lookup.q !== q) return;
        lookup.mLoading = false;
        lookup.monsters = data.results || [];
        lookup.mMore = !!data.loading;
        renderSheets();
    }).catch(function() { lookup.mLoading = false; lookup.monsters = []; renderSheets(); });
}

function bestiaryHtml() {
    var h = '<div class="side-section bestiary-box"><h5>👹 怪物（一键部署到镜头中心' + (gmPref('ttPlaceHidden', true) ? '，默认对玩家隐藏' : '') + '）</h5>';
    if (lookup.mLoading) return h + '<div class="tt-hint">正在查找怪物…</div></div>';
    var list = lookup.monsters || [];
    if (!list.length) h += '<div class="tt-hint">怪物图鉴里没有找到' + (lookup.mMore ? '（其他书目还在后台加载，稍后再搜一次）' : '') + '</div>';
    h += list.slice(0, 12).map(function(m) {
        var own = Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(s) { return s.source === 'bestiary/' + m.key; })[0];
        return '<div class="sheet-row"><div class="info"><div class="name">' + escapeHtml(m.name) + (m.en && m.en !== m.name ? ' <span class="tt-hint">' + escapeHtml(m.en) + '</span>' : '') + '</div>' +
            '<div class="sub">' + escapeHtml([m.size, m.type, m.cr ? 'CR ' + m.cr : '', m.source].filter(Boolean).join(' · ')) + (m.token ? ' · 有头像' : '') + (m.art ? ' · 有立绘' : '') +
            (own ? ' · 房间里已有怪物卡' : '') + '</div></div>' +
            '<button class="tt-btn small primary" data-act="deploy" data-key="' + escapeHtml(m.key) + '" data-art="' + (m.art ? 1 : 0) + '" title="放到当前镜头中心' + (own ? '（沿用房间里已有的怪物卡）' : '') + '">部署</button></div>';
    }).join('');
    if (list.length > 12) h += '<div class="tt-hint">还有 ' + (list.length - 12) + ' 个结果，输入更完整的名字缩小范围</div>';
    if (lookup.mMore && list.length) h += '<div class="tt-hint">其他书目还在后台加载，结果可能不全</div>';
    return h + '</div>';
}

function deployMonster(key, btn) {
    if (!me.gm || !key) return;
    // 房间里已有这只怪的卡：直接再放一个棋子（不重复下载、不重复建卡）
    var own = Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(s) { return s.source === 'bestiary/' + key; })[0];
    if (own && own.tokenImg && (own.portrait || !btn || btn.dataset.art !== '1')) { placeSheetToken(own); return; }
    if (btn) { btn.disabled = true; btn.textContent = '部署中…'; }
    api('/api/tabletop/5e/deploy?room=' + enc(roomId), 'POST', { key: key }).then(function(data) {
        var sh = data.sheet;
        if (!sh) throw new Error('没有拿到怪物数据');
        if (own) { // 旧卡没有头像 / 立绘：补上
            var upd = { id: own.id };
            if (data.token) upd.tokenImg = data.token;
            if (data.art && !own.portrait) upd.portrait = data.art;
            op({ op: 'sheet', sheet: upd });
            own.tokenImg = data.token || own.tokenImg; if (data.art && !own.portrait) own.portrait = data.art;
            placeSheetToken(own, data.token);
            return;
        }
        sh.id = genId();
        return op({ op: 'sheet', sheet: sh }).then(function(ok) {
            if (!ok) return;
            if (!sheets[sh.id]) sheets[sh.id] = sh; // 等服务器回显前先用
            placeSheetToken(sheets[sh.id], data.token);
            renderSheets();
        });
    }).catch(apiError).then(function() { if (btn) { btn.disabled = false; btn.textContent = '部署'; } });
}

// ===== 整本导入（GM）：一本书 / 模组里的全部怪物和 NPC 一次导成怪物卡 =====
// 书目来自 GET /5e/bestiary?books=1，一本书的怪物来自 ?source=SRC（不按英文名合并，同名的也是这本书的版本）。
// 逐个调用 /5e/deploy（服务器下载棋子头像、立绘并登记到房间），建成怪物卡但不放到地图上；
// 房间里已有同一只（sheet.source = 'bestiary/<key>'）的跳过。
var bookImp = { books: null, loading: false, more: false, filter: '', src: '', list: null, running: false, stop: false, done: 0, total: 0, made: 0, skipped: 0, failed: [], cur: '' };

// ===== 服务器上的 DnD 资源文件夹（管理员）：大小、一次全部下载（backend/dnd_mirror.go） =====
var dndRes = { st: null, loading: false, timer: null };
function dndResHtml() {
    if (!currentUser || currentUser.role !== 'admin') return '';
    var s = dndRes.st, h = '<div class="side-section" id="dndRes"><h5>📦 服务器资源 <span class="tt-hint">（只有管理员看得到）</span></h5>';
    if (!s) { if (!dndRes.loading) dndResLoad(); return h + '<div class="tt-hint">读取中…</div></div>'; }
    var sz = s.sizes || {}, row = function(k, label) {
        var x = sz[k] || {};
        return '<div class="tt-hint">' + label + '：' + formatSize(x.bytes || 0) + '（' + (x.files || 0) + ' 个文件）</div>';
    };
    h += '<div class="tt-hint" style="margin-bottom:4px;">跑团用到的 DnD 资源都存在服务器的 <code>' + escapeHtml(String(s.dir || 'dnd').split(/[\\/]/).pop()) + '/</code> 文件夹里，用过一次就留下，原站打不开也照样能用。</div>' +
        row('rules', '规则库 rules/') + row('5etools', '怪物数据、头像、立绘 5etools/') + row('bqs', '不全书页面 bqs/') +
        (s.disk ? '<div class="tt-hint">服务器磁盘剩余 ' + formatSize(s.disk.free || 0) + ' / ' + formatSize(s.disk.total || 0) + '</div>' : '');
    if (s.running) {
        h += '<div class="bk-progress" style="margin-top:6px;"><div class="bar" style="width:' + Math.round((s.done || 0) / Math.max(1, s.total || 0) * 100) + '%"></div></div>' +
            '<div class="tt-hint">' + escapeHtml(s.phase || '') + ' ' + (s.done || 0) + ' / ' + (s.total || 0) + (s.tokens ? '（头像 ' + s.tokens + ' 个、立绘 ' + s.arts + ' 张）' : '') + ' · 新下载 ' + (s.got || 0) + '（' + formatSize(s.bytes || 0) + '）· 已有 ' + (s.have || 0) + (s.fail ? ' · 失败 ' + s.fail : '') + '</div>' +
            '<button class="tt-btn small danger" data-act="dndstop">停止</button>';
    } else {
        if (s.finished && s.started && String(s.finished) > String(s.started))
            h += '<div class="tt-hint" style="margin-top:6px;">上次：' + escapeHtml(s.phase || '') + (s.err ? '（' + escapeHtml(s.err) + '）' : '') + ' · 新下载 ' + (s.got || 0) + '（' + formatSize(s.bytes || 0) + '）· 已有 ' + (s.have || 0) + (s.fail ? ' · 失败 ' + s.fail + '：' + escapeHtml((s.failed || []).slice(0, 5).join('、')) : '') + '</div>';
        h += '<button class="tt-btn small" data-act="dndget" style="margin-top:6px;" title="把 5etools 镜像里所有书的怪物数据、棋子头像、立绘下载到服务器：先下数据和头像，再下立绘；全部约 1 GB 多（头像就占大半）；已经有的跳过，随时可以停，下次接着下">⬇ 怪物资源全部下载到服务器</button>' +
            '<div class="tt-hint">顺序：怪物数据 → 头像 → 立绘。立绘比较大，中途停下也不影响已经下好的。</div>';
    }
    return h + '</div>';
}
function dndResLoad(action) {
    if (!currentUser || currentUser.role !== 'admin') return;
    dndRes.loading = true;
    clearTimeout(dndRes.timer);
    (action ? api('/api/tabletop/5e/mirror', 'POST', { action: action }) : api('/api/tabletop/5e/mirror', 'GET')).then(function(d) {
        dndRes.st = d;
        var el = $('dndRes');
        if (el) el.outerHTML = dndResHtml();
        if (d.running && sheetView.mode === 'books') dndRes.timer = setTimeout(function() { if ($('dndRes')) dndResLoad(); }, 1500);
    }).catch(apiError).then(function() { dndRes.loading = false; });
}

function openBooks() {
    sheetView = { mode: 'books', back: sheetView };
    if (!bookImp.books && !bookImp.loading) {
        bookImp.loading = true;
        api('/api/tabletop/5e/bestiary?books=1', 'GET').then(function(d) {
            bookImp.books = d.books || [];
            bookImp.more = !!d.loading;
        }).catch(apiError).then(function() { bookImp.loading = false; renderSheets(); });
    }
    renderSheets();
}

function bookOwnSheet(key) {
    return Object.keys(sheets).map(function(id) { return sheets[id]; }).filter(function(s) { return s.source === 'bestiary/' + key; })[0];
}
// 已有、而且是完整的（有属性）：跳过；旧版导入不全的（没有属性）重新导一次补上
function bookHave(key) { var o = bookOwnSheet(key); return !!(o && Array.isArray(o.abilities) && o.abilities.length); }

function bookListRows() {
    var f = bookImp.filter.trim().toLowerCase();
    var list = (bookImp.books || []).filter(function(b) {
        return !f || (b.name + ' ' + (b.en || '') + ' ' + b.source).toLowerCase().indexOf(f) >= 0;
    });
    if (!list.length) return '<div class="tt-hint">没有找到这本书</div>';
    return list.slice(0, 60).map(function(b) {
        return '<div class="sheet-row"><div class="info"><div class="name">' + escapeHtml(b.name) + '</div>' +
            '<div class="sub">' + escapeHtml([b.en, b.source].filter(Boolean).join(' · ')) + (b.count ? ' · ' + b.count + ' 个怪物' : bookImp.more ? ' · 还在加载' : '') + '</div></div>' +
            '<button class="tt-btn small" data-act="bkpick" data-src="' + escapeHtml(b.source) + '">选择</button></div>';
    }).join('') + (list.length > 60 ? '<div class="tt-hint">还有 ' + (list.length - 60) + ' 本，输入书名缩小范围</div>' : '');
}

function pickBook(src) {
    if (bookImp.running) return;
    bookImp.src = src;
    bookImp.list = null;
    bookImp.done = bookImp.total = bookImp.made = bookImp.skipped = 0;
    bookImp.failed = [];
    renderSheets();
    api('/api/tabletop/5e/bestiary?source=' + enc(src), 'GET').then(function(d) {
        if (bookImp.src === src) bookImp.list = d.results || [];
    }).catch(function(e) { apiError(e); bookImp.src = ''; }).then(renderSheets);
}

function booksHtml() {
    var h = '<div class="sheet-head"><button class="tt-btn small" data-act="back">←</button><div class="title"><div class="name">📚 整本导入</div>' +
        '<div class="sub">把一本书 / 模组里的全部怪物和 NPC 导成怪物卡（带棋子头像和立绘），之后在列表里点「放置」上地图</div></div></div>';
    if (!bookImp.src) {
        if (bookImp.loading || !bookImp.books) return h + '<div class="tt-hint">正在读取书目…</div>';
        h += '<input class="tt-input" id="bkFilter" placeholder="搜书名，如 破碎方尖碑、凡戴尔、施特拉德、PaBTSO" value="' + escapeHtml(bookImp.filter) + '" style="width:100%;margin-bottom:6px;">';
        if (bookImp.more) h += '<div class="tt-hint">部分书目还在后台加载，怪物数量可能暂时显示不出来；选中后会现读这本书</div>';
        return h + '<div class="side-section" id="bkList">' + bookListRows() + '</div>' + dndResHtml();
    }
    var book = (bookImp.books || []).filter(function(b) { return b.source === bookImp.src; })[0] || { name: bookImp.src, source: bookImp.src };
    h += '<div class="side-section"><h5>' + escapeHtml(book.name) + ' <span class="tt-hint">' + escapeHtml(book.source) + '</span></h5>';
    if (!bookImp.list) return h + '<div class="tt-hint">正在读取这本书的怪物…</div></div>';
    var list = bookImp.list, have = list.filter(function(m) { return bookHave(m.key); }).length;
    var nRef = list.filter(function(m) { return m.ref; }).length, nOld = list.filter(function(m) { return m.old; }).length; // 冒险正文里用到、收在怪物图鉴等别的书里的怪
    if (bookImp.running) {
        h += '<div class="bk-progress"><div class="bar" style="width:' + Math.round(bookImp.done / Math.max(1, bookImp.total) * 100) + '%"></div></div>' +
            '<div class="tt-hint">正在导入 ' + bookImp.done + ' / ' + bookImp.total + (bookImp.cur ? '：' + escapeHtml(bookImp.cur) : '') + '</div>' +
            '<button class="tt-btn small danger" data-act="bkstop">停止</button>';
    } else {
        if (bookImp.total) h += '<div class="tt-hint" style="margin-bottom:6px;">' + (bookImp.stop ? '已停止。' : '导入完成。') + '新建 ' + bookImp.made + ' 张怪物卡' +
            (bookImp.skipped ? '，跳过已有的 ' + bookImp.skipped + ' 张' : '') + (bookImp.failed.length ? '，失败 ' + bookImp.failed.length + ' 个：' + escapeHtml(bookImp.failed.map(function(f) { return f.name + (f.why ? '（' + f.why + '）' : ''); }).join('、')) : '') + '</div>' +
            (bookImp.failed.length ? '<button class="tt-btn small" data-act="bkretry" style="margin-bottom:6px;">重试失败的 ' + bookImp.failed.length + ' 个</button>' : '');
        h += '<div class="lobby-row" style="gap:6px;"><button class="tt-btn primary" data-act="bkrun"' + (have >= list.length ? ' disabled' : '') + '>导入全部（' + (list.length - have) + ' 个）</button>' +
            '<button class="tt-btn small" data-act="bklist">换一本</button></div>' +
            '<div class="tt-hint">共 ' + list.length + ' 个' + (nRef ? '（书里新增 ' + (list.length - nRef) + ' 个，冒险里用到的通用怪物 ' + nRef + ' 个' + (nOld ? '，其中 ' + nOld + ' 个没有 2024 版、用 2014 版' : '') + '）' : '') +
            (have ? '，房间里已有 ' + have + ' 个（会跳过）' : '') + '。导入只建怪物卡，不放到地图上；每个要下载头像和立绘，几十个大约要一两分钟。</div>';
    }
    h += '<div class="bk-list">' + list.map(function(m) {
        var own = bookHave(m.key);
        return '<div class="bk-item' + (own ? ' have' : '') + '"><span>' + escapeHtml(m.name) + '</span><span class="tt-hint">' + escapeHtml([m.cr ? 'CR ' + m.cr : '', m.type, m.ref ? (m.old ? '冒险里用到 · 2014 版' : '冒险里用到 · ' + m.source) : ''].filter(Boolean).join(' · ')) + (own ? ' · 已有' : '') + '</span></div>';
    }).join('') + '</div></div>';
    return h;
}

// 失败的会在最后自动再试一次（下载超时之类偶发问题）；还失败的列出原因，可以点「重试失败的」
function runBookImport(retryOnly) {
    if (!me.gm || bookImp.running || !bookImp.list) return;
    var again = retryOnly ? bookImp.failed.map(function(f) { return f.key; }) : null;
    var todo = bookImp.list.filter(function(m) { return !bookHave(m.key) && (!again || again.indexOf(m.key) >= 0); });
    var retried = {};
    bookImp.running = true; bookImp.stop = false;
    bookImp.done = 0; bookImp.total = todo.length; bookImp.made = retryOnly ? bookImp.made : 0; bookImp.failed = [];
    bookImp.skipped = retryOnly ? bookImp.skipped : bookImp.list.length - todo.length;
    var src = bookImp.src;
    var next = function(i) {
        if (i >= todo.length && !bookImp.stop && bookImp.src === src && bookImp.failed.length) { // 失败的再试一次
            var more = bookImp.list.filter(function(m) { return !retried[m.key] && bookImp.failed.some(function(f) { return f.key === m.key; }); });
            if (more.length) {
                more.forEach(function(m) { retried[m.key] = true; });
                bookImp.failed = bookImp.failed.filter(function(f) { return !retried[f.key]; });
                bookImp.total += more.length;
                todo = todo.concat(more);
            }
        }
        if (i >= todo.length || bookImp.stop || bookImp.src !== src) {
            bookImp.running = false; bookImp.cur = '';
            renderSheets();
            notice('整本导入：新建 ' + bookImp.made + ' 张怪物卡' + (bookImp.failed.length ? '，' + bookImp.failed.length + ' 个失败' : ''), !!bookImp.failed.length, 6000);
            return;
        }
        var m = todo[i];
        bookImp.cur = m.name;
        if (sheetView.mode === 'books') renderSheets();
        if (bookHave(m.key)) { bookImp.skipped++; bookImp.done++; next(i + 1); return; } // 导入途中别人刚建好
        api('/api/tabletop/5e/deploy?room=' + enc(roomId), 'POST', { key: m.key }).then(function(data) {
            var sh = data.sheet;
            if (!sh) throw new Error('没有拿到怪物数据');
            var old = bookOwnSheet(m.key);
            sh.id = old ? old.id : genId(); // 导入不全的旧卡：原地补全（已经放上地图的棋子照样关联着）
            return op({ op: 'sheet', sheet: sh }).then(function(ok) {
                if (!ok) throw new Error('保存失败');
                if (!sheets[sh.id] || !(sheets[sh.id].abilities || []).length) sheets[sh.id] = sh;
                bookImp.made++;
            });
        }).catch(function(e) { bookImp.failed.push({ key: m.key, name: m.name, why: String((e && e.message) || e || '').slice(0, 40) }); }).then(function() {
            bookImp.done++;
            next(i + 1);
        });
    };
    renderSheets();
    next(0);
}

// ===== 法术 =====
// 不全书里法术按环阶整页存放（<H4>疗伤术｜Cure Wounds</H4>）。规则统一按 2024 版：先查 2024 玩家手册，
// 2024 版没有收录的法术再查 XGE、TCE；不查 2014 玩家手册
var SPELL_SOURCES = [
    function(l) { return 'topics/玩家手册2024/法术详述/' + l + '环.htm'; },
    function(l) { return 'topics/珊娜萨的万事指南/法术/法术详述/' + (l === 0 ? '戏法' : l + '环') + '.html'; },
    function(l) { return 'topics/塔莎的万事坩埚/法术/法术详述/' + (l === 0 ? '戏法' : l + '环') + '.html'; }
];
// 2014 版核心三书（不带年份的目录）：搜索结果里不显示
function is2014Core(path) { return /^topics\/(玩家手册|怪物图鉴|城主指南)\//.test(path || ''); }
var pageEntryCache = {};

function fetch5eHtml(path) {
    return fetch('/api/tabletop/5e/page?path=' + enc(path), { headers: { 'Authorization': 'Bearer ' + authToken } }).then(function(r) {
        if (!r.ok) return r.json().then(function(d) { throw d.error || '获取失败'; });
        return r.text();
    });
}

function spellEntries(path) {
    if (!pageEntryCache[path]) {
        pageEntryCache[path] = fetch5eHtml(path).then(function(html) {
            return parseItems(new DOMParser().parseFromString(html, 'text/html'), path);
        }).catch(function() { delete pageEntryCache[path]; return []; });
    }
    return pageEntryCache[path];
}

function spellKey(s) { return String(s || '').replace(/[\s｜|·・]/g, '').toLowerCase(); }

// 人物卡里的译名常和不全书略有出入（弹射 / 弹射术，塔莎腐蚀酿 / 塔莎酸蚀酿）：
// 一方包含另一方，或等长且只差一个字，都算近似匹配
function spellNear(a, b) {
    if (a.length < 2 || b.length < 2) return false;
    if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) return true;
    if (a.length !== b.length || a.length < 3) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) if (a.charAt(i) !== b.charAt(i)) diff++;
    return diff <= 1;
}

// level 已知时只查对应环阶页（角色卡里有），未知时查 0-9 环；先找完全同名，再找近似名
function findSpell(name, level) {
    var key = spellKey(name), lv = parseInt(level, 10);
    if (!key) return Promise.resolve(null);
    var levels = lv >= 0 && lv <= 9 ? [lv] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    var seen = [];
    var scan = function(test) {
        for (var i = 0; i < seen.length; i++) if (test(seen[i])) return seen[i];
        return null;
    };
    var exact = function(e) { return spellKey(e.name) === key || spellKey(e.en) === key; };
    // 先问本地规则库（data/5e）：它记着法术在不全书的哪一页，只拉那一页就行
    return ruleSpell(name).then(function(rule) {
        if (!rule || !rule.path) return null;
        return spellEntries(rule.path).then(function(list) {
            var rk = spellKey(rule.name), re = spellKey(rule.en);
            return list.filter(function(e) { return spellKey(e.name) === rk || (re && spellKey(e.en) === re); })[0] || null;
        });
    }).then(function(hit) {
        if (hit) return hit;
        // 规则库里没有：三本书同时查（环阶未知时 0–9 环都查），再找完全同名、近似名
        var paths = [];
        SPELL_SOURCES.forEach(function(src) { levels.forEach(function(l) { paths.push(src(l)); }); });
        return Promise.all(paths.map(spellEntries)).then(function(pages) {
            pages.forEach(function(list) { seen = seen.concat(list); });
            return scan(exact) || scan(function(e) { return spellNear(spellKey(e.name), key); });
        });
    });
}

// 本地规则库里的法术：先按名字精确找，找不到再模糊搜（弹射 → 弹射术）
function ruleSpell(name) {
    if (typeof ruleLookup !== 'function') return Promise.resolve(null);
    return ruleLookup('法术', name).then(function(r) {
        if (r) return r;
        return api('/api/tabletop/5e/rules?type=' + enc('法术') + '&q=' + enc(String(name).trim()) + '&limit=8', 'GET').then(function(d) {
            var k = spellKey(name);
            return (d && d.entries || []).filter(function(e) { return spellKey(e.name) === k || spellNear(spellKey(e.name), k); })[0] || null;
        }).catch(function() { return null; });
    });
}

function openSpell(name, level) {
    var back = { mode: sheetView.mode, id: sheetView.id, tokenId: sheetView.tokenId, back: sheetView.back };
    sheetView = { mode: 'preview', tmp: { kind: 'item', name: name, meta: '', text: '正在查找法术…' }, back: back };
    switchPane('sheets');
    renderSheets();
    findSpell(name, level).then(function(spell) {
        if (sheetView.mode !== 'preview' || sheetView.tmp.name !== name) return;
        if (spell) {
            sheetView.tmp = spell;
            renderSheets();
        } else {
            notice('不全书法术详述里没找到「' + name + '」，改为全文搜索', true);
            openLookup(name);
        }
    });
}

function loadLookupPage(path, title) {
    lookup.page = { path: path, title: title, loading: true, entries: [] };
    renderSheets();
    fetch5eHtml(path).then(function(html) {
        if (!lookup.page || lookup.page.path !== path) return;
        var entries = parse5ePage(html, path);
        var q = lookup.q;
        entries.sort(function(a, b) { return (b.name.indexOf(q) >= 0) - (a.name.indexOf(q) >= 0); });
        lookup.page.entries = entries;
        lookup.page.loading = false;
        renderSheets();
    }).catch(function(e) { lookup.page = null; renderSheets(); apiError(typeof e === 'string' ? e : '获取失败'); });
}

function previewEntry(i) {
    var en = lookup.page && lookup.page.entries[i];
    if (!en) return;
    sheetView = { mode: 'preview', tmp: en, back: { mode: 'lookup', back: sheetView.back } };
    renderSheets();
}

function importEntry(i) {
    var en = lookup.page && lookup.page.entries[i];
    if (en) importSheet(en);
}

function parsePasted() {
    var text = ($('lkPaste').value || '').trim();
    if (!text) return;
    var list = parseMonsterText(normalizeText(text), '');
    if (!list.length) {
        var lines = text.split('\n');
        list = [{ kind: 'item', name: lines[0].trim().slice(0, 40), meta: '', text: lines.slice(1).join('\n').trim() }];
    }
    lookup.page = { path: '', title: '粘贴的文本', loading: false, entries: list };
    renderSheets();
}

// ===== 不全书页面解析 =====
var BLOCK_TAGS = /^(P|DIV|BR|TR|TABLE|H[1-6]|LI|UL|OL|SECTION|BLOCKQUOTE)$/;

// 近似 innerText：文本内换行折叠为空格，块级元素换行，表格单元格用 | 分隔
function domText(node) {
    var out = [];
    (function walk(n) {
        if (n.nodeType === 3) { out.push(n.nodeValue.replace(/[\s ]+/g, ' ')); return; }
        if (n.nodeType !== 1 || /^(SCRIPT|STYLE|HEAD|TITLE)$/.test(n.tagName)) return;
        var block = BLOCK_TAGS.test(n.tagName);
        if (block) out.push('\n');
        if (n.tagName === 'TD' || n.tagName === 'TH') out.push(' | ');
        for (var c = n.firstChild; c; c = c.nextSibling) walk(c);
        if (block) out.push('\n');
    })(node);
    return normalizeText(out.join(''));
}

function normalizeText(t) {
    return t.split('\n').map(function(l) { return l.replace(/^[\s|]+|[\s|]+$/g, '').replace(/\s*\|\s*(\|\s*)+/g, ' | '); })
        .filter(Boolean).join('\n');
}

function cnName(s) {
    var m = (s || '').trim().match(/^[^A-Za-z]+/);
    return (m ? m[0] : s || '').trim();
}

function parse5ePage(html, path) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var out = [];
    doc.querySelectorAll('.stat-block').forEach(function(b) { out.push(parseStatBlock(b, path)); });
    if (!out.length) out = parseMonsterText(domText(doc.body), path);
    if (!out.length) out = parseItems(doc, path);
    return out;
}

function splitList(s) {
    return (s || '').split(/[，,、；;]/).map(function(x) { return x.trim(); }).filter(Boolean);
}

function parseSkills(s) {
    return splitList(s).map(function(x) {
        var m = x.match(/^(.+?)\s*([+＋\-－−]\s*\d+)$/);
        return m ? { name: m[1].trim(), bonus: normBonus(m[2]) || '+0', prof: true } : null;
    }).filter(Boolean);
}

// 2024 怪物图鉴：<div class="stat-block">
function parseStatBlock(b, path) {
    var t = function(el) { return el ? domText(el).replace(/\n/g, ' ').trim() : ''; };
    var full = t(b.querySelector('h5, h4, h3'));
    var sh = { kind: 'monster', name: cnName(full) || full, en: full.replace(cnName(full), '').trim(), meta: t(b.querySelector('.sub-line')),
        source: path, abilities: [], props: [], sections: [] };

    var abil = b.querySelector('table.stat-abilities');
    if (abil) {
        var tds = Array.prototype.slice.call(abil.querySelectorAll('td'));
        tds.forEach(function(td, i) {
            var key = ABILITY_KEYS[t(td)];
            if (key && td.querySelector('strong, b')) {
                sh.abilities.push({ key: key, name: ABILITY_NAMES[key], score: t(tds[i + 1]), mod: normBonus(t(tds[i + 2])) || '+0',
                    save: normBonus(t(tds[i + 3])) || '+0', saveProf: t(tds[i + 2]) !== t(tds[i + 3]) });
            }
        });
    }
    b.querySelectorAll('table').forEach(function(tb) {
        if (tb === abil) return;
        tb.querySelectorAll('td').forEach(function(td) {
            var st = td.querySelector('strong, b');
            if (!st) return;
            var label = t(st), value = t(td).slice(label.length).trim();
            switch (label) {
            case 'AC': sh.ac = value; break;
            case '先攻': sh.init = normBonus((value.match(/[+\-−]\s*\d+/) || [''])[0]); break;
            case 'HP':
                var m = value.match(/(\d+)\s*[（(]([^）)]+)[）)]/);
                sh.hp = m ? { max: m[1], cur: m[1], formula: m[2].replace(/\s/g, '') } : { max: (value.match(/\d+/) || ['0'])[0] };
                break;
            case '速度': sh.speed = value; break;
            case '技能': sh.skills = parseSkills(value); break;
            case 'CR': sh.cr = value.replace(/（.*$/, ''); sh.props.push({ label: label, value: value }); break;
            default: sh.props.push({ label: label, value: value });
            }
        });
    });
    b.querySelectorAll('h6').forEach(function(h6) {
        var sec = { title: cnName(t(h6)) || t(h6), entries: [] };
        for (var n = h6.nextElementSibling; n && n.tagName !== 'H6'; n = n.nextElementSibling) {
            n.innerHTML.split(/<br\s*\/?>/i).forEach(function(piece) {
                var div = document.createElement('div');
                div.innerHTML = piece;
                var text = t(div);
                if (!text) return;
                var st = div.querySelector('strong, b');
                var name = st && text.indexOf(t(st)) === 0 ? t(st) : '';
                var rest = text.slice(name.length).trim();
                // 「随意：」「1/日：」这类施法子条目并入上一条
                if (name && /[：:]$/.test(name) && sec.entries.length) { sec.entries[sec.entries.length - 1].text += '\n' + name + rest; return; }
                sec.entries.push({ name: name, text: rest });
            });
        }
        if (sec.entries.length) sh.sections.push(sec);
    });
    return sh;
}

// 旧版（2014）怪物图鉴及粘贴文本：以「护甲等级：」行定位每个怪物，上两行是名称和体型阵营
function parseMonsterText(text, path) {
    var lines = text.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
    var starts = [];
    lines.forEach(function(l, i) { if (/^(护甲等级|AC)\s*[：:]?\s*\d/.test(l) && i >= 1) starts.push(i); });
    return starts.map(function(k, n) {
        var end = n + 1 < starts.length ? starts[n + 1] - 2 : lines.length;
        var hasMeta = k >= 2 && /型/.test(lines[k - 1]);
        var full = hasMeta ? lines[k - 2] : lines[k - 1];
        var sh = { kind: 'monster', name: cnName(full) || full, en: full.replace(cnName(full), '').trim(), meta: hasMeta ? lines[k - 1] : '',
            source: path, abilities: [], props: [], sections: [] };
        var body = lines.slice(k, end);
        var joined = body.join('\n');
        var m;
        if ((m = joined.match(/(?:护甲等级|AC)\s*[：:]?\s*(\d+)\s*([^\n]*)/))) sh.ac = m[1] + (m[2] ? ' ' + m[2] : '');
        if ((m = joined.match(/(?:生命值|HP)\s*[：:]?\s*(\d+)\s*[（(]([^）)]+)[）)]/))) sh.hp = { max: m[1], cur: m[1], formula: m[2].replace(/\s/g, '') };
        if ((m = joined.match(/速度\s*[：:]?\s*([^\n]+)/))) sh.speed = m[1];
        Object.keys(ABILITY_KEYS).forEach(function(name) {
            var r = joined.match(new RegExp(name + '\\s*(\\d+)\\s*[（(]\\s*([+\\-−]?\\s*\\d+)\\s*[）)]'));
            if (r) sh.abilities.push({ key: ABILITY_KEYS[name], name: name, score: r[1], mod: normBonus(r[2]) || '+0', save: normBonus(r[2]) || '+0' });
        });
        if ((m = joined.match(/豁免\s*[：:]\s*([^\n]+)/))) {
            parseSkills(m[1]).forEach(function(s) {
                sh.abilities.forEach(function(a) { if (s.name.indexOf(a.name) >= 0) { a.save = s.bonus; a.saveProf = true; } });
            });
        }
        if ((m = joined.match(/技能\s*[：:]\s*([^\n]+)/))) sh.skills = parseSkills(m[1]);
        var dex = sh.abilities.filter(function(a) { return a.key === 'dex'; })[0];
        if (dex) sh.init = dex.mod;

        var propRe = /^(伤害抗性|伤害免疫|伤害易伤|状态免疫|抗性|免疫|易伤|感官|语言|挑战等级|CR)\s*[：:]\s*(.+)$/;
        var sec = { title: '特质', entries: [] }, startIdx = 0;
        body.forEach(function(l, i) { if (propRe.test(l) || /^(护甲等级|生命值|速度|技能|豁免|力量|敏捷|体质|智力|感知|魅力)/.test(l)) startIdx = i + 1; });
        body.forEach(function(l, i) {
            var pm = l.match(propRe);
            if (pm && i < startIdx) {
                sh.props.push({ label: pm[1], value: pm[2] });
                if (pm[1] === '挑战等级' || pm[1] === 'CR') sh.cr = pm[2].replace(/[（(].*$/, '').trim();
                return;
            }
            if (i < startIdx) return;
            if (/^(动作|附赠动作|反应|传奇动作|巢穴动作|区域效应|神话动作)$/.test(l)) {
                if (sec.entries.length) sh.sections.push(sec);
                sec = { title: l, entries: [] };
                return;
            }
            var dot = l.indexOf('。');
            if (dot > 0 && dot <= 40) sec.entries.push({ name: l.slice(0, dot), text: l.slice(dot + 1).trim() });
            else if (sec.entries.length) sec.entries[sec.entries.length - 1].text += '\n' + l;
            else sec.entries.push({ name: '', text: l });
        });
        if (sec.entries.length) sh.sections.push(sec);
        return sh;
    }).filter(function(sh) { return sh.name && (sh.hp || sh.abilities.length); });
}

// 物品：2024 版每个物品是 <H6 id>，2014 版是 <strong><font color=#800000>；用标记切分页面文本
function parseItems(doc, path) {
    var heads = Array.prototype.slice.call(doc.querySelectorAll('h6, h5, h4'));
    if (!heads.length) {
        heads = Array.prototype.slice.call(doc.querySelectorAll('strong font[color], b font[color]')).map(function(f) { return f.closest('strong, b'); });
    }
    var pageTitle = cnName((doc.title || '').trim()) || path.split('/').pop().replace(/\.html?$/, '');
    if (!heads.length) {
        var all = domText(doc.body);
        return all ? [{ kind: 'item', name: pageTitle, meta: '', text: all, source: path }] : [];
    }
    heads.forEach(function(h) { h.textContent = '\u0001' + domText(h).replace(/\n/g, ' ') + '\u0002'; });
    var text = domText(doc.body);
    return text.split('\u0001').slice(1).map(function(piece) {
        var end = piece.indexOf('\u0002');
        var name = piece.slice(0, end).trim();
        var body = piece.slice(end + 1).replace(/\u0001|\u0002/g, '').trim();
        var lines = body.split('\n');
        var meta = '';
        if (lines.length && /(普通|珍稀|稀有|传说|神器|同调|多种稀有度|药水|武器|护甲|戒指|法杖|权杖|魔杖|奇物|卷轴|[一二三四五六七八九]环|戏法)/.test(lines[0]) && lines[0].length < 80) meta = lines.shift();
        var cn = (cnName(name) || name).replace(/[｜|\s]+$/, '');
        return { kind: 'item', name: cn, en: name.replace(cnName(name), '').replace(/^[｜|\s]+/, '').trim(), meta: meta, text: lines.join('\n').trim(), source: path };
    }).filter(function(it) { return it.name && it.text; });
}

function initSheets() {
    $('sheetPane').addEventListener('change', function(e) { // 主施法属性
        if (!e.target.matches || !e.target.matches('[data-castab]')) return;
        var sh = currentSheet();
        if (!sh || !canEditSheet(sh)) return;
        sh.castAbility = e.target.value || null;
        op({ op: 'sheet', sheet: { id: sh.id, castAbility: e.target.value || null } });
        var c = castPick(sh);
        notice('主施法属性：' + (c ? c.ability + '（法术攻击 ' + (normBonus(c.atk) || '+0') + '，DC ' + c.dc + '）' : '无') + '。已保存过判定的法术请在行动框点「按当前属性重算」', false, 6000);
        renderSheets();
    });
    $('sheetPane').addEventListener('click', onSheetPaneClick);
    $('sheetPane').addEventListener('change', function(e) {
        if (cocOnChange(e)) return;
        if (e.target.dataset.temp != null) setTempHp(currentSheet(), e.target.value);
        if (e.target.id === 'mdT') syncModForm();
    });
    $('sheetPane').addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && e.target.id === 'lkQ') runLookup();
    });
    $('sheetPane').addEventListener('input', function(e) { // 整本导入：筛选书目（只刷新列表，不打断输入）
        if (e.target.id !== 'bkFilter') return;
        bookImp.filter = e.target.value;
        if ($('bkList')) $('bkList').innerHTML = bookListRows();
    });
    renderSheets();
}
