// 跑团桌面：战斗提示（规则见 docs/战斗规则.md）。原则：只提示、不强制，每类都能在设置里关掉。
// 1. 动作经济：先攻条上显示当前行动者的 动作 / 附赠 / 反应，结算行动时按「消耗」自动勾选
// 2. 借机攻击：拖动棋子离开敌人的触及范围时提示，一键用对方的近战攻击结算
// 3. 专注豁免、状态的回合结束豁免 / 回合开始伤害：记录里一键掷 / 结算
// 4. 传奇动作 / 传奇抗性 / 充能（服务器在回合开始 / 结束时处理，这里是按钮）
// 5. 多重攻击：怪物卡上一键列出这次要做的攻击

function hintOn(key) { return roomSetting(key, true) !== false; }
function clsOn(key) { return hintOn('hintClass') && hintOn(key); } // 职业特性：总开关 + 分职业开关

// ===================== 1. 动作经济 =====================
var ECON = [['a', '动作'], ['b', '附赠'], ['r', '反应']];

function econHudHtml(cur) {
    if (!hintOn('hintEcon') || !cur || !isCreatureToken(cur)) return '';
    var e = cur.econ || {}, edit = canEdit(cur);
    return '<span class="hud-econ">' + (e.surge ? '<i class="econ" title="动作如潮：本回合多一个动作">如潮</i>' : '') + ECON.map(function(k) {
        return '<i class="econ' + (e[k[0]] ? ' used' : '') + (edit ? ' click' : '') + '"' + (edit ? ' data-econ="' + k[0] + '"' : '') +
            ' title="' + k[1] + (e[k[0]] ? '：已用（点击取消）' : '：可用（点击标记为已用）') + '">' + k[1] + '</i>';
    }).join('') + '</span>';
}

function toggleEcon(key) {
    var c = combatState(), cur = c && scene.items[c.turn];
    if (!cur || !canEdit(cur)) return;
    var e = JSON.parse(JSON.stringify(cur.econ || {}));
    if (e[key]) delete e[key]; else e[key] = true;
    patchItems([{ id: cur.id, econ: Object.keys(e).length ? e : null }]);
    renderCombatHud();
}

// 从说明文字判断行动消耗：附赠动作 / 反应 / 动作
function guessCost(a, text) {
    var t = String(text || '') + ' ' + (a.castTime || '');
    if (/施法时间[：:]?\s*1?\s*个?\s*附赠动作|附赠动作/.test(t) && !/作为[^。]{0,8}动作的一部分/.test(t)) return 'b';
    if (/施法时间[：:]?\s*1?\s*个?\s*反应|以反应|用反应|作为反应/.test(t)) return 'r';
    return 'a';
}

// 行动结算后：给施放者记上消耗；一回合只能用法术位施放一个法术（2024）
function econAfterAction(a, caster) {
    caster = econOwner(caster); // 先攻外的随从记在主控身上
    if (!caster || !canEdit(caster) || !combatState() || !inInit(caster)) return;
    if (!hintOn('hintEcon')) {
        if (a.cost === 'r' && hintOn('hintReactionNotice')) {
            patchItems([{id:caster.id, econ:Object.assign({}, caster.econ, {r:true})}]);
        }
        return;
    }
    var cost = a.cost || 'a';
    var e = JSON.parse(JSON.stringify(caster.econ || {}));
    var csh = caster.sheet && sheets[caster.sheet], per = a.kind === 'attack' && cost === 'a' && !a.isSpell && !a.weaponSpell && !hasStatus(caster, 'slowspell') ? attacksPerAction(csh) : 1; // 缓慢术：攻击动作只能攻击一次
    if (per > 1 && !e.a) { // 额外攻击：攻击动作打满 per 下才算用掉动作
        e.atk = (e.atk || 0) + 1;
        if (e.atk < per) notice('额外攻击：攻击动作第 ' + e.atk + '/' + per + ' 击，还可以再攻击 ' + (per - e.atk) + ' 次', false, 3500);
        else { e.a = true; delete e.atk; }
    } else if (cost !== 'n') e[cost] = true;
    if (a.kind === 'attack') e.att = true; // 本回合已经做过攻击检定（鲁莽攻击只能在第一次攻击时决定）
    if (hasStatus(caster, 'slowspell') && (e.a || e.b) && (cost === 'a' || cost === 'b')) { // 缓慢术：动作和附赠动作只能二选一
        if (!(e.a && e.b)) notice('缓慢术：这回合只能执行一个动作或一个附赠动作，另一个已经用不了了', false, 4000);
        e.a = true; e.b = true;
    }
    if (a.useSlot && a.slotLevel > 0) {
        if (e.slot) notice('2024 规则：一回合只能用法术位施放一个法术（戏法不受限）。这次照样结算了，请 GM 斟酌', true, 6000);
        e.slot = true;
    }
    patchItems([{ id: caster.id, econ: e }]);
}

// 用了「（充能 5~6）」这类能力：扣掉棋子上的「充能·X」计数，服务器在它回合开始时掷充能；还没充好只提示
function rechargeAfterAction(a, caster) {
    if (!caster || !canEdit(caster) || !hintOn('hintLegend')) return;
    var base = String(a.name || '').replace(/[（(]\s*充能[^）)]*[)）]/, '').replace(/（借机）$/, '').trim();
    if (!base) return;
    var res = JSON.parse(JSON.stringify(caster.res || [])), hit = null;
    res.forEach(function(r) {
        var nm = /^充能·/.test(r.name || '') ? r.name.slice(3) : '';
        if (!hit && nm && (base.indexOf(nm) >= 0 || nm.indexOf(base) >= 0)) hit = r;
    });
    if (!hit) return;
    if (num(hit.cur, 0) <= 0) { notice('「' + base + '」还没充能好（只提示，这次照样结算了）', true, 5000); return; }
    hit.cur = num(hit.cur, 0) - 1;
    patchItems([{ id: caster.id, res: res }]);
    if (combatState()) notice('「' + base + '」已用掉，它回合开始时自动掷充能', false, 3500);
}

// 行动框：这次的消耗（动作 / 附赠 / 反应）本回合已经用过、或这回合已用法术位施过法 → 提醒（不拦）
function econWarnSync() {
    var el = $('acEconWarn');
    if (!el) return;
    var w = [], c = act && act.caster, o = c && econOwner(c), e = (o && o.econ) || {}, cost = $('acCost').value;
    if (o && hintOn('hintEcon') && combatState() && inInit(o)) {
        if (cost === 'a' && e.a) w.push('本回合的动作已经用过');
        if (cost === 'b' && e.b) w.push('本回合的附赠动作已经用过');
        if (cost === 'r' && e.r) w.push('反应已经用过（到它下回合开始才恢复）');
        if (act.a && act.a.spellLevel > 0 && $('acUseSlot') && $('acUseSlot').checked && e.slot) w.push('本回合已用法术位施过一次法（2024：每回合只能用法术位施一个法术）');
    }
    el.textContent = w.length ? '⚠ ' + w.join('；') + '（只提示，可以照常结算）' : '';
    el.style.display = w.length ? '' : 'none';
}

// 专注豁免与反应分别提示，避免同一击的两个提示互相覆盖。
function fightNotice(entry) {
    if (!entry || me.gm) return;
    var own = function(id) { var t = scene.items[id]; return t && t.owner && t.owner === me.name ? t : null; };
    var r = entry.act;
    (r && r.targets || []).forEach(function(t) {
        var m = String(t.note || '').match(/(?:需专注豁免|专注豁免改为) DC (\d+)/), tok = m && own(t.id);
        if (tok) notice('🧠 ' + (tok.label || '') + ' 受伤了：需要专注豁免 DC ' + m[1] + '（在记录里点「专注豁免」）', false, 9000);
    });
}

// ===================== 2. 借机攻击 =====================
// 敌我：棋子上手动设的阵营 > 玩家控制 / 关联玩家角色卡（GM 代管的队友也算）/ 玩家角色的随从 = 友方 > 其他 = 敌方
function tokenSide(t) {
    if (!t) return 'enemy';
    if (t.side) return t.side;
    if (t.owner || isPC(t)) return 'ally';
    var sh = t.sheet && sheets[t.sheet], m = sh && sh.kind === 'summon' && sh.master && sheets[sh.master];
    return m && m.kind === 'pc' ? 'ally' : 'enemy';
}
// 分队：ally / ally2 / ally3 / ally4 都是友方阵营，彼此不算敌人；但互助类（拦截、导引打击、云雾符文……）要求 tokenSide 完全相同 = 同一队
function sideCamp(s) { return /^ally/.test(s || '') ? 'ally' : s; }
function hostileTo(a, b) { var sa = sideCamp(tokenSide(a)), sb = sideCamp(tokenSide(b)); return sa !== sb && sa !== 'neutral' && sb !== 'neutral'; }
// 已经死了（玩家角色倒地只是昏迷，不算）：不再是攻击 / 范围 / 后续效果的目标
// 复活类法术：可以选死亡的角色当目标（其他行动都不能）
function reviveAction(a) { return !!a && a.kind === 'heal' && /复活|复生|起死回生|祈愿|revivify|raise\s*dead|resurrection|reincarnat|wish/i.test(a.name || ''); }
function isDeadToken(t) { return !!t && (hasStatus(t, 'dead') || (!isPC(t) && t.hpMax > 0 && num(t.hp, t.hpMax) <= 0)); }
// 不参与任何判定：死亡，或被 GM 隐藏（先攻、目标、范围、借机、掩护、灵光、群体检定、反应按钮……都跳过；显示出来后再参与）
function outOfPlay(t) { return isDeadToken(t) || !!(t && t.hidden); }

function canReact(t) {
    if (!t) return false;
    if (hasStatus(t, 'dead') || (t.hpMax > 0 && num(t.hp, t.hpMax) <= 0)) return false;
    if (t.hidden) return false; // GM 隐藏的棋子不参与判定
    if (hasStatus(t, 'slowspell')) return false; // 缓慢术：不能执行反应
    if (['incapacitated', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'turned', 'banished'].some(function(id) { return hasStatus(t, id); })) return false; // 受驱散 / 放逐：失能
    var owner = econOwner(t);
    return !(t.econ && t.econ.r) && !(owner && owner.econ && owner.econ.r);
}

// 只读取本次新记录里已经通过资格检查的反应按钮。普通后续动作、预兆、
// 传奇抗性等也有记录按钮，不能仅凭 react-btn 样式判断。
function reactionChoices(entry, row) {
    var choices = new Map();
    function add(id, name, reason) {
        var tok = scene.items[id];
        if (!tok || !mineTok(tok) || !terrainLayerVisible(tok) || !canReact(tok)) return;
        if (!choices.has(id)) choices.set(id, {id:id, names:new Set(), reasons:new Set()});
        var group = choices.get(id);
        group.names.add(name);
        if (reason) group.reasons.add(reason);
    }
    if (!hintOn('hintReactionNotice') || timeStopped() || (entry.scene && entry.scene !== scene.id)) return choices;
    var act = entry.act;
    var ref = String(entry.ref || '').split(':');
    if (ref[0] === 'oa' && hintOn('hintOA')) {
        var mover = scene.items[ref[2]];
        if (!mover || !terrainLayerVisible(mover) || !visibleToMe(mover) || !row.querySelector('[data-oa]')) return choices;
        var entering = ref[3] === 'in';
        var reason = (mover.label || '敌人') + (entering ? '进入触及范围' : '离开触及范围');
        add(ref[1], entering ? '长柄武器大师' : hasStatus(mover,'disengaged') ? '哨兵·借机攻击' : '借机攻击', reason);
        if (!entering && row.querySelector('[data-oaspell]')) add(ref[1], '战地施法者', reason);
        return choices;
    }
    if (!act || act.kind === 'react' || entry.ref || act.zone) return choices;
    var caster = scene.items[act.casterId];
    var names = {
        shield:'护盾术', deflect:'拨挡攻击', uncanny:'直觉闪避', absorb:'吸收元素',
        parry:'防御式决斗', interpose:'盾牌大师·介入盾牌', intercept:'拦截',
        rshield:'符文之盾', cloud:'云雾符文', ccguide:'导引打击', ccflash:'灵光一闪'
    };
    row.querySelectorAll('button[data-react],button[data-cx],button[data-cs],button[data-hr],button[data-ft="guard"]').forEach(function(button) {
        var d = button.dataset, id = d.by || d.tok, target = scene.items[d.tok];
        if (button.disabled) return;
        if (d.cs) {
            if (caster && visibleToMe(caster)) add(d.cs, '法术反制', (caster.label || '敌人') + '施放了' + act.name);
            return;
        }
        if (d.ft === 'guard') {
            if (caster && visibleToMe(caster)) add(id, '哨兵·守护者', (caster.label || '敌人') + '命中了其他生物');
            return;
        }
        var key = d.react || d.cx;
        if (d.hr) id = d.hr;
        if (!d.hr && !names[key]) return;
        if (key === 'ccguide') {
            if (caster && caster.id !== id && visibleToMe(caster)) add(id, names[key], (caster.label || '队友') + '攻击失手');
            return;
        }
        if (!target || !terrainLayerVisible(target) || !visibleToMe(target)) return;
        if ((key === 'uncanny' || key === 'parry' || key === 'intercept' || key === 'rshield' || key === 'cloud' || d.hr) &&
            (!caster || !visibleToMe(caster) || hasStatus(caster, 'invisible') || hasStatus(caster, 'hidden'))) return;
        var subject = target.id === id ? '你' : (target.label || '队友');
        var event = key === 'ccflash' ? '豁免失败' : key === 'interpose' ? '敏捷豁免成功，仍受到伤害' :
            key === 'absorb' ? '受到元素伤害' : d.hr ? '受到伤害' : '被攻击命中';
        add(id, d.hr ? '炼狱叱喝' : names[key], subject + event);
    });
    // 魔法飞弹没有攻击检定，每枚飞弹各有一条伤害。按目标合并提示。
    if (act.spell && act.kind === 'auto' && /魔法飞弹|magic\s*missile/i.test(act.name || '')) {
        (act.targets || []).forEach(function(t) {
            if (shieldAvailable(scene.items[t.id])) add(t.id, '护盾术', '你被魔法飞弹指定，可免受飞弹伤害（请与 GM 确认）');
        });
    }
    return choices;
}

function bendLuckAvailable(tok, sh) {
    if (!clsOn('hcSorcerer') || !sh) return false;
    var explicit = sheetHasEntry(sh, /扭曲幸运|bend\s*luck/i);
    if (!explicit && !(sorLv(sh) >= 6 && isWildMagic(sh))) return false;
    var points = (tok.res || []).find(function(r) { return RE_SP.test(r.name || ''); });
    return points ? num(points.cur, 0) >= 1 : explicit || spMax(sh) > 0;
}

function luckyPointsAvailable(tok) {
    var sh = tok && sheets[tok.sheet];
    if (!sh || !mineTok(tok) || !terrainLayerVisible(tok) || !hintOn('hintReactionNotice') || !hintOn('hintFeat') ||
        timeStopped() || outOfPlay(tok) || !sheetFeat(sh, 'lucky') || hasStatus(tok, 'lucky')) return false;
    return cxHas(tok, featNameRe('幸运点'), '幸运点', sheetProf(sh));
}

// 幸运点不消耗反应。攻击瞄准消息会定时重发，同一组目标只提示一次。
function luckyTargetNotice(aim, previous) {
    if (aim.kind !== 'attack') return;
    var attacker = scene.items[aim.c];
    if (!attacker || !visibleToMe(attacker) || outOfPlay(attacker)) return;
    var names = aim.ids.filter(function(id) {
        var t = scene.items[id];
        return t && t.owner === me.name && sameTerrainLayer(t, attacker) && luckyPointsAvailable(t) &&
            !(previous && previous.c === aim.c && previous.kind === 'attack' && previous.ids.includes(id));
    }).map(function(id) { return scene.items[id].label || '角色'; });
    if (names.length) notice('🍀 ' + names.join('、') + ' 被选为攻击目标，可花幸运点让攻击者劣势', false, 6500);
}

// 没有记录按钮的特性只提供文字提醒，玩家在角色属性中自行决定是否使用。
function reactionFeatureChoices(actor, event, act, hit) {
    var choices = new Map();
    if (!hintOn('hintReactionNotice') || timeStopped() || !actor || outOfPlay(actor) ||
        !visibleToMe(actor) || hasStatus(actor, 'invisible') || hasStatus(actor, 'hidden')) return choices;
    sortedItems().forEach(function(tok) {
        if (tok.kind !== 'token' || !mineTok(tok) || !canReact(tok) || !sameTerrainLayer(tok, actor)) return;
        var sh = sheets[tok.sheet];
        if (!sh) return;
        var distance = creatureDist(tok, actor), names = new Set();
        var self = tok.id === actor.id;
        var feature = function(re) { return sheetHasEntry(sh, re); };
        var available = function(re) {
            var res = (tok.res || []).find(function(r) { return re.test(r.name || ''); });
            return !res || num(res.cur, 0) > 0;
        };
        if (event === 'end' || event === 'start') {
            if (self || !hintOn('hintTurn')) return;
            if (event === 'start') {
                if (clsOn('hcOther') && distance <= 30 && hasStatus(tok,'raging') && feature(/灵树枝杈|branches\s*of\s*the\s*tree/i)) names.add('灵树枝杈');
            } else {
                if (distance <= 30 && clsOn('hcFighter') && isRuneKnight(sh) && knownRune(sh, 'stone') &&
                cxHas(tok, runeRes(tok, 'stone').re, '岩石符文', runeUses(sh))) names.add('岩石符文');
                if (distance <= 5 && hostileTo(tok, actor)) {
                    if (hintOn('hintRace') && statusList(tok).some(function(s) { return s.id === 'shifted' && s.swift; })) names.add('化兽·迅捷');
                    if (clsOn('hcOther') && feature(/鼓舞之移|inspiring\s*movement/i) && available(/诗人激励|bardic\s*inspiration/i)) names.add('鼓舞之移');
                }
            }
        } else if (event === 'attack' || event === 'save' || event === 'check') {
            if (distance <= 60 && clsOn('hcFighter') && hasStatus(tok, 'stormrune')) names.add('风暴符文');
            if (distance <= 30 && clsOn('hcDruid') && druidLv(sh) >= 6 && isStars(sh) &&
                cxHas(tok, RE_OMEN, '宇宙预兆', Math.max(1, abilMod(sh, 'wis')))) names.add('宇宙预兆');
            if (!self && bendLuckAvailable(tok, sh)) names.add('扭曲幸运（1 术法点，±1d4）');
            if (event === 'attack' && !self && distance <= 30 && clsOn('hcCleric') &&
                feature(/守御之光|warding\s*flare/i) && available(/守御之光|warding\s*flare/i)) names.add('守御之光');
            var rolls = event === 'attack' ? act.targets.map(function(t) { return t.attack; }) : [hit.save];
            if (distance <= 60 && clsOn('hcSorcerer') && feature(/归复平衡|restore\s*balance/i) && available(/归复平衡|restore\s*balance/i) &&
                rolls.some(function(roll) { return roll && /(?:adv|dis)\(|2d20k[hl]/i.test(roll.expr || ''); })) names.add('归复平衡');
            if (event !== 'check' && !self && clsOn('hcOther') && distance <= 60 && feature(/语出惊人|cutting\s*words/i) &&
                available(/诗人激励|bardic\s*inspiration/i) && (event === 'attack' ? act.targets.some(function(t) { return t.hit === 'hit' || t.hit === 'crit'; }) : hit.saved === 'yes')) names.add('语出惊人');
            if (event === 'save' && hit.saved === 'no' && distance <= 30 && clsOn('hcOther') && feature(/反迷惑|countercharm/i) &&
                /魅惑|恐慌|charmed|frightened/i.test(hit.status || '')) names.add('反迷惑');
        } else if (event === 'hit') {
            if (self && clsOn('hcOther') && feature(/如影随行|shadowy\s*dodge/i)) names.add('如影随行');
            if (self && clsOn('hcWizard') && feature(/幻影化形|illusory\s*self/i) && available(/幻影化形|illusory\s*self/i)) names.add('幻影化形');
            if (self && clsOn('hcWarlock') && feature(/斗转星移|beguiling\s*defenses/i) && available(/斗转星移|beguiling\s*defenses/i)) names.add('斗转星移');
            if (distance <= 10 && clsOn('hcPaladin') && feature(/辉煌防御|glorious\s*defense/i) && available(/辉煌防御|glorious\s*defense/i)) names.add('辉煌防御');
            if (self && act.melee && hit.amount < 0 && clsOn('hcFighter') && feature(/^格挡$|^parry$/i) && available(/卓越骰|superiority\s*dice/i)) names.add('格挡');
        } else if (event === 'damage') {
            if (self && clsOn('hcWarlock') && feature(/雾遁|misty\s*escape/i) && available(/雾遁|misty\s*escape/i)) names.add('雾遁');
            if (self && clsOn('hcOther') && feature(/高阶防守战术|superior\s*hunters?\s*defense/i)) names.add('高阶防守战术');
            if (distance <= 30 && clsOn('hcFighter') && feature(/庇护力场|protective\s*field/i) && available(/灵能骰|psionic\s*energy/i)) names.add('庇护力场');
            if (!self && distance <= 30 && clsOn('hcWizard') && feature(/投射守御|projected\s*ward/i) && available(/奥术守御|arcane\s*ward/i)) names.add('投射守御');
            var source = scene.items[act.casterId];
            if (self && source && source.id !== tok.id && sameTerrainLayer(tok, source) && creatureDist(tok, source) <= 5 &&
                clsOn('hcOther') && feature(/报偿|retaliation/i)) names.add('报偿');
        } else if (event === 'miss') {
            var attacker = scene.items[act.casterId];
            if (self && act.melee && attacker && sameTerrainLayer(tok, attacker) && creatureDist(tok, attacker) <= meleeReach(tok) &&
                clsOn('hcFighter') && feature(/^反击$|riposte/i) && available(/卓越骰|superiority\s*dice/i)) names.add('反击');
        } else if (event === 'spell') {
            if (self && clsOn('hcOther') && feature(/法术窃贼|spell\s*thief/i) && available(/法术窃贼|spell\s*thief/i)) names.add('法术窃贼');
        }
        if (names.size) choices.set(tok.id, {id:tok.id, names:names, reasons:new Set([(actor.label || '生物') + eventLabel(event)])});
    });
    return choices;
}

function eventLabel(event) {
    return {end:'结束回合', start:'开始回合', attack:'进行攻击检定', save:'进行豁免', check:'进行 D20 检定', hit:'被攻击命中', damage:'受到伤害', miss:'被近战攻击但未命中', spell:'成为法术目标'}[event];
}

function showReactionHints(entry, row) {
    if (entry.roll && !entry.ref && entry.scene === scene.id) {
        var actor = scene.items[entry.checkToken];
        var rolls = reactionFeatureChoices(actor, 'check', null, {save:entry.roll});
        var target = scene.items[entry.targetId];
        if (entry.hit === 'hit' && target && mineTok(target) && terrainLayerVisible(target) &&
            hintOn('hintReactionNotice') && !timeStopped() && shieldAvailable(target)) {
            var group = rolls.get(target.id) || {id:target.id, names:new Set(), reasons:new Set()};
            group.names.add('护盾术');
            group.reasons.add('你被攻击命中，可用护盾术提高 AC（请与 GM 确认）');
            rolls.set(target.id, group);
        }
        displayReactionHints(rolls, row);
        return;
    }
    var choices = reactionChoices(entry, row);
    var act = entry.act;
    if (act && !entry.ref && !act.zone && (!entry.scene || entry.scene === scene.id) && hintOn('hintReactionNotice')) {
        function merge(id, event, hit) {
            reactionFeatureChoices(scene.items[id], event, act, hit).forEach(function(group, key) {
                if (!choices.has(key)) choices.set(key, group);
                else {
                    var current = choices.get(key);
                    group.names.forEach(function(name) { current.names.add(name); });
                    group.reasons.forEach(function(reason) { current.reasons.add(reason); });
                }
            });
        }
        var targets = act.targets || [];
        if (act.kind === 'attack' && targets.some(function(t) { return t.attack; })) merge(act.casterId, 'attack');
        targets.forEach(function(t) {
            if (t.save && act.kind === 'save') merge(t.id, 'save', t);
            if (t.hit === 'hit' || t.hit === 'crit') merge(t.id, 'hit', t);
            if (t.amount < 0) merge(t.id, 'damage', t);
            if (act.melee && (t.hit === 'miss' || t.hit === 'fumble')) merge(t.id, 'miss', t);
            if (act.spell && !act.ongoing && act.casterId && act.casterId !== t.id) merge(t.id, 'spell', t);
        });
    }
    displayReactionHints(choices, row);
}

function displayReactionHints(choices, row) {
    if (!choices.size) return;
    var container = $('reactionHints');
    var card = document.createElement('div');
    card.className = 'reaction-hint';
    choices.forEach(function(group) {
        var tok = scene.items[group.id];
        var line = document.createElement('div');
        line.dataset.reactor = group.id;
        var title = document.createElement('b');
        title.textContent = (tok.label || '角色') + ' · ' + Array.from(group.names).join(' / ');
        line.appendChild(title);
        var detail = document.createElement('div');
        detail.textContent = Array.from(group.reasons).join('，');
        line.appendChild(detail);
        card.appendChild(line);
    });
    var dismiss = document.createElement('button');
    dismiss.className = 'tt-btn small';
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', '关闭反应提醒');
    dismiss.onclick = function() { card.remove(); };
    card.appendChild(dismiss);
    if (row) {
        var jump = document.createElement('button');
        jump.className = 'tt-btn small';
        jump.textContent = '查看记录';
        jump.onclick = function() {
            if (compactScreen.matches) showDrawer('log');
            else if ($('logWin').classList.contains('min')) $('logWin').querySelector('[data-fw="min"]').click();
            if (row.isConnected) row.scrollIntoView({block:'nearest'});
            card.remove();
        };
        card.appendChild(jump);
    }
    container.prepend(card);
    while (container.childElementCount > 3) container.lastElementChild.remove();
    setTimeout(function() { card.remove(); }, 9000);
}

function refreshReactionHints() {
    var container = $('reactionHints');
    if (!container || !container.childElementCount) return;
    container.querySelectorAll('[data-reactor]').forEach(function(line) {
        var tok = scene.items[line.dataset.reactor];
        if (!hintOn('hintReactionNotice') || timeStopped() || !tok || !mineTok(tok) || !terrainLayerVisible(tok) || !canReact(tok)) line.remove();
    });
    container.querySelectorAll('.reaction-hint').forEach(function(card) {
        if (!card.querySelector('[data-reactor]')) card.remove();
    });
}

// 近战触及：棋子属性里填的 > 角色卡 / 怪物卡上近战攻击写的触及 > 5 尺
function meleeReach(t) {
    if (num(t.reach, 0) > 0) return num(t.reach, 0);
    var sh = t.sheet && sheets[t.sheet], best = 0;
    if (sh) {
        (sh.attacks || []).forEach(function(at) {
            var r = parseAttackRange((at.props || '') + ' ' + (at.range || ''));
            if (r.reach && !r.normal) best = Math.max(best, r.reach);
        });
        (sh.sections || []).forEach(function(sec) {
            (sec.entries || []).forEach(function(en) {
                var m = /近战/.test(en.text || '') && String(en.text).match(/触及\s*(\d+)\s*尺/);
                if (m) best = Math.max(best, +m[1]);
            });
        });
    }
    return best || 5;
}

// 一次拖动结束：按实际路线检查有没有离开某个敌人的触及范围
function oaCheckMove(id, orig, trail) {
    if (!hintOn('hintOA') || !combatState()) return;
    var t = scene.items[id];
    if (!t || t.kind !== 'token' || !isCreatureToken(t) || outOfPlay(t) || tokenSide(t) === 'neutral') return;
    var tsh = t.sheet && sheets[t.sheet], flyby = !!(tsh && sheetHasEntry(tsh, /飞掠|flyby/i)), dis = hasStatus(t, 'disengaged');
    var g = gridSize(), hw = (t.w || g) / 2, hh = (t.h || g) / 2;
    var pts = [{ x: orig.x + hw, y: orig.y + hh }];
    (trail || []).forEach(function(p) { pts.push({ x: orig.x + hw + p.x, y: orig.y + hh + p.y }); });
    pts.push({ x: t.x + hw, y: t.y + hh });
    if (Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1 && pts.length < 3) return;
    var side = tokenSide(t), invisible = hasStatus(t, 'invisible') || hasStatus(t, 'hidden');
    sortedItems().forEach(function(en) {
        if (en.kind !== 'token' || en.id === t.id || !sameTerrainLayer(en,t) || !isCreatureToken(en) || !canReact(en) || invisible) return;
        var es = tokenSide(en);
        if (!hostileTo(en, t)) return; // 同阵营（不同友方队伍也算同阵营）、中立不借机
        var sent = dis && tokenFeat(en, 'sentinel'), canOA = !flyby && (!dis || sent), pam = tokenFeat(en, 'pam') && polearmHeld(en);
        if (!canOA && !pam) return;
        var reach = meleeReach(en), inside = false, left = false, out = false, entered = false;
        for (var i = 0; i < pts.length; i++) {
            var d = creatureDist(en, t, null, pts[i]);
            if (d <= reach) { inside = true; if (out) entered = true; }
            else { out = true; if (inside) left = true; }
        }
        if (canOA && left) op({ op: 'oa.hint', ids: [en.id, t.id], mode: sent ? 'sentinel' : '' });
        else if (pam && entered) op({ op: 'oa.hint', ids: [en.id, t.id], mode: 'enter' });
    });
}

// 借机攻击者的近战攻击：角色卡的近战武器 / 怪物卡「动作」里第一个近战攻击
function meleeAttackOf(en) {
    var sh = en.sheet && sheets[en.sheet];
    if (!sh) return null;
    var atk = null;
    (sh.attacks || []).some(function(at, i) {
        var r = parseAttackRange((at.props || '') + ' ' + (at.range || ''));
        if (r.reach && !r.normal) { atk = { kind: 'atk', idx: i }; return true; }
        return false;
    });
    if (atk) return atk;
    (sh.sections || []).some(function(sec, si) {
        return (sec.entries || []).some(function(e, ei) {
            if (/近战/.test(e.text || '') && /攻击检定|命中/.test(e.text || '')) { atk = { kind: 'entry', sec: si, idx: ei }; return true; }
            return false;
        });
    });
    if (atk) return atk;
    if (sh.attacks && sh.attacks.length) return { kind: 'atk', idx: 0 };
    return null;
}

function startOA(enemyId, moverId) {
    var en = scene.items[enemyId];
    if (!en) { notice('借机攻击者不在当前场景', true); return; }
    var sh = en.sheet && sheets[en.sheet], src = meleeAttackOf(en);
    if (sh && src) castFromSheet(sh, { kind: src.kind, idx: String(src.idx), sec: String(src.sec) });
    else openActionDialog({ name: '借机攻击', kind: 'attack', attack: '+0', area: { shape: '', size: 0, width: 5 }, targets: 1, reach: meleeReach(en) }, en, null);
    if (!act) return;
    act.caster = en;
    $('acCaster').textContent = en.label || '未命名棋子';
    act.a.cost = 'r';
    act.a.oa = true;
    act.a.name = (act.a.name || '攻击') + '（借机）';
    $('acName').value = act.a.name;
    if ($('acCost')) $('acCost').value = 'r';
    econWarnSync();
    act.presetTargets = scene.items[moverId] ? [moverId] : [];
}

// ===================== 3/4. 记录里的按钮 =====================
// 系统提示（借机、回合效果、传奇动作）后面的按钮
function fightLogBtns(e) {
    if (!e.ref) return '';
    var p = e.ref.split(':');
    var mine = function(id) { var t = scene.items[id]; return t && (me.gm || (t.owner && t.owner === me.name)); };
    if (p[0] === 'oa' && mineTok(scene.items[p[1]]) && canReact(scene.items[p[1]]) && terrainLayerVisible(scene.items[p[1]]))
        return ' <button class="tt-btn small primary" data-oa="' + escapeHtml(p[1] + ':' + p[2]) + '">⚔ ' + (p[3] === 'in' ? '长柄反应攻击' : '借机攻击') + '</button>' +
        (p[3] === 'in' ? '' : warCasterBtn(p[1], p[2])) + '<button class="tt-btn small" data-trigfocus="' + escapeHtml(p[2]) + '">定位</button>';
    if ((p[0] === 'ssave' || p[0] === 'ssavea') && mine(p[1])) return ' <button class="tt-btn small primary" data-ssave="' + escapeHtml(p[1]) + '" data-st="' + escapeHtml(p.slice(2).join(':')) + '"' +
        (p[0] === 'ssavea' ? ' data-sadv="1" title="受到伤害触发的豁免：具有优势（塔莎狂笑术）">🎲 豁免（优势）' : '>🎲 豁免') + '</button>';
    if (p[0] === 'mv' && mine(p[1])) return ' <button class="tt-btn small primary" data-mv="' + escapeHtml(p[1]) + '" data-st="' + escapeHtml(p.slice(2).join(':')) + '" title="主动移动了 5 尺以上才点（被推开等不算）">💥 结算伤害</button>';
    if ((p[0] === 'zm' || p[0] === 'zn') && scene.items[p[1]] && scene.items[p[2]] && (me.gm || mineTok(scene.items[p[1]]))) // 区域：移动 / 进入（zoneMoveCheck）
        return ' <button class="tt-btn small primary" data-zm="' + escapeHtml(p[1] + ':' + p[2] + ':' + (p[0] === 'zm' ? p[3] : '0')) + '">⚡ 结算</button><button class="tt-btn small" data-trigfocus="' + escapeHtml(p[2]) + '">定位</button>';
    if (p[0] === 'dot' && mine(p[1])) return ' <button class="tt-btn small primary" data-dot="' + escapeHtml(p[1]) + '" data-st="' + escapeHtml(p.slice(2).join(':')) + '">🔥 结算伤害</button>';
    if (p[0] === 'la' && me.gm) return ' ' + p[1].split(',').map(function(id) {
        var t = scene.items[id];
        return t ? '<button class="tt-btn small" data-lause="' + escapeHtml(id) + '" title="扣一次传奇动作并打开怪物卡">' + escapeHtml(chipName(t.label)) + ' 用一次</button>' : '';
    }).join('');
    return '';
}

// 行动记录里每个目标后面的按钮：专注豁免、传奇抗性
function fightTargetBtns(e, t, r) {
    if (!t.id || !e.id) return '';
    var mb = masteryBtns(e, t, r) + sneakBtns(e, t, r) + shoveBtns(e, t, r) + featAtkBtns(e, t, r); // 武器精通 / 偷袭 / 推撞 / 顺势斩 / 阻拦（出手的人看得到）
    var tok = scene.items[t.id], ic = interceptBtns(e, t, r) + cxTargetBtns(e, t, r) + fmLogBtnsAll(e, t, r); // 拦截、职业特性、专长模块（各自判断谁看得到）
    var ps = pendingSaveHtml(e, t, r) + ongoingSpellBtn(e,t); // 手动豁免：提示要掷什么（tabletop-class.js）
    if (!tok || !(me.gm || (tok.owner && tok.owner === me.name))) return ps + mb + ic;
    if (!mineTok(tok)) return ps + mb + ic; // 玩家在线：它的反应 / 专注豁免按钮只给玩家看
    var h = '', m = String(t.note || '').match(/(?:需专注豁免|专注豁免改为) DC (\d+)/);
    if (m && t.amount < 0 && hasStatus(tok, 'concentration') && (!t.concCast || statusList(tok).some(function(s){return s.castId===t.concCast;})) && !logEntries.some(function(x) { return x.ref === 'conc:' + hitRef(e,t); }))
        h += '<button class="tt-btn small react-btn" data-concsave="' + escapeHtml(t.id) + '" data-dc="' + m[1] + '" data-log="' + escapeHtml(e.id) + '" title="由服务器掷体质豁免，失败自动结束专注">🎲 专注豁免</button>';
    if (me.gm && r.kind === 'save' && t.saved === 'no' && hintOn('hintLegend')) { // 传奇抗性属于「传奇动作 / 抗性」开关
        var lr = (tok.res || []).filter(function(x) { return x.lr || x.name === '传奇抗性'; })[0];
        if (lr && num(lr.cur, 0) > 0 && !logEntries.some(function(x) { return x.ref === hitRef(e,t); }))
            h += '<button class="tt-btn small react-btn" data-react="legendary" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) +
                '" data-react-ref="' + escapeHtml(hitRef(e,t)) + '" title="扣一次传奇抗性，把这次豁免改为成功并重新结算伤害和状态">传奇抗性（剩 ' + num(lr.cur, 0) + '）</button>';
    }
    return ps + mb + h + reactSpellBtns(e, t, r, tok) + featDefBtns(e, t, r, tok) + ic; // 炼狱叱喝 / 吸收元素 / 招架 / 介入盾牌 / 拦截
}

function fightLogClick(el) {
    var d = el.dataset;
    if (d.ongoing) { useOngoingSpell(d); return true; }
    if (d.oa) { var p = d.oa.split(':'); startOA(p[0], p[1]); return true; }
    if (d.ssave) { op({ op: 'fight.save', ids: [d.ssave], mode: d.sadv ? 'statusadv' : 'status', text: d.st }); el.disabled = true; return true; }
    if (d.dot) { op({ op: 'fight.dot', ids: [d.dot], text: d.st }); el.disabled = true; return true; }
    if (d.zm) { var zq = d.zm.split(':'), zn = +zq[2] || 0; zoneResolveOn(scene.items[zq[0]], zq[1], zn, zn > 0); el.disabled = true; return true; }
    if (d.mv) { op({ op: 'fight.mv', ids: [d.mv], text: d.st }); el.disabled = true; return true; }
    if (d.concsave) { el.disabled=true; op({ op: 'fight.save', ids: [d.concsave], mode: 'conc', hitIndex: +d.hitIndex || 0, dc: parseInt(d.dc, 10) || 10, text: d.log || '' }).then(function(ok){if(ok) el.remove(); else el.disabled=false;}); return true; }
    if (d.mst) return masteryClick(el);
    if (d.cs || d.hr) return reactSpellClick(el);
    if (d.ft) return featClick(el);
    if (d.cx) return cxClick(el);
    if (d.fm) return fmLogClick(el); // 专长模块（tabletop-feats.js）
    if (d.psv) return pendingSaveClick(el);
    if (d.oaspell) return warCasterClick(el);
    if (d.sa) return sneakClick(el);
    if (d.shove) { masteryDone[d.log + ':' + d.shove + ':push'] = true; el.remove(); pushToken(d.shove, d.from, 5); return true; }
    if (d.lause) {
        var t = scene.items[d.lause];
        if (!t) return true;
        var res = JSON.parse(JSON.stringify(t.res || [])), r = res.filter(function(x) { return x.la || x.name === '传奇动作'; })[0];
        if (!r || num(r.cur, 0) <= 0) { notice('传奇动作已经用完了', true); return true; }
        r.cur = num(r.cur, 0) - 1;
        patchItems([{ id: t.id, res: res }]);
        notice(t.label + '：传奇动作剩 ' + r.cur + '/' + r.max);
        if (t.sheet && sheets[t.sheet]) openSheet(t.sheet, t.id);
        return true;
    }
    return false;
}

// ===================== 状态的回合效果设置 =====================
var ABIL_CN = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
var ABIL_BY_CN = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' };

function statusTimerText(s) {
    var p = [];
    if (s.save) p.push((s.save.when === 'start' ? '开始' : '结束') + '豁免 ' + (ABIL_CN[s.save.ab] || '') + ' ' + s.save.dc);
    if (s.dot) p.push((s.dot.when === 'end' ? '结束' : '开始') + '伤害 ' + s.dot.dice + (s.dot.type ? ' ' + s.dot.type : ''));
    return p.join('，');
}

function editStatusTimer(it, i) {
    var list = JSON.parse(JSON.stringify(statusList(it))), s = list[i];
    if (!s) return;
    var cur = [s.save ? (ABIL_CN[s.save.ab] || '') + ' ' + s.save.dc + (s.save.when === 'start' ? ' 开始' : '') : '',
        s.dot ? s.dot.dice + ' ' + (s.dot.type || '') + (s.dot.when === 'end' ? ' 结束' : '') : ''].filter(Boolean).join('；');
    ttAsk({ title: '「' + (s.name || '状态') + '」的回合效果', input: { value: cur, maxlength: 80, placeholder: '留空 = 清除' }, ok: '保存',
        text: '用分号隔开，留空 = 清除：\n· 回合结束时重复豁免：如「感知 15」（加「开始」改为回合开始时）\n· 回合开始时受到伤害：如「1d6 火焰」（加「结束」改为回合结束时）' })
        .then(function(v) { if (v != null && scene.items[it.id]) statusTimerApply(it, list, s, v); });
}

function statusTimerApply(it, list, s, v) {
    delete s.save; delete s.dot;
    String(v).split(/[；;]/).forEach(function(part) {
        part = part.trim();
        if (!part) return;
        var m = part.match(/(力量|敏捷|体质|智力|感知|魅力)\s*(?:豁免)?\s*(?:DC)?\s*(\d+)/i);
        if (m) { s.save = { ab: ABIL_BY_CN[m[1]], dc: +m[2], when: /开始/.test(part) ? 'start' : 'end' }; return; }
        var d = part.match(/(\d*d\d+(?:\s*[+\-]\s*\d+)?)\s*([^\s开始结束]*)/i);
        if (d) s.dot = { dice: d[1].replace(/\s/g, ''), type: (d[2] || '').replace(/伤害$/, ''), when: /结束/.test(part) ? 'end' : 'start' };
    });
    patchItems([{ id: it.id, status: list }]);
    $('selPanel').dataset.ids = '';
    renderSelPanel();
}

// 行动框：从说明里认出「每个回合结束时重复豁免」「每个回合开始时受到 XdY 伤害」
function parseTurnEffects(a, text) {
    var t = String(text || '');
    if (/回合结束时[^。]{0,24}(?:重复|再次|再进行)[^。]{0,8}豁免|在其每个回合结束时[^。]{0,16}豁免/.test(t)) a.repeatSave = true;
    var m = t.match(new RegExp('回合开始时[^。]{0,20}?(\\d+d\\d+(?:\\s*[+＋]\\s*\\d+)?)\\s*点?\\s*(' + DMG_TYPES + ')?\\s*伤害'));
    if (m) a.dot = m[1].replace(/\s|＋/g, function(c) { return c === '＋' ? '+' : ''; }) + (m[2] ? ' ' + m[2] : '');
}

// 附加到目标身上的状态：带上回合效果
function statusWithTurnEffects(st, a) {
    if (!st) return st;
    if (a.grapple && st.id === 'grappled') { st.dc = a.dc; if (a.casterId) st.by = a.casterId; } // 挣脱时对抗的 DC
    if (a.repeatSave && a.kind === 'save' && a.save && a.dc) st.save = { ab: a.save, dc: a.dc, when: 'end' };
    var d = String(a.dot || '').trim().match(/^(\d*d\d+(?:[+\-]\d+)?)\s*(\S*)/i);
    if (d) st.dot = { dice: d[1], type: (d[2] || '').replace(/伤害$/, ''), when: 'start' };
    if (a.until === 'srcEnd' || a.until === 'srcStart') st.exp = { when: a.until === 'srcEnd' ? 'end' : 'start' }; // 服务器记下施放者和回合
    return wsStatusExtras(st, a); // 武器增益 / 轰雷剑移动伤害 / 斩击法术的回合效果（tabletop-wspell.js）
}

// ===================== 5. 多重攻击 =====================
var CN_COUNT = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
var multi = null;

// 名字前面最近的「X 次」：「一次啮咬和两次爪击」里爪击是 2 次
function countBefore(text, at) {
    var before = text.slice(Math.max(0, at - 8), at), re = /([一两二三四五六\d])\s*次/g, m, last = null;
    while ((m = re.exec(before))) last = m;
    if (!last || /[，。；、和与及]/.test(before.slice(last.index + last[0].length))) return 1;
    return CN_COUNT[last[1]] || parseInt(last[1], 10) || 1;
}

function multiattackPlan(sh, si, ei) {
    var text = String(sh.sections[si].entries[ei].text || ''), plan = [];
    (sh.sections || []).forEach(function(sec, s2) {
        (sec.entries || []).forEach(function(en, e2) {
            if (s2 === si && e2 === ei) return;
            var name = String(en.name || '').replace(/[（(][^）)]*[）)]/g, '').replace(/[。.]$/, '').trim();
            if (!name || name.length > 12 || !entryActionable(en.text)) return;
            var at = text.indexOf(name);
            if (at < 0) return;
            plan.push({ name: name, sec: s2, idx: e2, left: countBefore(text, at) });
        });
    });
    (sh.attacks || []).forEach(function(at, i) {
        var pos = text.indexOf(at.name);
        if (pos < 0 || plan.some(function(p) { return p.name === at.name; })) return;
        plan.push({ name: at.name, atk: i, left: countBefore(text, pos) });
    });
    if (!plan.length) { // 没认出来：列出所有能结算的攻击
        (sh.sections || []).forEach(function(sec, s2) {
            (sec.entries || []).forEach(function(en, e2) {
                if ((s2 !== si || e2 !== ei) && /攻击检定|命中/.test(en.text || '') && entryActionable(en.text))
                    plan.push({ name: String(en.name || '攻击').replace(/[。.]$/, ''), sec: s2, idx: e2, left: 0 });
            });
        });
        (sh.attacks || []).forEach(function(at, i) { plan.push({ name: at.name, atk: i, left: 0 }); });
    }
    return plan;
}

function openMultiattack(sh, si, ei) {
    multi = { sheet: sh.id, plan: multiattackPlan(sh, si, ei), name: sh.name || '' };
    renderMultiBar();
}

function renderMultiBar() {
    var bar = $('multiBar');
    if (!multi) { bar.style.display = 'none'; return; }
    var sh = sheets[multi.sheet];
    if (!sh) { multi = null; bar.style.display = 'none'; return; }
    bar.innerHTML = '<b>⚔ ' + escapeHtml(multi.name) + ' · ' + escapeHtml(multi.title || '多重攻击') + '</b>' + (multi.plan.length ? multi.plan.map(function(p, i) {
        return '<button class="tt-btn small' + (p.left > 0 ? ' primary' : '') + '" data-mi="' + i + '">' + escapeHtml(p.name) + (p.left > 0 ? ' ×' + p.left : '') + '</button>';
    }).join('') : '<span class="tt-hint">卡上没有可结算的攻击</span>') +
        '<span class="tt-hint">点一次打开一次攻击；顺序、目标由你决定</span><button class="tt-btn small" data-mi="close">✕</button>';
    bar.style.display = '';
}

function onMultiBarClick(e) {
    var b = e.target.closest('[data-mi]');
    if (!b || !multi) return;
    if (b.dataset.mi === 'close') { multi = null; renderMultiBar(); return; }
    var p = multi.plan[+b.dataset.mi], sh = sheets[multi.sheet];
    if (!p || !sh) return;
    var pc = p.caster && scene.items[p.caster];
    if (p.unarmed && pc) monkUnarmed(pc, sh, p.cost || 'n'); // 疾风连击（卡上没有徒手攻击时）
    else {
        if (p.cost) actPreset = { caster: pc || null, cost: p.cost, at: Date.now() }; // 疾风连击的每一下不再记消耗
        castFromSheet(sh, p.atk != null ? { kind: 'atk', idx: String(p.atk) } : { kind: 'entry', sec: String(p.sec), idx: String(p.idx) });
    }
    if (p.left > 0) p.left--;
    if (multi && multi.title && multi.plan.every(function(x) { return !(x.left > 0); })) multi = null; // 疾风连击等次数打完：收起
    renderMultiBar();
}

// ===================== 设置：战斗提示开关 =====================
// 自动化分类（都默认开，关掉的写 false 存进房间设置）；规则和完整清单见 docs/战斗规则.md 第 13 节
var AUTO_GROUPS = [
    { title: '判定与结算', items: [
        ['autoTraits', '按特性名自动识别判定修正', '角色卡上的特性名自动生效：反射闪避、魔法抗性、矮人体魄、守护灵光（自己和 10 尺内同队友方）、战俑构装坚韧、龙裔血统抗性、提夫林遗赠、「X抗性」种族特性、战争化身等。关掉后只用卡上手动加的「判定修正」'],
        ['autoCond', '状态对攻击的影响', '攻击时按双方状态自动给优势 / 劣势 / 近身自动重击，以及祝福 / 灾祸 / 力竭的加减值'],
        ['autoCover', '自动掩护', '确认目标时按墙、门窗和挡路的生物自动算半身 / 四分之三 / 完全掩护']] },
    { title: '回合流程', items: [
        ['hintEcon', '动作经济', '先攻条显示动作 / 附赠 / 反应，结算时自动勾选；额外攻击按攻击动作计数'],
        ['hintTurn', '回合开始 / 结束效果', '闪避 / 撤离 / 疾走自动结束，「直到回合结束 / 开始」的状态自动去掉，重复豁免和持续伤害提示'],
        ['hintLegend', '传奇动作与充能', '传奇动作提示与恢复、传奇抗性按钮、充能自动掷骰']] },
    { title: '战斗提示', items: [
        ['hintOA', '借机攻击', '拖动棋子离开敌人触及范围时提示（哨兵、长柄武器大师、战地施法者也在这里）'],
        ['hintMastery', '武器精通', '攻击命中 / 失手后按武器精通给出后续按钮（侵扰、削弱、失衡、推离、擦掠、横扫、缓速）'],
        ['hintReact', '反应法术', '施法后的法术反制按钮，受伤后的炼狱叱喝 / 吸收元素按钮'],
        ['hintReactionNotice', '反应弹窗提醒', '符合条件时提醒对应角色的控制者。关闭后保留记录中的反应按钮。']] },
    { title: '职业特性', master: ['hintClass', '职业特性（总开关）', '关掉后下面所有职业的按钮和自动处理都停止'], items: [
        ['hcFighter', '战士 / 符文骑士', '回气、动作如潮、战术思维、战术转进、不屈、究明攻击；巨人之力、各种符文、符文之盾'],
        ['hcMonk', '武僧 / 四象武者', '功力、武艺、疾风连击、坚强防御、疾步如风、运转周天、拨挡反弹、震慑拳、圆融自在；元素同调、元素爆破拳'],
        ['hcCleric', '牧师 / 战争领域', '神圣火花、驱散亡灵、神圣打击、强力施法、神圣干预；战争祭司、导引打击、战神祝福'],
        ['hcDruid', '德鲁伊 / 星辰结社', '荒野变形、荒野伙伴、荒野复苏、原力蛮击；星图、星耀形态（巨龙座专注豁免）、宇宙预兆'],
        ['hcWizard', '法师 / 预言师', '奥术回想、招牌法术；预兆、专业预言、天眼通'],
        ['hcArtificer', '奇械师 / 魔炮师', '灵光一闪；魔能炮台、奥法火器、要塞阵地'],
        ['hcPaladin', '圣武士 / 征服·守望之誓', '圣疗、至圣斩（含圣武斩免费一次）和斩击法术、神圣感知、信实坐骑；征服威压、神助打击；守望者的意志、驱散异域（守护灵光属于上面的「按特性名自动识别判定修正」）'],
        ['hcSorcerer', '术士 / 狂野·龙族术法', '术法点、法术位 ↔ 术法点、先天术法（DC +1、法术攻击优势）、超魔（瞬发 / 强效 / 升阶 / 双生 / 远程 …）、术法复苏；狂野魔法浪涌、混乱之潮'],
        ['hcWarlock', '魔契师 / 咒剑', '咒剑诅咒（伤害 + 熟练、19 重击、击杀回血）、饥渴魔刃、苦痛魔爆、邪魔活力、秘法回流；脆弱诅咒 +1d6'],
        ['hcOther', '野蛮人 / 游荡者 / 吟游诗人', '狂暴（狂暴伤害自动加）、偷袭、诗人激励']] },
    { title: '专长与种族', items: [
        ['hintFeat', '专长', '巨武器大师 / 巨武器战斗、长柄武器大师、哨兵、神射手 / 强弩专家 / 擒抱者、战地施法者、幸运、防御式决斗、拦截、盾牌大师（介入盾牌、盾击）、徒手战斗 / 酒馆斗殴者、凶蛮打手、双持客 / 双武器战斗、紫龙新兵、元素掌控'],
        ['hintRace', '种族特性', '龙裔吐息武器 / 龙族飞翼、化兽者化兽 / 迅捷']] }
];
var HINT_KEYS = [];
AUTO_GROUPS.forEach(function(g) { if (g.master) HINT_KEYS.push(g.master); HINT_KEYS = HINT_KEYS.concat(g.items); });

function renderFightHints() {
    var box = $('fightHintBox');
    if (!box || !me.gm) return;
    var row = function(k, sub, off) {
        return '<div class="set-row"' + (sub ? ' style="padding-left:14px;' + (off ? 'opacity:.5;' : '') + '"' : '') + '><label title="' + escapeHtml(k[2]) + '">' + k[1] + '</label>' +
            '<input type="checkbox" data-hint="' + k[0] + '"' + (hintOn(k[0]) ? ' checked' : '') + '></div>';
    };
    box.innerHTML = '<h5>战斗自动化</h5>' + AUTO_GROUPS.map(function(g) {
        var off = g.master && !hintOn(g.master[0]);
        return '<div class="tt-hint" style="margin:8px 0 2px;font-weight:bold;">' + g.title + '</div>' + (g.master ? row(g.master, false) : '') +
            g.items.map(function(k) { return row(k, !!g.master, off); }).join('');
    }).join('') + '<div class="tt-hint">都只是辅助，不会拦住任何操作；每个角色是否自动掷豁免在它的属性面板里设置。规则说明见项目里的 docs/战斗规则.md。</div>';
}

function initFight() {
    $('multiBar').addEventListener('click', onMultiBarClick);
    $('fightHintBox').addEventListener('change', function(e) {
        var k = e.target.dataset.hint;
        if (k) setRoomSetting(k, e.target.checked ? null : false);
    });
    renderFightHints();
}

// ===================== 6. 武器精通（2024）与徒手打击 =====================
var MASTERY = {
    '侵扰': '命中并造成伤害后，你对该生物的下一次攻击检定具有优势（到你下回合结束）',
    '削弱': '命中后，该生物的下一次攻击检定具有劣势（到你下回合开始）',
    '失衡': '命中后，目标进行体质豁免（DC 8 + 属性调整值 + 熟练加值），失败则倒地',
    '推离': '命中体型不超过大型的生物时，可以把它直线推离至多 10 尺',
    '擦掠': '攻击失手时，仍造成等于属性调整值的伤害（同武器伤害类型）',
    '横扫': '近战命中后，可以对它 5 尺内、你触及内的另一个生物再攻击一次（伤害不加属性调整值，每回合一次）',
    '缓速': '命中并造成伤害时，目标速度 −10 尺，直到你下回合开始（不叠加）',
    '迅击': '轻型武器的额外攻击改为攻击动作的一部分，不占附赠动作（每回合一次）'
};
var MASTERY_EN = { vex: '侵扰', sap: '削弱', topple: '失衡', push: '推离', graze: '擦掠', cleave: '横扫', slow: '缓速', nick: '迅击' };

function normMastery(s) {
    s = String(s || '').trim();
    if (!s) return '';
    for (var k in MASTERY) if (s.indexOf(k) >= 0) return k;
    var en = s.toLowerCase().match(/[a-z]+/);
    return en && MASTERY_EN[en[0]] || '';
}

// 武器名 → 规则库里的武器（去掉 +1、括号）
function weaponBaseName(n) { return String(n || '').replace(/[+＋]\s*\d/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/^\s*(魔法|精制)\s*/, '').trim(); }

// 角色有没有精通这把武器（武器上写的精通词条只是武器的属性，角色要有「武器精通」特性才能用）：
// 攻击条目上手动设过 mastered 就按它；否则角色卡有「武器精通」特性才算——特性文字里点名了自己的哪几把武器就只算那几把，没点名就都算
function weaponMastered(sh, at) {
    if (!at) return false;
    if (typeof at.mastered === 'boolean') return at.mastered;
    if (!sh) return false;
    var texts = [];
    var push = function(e) { if (/^(?:武器精通|weaponmastery)|^(?:武器大师|weaponmaster)(?:$|[（(])/i.test(String(e && e.name || '').replace(/\s/g, ''))) texts.push((e.name || '') + ' ' + (e.text || e.desc || '')); }; // 不含「巨武器大师」「长柄武器大师」
    (sh.features || []).forEach(push);
    (sh.sections || []).forEach(function(sec) { (sec.entries || []).forEach(push); });
    if (!texts.length) return false;
    var txt = texts.join(' '), mine = weaponBaseName(at.name);
    var named = (sh.attacks || []).map(function(x) { return weaponBaseName(x.name); }).filter(function(n) { return n && txt.indexOf(n) >= 0; });
    return !named.length || named.indexOf(mine) >= 0;
}

// 行动框里改了「已精通」：记到角色卡的这条武器攻击上（下次默认就按它）
function masteredSave() {
    if (!act || act.a.atkIdx == null || !act.sheet) return;
    var sh = sheets[act.sheet.id], at = sh && sh.attacks && sh.attacks[act.a.atkIdx];
    if (!at || !canEditSheet(sh)) return;
    var on = $('acMastered').checked, auto = weaponMastered(sh, { name: at.name, mastered: null });
    var attacks = JSON.parse(JSON.stringify(sh.attacks));
    if (on === auto) delete attacks[act.a.atkIdx].mastered; else attacks[act.a.atkIdx].mastered = on;
    sh.attacks = attacks;
    op({ op: 'sheet', sheet: { id: sh.id, attacks: attacks } });
}

// 角色卡的武器攻击没写精通、但角色有「武器精通」时，从规则库的武器表补上
function fillMasteryFromRules(a, sh) {
    if (a.mastery || !sh || !sheetHasEntry(sh, /武器精通|weaponmastery/i)) return;
    ruleLookup('装备', weaponBaseName(a.name)).then(function(w) {
        var m = w && normMastery(w.mastery);
        if (!m || !act || act.a !== a || a.mastery) return;
        a.mastery = m;
        $('acMastery').value = m;
        syncActionDialog();
    });
}

function sheetAbilityMod(sh, key) {
    sh = abilSheet(sh); // 魔能炮台：属性跟随主控
    var cn = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[key];
    var ab = (sh && sh.abilities || []).filter(function(x) { return x.key === key || x.name === cn; })[0];
    if (!ab) return 0;
    if (ab.mod != null && ab.mod !== '') return num(String(ab.mod).replace('+', ''), 0);
    return Math.floor((num(ab.score, 10) - 10) / 2);
}
function sheetProf(sh) {
    var p = parseInt(String(sh && sh.prof || '').replace('+', ''), 10);
    if (p > 0) return p;
    if (masterSheet(sh)) return sheetProf(masterSheet(sh)); // 随从用主控的熟练加值
    var cr = String(sh && sh.cr || '').replace(/\s/g, ''), c = cr.indexOf('/') > 0 ? 0 : parseInt(cr, 10) || 0;
    if (sh && sh.kind !== 'pc' && cr) return c >= 29 ? 9 : c >= 25 ? 8 : c >= 21 ? 7 : c >= 17 ? 6 : c >= 13 ? 5 : c >= 9 ? 4 : c >= 5 ? 3 : 2;
    var lv = parseInt(sh && sh.level, 10) || 1;
    return 2 + Math.floor((Math.max(1, lv) - 1) / 4);
}

// 攻击记录里的命中加值：「1d20 + 5」「2d20kh1 + 5 + 1d4」→ 5
function attackBonusOf(t) {
    var m = String(t && t.attack && t.attack.expr || '').replace(/\s/g, '').match(/^\d*d20(?:k[hl]1)?([+\-]\d+)/i);
    return m ? parseInt(m[1], 10) : 0;
}

// 推开：沿施加者 → 目标的方向推 ft 尺
function pushToken(tid, fromId, ft) {
    var t = scene.items[tid], f = scene.items[fromId];
    if (!t || !f) { notice('找不到推的方向（施加者不在当前场景）', true); return; }
    var a = tokenCenter(f), b = tokenCenter(t), dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, px = ftToPx(ft);
    patchItems([{ id: t.id, x: r1((t.x || 0) + dx / d * px), y: r1((t.y || 0) + dy / d * px) }]);
    notice('已把「' + (t.label || '目标') + '」推开 ' + ft + ' 尺（Ctrl+Z 撤销）');
}

function addStatusTo(tok, st) {
    if (!tok) return;
    var list = statusList(tok).filter(function(s) { return !(s.id === st.id && (st.vs == null || s.vs === st.vs)); }).concat([st]);
    patchItems([{ id: tok.id, status: list }]);
}

// 记录里攻击目标后面的精通按钮（出手的人和 GM 看得到）
function masteryBtns(e, t, r) {
    if (r.kind !== 'attack' || !r.mastery || !hintOn('hintMastery') || !(me.gm || e.who === me.name) || !t.id) return '';
    var key = e.id + ':' + t.id;
    if (masteryDone[key]) return '';
    var hit = t.hit === 'hit' || t.hit === 'crit', dealt = t.amount < 0, m = r.mastery, b = '';
    var btn = function(kind, label) {
        return '<button class="tt-btn small react-btn" data-mst="' + kind + '" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" title="' + escapeHtml('武器精通「' + m + '」：' + (MASTERY[m] || '')) + '">' + label + '</button>';
    };
    if (hit) {
        if (m === '侵扰' && dealt) b = btn('vex', '侵扰：下次攻击优势');
        else if (m === '削弱') b = btn('sap', '削弱：它下次攻击劣势');
        else if (m === '失衡') b = btn('topple', '失衡：体质豁免');
        else if (m === '推离') b = btn('push', '推离 10 尺');
        else if (m === '缓速' && dealt) b = btn('slow', '缓速 −10 尺');
        else if (m === '横扫' && !onceBtnUsed(r.casterId && scene.items[r.casterId], 'clvKey')) b = btn('cleave', '横扫：再打一个'); // 每回合一次
    } else if (m === '擦掠' && (t.hit === 'miss' || t.hit === 'fumble')) b = btn('graze', '擦掠伤害');
    return b;
}
var masteryDone = {};

function masteryClick(el) {
    var d = el.dataset, ent = logEntries.filter(function(x) { return x.id === d.log; })[0];
    if (!ent || !ent.act) return true;
    var r = ent.act, t = (r.targets || []).filter(function(x) { return x.id === d.tok; })[0] || {};
    var caster = r.casterId && scene.items[r.casterId], tgt = scene.items[d.tok];
    if (!tgt) { notice('目标不在当前场景', true); return true; }
    var sh = caster && caster.sheet && sheets[caster.sheet];
    var bonus = attackBonusOf(t), prof = sheetProf(sh);
    masteryDone[d.log + ':' + d.tok] = true;
    el.remove();
    switch (d.mst) {
    case 'vex':
        if (!caster) { notice('找不到出手的棋子', true); return true; }
        addStatusTo(caster, { id: 'vex', name: '精通·侵扰', icon: '🎯', color: '#ffb74d', vs: tgt.id, vsName: tgt.label || '', rounds: 2 });
        notice((caster.label || '') + ' 对「' + (tgt.label || '目标') + '」的下一次攻击具有优势');
        break;
    case 'sap':
        addStatusTo(tgt, { id: 'sapped', name: '削弱', icon: '🫠', color: '#8d6e63', rounds: 1 });
        break;
    case 'slow':
        addStatusTo(tgt, { id: 'slowed', name: '缓速', icon: '🐌', color: '#90a4ae', rounds: 1 });
        break;
    case 'push':
        if (!caster) { notice('找不到出手的棋子（推的方向）', true); return true; }
        pushToken(tgt.id, caster.id, 10);
        break;
    case 'topple':
        openActionDialog({ name: '失衡（' + r.name + '）', kind: 'save', save: 'con', dc: 8 + bonus, status: 'prone', reach: 0, cost: 'n', area: { shape: '', size: 0, width: 5 }, targets: 1,
            scaleNote: '失衡：DC = 8 + 属性调整值 + 熟练加值，默认按命中加值估算（魔法武器加值要减掉）' }, caster || null, sh || null);
        act.presetTargets = [tgt.id];
        break;
    case 'graze':
        openActionDialog({ name: '擦掠（' + r.name + '）', kind: 'auto', damage: String(Math.max(0, bonus - prof)), dtype: r.damageType || '', cost: 'n', area: { shape: '', size: 0, width: 5 }, targets: 1,
            scaleNote: '擦掠：伤害 = 属性调整值，默认按命中加值 − 熟练加值估算' }, caster || null, sh || null);
        act.presetTargets = [tgt.id];
        break;
    case 'cleave':
        // 伤害不加属性调整值（为负时照加）；原攻击是重击时骰子已经翻倍，横扫这一下按普通骰数
        var dmg = String(t.damage && t.damage.expr || '').replace(/\s/g, '').replace(/\+\d+$/, '');
        if (t.hit === 'crit') dmg = dmg.replace(/(\d+)d(\d+)/g, function(all, n, d) { return Math.max(1, Math.ceil(+n / 2)) + 'd' + d; });
        if (caster) markOnce(caster, 'clvKey');
        openActionDialog({ name: r.name + '（横扫）', kind: 'attack', attack: (bonus >= 0 ? '+' : '') + bonus, damage: dmg, dtype: r.damageType || '', reach: 5, cost: 'n', mastery: '',
            area: { shape: '', size: 0, width: 5 }, targets: 1, scaleNote: '横扫：攻击原目标 5 尺内、你触及内的另一个生物；伤害不加属性调整值（为负时照加），每回合一次' }, caster || null, sh || null);
        break;
    }
    return true;
}

// 攻击之后：用掉施放者身上的「侵扰」（对这些目标）和「削弱」
function masteryAfterAttack(a, caster, ids) {
    if (a.kind !== 'attack' || !caster) return;
    var list = statusList(caster), keep = list.filter(function(s) { return !(s.id === 'vex' && ids.indexOf(s.vs) >= 0) && s.id !== 'sapped' && s.id !== 'lucky'; });
    if (keep.length !== list.length) patchItems([{ id: caster.id, status: keep.length ? keep : null }]);
}

// 属性面板「徒手」：徒手打击 / 擒抱 / 推撞（2024：目标力量或敏捷豁免，DC 8 + 力量调整值 + 熟练加值）
function unarmedRowHtml(it) {
    if (!canEdit(it) || !isCreatureToken(it)) return '';
    return '<div class="prop-row"><label>徒手</label><button class="tt-btn small" data-act="unarmed" title="徒手打击：命中 1 + 力量调整值 钝击">👊 打击</button>' +
        '<button class="tt-btn small" data-act="grapple" title="擒抱：目标力量或敏捷豁免（取高），失败则受擒；需要一只空手，目标至多大你一个体型">🤼 擒抱</button>' +
        '<button class="tt-btn small" data-act="shove" title="推撞：目标力量或敏捷豁免（取高），失败则倒地或被推开 5 尺">推撞</button></div>';
}

function fightSelAct(act0, ids) {
    if (fmSelAct(act0, ids)) return true; // 专长模块（tabletop-feats.js）
    if (classSelAct(act0, ids) || featSelAct(act0, ids) || cxSelAct(act0, ids)) return true; // 职业特性 / 专长一键
    if (act0 !== 'unarmed' && act0 !== 'grapple' && act0 !== 'shove') return false;
    var it = scene.items[ids[0]];
    if (!it) return true;
    var sh = it.sheet && sheets[it.sheet], str = sheetAbilityMod(sh, 'str'), pb = sheetProf(sh), dc = 8 + str + pb;
    var base = { area: { shape: '', size: 0, width: 5 }, targets: 1, reach: 5, cost: 'a' };
    if (act0 === 'unarmed') {
        var ui = sh && (sh.attacks || []).findIndex(function(x) { return /徒手/.test(x.name || ''); });
        if (sh && ui >= 0) { castFromSheet(sh, { kind: 'atk', idx: String(ui) }); return true; }
        if (sh && monkLv(sh)) { monkUnarmed(it, sh, 'a'); return true; } // 武僧：武艺骰（tabletop-class.js）
        var ufs = sheetFeat(sh, 'unarmedFS'), tb = sheetFeat(sh, 'brawler');
        openActionDialog(Object.assign(base, { name: '徒手打击', kind: 'attack', attack: signed(str + pb) || '+0', dtype: '钝击',
            damage: ufs ? '1d6' + signed(str) : tb ? '1d4' + signed(str) : String(Math.max(1, 1 + str)),
            scaleNote: ufs ? '徒手战斗：伤害 1d6 + 力量调整值（没拿武器和盾牌时可以改成 1d8）' : tb ? '酒馆斗殴者：伤害 1d4 + 力量调整值，伤害骰掷出 1 可以重掷；命中后可以把目标推开 5 尺' :
                '徒手打击：命中 = 力量调整值 + 熟练加值，伤害 = 1 + 力量调整值（武僧等可在这里改成武艺骰）' }), it, sh || null);
    } else {
        var g = act0 === 'grapple';
        openActionDialog(Object.assign(base, { name: g ? '擒抱' : '推撞', kind: 'save', save: 'strdex', dc: dc, status: g ? 'grappled' : 'prone', grapple: g, casterId: it.id,
            scaleNote: (g ? '擒抱：需要一只空手；目标至多大你一个体型。失败受擒，可以用动作挣脱（运动或特技对抗 DC ' + dc + '）' :
                '推撞：目标至多大你一个体型。默认失败则倒地；想推开 5 尺就把附加状态改成（无），结算后点记录里的「推开 5 尺」') + '。DC = 8 + 力量 ' + signed(str) + ' + 熟练 ' + pb }), it, sh || null);
    }
    return true;
}

// 推撞失败：推开 5 尺
function shoveBtns(e, t, r) {
    if (r.kind !== 'save' || !/^推撞/.test(r.name || '') || !(t.saved === 'no' || t.saved === 'auto') || !r.casterId || !(me.gm || e.who === me.name)) return '';
    if (masteryDone[e.id + ':' + t.id + ':push']) return '';
    return '<button class="tt-btn small react-btn" data-shove="' + escapeHtml(t.id) + '" data-log="' + escapeHtml(e.id) + '" data-from="' + escapeHtml(r.casterId) + '">推开 5 尺</button>';
}

// ===================== 7. 职业特性一键（2024 玩家手册） =====================
// 偷袭（命中后记录里一键加伤，每回合一次）、狂暴（进入 / 结束；狂暴伤害在行动框里自动加）、
// 回气、动作如潮、诗人激励。次数记在棋子资源里（没有就按等级表新建），都可以手动改。
function byLevel(table, lv) { var v = table[0][1]; table.forEach(function(t) { if (lv >= t[0]) v = t[1]; }); return v; }
var CF = {
    rageUses: [[1, 2], [3, 3], [6, 4], [12, 5], [17, 6]],
    rageDmg: [[1, 2], [9, 3], [16, 4]],
    windUses: [[1, 2], [4, 3], [10, 4]],
    surgeUses: [[2, 1], [17, 2]],
    bardDie: [[1, 'd6'], [5, 'd8'], [10, 'd10'], [15, 'd12']]
};

// 职业等级：「战士 5」「战士 3 / 游荡者 2」；只写了职业名时用总等级
function classLevel(sh, cn) {
    if (!sh) return 0;
    var cls = String(sh.class || '') + ' ' + String(sh.subclass || ''), m = cls.match(new RegExp(cn + '\\s*(\\d+)'));
    if (m) return parseInt(m[1], 10);
    return cls.indexOf(cn) >= 0 ? (parseInt(sh.level, 10) || 1) : 0;
}

// 棋子资源：按名字找（比如「回气」，名字里包含就算），没有就按等级表新建——和 cxRes（tabletop-class.js，按正则找）是同一套
function featNameRe(name) {
    if (name === '幸运点') return /幸运点|luck\s*points?/i;
    return new RegExp(String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}
function featRes(tok, name, max) { return cxRes(tok, featNameRe(name), name, max); }
function spendFeat(tok, name, max) { return cxSpend(tok, featNameRe(name), name, max); }
function featLeft(tok, name, max) { return cxLeft(tok, featNameRe(name), name, max); }

function classRowHtml(it) {
    var sh = it.sheet && sheets[it.sheet];
    if (!sh || !canEdit(it)) return ''; // 每个职业各自看 clsOn（含总开关）；种族按钮、关了开关后的「结束」按钮不受职业总开关影响
    var b = [], bar = classLevel(sh, '野蛮人'), fig = classLevel(sh, '战士'), bard = classLevel(sh, '吟游诗人');
    if (clsOn('hcOther') && sheetHasEntry(sh, /狂暴|rage/i) && (bar || /狂暴/.test(JSON.stringify(sh.features || [])))) {
        var lvB = bar || parseInt(sh.level, 10) || 1;
        b.push(hasStatus(it, 'raging') ? '<button class="tt-btn small" data-act="cf-rageend">结束狂暴</button>' :
            '<button class="tt-btn small" data-act="cf-rage" title="附赠动作：钝穿挥抗性、力量检定与豁免优势、力量近战加伤 +' + byLevel(CF.rageDmg, lvB) + '">😡 狂暴（' + featLeft(it, '狂暴', byLevel(CF.rageUses, lvB)) + '）</button>');
    }
    if (recklessCan(it, sh)) b.push('<button class="tt-btn small" data-act="cf-reckless" title="鲁莽攻击：在你回合的第一次攻击检定时决定。直到你下个回合开始，你用力量的攻击检定具有优势，针对你的攻击检定也具有优势（也可以直接在攻击的行动框里勾）">😤 鲁莽攻击</button>');
    if (clsOn('hcFighter') && sheetHasEntry(sh, /回气|secondwind/i)) {
        var lvF = fig || parseInt(sh.level, 10) || 1;
        b.push('<button class="tt-btn small" data-act="cf-wind" title="附赠动作：恢复 1d10 + 战士等级（' + lvF + '）生命">回气（' + featLeft(it, '回气', byLevel(CF.windUses, lvF)) + '）</button>');
    }
    if (clsOn('hcFighter') && sheetHasEntry(sh, /动作如潮|actionsurge/i)) {
        var lvS = fig || parseInt(sh.level, 10) || 2;
        b.push('<button class="tt-btn small" data-act="cf-surge" title="本回合额外获得一个动作（不能是魔法动作）">动作如潮（' + featLeft(it, '动作如潮', byLevel(CF.surgeUses, Math.max(2, lvS))) + '）</button>');
    }
    if (clsOn('hcOther') && sheetHasEntry(sh, /诗人激励|吟游诗人激励|bardicinspiration/i)) {
        var lvD = bard || parseInt(sh.level, 10) || 1, cha = Math.max(1, sheetAbilityMod(sh, 'cha'));
        b.push('<button class="tt-btn small" data-act="cf-bardic" title="附赠动作：60 尺内一名其他生物获得一颗诗人激励骰（' + byLevel(CF.bardDie, lvD) + '）">🎵 诗人激励（' + featLeft(it, '诗人激励', cha) + '）</button>');
    }
    b = b.concat(cxPanelBtns(it, sh), endBtnsWhenOff(it)); // tabletop-class.js：战士 / 符文骑士 / 化兽…；开关关了但效果还开着的「结束」按钮（tabletop-class2.js）
    return b.length ? '<div class="prop-row"><label>职业</label><span class="prop-btns" style="margin:0;">' + b.join('') + '</span></div>' : '';
}

function classSelAct(act0, ids) {
    if (!/^cf-/.test(act0 || '')) return false;
    var it = scene.items[ids[0]], sh = it && it.sheet && sheets[it.sheet];
    if (!it || !sh) return true;
    var lv = function(cn, d) { return classLevel(sh, cn) || parseInt(sh.level, 10) || d; };
    if (act0 === 'cf-rage') {
        if (!spendFeat(it, '狂暴', byLevel(CF.rageUses, lv('野蛮人', 1)))) return true;
        var st = statusList(it).filter(function(s) { return s.id !== 'raging'; }).concat([{ id: 'raging', name: '狂暴', icon: '😡', color: '#e53935' }]);
        patchItems([{ id: it.id, status: st }]);
        econAfterAction({ cost: 'b' }, it);
    } else if (act0 === 'cf-reckless') {
        if (!recklessCan(it, sh)) { notice('鲁莽攻击只能在你回合的第一次攻击检定时决定', true); return true; }
        recklessOn(it);
    } else if (act0 === 'cf-rageend') {
        patchItems([{ id: it.id, status: statusList(it).filter(function(s) { return s.id !== 'raging'; }) }]);
    } else if (act0 === 'cf-wind') {
        var lf = lv('战士', 1);
        if (!spendFeat(it, '回气', byLevel(CF.windUses, lf))) return true;
        openActionDialog({ name: '回气', kind: 'heal', damage: '1d10+' + lf, cost: 'b', area: { shape: '', size: 0, width: 5 }, targets: 1, scaleNote: '回气：1d10 + 战士等级 ' + lf }, it, sh);
        act.presetTargets = [it.id];
        if (lf >= 5 && clsOn('hcFighter')) { // 战术转进：用回气时可以移动至多一半速度，不引发借机攻击
            var dg = STATUS_BY_ID.disengaged;
            addStatusTo(it, { id: 'disengaged', name: dg.name, icon: dg.icon, color: dg.color });
            notice('战术转进：本回合可以移动至多一半速度，不会引发借机攻击（已挂上「撤离」）', false, 5000);
        }
    } else if (act0 === 'cf-surge') {
        if (it.econ && it.econ.surge) { notice('动作如潮每回合只能用一次', true); return true; }
        if (!spendFeat(it, '动作如潮', byLevel(CF.surgeUses, Math.max(2, lv('战士', 2))))) return true;
        var e = JSON.parse(JSON.stringify(it.econ || {}));
        delete e.a;
        delete e.atk; // 新的动作可以重新执行攻击动作（额外攻击重新计数）
        e.surge = true;
        patchItems([{ id: it.id, econ: e }]);
        notice((it.label || '') + ' 动作如潮：本回合多一个动作（不能是魔法动作）');
    } else if (act0 === 'cf-bardic') {
        var die = byLevel(CF.bardDie, lv('吟游诗人', 1));
        if (!spendFeat(it, '诗人激励', Math.max(1, sheetAbilityMod(sh, 'cha')))) return true;
        openActionDialog({ name: '诗人激励（' + die + '）', kind: 'effect', status: 'bardic', range: 60, cost: 'b', area: { shape: '', size: 0, width: 5 }, targets: 1,
            scaleNote: '诗人激励：目标之后 1 小时内可以把一颗 ' + die + ' 加到一次 d20 检定上' }, it, sh);
    }
    $('selPanel').dataset.ids = '';
    renderSelPanel();
    renderCombatHud();
    return true;
}

// 行动框：狂暴中的野蛮人用力量近战攻击时，伤害加狂暴伤害（勾选框，可取消）
function classDialogSync(a, caster, sh) {
    var row = $('acClassRow');
    if (!row) return;
    row.style.display = 'none';
    $('acRage').checked = false;
    $('acReckless').checked = false;
    $('acRecklessStr').checked = false;
    if (!clsOn('hcOther') || !caster || a.kind !== 'attack') return;
    var s = sh || (caster.sheet && sheets[caster.sheet]);
    var strAtk = !(a.range > 0 && !a.reach) && (!a.isSpell || !!a.weaponSpell); // 近战武器 / 徒手（武器戏法也是武器攻击）默认按力量；远程（敏捷）、法术攻击不算
    var rage = hasStatus(caster, 'raging');
    $('acRageWrap').style.display = rage ? '' : 'none';
    if (rage) {
        var n = byLevel(CF.rageDmg, classLevel(s, '野蛮人') || parseInt(s && s.level, 10) || 1);
        $('acRageN').textContent = '+' + n;
        $('acRage').dataset.n = n;
        $('acRage').checked = strAtk; // 远程（敏捷）攻击默认不加
    }
    // 鲁莽攻击：已经在鲁莽中 → 力量攻击优势；还没有、而且是自己回合的第一次攻击 → 可以这次决定
    var on = hasStatus(caster, 'reckless'), can = !on && recklessCan(caster, s);
    $('acRecklessWrap').style.display = on || can ? '' : 'none';
    $('acRecklessStrWrap').style.display = on || can ? '' : 'none';
    $('acReckless').checked = on;
    $('acReckless').disabled = on;
    $('acRecklessT').textContent = on ? '鲁莽中（到你下回合开始）' : '鲁莽攻击（这回合第一次攻击时决定）';
    $('acRecklessStr').checked = strAtk;
    row.style.display = rage || on || can ? '' : 'none';
}
function classDialogApply(a) {
    a.recklessNew = false; a.recklessAdv = false;
    if ($('acClassRow').style.display === 'none') return;
    if (a.kind === 'attack' && $('acRecklessWrap').style.display !== 'none' && $('acReckless').checked) {
        a.recklessNew = !$('acReckless').disabled; // 这次才决定：结算成功后挂上「鲁莽攻击」
        a.recklessAdv = $('acRecklessStr').checked; // 用力量的攻击才有优势
    }
    if ($('acRageWrap').style.display === 'none' || !$('acRage').checked || a.rageAdded) return;
    a.damage = addToDamage(a.damage || '', '+' + $('acRage').dataset.n);
    a.rageAdded = true;
}

// 鲁莽攻击（野蛮人 2 级）：只能在自己回合的第一次攻击检定时决定（战斗外不限）
var RE_RECKLESS = /^鲁莽攻击|reckless\s*attack/i;
function recklessCan(it, sh) {
    if (!it || !sh || !clsOn('hcOther') || hasStatus(it, 'reckless') || !sheetHasEntry(sh, RE_RECKLESS)) return false;
    var c = combatState();
    if (!c) return true;
    return c.turn === it.id && !(it.econ && it.econ.att);
}
// 挂上「鲁莽攻击」：到自己下个回合开始（服务器 expireBySource 在它回合开始时移除）
function recklessOn(it) {
    if (!it || hasStatus(it, 'reckless')) return;
    var d = STATUS_BY_ID.reckless;
    patchItems([{ id: it.id, status: statusList(it).concat([{ id: d.id, name: d.name, icon: d.icon, color: d.color, exp: { id: it.id, when: 'start' } }]) }]);
    notice('鲁莽攻击：到你下个回合开始，你的力量攻击优势，针对你的攻击也优势', false, 4000);
}

// 偷袭：命中后记录里的按钮（出手的人和 GM），每回合一次（任何人的回合都算一回合）
function sneakBtns(e, t, r) {
    if (r.kind !== 'attack' || r.spell || !(t.hit === 'hit' || t.hit === 'crit') || !r.casterId || !(me.gm || e.who === me.name) || !clsOn('hcOther')) return ''; // 偷袭只用灵巧 / 远程武器
    var c = scene.items[r.casterId], sh = c && c.sheet && sheets[c.sheet];
    if (!sh || !sheetHasEntry(sh, /偷袭|sneakattack/i) || masteryDone[e.id + ':sa']) return '';
    if (c.econ && c.econ.saKey && c.econ.saKey === turnKey()) return '';
    var lvR = classLevel(sh, '游荡者') || parseInt(sh.level, 10) || 1, n = Math.ceil(lvR / 2) * (t.hit === 'crit' ? 2 : 1), tgt = scene.items[t.id];
    var why = [], adv = /^2d20kh1/i.test(String(t.attack && t.attack.expr || '').replace(/\s/g, ''));
    if (adv) why.push('有优势');
    if (tgt && sortedItems().some(function(o) {
        return o.kind === 'token' && o.id !== c.id && o.id !== tgt.id && isCreature(o) && !outOfPlay(o) && tokenSide(o) === tokenSide(c) &&
            !['incapacitated', 'paralyzed', 'stunned', 'unconscious', 'petrified'].some(function(s) { return hasStatus(o, s); }) && creatureDist(o, tgt) <= 5;
    })) why.push('目标 5 尺内有盟友');
    var ok = why.length > 0 && !/^2d20kl1/i.test(String(t.attack && t.attack.expr || '').replace(/\s/g, ''));
    var cs = cunningOptions(sh, lvR, tgt).length ? '（可用诡诈打击）' : '';
    return '<button class="tt-btn small react-btn" data-sa="' + escapeHtml(t.id) + '" data-log="' + escapeHtml(e.id) + '" data-n="' + n + '" data-crit="' + (t.hit === 'crit' ? 1 : '') + '" title="' +
        escapeHtml('偷袭（每回合一次）：灵巧或远程武器命中，且有优势、或目标 5 尺内有你的盟友（且你没有劣势）。' + (why.length ? '当前：' + why.join('、') : '当前看不出满足条件，由 GM 判断') + cs) + '">' +
        '偷袭 +' + n + 'd6' + (ok ? '' : '？') + '</button>';
}

function sneakClick(el) {
    var d = el.dataset, ent = logEntries.filter(function(x) { return x.id === d.log; })[0];
    if (!ent || !ent.act) return true;
    var r = ent.act, c = scene.items[r.casterId], tgt = scene.items[d.sa];
    if (!c || !tgt) { notice('出手的棋子或目标不在当前场景', true); return true; }
    var sh = c.sheet && sheets[c.sheet] || null, lvR = classLevel(sh, '游荡者') || parseInt(sh && sh.level, 10) || 1;
    var crit = !!d.crit, n0 = Math.ceil(lvR / 2), opts = cunningOptions(sh, lvR, tgt);
    // 每回合一次：偷袭真的结算了才记（取消行动框还能再点）
    var used = function() {
        masteryDone[d.log + ':sa'] = true;
        var cur = scene.items[c.id] || c, e = JSON.parse(JSON.stringify(cur.econ || {}));
        e.saKey = turnKey() || ('t' + Date.now());
        patchItems([{ id: c.id, econ: e }]);
    };
    var go = function(picks) {
        var cost = picks.reduce(function(sum, p) { return sum + p.cost; }, 0), left = n0 - cost;
        if (left < 0) { notice('偷袭骰不够：诡诈打击要花 ' + cost + 'd6，你只有 ' + n0 + 'd6', true); return; }
        el.remove();
        var names = picks.map(function(p) { return p.name; }).join('、');
        if (!left) { used(); cunningApply(c, tgt, picks, sh); return; } // 偷袭骰全换成了效果：不掷伤害
        // 先扣掉换效果的骰子、再按重击翻倍（「掷骰前移除」）
        openActionDialog({ name: '偷袭（' + r.name + '）' + (names ? '·' + names : ''), kind: 'auto', damage: left * (crit ? 2 : 1) + 'd6', dtype: r.damageType || '', cost: 'n',
            area: { shape: '', size: 0, width: 5 }, targets: 1,
            afterOk: function() { used(); cunningApply(scene.items[c.id] || c, scene.items[tgt.id] || tgt, picks, sh); },
            scaleNote: '偷袭伤害与武器同类型' + (crit ? '；重击：骰子已经翻倍' : '') + (names ? '；诡诈打击（' + names + '）花掉 ' + cost + 'd6，伤害结算后自动结算效果' : '') }, c, sh);
        act.presetTargets = [tgt.id];
    };
    if (!opts.length) { go([]); return true; }
    // 诡诈打击：选效果（11 级起可以选两种，花的骰子加起来不超过偷袭骰）
    var ask = function(picked) {
        var spent = picked.reduce(function(sum, p) { return sum + p.cost; }, 0);
        var left = opts.filter(function(o) { return !picked.some(function(p) { return p.key === o.key; }) && spent + o.cost <= n0; });
        var max = lvR >= 11 ? 2 : 1;
        if (picked.length >= max || !left.length) { go(picked); return; }
        ttAsk({ title: picked.length ? '诡诈打击：再加一种？' : '偷袭：用诡诈打击吗？',
            text: '偷袭 ' + n0 + 'd6' + (crit ? '（重击翻倍）' : '') + (spent ? '，已选「' + picked.map(function(p) { return p.name; }).join('」「') + '」花掉 ' + spent + 'd6' : '') +
                '。每种效果花掉对应数量的偷袭骰（掷骰前扣），效果在伤害结算后立刻生效，豁免 DC ' + cunningDC(sh) + '。',
            choices: [{ label: picked.length ? '不再加，结算' : '不用，正常偷袭', value: '-' }].concat(left.map(function(o) { return { label: o.name + '（' + o.cost + 'd6）：' + o.desc, value: o.key }; }))
        }).then(function(v) {
            if (v == null) return; // 取消：什么都不做，按钮还在
            if (v === '-') { go(picked); return; }
            ask(picked.concat(opts.filter(function(o) { return o.key === v; })));
        });
    };
    ask([]);
    return true;
}

// ===== 诡诈打击（游荡者 5 级；11 级进阶诡诈打击：一次两种；14 级凶狡打击：恍惚 / 击昏 / 眩目） =====
// 效果在偷袭伤害结算之后立刻生效；豁免 DC = 8 + 敏捷调整值 + 熟练加值
function cunningDC(sh) { return 8 + sheetAbilityMod(sh, 'dex') + sheetProf(sh); }
function cunningOptions(sh, lvR, tgt) {
    if (!sh || !clsOn('hcOther') || lvR < 5 || !(classLevel(sh, '游荡者') >= 5 || sheetHasEntry(sh, /诡诈打击|cunning\s*strike/i))) return [];
    var o = [
        { key: 'poison', name: '淬毒', cost: 1, desc: '体质豁免，失败中毒 1 分钟（每回合结束重复豁免；需要随身带着制毒工具）' },
        { key: 'trip', name: '摔绊', cost: 1, desc: '目标体型大型或更小时，敏捷豁免，失败倒地' },
        { key: 'withdraw', name: '撤步', cost: 1, desc: '攻击后立刻移动至多一半速度，不引发借机攻击' }
    ];
    if (lvR >= 14) o = o.concat([
        { key: 'daze', name: '恍惚', cost: 2, desc: '体质豁免，失败则它下个回合只能移动、动作、附赠动作三选一' },
        { key: 'knockout', name: '击昏', cost: 6, desc: '体质豁免，失败昏迷 1 分钟或直到受到任何伤害（每回合结束重复豁免）' },
        { key: 'obscure', name: '眩目', cost: 3, desc: '敏捷豁免，失败目盲到它下个回合结束' }
    ]);
    var big = tgt && (num(tgt.fp, 0) > 2 || /超巨|巨型/.test(String(tgt.size || ''))); // 摔绊只对大型或更小的
    return o.filter(function(x) { return !(x.key === 'trip' && big); });
}
function cunningApply(c, tgt, picks, sh) {
    if (!picks.length || !c) return;
    var dc = cunningDC(sh), c0 = combatState(), mine = c0 && c0.turn === tgt.id; // 在目标自己的回合里施加的「下个回合」要多算一轮
    var st = function(id, extra) { var d = STATUS_BY_ID[id]; return Object.assign({ id: d.id, name: d.name, color: d.color, icon: d.icon }, extra || {}); };
    var save = function(name, ab, status) {
        op({ op: 'action', hidden: !!c.hidden, act: { name: '诡诈打击·' + name, kind: 'save', save: ab, dc: dc, caster: c.id, targets: [{ id: tgt.id }], status: status } });
    };
    picks.forEach(function(p) {
        if (p.key === 'poison') save('淬毒', 'con', st('poisoned', { rounds: 10, save: { ab: 'con', dc: dc, when: 'end' } }));
        else if (p.key === 'trip') save('摔绊', 'dex', st('prone'));
        else if (p.key === 'daze') save('恍惚', 'con', st('dazed', { rounds: mine ? 2 : 1 }));
        else if (p.key === 'knockout') save('击昏', 'con', st('unconscious', { name: '昏迷（击昏）', rounds: 10, dmgEnd: true, save: { ab: 'con', dc: dc, when: 'end' } }));
        else if (p.key === 'obscure') save('眩目', 'dex', st('blinded', { rounds: mine ? 2 : 1 }));
        else if (p.key === 'withdraw') {
            var cur = scene.items[c.id] || c, half = Math.floor(tokenSpeed(cur) / 2);
            if (!hasStatus(cur, 'disengaged')) patchItems([{ id: cur.id, status: statusList(cur).concat([st('disengaged', { name: '撤步' })]) }]);
            notice('诡诈打击·撤步：现在可以移动至多 ' + half + ' 尺，不会引发借机攻击（「撤步」在你回合结束时去掉）', false, 6000);
        }
    });
}

// ===================== 8. 反应法术：法术反制、炼狱叱喝、吸收元素 =====================
// 羽落术等不依赖触发的反应法术照常从角色卡施放（施法时间是反应的会自动把消耗设为反应）
var ELEMENTAL = { '强酸': 1, '寒冷': 1, '火焰': 1, '闪电': 1, '雷鸣': 1 };

function tokenHasSpell(t, name) {
    var sh = t && t.sheet && sheets[t.sheet];
    return !!sh && ((sh.spells || []).some(function(s) { return String(s.name || '').indexOf(name) >= 0; }) || sheetHasEntry(sh, new RegExp(name)));
}

// 用掉一个不低于 minLv 环的法术位（最低能用的那个）
// 扣一个 ≥ minLv 环的法术位；返回是否真的扣了
function spendSlotAtLeast(t, minLv) {
    var sh = t && t.sheet && sheets[t.sheet];
    if (!sh || !canEditSheet(sh) || !(sh.slots || []).length) { notice('角色卡上没有法术位', true); return false; }
    for (var lv = minLv; lv <= 9; lv++) {
        var s = slotOf(sh, lv);
        if (s && s.cur > 0) { changeSlot(sh, s.idx, -1); notice('已消耗 1 个 ' + lv + ' 环法术位（剩 ' + (s.cur - 1) + '）'); return true; }
    }
    notice('没有剩余的 ' + minLv + ' 环或更高的法术位（可在角色卡上调整）', true);
    return false;
}

// 施法记录后面：附近能用「法术反制」的单位（自己控制的；GM 看得到所有）
function counterBtns(e, r) {
    if (!r.spell || r.zone || r.ongoing || !e.id || !hintOn('hintReact')) return ''; // 持续效果的后续行动不触发反制
    if (logEntries.some(function(x) { return x.ref === 'cs:' + e.id; })) return '';
    var at = logEntries.findIndex(function(x) { return x.id === e.id; }); // 反制是施法当下的反应：之后已经有别的行动结算就不再给按钮（服务器也会拒绝）
    if (at >= 0 && logEntries.slice(at + 1).some(function(x) { return x.kind === 'action' && !x.ref; })) return '';
    var caster = r.casterId && scene.items[r.casterId];
    var list = sortedItems().filter(function(t) {
        return t.kind === 'token' && t.id !== r.casterId && (me.gm || (t.owner && t.owner === me.name)) && isCreatureToken(t) &&
            canReact(t) && mineTok(t) && tokenHasSpell(t, '法术反制') && reactionSlot(t, 3) && !!caster &&
            sameTerrainLayer(t, caster) && visibleToMe(caster) && hostileTo(t, caster) && creatureDist(t, caster) <= 60;
    });
    if (!list.length) return '';
    return '<div class="act-target">⛔ ' + list.map(function(t) {
        return '<button class="tt-btn small react-btn" data-cs="' + escapeHtml(t.id) + '" data-log="' + escapeHtml(e.id) + '" title="用反应施放法术反制（三环）：施法者体质豁免对抗你的法术 DC，失败则这道法术作废、不消耗法术位">法术反制（' + escapeHtml(chipName(t.label)) + '）</button>';
    }).join('') + '</div>';
}

// 受伤的目标后面：炼狱叱喝（反击伤害来源）、吸收元素（减半元素伤害）
function reactSpellBtns(e, t, r, tok) {
    if (!hintOn('hintReact') || !tok || !canReact(tok)) return '';
    var h = '', caster = r.casterId && scene.items[r.casterId], ref = hitRef(e,t);
    var elem = Object.keys(t.types || {}).filter(function(ty) { return ELEMENTAL[ty] && t.types[ty] > 0; });
    if (elem.length && reactionSlot(tok) && canReact(tok) && tokenHasSpell(tok, '吸收元素') && !logEntries.some(function(x) { return x.ref === ref; }))
        h += '<button class="tt-btn small react-btn" data-react="absorb" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" data-react-ref="' + escapeHtml(ref) +
            '" title="用反应施放吸收元素（一环）：这次的' + escapeHtml(elem.join('、')) + '伤害减半，直到你下回合开始有抗性">吸收元素</button>';
    if (t.amount < 0 && caster && caster.id !== tok.id && sameTerrainLayer(tok,caster) && visibleToMe(caster) &&
        creatureDist(tok, caster) <= 60 && reactionSlot(tok) && tokenHasSpell(tok, '炼狱叱喝') && !masteryDone[ref + ':hr'])
        h += '<button class="tt-btn small react-btn" data-hr="' + escapeHtml(t.id) + '" data-log="' + escapeHtml(e.id) + '" title="用反应施放炼狱叱喝：伤害来源敏捷豁免，失败受火焰伤害">炼狱叱喝</button>';
    return h;
}

function reactSpellClick(el) {
    var d = el.dataset;
    if (d.cs) {
        var t = scene.items[d.cs];
        el.remove();
        op({ op: 'fight.counter', ids: [d.cs], text: d.log }).then(function(ok) { if (ok) spendSlotAtLeast(t, 3); });
        return true;
    }
    if (d.hr) {
        var ent = logEntries.filter(function(x) { return x.id === d.log; })[0], tok = scene.items[d.hr];
        var sh = tok && tok.sheet && sheets[tok.sheet], src = ent && ent.act && ent.act.casterId;
        var i = sh ? (sh.spells || []).findIndex(function(s) { return String(s.name || '').indexOf('炼狱叱喝') >= 0; }) : -1;
        if (i < 0 || !src) { notice('角色卡上没有「炼狱叱喝」，或找不到伤害来源', true); return true; }
        masteryDone[d.log + ':' + d.hr + ':hr'] = true;
        el.remove();
        actPreset = { caster: tok, targets: [src], cost: 'r' };
        castFromSheet(sh, { kind: 'spell', idx: String(i) });
        return true;
    }
    return false;
}

// 打开行动框时套用预设（反应法术：施放者、预选目标、消耗）
var actPreset = null;
function applyActPreset() {
    if (!actPreset || !act) return;
    var p = actPreset;
    actPreset = null;
    if (p.at && Date.now() - p.at > 180000) return; // 太久之前的预设（打开角色卡后没有施法）
    if (p.refunds && p.refunds.length) act.a._refunds = (act.a._refunds || []).concat(p.refunds);
    if (p.caster) { act.caster = p.caster; $('acCaster').textContent = p.caster.label || '未命名棋子'; }
    if (p.targets) act.presetTargets = p.targets.slice();
    if (p.cost) { act.a.cost = p.cost; $('acCost').value = p.cost; }
    if (p.noConc) { act.a.conc = false; $('acConc').checked = false; } // 战神祝福：不需要专注
    if (p.noSlot) { // 免费施放：不扣法术位，按法术本环（不按剩下的法术位自动升环）
        act.a.useSlot = false; if ($('acUseSlot')) $('acUseSlot').checked = false;
        if (act.a.spellLevel > 0 && act.a.slotLevel !== act.a.spellLevel) {
            applySlotLevel(act.a, act.a.spellLevel);
            if ($('acSlot')) $('acSlot').value = act.a.spellLevel;
            $('acDamage').value = act.a.damage || ''; $('acTargets').value = act.a.targets || 1;
        }
    }
}

// ===================== 9. 专长（2024 玩家手册） =====================
// 巨武器大师（重型武器加熟练加值伤害、顺势斩）、长柄武器大师（长柄打击、进入触及时反击）、
// 哨兵（撤离也能借机、打别人时借机、阻拦）、神射手 / 强弩专家（掩护、远距离、近身射击）、擒抱者、
// 战地施法者（用法术代替借机攻击）、幸运、防御式决斗、拦截、盾牌大师（介入盾牌）、酒馆斗殴者 / 徒手战斗。
// 都看角色卡上有没有这个专长（特性 / 条目名字）；战斗风格的固定加值（箭术、对决、防御）默认已经算在卡上的数字里。
var FEAT = {
    gwm: /巨武器大师|greatweaponmaster/i,
    pam: /长柄武器大师|polearmmaster/i,
    sentinel: /^哨兵(?:$|[（(]|sentinel)|^sentinel$/i, // 不含种族的「哨兵之憩」
    sharp: /神射手|sharpshooter/i,
    xbow: /强弩专家|弩炮专家|crossbowexpert/i,
    grappler: /擒抱者|擒抱手|grappler/i,
    warcaster: /战地施法者|战争施法者|warcaster/i,
    lucky: /^(?:(?:起源)?专长[：:·]?)?(?:幸运|lucky)(?:专长|[（(](?:幸运|lucky|起源专长|专长)[）)])?$/i,
    duelist: /防御式决斗|防御决斗|defensiveduelist/i,
    intercept: /拦截|interception/i,
    shieldmaster: /盾牌大师|介入盾牌|shieldmaster/i,
    brawler: /酒馆斗殴者|酒馆斗士|tavernbrawler/i,
    unarmedFS: /徒手战斗|unarmedfighting/i
};
var POLEARM = /长棍|矛|(?<!三叉)戟|长柄刀|骑枪|quarterstaff|spear|halberd|glaive|pike|lance/i; // 三叉戟不是长柄武器
var HEAVY_WEAPON = /巨斧|巨剑|巨锤|重弩|长弓|(?<!三叉)戟|长柄刀|长矛|骑枪|greataxe|greatsword|maul|heavycrossbow|longbow|halberd|glaive|pike|lance/i;

function tokenFeat(t, key) {
    var sh = t && t.sheet && sheets[t.sheet];
    return sheetFeat(sh, key);
}
function sheetFeat(sh, key) { return !!sh && hintOn('hintFeat') && sheetHasEntry(sh, FEAT[key]) && !(key === 'lucky' && halflingLucky(sh)); }
// 反应 / 互助按钮给谁看：玩家的棋子只给它的玩家（玩家不在线时 GM 代看），GM 的棋子给 GM——免得 GM 屏幕上挂满所有人的反应
function mineTok(t) { return !!t && (t.owner ? t.owner === me.name || (me.gm && !users.some(function(u) { return u.name === t.owner; })) : me.gm); }
function polearmHeld(t) {
    var sh = t && t.sheet && sheets[t.sheet];
    return !!sh && (sh.attacks || []).some(function(at) { return POLEARM.test(at.name || ''); });
}
function isHeavyAttack(a) { return /重型|heavy/i.test(a.props || '') || HEAVY_WEAPON.test(String(a.name || '').replace(/\s/g, '')); }

// 行动框：巨武器大师——重型武器命中加熟练加值伤害（攻击动作的一部分，默认在消耗为「动作」时勾上）
function featDialogSync(a, caster, sh) {
    var row = $('acFeatRow');
    if (!row) return;
    $('acGwm').checked = false;
    $('acGwmWrap').style.display = 'none';
    var gwf = gwfSync(a, caster, sh); // 巨武器战斗（tabletop-class.js）
    var s = sh || (caster && caster.sheet && sheets[caster.sheet]);
    var gwm = !!caster && a.kind === 'attack' && !a.gwmAdded && !a.isSpell && sheetFeat(s, 'gwm') && isHeavyAttack(a);
    if (gwm) {
        var pb = sheetProf(s);
        $('acGwmN').textContent = '+' + pb;
        $('acGwm').dataset.n = pb;
        $('acGwm').checked = (a.cost || 'a') === 'a';
        $('acGwmWrap').style.display = '';
    }
    row.style.display = gwm || gwf ? '' : 'none';
}
function featDialogApply(a) {
    if ($('acFeatRow').style.display === 'none') return;
    if ($('acGwmWrap').style.display !== 'none' && $('acGwm').checked && !a.gwmAdded) {
        a.damage = addToDamage(a.damage || '', '+' + $('acGwm').dataset.n);
        a.gwmAdded = true;
    }
    gwfApply(a);
}

// 确认目标时：神射手 / 强弩专家 / 擒抱者对掩护、优劣势的修正（只在这次真的改了判定时写进记录）
function featAttackAdjust(a, caster, tgt, dist) {
    var fx = { noCover: '', noLong: '', noAdj: '', adv: '' };
    var sh = caster && caster.sheet && sheets[caster.sheet];
    if (!sh || a.kind !== 'attack' || !hintOn('hintFeat')) return fx;
    var ranged = a.range > 0 && !a.isSpell && !(a.reach && dist <= a.reach);
    if (ranged && sheetHasEntry(sh, FEAT.sharp)) fx.noCover = fx.noLong = fx.noAdj = '神射手';
    else if (ranged && /弩|crossbow/i.test(a.name || '') && sheetHasEntry(sh, FEAT.xbow)) fx.noAdj = '强弩专家';
    if (sheetHasEntry(sh, FEAT.grappler) && statusList(tgt).some(function(s) { return s.id === 'grappled' && s.by === caster.id; })) fx.adv = '擒抱者：攻击自己擒住的目标有优势';
    return fx;
}

// 记录里整次行动后面：长柄打击、哨兵（打了别人）
function featActBtns(e, r) {
    if (r.kind !== 'attack' || !e.id || !r.casterId || !hintOn('hintFeat')) return '';
    var c = scene.items[r.casterId];
    if (!c) return '';
    var h = '', hitIds = (r.targets || []).filter(function(t) { return t.hit === 'hit' || t.hit === 'crit'; }).map(function(t) { return t.id; });
    if ((me.gm || e.who === me.name) && POLEARM.test(r.name || '') && !/长柄打击/.test(r.name || '') && tokenFeat(c, 'pam') && !masteryDone[e.id + ':pam'])
        h += '<button class="tt-btn small react-btn" data-ft="pam" data-log="' + escapeHtml(e.id) + '" title="长柄武器大师：攻击动作用长柄武器攻击后，附赠动作用另一端再攻击一次，伤害 1d4 钝击">长柄打击（附赠）</button>';
    if (hitIds.length) sortedItems().forEach(function(t) {
        if (t.kind !== 'token' || t.id === c.id || !mineTok(t) || !isCreatureToken(t) || !canReact(t) || hitIds.every(function(id) { return id === t.id; })) return;
        if (!sameTerrainLayer(t,c) || !hostileTo(t, c) || creatureDist(t, c) > 5 || !tokenFeat(t, 'sentinel') || masteryDone[e.id + ':guard:' + t.id]) return;
        h += '<button class="tt-btn small react-btn" data-ft="guard" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" title="哨兵·守护者：5 尺内的生物攻击命中了你以外的目标，你可以用反应对它借机攻击">哨兵：借机（' + escapeHtml(chipName(t.label)) + '）</button>';
    });
    return h ? '<div class="act-target">🛡 ' + h + '</div>' : '';
}

// 记录里每个目标后面（出手的一方）：顺势斩、阻拦
function featAtkBtns(e, t, r) {
    if (r.kind !== 'attack' || !t.id || !r.casterId || !(me.gm || e.who === me.name) || !hintOn('hintFeat')) return '';
    var c = scene.items[r.casterId], tok = scene.items[t.id], h = '';
    if (!c || !tok) return '';
    var hit = t.hit === 'hit' || t.hit === 'crit', down = tok.hpMax > 0 && num(tok.hp, tok.hpMax) <= 0 && t.amount < 0;
    if (r.melee && (t.hit === 'crit' || down) && tokenFeat(c, 'gwm') && !masteryDone[e.id + ':cleave'] && !(c.econ && c.econ.gwmKey && c.econ.gwmKey === turnKey()))
        h += '<button class="tt-btn small react-btn" data-ft="cleave" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" title="巨武器大师·顺势斩：近战重击或把目标打到 0 生命值后，附赠动作再用这把武器攻击一次（每回合一次）">顺势斩（附赠攻击）</button>';
    if (hit && /（借机）/.test(r.name || '') && tokenFeat(c, 'sentinel') && !hasStatus(tok, 'halted') && !masteryDone[e.id + ':' + t.id + ':halt'])
        h += '<button class="tt-btn small react-btn" data-ft="halt" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" title="哨兵·阻拦：借机攻击命中后，目标本回合剩余时间速度变为 0">阻拦：速度 0</button>';
    return h;
}

// 记录里每个目标后面（被打的一方）：防御式决斗、介入盾牌
function featDefBtns(e, t, r, tok) {
    if (!tok || !hintOn('hintFeat') || !canReact(tok)) return '';
    var ref = hitRef(e,t);
    if (logEntries.some(function(x) { return x.ref === ref; })) return '';
    var btn = function(mode, label, title) {
        return '<button class="tt-btn small react-btn" data-react="' + mode + '" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) + '" data-react-ref="' + escapeHtml(ref) + '" title="' + escapeHtml(title) + '">' + label + '</button>';
    };
    if (r.kind === 'attack' && r.melee && t.hit === 'hit' && tokenFeat(tok, 'duelist'))
        return btn('parry', '招架（防御式决斗）', '防御式决斗：持灵巧武器被近战攻击命中时用反应，AC 加熟练加值重新判定，不再命中则这次伤害和状态作废');
    if (r.kind === 'save' && r.save === 'dex' && r.half && t.saved === 'yes' && t.amount < 0 && tokenFeat(tok, 'shieldmaster'))
        return btn('interpose', '介入盾牌', '盾牌大师·介入盾牌：持盾、敏捷豁免成功本该受一半伤害时用反应，改为不受伤害');
    return '';
}

// 记录里每个目标后面（旁边的盟友）：拦截
function interceptBtns(e, t, r) {
    if (r.kind !== 'attack' || !(t.hit === 'hit' || t.hit === 'crit') || !(t.amount < 0) || !t.id || !e.id || !hintOn('hintFeat')) return '';
    var tok = scene.items[t.id], ref = hitRef(e,t) + ':ic';
    if (!tok || logEntries.some(function(x) { return x.ref === ref; })) return '';
    return sortedItems().filter(function(o) {
        return o.kind === 'token' && o.id !== t.id && o.id !== r.casterId && mineTok(o) && isCreatureToken(o) && tokenSide(o) === tokenSide(tok) &&
            canReact(o) && sameTerrainLayer(o,tok) && creatureDist(o, tok) <= 5 && tokenFeat(o, 'intercept');
    }).map(function(o) {
        return '<button class="tt-btn small react-btn" data-react="intercept" data-by="' + escapeHtml(o.id) + '" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) +
            '" data-react-ref="' + escapeHtml(ref) + '" title="拦截（战斗风格）：持盾或武器，5 尺内的另一个生物被命中时用反应，减伤 1d10 + 熟练加值">拦截（' + escapeHtml(chipName(o.label)) + '）</button>';
    }).join('');
}

function featClick(el) {
    var d = el.dataset, ent = logEntries.filter(function(x) { return x.id === d.log; })[0];
    if (!ent || !ent.act) return true;
    var r = ent.act, c = r.casterId && scene.items[r.casterId], tgt = d.tok && scene.items[d.tok];
    var sh = c && c.sheet && sheets[c.sheet];
    if (d.ft === 'guard') {
        masteryDone[d.log + ':guard:' + d.tok] = true;
        el.remove();
        if (c) startOA(d.tok, c.id);
        return true;
    }
    if (!c) { notice('出手的棋子不在当前场景', true); return true; }
    var t = (r.targets || []).filter(function(x) { return x.id === d.tok; })[0] || {};
    var name = String(r.name || '').replace(/（[^）]*）$/, '');
    var base = { area: { shape: '', size: 0, width: 5 }, targets: 1, reach: meleeReach(c), cost: 'b', mastery: '' };
    if (d.ft === 'pam') {
        masteryDone[d.log + ':pam'] = true;
        el.remove();
        var bonus = (r.targets || []).map(attackBonusOf).filter(function(x) { return x; })[0] || 0;
        var sa = sh && (sh.attacks || []).filter(function(x) { return x.name === name; })[0], dt = (r.targets || []).filter(function(x) { return x.damage; })[0];
        var dm = String(sa ? sa.damage || '' : dt ? dt.damage.expr || '' : '').replace(/\s/g, '').match(/([+\-]\d+)$/); // 卡上武器伤害的固定加值（不含巨武器大师等）
        openActionDialog(Object.assign(base, { name: '长柄打击（' + name + '）', kind: 'attack', attack: signed(bonus) || '+0', damage: '1d4' + (dm ? dm[1] : ''), dtype: '钝击',
            scaleNote: '长柄武器大师：用武器的另一端攻击，伤害 1d4 钝击 + 属性调整值（默认取角色卡上这把武器伤害的固定加值）' }), c, sh || null);
    } else if (d.ft === 'cleave') {
        masteryDone[d.log + ':cleave'] = true;
        el.remove();
        var e2 = JSON.parse(JSON.stringify(c.econ || {}));
        e2.gwmKey = turnKey() || ('t' + Date.now());
        patchItems([{ id: c.id, econ: e2 }]);
        var ai = sh ? (sh.attacks || []).findIndex(function(x) { return x.name === name; }) : -1;
        actPreset = { caster: c, cost: 'b', at: Date.now() };
        if (ai >= 0) castFromSheet(sh, { kind: 'atk', idx: String(ai) });
        else {
            actPreset = null;
            openActionDialog(Object.assign(base, { name: name + '（顺势斩）', kind: 'attack', attack: signed(attackBonusOf(t)) || '+0', damage: '', dtype: r.damageType || '',
                scaleNote: '顺势斩：再用这把武器攻击一次；角色卡上没找到同名攻击，伤害请自己填' }), c, sh || null);
        }
    } else if (d.ft === 'halt') {
        masteryDone[d.log + ':' + d.tok + ':halt'] = true;
        el.remove();
        if (tgt) addStatusTo(tgt, { id: 'halted', name: '阻拦', icon: '⛔', color: '#b71c1c', until: 'end' });
    }
    return true;
}

// 借机提示后面：战地施法者可以用法术代替借机攻击
function warCasterBtn(enId, moverId) {
    var en = scene.items[enId];
    if (!en || !tokenFeat(en, 'warcaster')) return '';
    return '<button class="tt-btn small" data-oaspell="' + escapeHtml(enId + ':' + moverId) + '" title="战地施法者：用反应施放一道施法时间为一个动作、只以这个生物为目标的法术，代替借机攻击">🪄 用法术</button>';
}
function warCasterClick(el) {
    var p = el.dataset.oaspell.split(':'), en = scene.items[p[0]];
    if (!en || !en.sheet || !sheets[en.sheet]) { notice('找不到施法者的角色卡', true); return true; }
    actPreset = { caster: en, targets: scene.items[p[1]] ? [p[1]] : [], cost: 'r', at: Date.now() };
    openSheet(en.sheet, en.id);
    notice('在角色卡上选一道法术（施法时间一个动作、只指定这个生物）：打开时会自动设为反应并预选目标', false, 5000);
    return true;
}

// 属性面板「专长」：幸运
function featRowHtml(it) {
    var sh = it.sheet && sheets[it.sheet];
    if (!sh || !canEdit(it)) return '';
    var more = x2FeatBtns(it, sh).concat(fmPanelBtns(it, sh)); // 紫龙新兵·振军战吼（tabletop-class2.js）+ 专长模块（tabletop-feats.js）
    if (!sheetFeat(sh, 'lucky')) return more.length ? '<div class="prop-row"><label>专长</label><span class="prop-btns" style="margin:0;">' + more.join('') + '</span></div>' : '';
    var pb = sheetProf(sh), b = hasStatus(it, 'lucky') ? '<button class="tt-btn small" disabled title="下一次攻击检定 / 豁免自动取优势">🍀 幸运已备好</button>' :
        '<button class="tt-btn small" data-act="ft-lucky" title="幸运：花一个幸运点，下一次 D20 检定具有优势（攻击、由服务器掷的豁免会自动取优势；属性检定请在掷骰框选优势）。也可以在被攻击时花一点让攻击者劣势（由 GM 处理）">🍀 幸运（' + featLeft(it, '幸运点', pb) + '）</button>';
    return '<div class="prop-row"><label>专长</label><span class="prop-btns" style="margin:0;">' + b + more.join('') + '</span></div>';
}
function featSelAct(act0, ids) {
    if (act0 !== 'ft-lucky') return false;
    var it = scene.items[ids[0]], sh = it && it.sheet && sheets[it.sheet];
    if (!it || !sh) return true;
    if (spendFeat(it, '幸运点', sheetProf(sh))) addStatusTo(it, { id: 'lucky', name: '幸运', icon: '🍀', color: '#66bb6a' });
    $('selPanel').dataset.ids = '';
    renderSelPanel();
    return true;
}
