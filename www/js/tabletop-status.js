// 跑团桌面：状态效果、Boss 血条、全局搜索
// - 状态挂在棋子上：item.status = [{ id, name, color, icon, rounds?, lv? }]（兼容 obr-suite 状态追踪导入）
//   带轮数的状态在该棋子的回合结束时由服务器递减，到 0 自动移除
// - 状态参与攻击判定：目盲、隐形、倒地、束缚、麻痹等自动给出优势 / 劣势，麻痹 / 昏迷目标 5 尺内命中即重击
// - 专注中的棋子受伤时提醒专注豁免 DC
// - Boss 血条：GM 标记的棋子在画面上方显示大血条（玩家默认只看比例）
// - 全局搜索（Ctrl+K）：棋子、角色卡 / 怪物 / 物品、法术、状态说明、不全书
// 依赖 tabletop.js / tabletop-sheets.js / tabletop-combat.js 的全局状态与函数

// 说明文字为规则要点的简述
var STATUS_DEFS = [
    {id:'fireshield',name:'火焰护盾',icon:'🔥',color:'#ff9800',desc:'抗性取决于暖盾或冷盾。5 尺内近战命中后可反伤。'},
    {id:'viper',name:'剧毒灵蛇',icon:'🐍',color:'#26a69a',desc:'攀爬速度等于自身速度。临时生命耗尽时提前结束。可用魔法动作发动毒牙撕咬（50 尺）。'},
    { id: 'blinded', name: '目盲', icon: '🙈', color: '#78909c', desc: '看不见，依赖视觉的检定自动失败。自己的攻击检定劣势；针对它的攻击检定优势。' },
    { id: 'charmed', name: '魅惑', icon: '💘', color: '#ff00d0', desc: '不能攻击魅惑者，也不能以有害能力或魔法效应指定魅惑者为目标；魅惑者与其社交互动的检定具有优势。' },
    { id: 'deafened', name: '耳聋', icon: '🔇', color: '#90a4ae', desc: '听不见，依赖听觉的检定自动失败。' },
    { id: 'exhaustion', name: '力竭', icon: '😩', color: '#8d6e63', lv: true, desc: '每级力竭：d20 检定 −2，速度 −5 尺（2024 规则）；6 级死亡。长休减少 1 级。' },
    { id: 'frightened', name: '恐慌', icon: '😱', color: '#7e57c2', desc: '能看见恐惧来源时，属性检定和攻击检定劣势；不能主动靠近恐惧来源。' },
    { id: 'grappled', name: '受擒', icon: '🤼', color: '#a1887f', desc: '速度为 0；攻击擒抱者以外的目标时劣势。擒抱者移动时可以拖着它走。' },
    { id: 'incapacitated', name: '失能', icon: '💤', color: '#9e9e9e', desc: '不能执行动作、附赠动作和反应；专注中断；先攻检定劣势。' },
    { id: 'invisible', name: '隐形', icon: '👻', color: '#cfd8dc', desc: '不会被看见。先攻优势；自己的攻击检定优势；针对它的攻击检定劣势（对方能看见它时除外）。' },
    { id: 'paralyzed', name: '麻痹', icon: '⚡', color: '#fdd835', desc: '失能，速度为 0；力量、敏捷豁免自动失败；针对它的攻击检定优势；5 尺内命中即为重击。' },
    { id: 'petrified', name: '石化', icon: '🗿', color: '#bdbdbd', desc: '变成石头：失能、速度为 0；针对它的攻击检定优势；力量、敏捷豁免自动失败；对所有伤害有抗性，免疫中毒状态。' },
    { id: 'poisoned', name: '中毒', icon: '🤢', color: '#7cb342', desc: '攻击检定和属性检定劣势。' },
    { id: 'prone', name: '倒地', icon: '🛌', color: '#6d4c41', desc: '只能爬行或花一半移动站起；自己的攻击检定劣势；5 尺内对它的攻击检定优势，更远的攻击检定劣势。' },
    { id: 'restrained', name: '束缚', icon: '🔗', color: '#8b4513', desc: '速度为 0；自己的攻击检定劣势，针对它的攻击检定优势；敏捷豁免劣势。' },
    { id: 'stunned', name: '震慑', icon: '💫', color: '#f5deb3', desc: '失能；力量、敏捷豁免自动失败；针对它的攻击检定优势。' },
    { id: 'unconscious', name: '昏迷', icon: '😵', color: '#5c6bc0', desc: '失能、倒地、松开手中物品；力量、敏捷豁免自动失败；针对它的攻击检定优势；5 尺内命中即为重击。' },
    { id: 'concentration', name: '专注', icon: '🧠', color: '#4682b4', desc: '维持专注法术。受到伤害时进行体质豁免，DC 为 10 或伤害的一半（取高，最高 30），失败则法术结束。' },
    { id: 'blessed', name: '祝福', icon: '✨', color: '#fff176', desc: '攻击检定和豁免检定额外 +1d4。' },
    { id: 'baned', name: '灾祸', icon: '🌀', color: '#5e35b1', desc: '攻击检定和豁免检定额外 −1d4。' },
    { id: 'hexed', name: '脆弱诅咒', icon: '😈', color: '#7a1e9c', desc: '脆弱诅咒（侵扰术）：施放者每次攻击命中它，额外 1d6 黯蚀伤害（自动）；施放者选的一项属性的检定劣势（请手动处理）。' },
    { id: 'huntmark', name: '猎人印记', icon: '🎯', color: '#2e7d32', desc: '猎人印记：施放者每次攻击命中它，额外 1d6 力场伤害（自动）；施放者追踪它的感知（察觉 / 求生）检定优势。' },
    { id: 'hasted', name: '加速', icon: '⏩', color: '#26c6da', desc: '速度翻倍，AC +2，敏捷豁免优势，每回合多一个有限动作；结束时失去一回合。' },
    { id: 'dodging', name: '闪避', icon: '🌪', color: '#4dd0e1', desc: '直到下回合开始：针对它的攻击检定劣势（能看见攻击者时），敏捷豁免优势。轮到它时自动去掉。' },
    { id: 'booming', name: '轰雷剑', icon: '💥', color: '#90caf9', desc: '轰雷剑：直到施放者下回合开始，主动移动 5 尺以上会受到雷鸣伤害（移动后记录里有按钮），然后效果结束。' },
    { id: 'searing', name: '炽焰斩', icon: '🔥', color: '#ff7043', desc: '炽焰斩：每回合开始受到火焰伤害，然后体质豁免，成功则结束（1 分钟）。' },
    { id: 'shining', name: '闪耀斩', icon: '🌟', color: '#fff59d', desc: '闪耀斩：发出 5 尺明亮光照；对它的攻击检定具有优势，不能受益于隐形（施放者专注）。' },
    { id: 'banished', name: '放逐', icon: '🌀', color: '#7e57c2', desc: '放逐斩：被转移到无害的半位面，失能；法术结束时回到原位（施放者专注）。' },
    { id: 'dfavor', name: '神恩', icon: '🙏', color: '#ffe082', desc: '神恩：武器攻击命中时额外 1d4 光耀伤害（自动，1 分钟）。' },
    { id: 'elemweapon', name: '元素武器', icon: '🗡', color: '#ffb74d', desc: '元素武器：这把武器的攻击检定 +1，命中额外 1d4 所选类型伤害（升环更高，自动加，专注）。' },
    { id: 'magicweapon', name: '魔化武器', icon: '🗡', color: '#b39ddb', desc: '魔化武器：这把武器成为魔法武器，攻击检定和伤害 +1（升环更高，自动加，1 小时）。' },
    { id: 'holyweapon', name: '神圣武器', icon: '⚔', color: '#fff176', desc: '神圣武器：这把武器的武器攻击命中时额外 2d8 光耀伤害（自动加，专注）。' },
    { id: 'zephyr', name: '西风打击', icon: '🌬', color: '#b2ebf2', desc: '西风打击：移动不引发借机攻击；一次武器攻击检定具有优势、命中额外 1d8 力场（用掉后去掉，专注）。' },
    { id: 'crusader', name: '十字军披风', icon: '🛡', color: '#ffd54f', desc: '十字军披风：你和 30 尺内的盟友用武器或徒手打击命中时额外 1d4 光耀伤害（自动加，专注）。' },
    { id: 'shillelagh', name: '橡棍术', icon: '🌿', color: '#81c784', desc: '橡棍术：短棒 / 长棍的攻击和伤害用施法属性，伤害骰变大（从角色卡点这把武器时自动换好，1 分钟）。' },
    { id: 'gbolt', name: '光导', icon: '✨', color: '#fff176', desc: '光导箭：下一次对它的攻击检定具有优势（被攻击一次后去掉；到施放者下回合结束为止）。' },
    { id: 'sapped', name: '削弱', icon: '🫠', color: '#8d6e63', desc: '武器精通「削弱」：下一次攻击检定具有劣势（攻击后自动去掉）。' },
    { id: 'slowspell', name: '缓慢术', icon: '🐢', color: '#78909c', desc: '缓慢术：速度减半，AC 和敏捷豁免 −2（自动），不能执行反应；回合内只能执行一个动作或一个附赠动作（不能都做），攻击动作只能攻击一次（自动计入动作经济）。每回合结束可以重复感知豁免。' },
    { id: 'slowed', name: '缓速（精通）', icon: '🐌', color: '#90a4ae', desc: '武器精通「缓速」：速度 −10 尺（不叠加）。' },
    { id: 'halted', name: '阻拦', icon: '⛔', color: '#b71c1c', desc: '哨兵·阻拦：本回合剩余时间速度为 0。回合结束时自动去掉。' },
    { id: 'lucky', name: '幸运', icon: '🍀', color: '#66bb6a', desc: '花了一个幸运点：下一次 D20 检定具有优势（攻击、由服务器掷的豁免用掉后自动去掉）。' },
    { id: 'disengaged', name: '撤离', icon: '🏃', color: '#80cbc4', desc: '执行了撤离动作：本回合的移动不会引发借机攻击。回合结束时自动去掉。' },
    { id: 'raging', name: '狂暴', icon: '😡', color: '#e53935', desc: '力量检定和豁免优势，近战伤害加值，对钝击、穿刺、挥砍伤害有抗性。' },
    { id: 'bardic', name: '诗人激励', icon: '🎵', color: '#7300ff', desc: '持有一枚诗人激励骰，可加到一次 d20 检定上。' },
    { id: 'guidance', name: '神导术', icon: '👍', color: '#fff59d', desc: '下一次属性检定可额外加 1d4。' },
    { id: 'advantage', name: '优势', icon: '⬆', color: '#ffcc00', desc: '自己的攻击检定具有优势（通用标记）。' },
    { id: 'disadvantage', name: '劣势', icon: '⬇', color: '#3b82f6', desc: '自己的攻击检定具有劣势（通用标记）。' },
    { id: 'hidden', name: '躲藏', icon: '🫥', color: '#607d8b', desc: '躲藏中（隐匿检定成功）：被发现前视为隐形。GM 的单位躲藏时，玩家地图和先攻条上都看不到它。' },
    { id: 'hexcurse', name: '咒剑诅咒', icon: '☠', color: '#6a1b9a', desc: '被咒剑诅咒：施加者对它的伤害 + 熟练加值，攻击掷出 19–20 就是重击；它死亡时施加者回复生命。' },
    { id: 'innate', name: '先天术法', icon: '✨', color: '#ba68c8', desc: '术士的先天术法：术士法术豁免 DC +1，术士法术的攻击检定具有优势（1 分钟）。' },
    { id: 'holyaura', name: '圣洁灵光', icon: '🌟', color: '#fff59d', adv: ['str', 'dex', 'con', 'int', 'wis', 'cha'], desc: '圣洁灵光：所有豁免具有优势（服务器掷豁免时自动生效），针对它的攻击检定劣势（自动）；邪魔或亡灵近战命中它时须体质豁免，失败目盲（手动）。' },
    { id: 'hope', name: '希望信标', icon: '🕯', color: '#fff9c4', adv: ['wis'], desc: '希望信标：感知豁免和死亡豁免具有优势；受到治疗时恢复骰子的最大值（施放者专注）。' },
    { id: 'watchwill', name: '守望者的意志', icon: '🛡', color: '#26a69a', adv: ['int', 'wis', 'cha'], desc: '智力、感知、魅力豁免具有优势（1 分钟；服务器掷豁免时自动生效）。' },
    { id: 'turned', name: '受驱散', icon: '🏳', color: '#8d6e63', desc: '受驱散：在自己的回合尽量远离驱散者，不能执行反应。驱散亡灵（2024）同时挂恐慌 + 失能；守望之誓的驱散异域只能疾走或设法逃脱。受到任何伤害时自动结束。' },
    { id: 'shieldspell', name: '护盾术', icon: '🛡', color: '#64b5f6', ac: 5, desc: '护盾术：AC +5（服务器结算攻击时自动加），直到你的下个回合开始；不受魔法飞弹伤害（手动）。' },
    { id: 'shieldfaith', name: '虔诚护盾', icon: '⛨', color: '#ffe082', ac: 2, desc: '虔诚护盾：AC +2（自动，施放者专注，至多 10 分钟）。' },
    { id: 'barkskin', name: '树肤术', icon: '🌳', color: '#8d6e63', acMin: 17, desc: '树肤术：AC 低于 17 时按 17 算（自动，1 小时）。' },
    { id: 'magearmor', name: '法师护甲', icon: '🔷', color: '#7986cb', acDex: 13, desc: '法师护甲：没穿护甲时基础 AC 变为 13 + 敏捷调整值。自动按「AC 至少 13 + 敏捷」算（拿盾牌的请把 AC 手动改成 15 + 敏捷）；穿上护甲就结束（8 小时）。' },
    { id: 'wardbond', name: '守护之链', icon: '💍', color: '#ce93d8', ac: 1, sv: 1, resist: ['全部'], desc: '守护之链：AC 和豁免 +1、所有伤害抗性（自动）。它每次受到伤害，施法者受到同样多的伤害（手动）；两人相距超过 60 尺或施法者 0 生命值时结束（1 小时）。' },
    { id: 'reckless', name: '鲁莽攻击', icon: '😤', color: '#ef5350', desc: '鲁莽攻击：直到你的下个回合开始，你使用力量的攻击检定具有优势，针对你的攻击检定也具有优势（自动）。' },
    { id: 'dazed', name: '恍惚', icon: '😵‍💫', color: '#b0bec5', desc: '诡诈打击·恍惚：在它的下个回合只能做一件事——移动、或一个动作、或一个附赠动作（手动）。' },
    { id: 'heroic', name: '英雄激励', icon: '⭐', color: '#ffca28', desc: '持有英雄激励：可以重掷一次任意 d20（用掉后去掉这个标记）。' },
    { id: 'stable', name: '稳定', icon: '💤', color: '#90a4ae', desc: '0 生命值但伤势稳定，不用再做死亡豁免。' },
    { id: 'dead', name: '死亡', icon: '💀', color: '#424242', desc: '已死亡：先攻里自动跳过。' }
];
var STATUS_BY_ID = {};
STATUS_DEFS.forEach(function(d) { STATUS_BY_ID[d.id] = d; });

function statusList(it) { return Array.isArray(it && it.status) ? it.status : []; }
function hasStatus(it, id) { return statusList(it).some(function(s) { return s.id === id; }); }
function statusLevel(it, id) {
    var s = statusList(it).filter(function(x) { return x.id === id; })[0];
    return s ? Math.max(1, num(s.lv, 1)) : 0;
}
function statusIcon(s) { return s.icon || (STATUS_BY_ID[s.id] || {}).icon || '🏷'; }
function statusLabel(s) {
    return (s.name || '状态') + (s.lv > 1 ? ' ' + s.lv + '级' : '') + (s.rounds > 0 ? '（' + s.rounds + ' 轮）' : '');
}

function addStatus(it, id, rounds, custom) {
    var def = STATUS_BY_ID[id];
    var list = statusList(it).slice();
    var existing = list.filter(function(s) { return s.id === (def ? def.id : id); })[0];
    if (existing && def && def.lv) { // 力竭可叠加等级
        existing = JSON.parse(JSON.stringify(existing));
        existing.lv = Math.min(6, num(existing.lv, 1) + 1);
        list = list.map(function(s) { return s.id === existing.id ? existing : s; });
    } else if (existing) {
        notice('已经有「' + existing.name + '」了', true);
        return;
    } else {
        var st = def ? { id: def.id, name: def.name, color: def.color, icon: def.icon } :
            { id: 'c' + genId().slice(-6), name: String(custom || '').slice(0, 12), color: '#9e9e9e' };
        if (def && def.lv) st.lv = 1;
        Object.assign(st, statusDefExtras(def)); // 圣洁灵光的豁免优势、护盾术的 AC +5……服务器读这些字段
        if (rounds > 0) st.rounds = rounds;
        list.push(st);
        if (INCAP_STATUS[st.id]) list = list.filter(function(s) { return s.id !== 'concentration'; }); // 失能即中断专注
    }
    patchItems([{ id: it.id, status: list.slice(0, 12) }]);
}

// 带「失能」的状态（2024）：加上时专注中断——和服务器 ttIncapIDs 一致
var INCAP_STATUS = { incapacitated: 1, paralyzed: 1, petrified: 1, stunned: 1, unconscious: 1 };

// 状态定义里服务器要读的字段（加到棋子的状态上）：adv 豁免优势、ac AC 加值、acMin / acDex AC 下限、sv 豁免加值、resist 抗性、spd0 速度 0
var STATUS_EXTRA_KEYS = ['adv', 'ac', 'acMin', 'acDex', 'sv', 'resist', 'spd0'];
function statusDefExtras(def) {
    var o = {};
    if (def) STATUS_EXTRA_KEYS.forEach(function(k) { if (def[k] != null) o[k] = Array.isArray(def[k]) ? def[k].slice() : def[k]; });
    return o;
}

// 移除一个状态。它是一组状态的第一个（lead：催眠图纹的魅惑、塔莎狂笑术的失能）时，同组的一起移除（和服务器 ttRemoveStatusNamed 一致）
function removeStatus(it, idx) {
    var list = statusList(it).slice(), s = list[idx];
    if (s && s.lead && s.grp) list = list.filter(function(x, i) { return i !== idx && x.grp !== s.grp; });
    else list.splice(idx, 1);
    patchItems([{ id: it.id, status: list.length ? list : null }]);
}

// ===== 地图：状态图标 =====
function drawStatusIcons(it) {
    var list = statusList(it);
    if (!list.length) return;
    var g = gridSize(), w = it.w || g, x = it.x || 0, y = it.y || 0;
    var size = Math.max(14, Math.min(22, w * view.s * 0.22));
    if (w * view.s < 22) return;
    var p = toScreen(x, y);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var max = Math.max(1, Math.floor(w * view.s / (size + 2)));
    list.slice(0, max).forEach(function(s, i) {
        var cx = p.x + size / 2 + i * (size + 2), cy = p.y - size / 2 + 2;
        if (it.hpMax > 0) cy -= Math.max(4, h8(it)) + 2;
        ctx.beginPath();
        ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20,20,24,0.88)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = s.color || '#9e9e9e';
        ctx.stroke();
        ctx.font = Math.round(size * 0.62) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        ctx.fillText(statusIcon(s), cx, cy + 1);
        var tag = s.lv > 1 ? String(s.lv) : s.rounds > 0 ? String(s.rounds) : '';
        if (tag) {
            ctx.font = 'bold 9px sans-serif';
            ctx.fillStyle = '#ffd54f';
            ctx.fillText(tag, cx + size / 2 - 2, cy + size / 2 - 2);
        }
    });
    if (list.length > max) {
        ctx.font = 'bold 11px sans-serif';
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'left';
        ctx.fillText('+' + (list.length - max), p.x + max * (size + 2), p.y - size / 2);
    }
    ctx.restore();

    function h8(t) { return (t.h || g) * 0.08 * view.s; }
}

// ===== 属性面板 =====
function statusPanelHtml(it, row) {
    var h = '<div class="prop-sub">状态</div><div class="status-chips">' + statusList(it).map(function(s, i) {
        var def = STATUS_BY_ID[s.id];
        var tip = (def ? def.desc : '') + (s.grp ? '\n（' + s.grp + (s.lead ? '：移除它时同一法术的其他状态一起移除' : '施加的状态之一') + '）' : '') + (s.dmgEnd ? '\n受到伤害时结束' : '') + (s.dmgSave ? '\n受到伤害时可以再豁免一次（优势）' : '');
        return '<span class="status-chip" style="border-color:' + escapeHtml(s.color || '#9e9e9e') + '" title="' + escapeHtml(tip) + '">' +
            escapeHtml(statusIcon(s) + ' ' + statusLabel(s)) + (statusTimerText(s) ? '<span class="tt-hint">（' + escapeHtml(statusTimerText(s)) + '）</span>' : '') +
            (s.id === 'grappled' && canEdit(it) ? '<button class="st-x" data-stescape="' + i + '" title="用动作挣脱：运动或特技（取高）对抗擒抱 DC' + (s.dc ? ' ' + s.dc : '') + '">挣脱</button>' : '') +
            '<button class="st-x" data-sttimer="' + i + '" title="回合效果：回合结束时重复豁免、回合开始时受到伤害">⏱</button>' +
            '<button class="st-x" data-stdel="' + i + '" title="移除">✕</button></span>';
    }).join('') + (statusList(it).length ? '' : '<span class="tt-hint">无</span>') + '</div>';
    // 不带左侧标签，下拉框才有足够宽度
    h += '<div class="prop-row"><select class="tt-select" data-stsel style="flex:1;min-width:0;"><option value="">添加状态…</option>' +
        STATUS_DEFS.map(function(d) { return '<option value="' + d.id + '">' + d.icon + ' ' + d.name + '</option>'; }).join('') +
        '<option value="custom">自定义…</option></select>' +
        '<input class="tt-input narrow" data-strounds type="number" min="0" placeholder="轮数" title="持续轮数（该棋子的回合结束时减 1，留空 = 不限）" style="width:52px;">' +
        '<button class="tt-btn small" data-act="stadd">添加</button></div>';
    if (me.gm) {
        h += row('Boss', '<label><input type="checkbox" data-prop="boss"' + (it.boss ? ' checked' : '') + '> 顶部大血条</label>' +
            '<label title="勾选后玩家也能看到具体血量"><input type="checkbox" data-prop="bossExact"' + (it.bossExact ? ' checked' : '') + '> 公开数值</label>');
    }
    return h;
}

function onStatusPanelClick(b, it) {
    if (b.dataset.stdel != null) { removeStatus(it, parseInt(b.dataset.stdel, 10)); return true; }
    if (b.dataset.sttimer != null) { editStatusTimer(it, parseInt(b.dataset.sttimer, 10)); return true; }
    if (b.dataset.stescape != null) { // 挣脱擒抱：运动 / 特技对抗擒抱时的 DC（服务器掷）
        var gs = statusList(it).filter(function(s) { return s.id === 'grappled'; })[0], edc = gs && gs.dc;
        var escape = function(dc) { op({ op: 'fight.escape', ids: [it.id], dc: dc }); econAfterAction({ cost: 'a' }, it); };
        if (edc) { escape(edc); return true; }
        ttAsk({ title: '挣脱擒抱', text: '擒抱的 DC 是多少？（8 + 擒抱者力量调整值 + 熟练加值）', input: { value: '12', maxlength: 3 }, ok: '掷骰挣脱' }).then(function(v) {
            var dc = parseInt(v, 10);
            if (dc > 0 && scene.items[it.id]) escape(dc);
        });
        return true;
    }
    if (b.dataset.act !== 'stadd') return false;
    var panel = $('selPanel'), id = panel.querySelector('[data-stsel]').value;
    var rounds = parseInt(panel.querySelector('[data-strounds]').value, 10) || 0;
    if (!id) { notice('先选择要添加的状态', true); return true; }
    if (id === 'custom') {
        ttAsk({ title: '自定义状态', input: { maxlength: 20, placeholder: '状态名称' }, ok: '添加' }).then(function(name) {
            if (name && name.trim() && scene.items[it.id]) addStatus(scene.items[it.id], '', rounds, name.trim());
        });
    } else addStatus(it, id, rounds);
    return true;
}

// ===== 攻击判定中的状态 =====
// 返回 { adv: [原因], dis: [原因], autoCrit, adj, extra }
function statusAttackMods(att, tgt, dist) {
    var r = { adv: [], dis: [], autoCrit: false, adj: 0, extra: '' };
    var aName = att.label || '攻击者', tName = tgt.label || '目标';
    [['blinded', '目盲'], ['poisoned', '中毒'], ['prone', '倒地'], ['restrained', '束缚'], ['frightened', '恐慌'], ['disadvantage', '劣势']].forEach(function(c) {
        if (hasStatus(att, c[0])) r.dis.push(aName + c[1]);
    });
    [['invisible', '隐形'], ['hidden', '躲藏'], ['advantage', '优势']].forEach(function(c) {
        if (hasStatus(att, c[0])) r.adv.push(aName + c[1]);
    });
    var vx = statusList(att).filter(function(s) { return s.id === 'vex' && s.vs === tgt.id; })[0]; // 精通「侵扰」/ 战士「究明攻击」
    if (vx) r.adv.push(aName + (vx.name === '究明攻击' ? '究明攻击' : '侵扰（武器精通）'));
    if (hasStatus(att, 'sapped')) r.dis.push(aName + '被削弱（武器精通）');
    if (hasStatus(att, 'lucky')) r.adv.push(aName + (pendingTides(att) ? '混乱之潮' : '幸运'));
    [['blinded', '目盲'], ['paralyzed', '麻痹'], ['petrified', '石化'], ['restrained', '束缚'], ['stunned', '震慑'], ['unconscious', '昏迷']].forEach(function(c) {
        if (hasStatus(tgt, c[0])) r.adv.push(tName + c[1]);
    });
    [['invisible', '隐形'], ['hidden', '躲藏'], ['dodging', '闪避'], ['holyaura', '圣洁灵光']].forEach(function(c) {
        if (hasStatus(tgt, c[0]) && !(c[0] === 'invisible' && hasStatus(tgt, 'shining'))) r.dis.push(tName + c[1]); // 闪耀斩：不能受益于隐形
    });
    if (hasStatus(tgt, 'shining')) r.adv.push(tName + '被闪耀斩照亮'); // 对它的攻击优势
    if (hasStatus(tgt, 'reckless')) r.adv.push(tName + '鲁莽攻击'); // 针对鲁莽攻击中的野蛮人的攻击优势（它自己力量攻击的优势在行动框里算）
    if (hasStatus(tgt, 'gbolt')) r.adv.push(tName + '被光导箭照亮'); // 下一次对它的攻击优势（服务器结算时去掉）
    if (hasStatus(tgt, 'prone')) {
        if (dist <= 5) r.adv.push(tName + '倒地（5 尺内）'); else r.dis.push(tName + '倒地（远处）');
    } else if (hasStatus(tgt, 'unconscious') && dist > 5) r.dis.push(tName + '昏迷倒地（远处）'); // 2024：昏迷包含倒地
    var gr = statusList(att).filter(function(s) { return s.id === 'grappled'; })[0]; // 受擒：攻击擒抱者以外的目标劣势
    if (gr && gr.by && gr.by !== tgt.id) r.dis.push(aName + '受擒（目标不是擒抱者）');
    if (dist <= 5 && (hasStatus(tgt, 'paralyzed') || hasStatus(tgt, 'unconscious'))) r.autoCrit = true;
    var ex = statusLevel(att, 'exhaustion');
    if (ex) r.adj = -2 * ex;
    if (hasStatus(att, 'blessed')) r.extra = '+1d4';
    if (hasStatus(att, 'baned')) r.extra += '-1d4'; // 祝福、灾祸同时存在时各算各的
    return r;
}

// 专注中的棋子受伤：提醒体质豁免
function concentrationCheck(it, damage) {
    if (!(damage > 0) || !hasStatus(it, 'concentration')) return;
    var dc = Math.min(30, Math.max(10, Math.floor(damage / 2)));
    var text = '⚠ ' + (it.label || '棋子') + ' 受到 ' + damage + ' 点伤害，需要进行专注豁免（体质 DC ' + dc + '）';
    if (it.hidden) notice(text, false, 5000);
    else op({ op: 'chat', text: text });
}

// ===== Boss 血条 =====
function renderBossBars() {
    var el = $('bossBars');
    if (!el) return;
    var list = sortedItems().filter(function(t) { return t.kind === 'token' && t.boss && t.hpMax > 0; }).slice(0, 3);
    el.innerHTML = list.map(function(t) {
        var cur = Math.max(0, num(t.hp, t.hpMax)), ratio = Math.min(1, cur / t.hpMax), temp = Math.max(0, num(t.hpTemp, 0));
        var show = me.gm || t.bossExact;
        return '<div class="boss-bar' + (cur <= 0 ? ' down' : '') + '" data-boss="' + escapeHtml(t.id) + '">' +
            '<div class="boss-name">' + escapeHtml(t.label || 'Boss') + statusList(t).map(function(s) { return ' <span title="' + escapeHtml(statusLabel(s)) + '">' + escapeHtml(statusIcon(s)) + '</span>'; }).join('') +
            (show ? '<span class="boss-num">' + hpNumText(t).replace('/', ' / ') + '</span>' : '') +
            (me.gm && !t.bossExact ? '<span class="tt-hint">玩家只看到比例</span>' : '') + '</div>' +
            '<div class="boss-track"><i style="width:' + (ratio * 100).toFixed(1) + '%"></i>' + (temp ? '<b style="width:' + Math.min(100, temp / t.hpMax * 100).toFixed(1) + '%"></b>' : '') + '</div></div>';
    }).join('');
    el.style.display = list.length ? '' : 'none';
}

// ===== 全局搜索 =====
var searchState = { results: [], idx: 0 };

function searchAll(q) {
    var key = q.toLowerCase(), out = [];
    var has = function(s) { return String(s || '').toLowerCase().indexOf(key) >= 0; };
    sortedItems().forEach(function(t) {
        if (t.kind === 'token' && has(t.label) && seeable(t)) out.push({ kind: '棋子', text: t.label, sub: t.hidden ? '隐藏' : '', run: function() { focusToken(t.id); } });
    });
    Object.keys(sheets).forEach(function(id) {
        var sh = sheets[id];
        if (has(sh.name)) out.push({ kind: sh.kind === 'pc' ? '角色' : sh.kind === 'monster' ? '怪物' : '物品', text: sh.name, sub: sheetSub(sh), run: function() { openSheet(id, ''); } });
    });
    var seenSpell = {};
    Object.keys(sheets).forEach(function(id) {
        (sheets[id].spells || []).forEach(function(s) {
            if (!has(s.name) || seenSpell[s.name]) return;
            seenSpell[s.name] = true;
            out.push({ kind: '法术', text: s.name, sub: (s.level === '0' ? '戏法' : s.level ? s.level + '环' : '') + (s.meta ? ' · ' + s.meta : ''), run: function() {
                if (s.text) {
                    sheetView = { mode: 'preview', tmp: { kind: 'item', name: s.name, en: s.en || '', meta: (s.level === '0' ? '戏法' : s.level + '环') + (s.meta ? ' · ' + s.meta : ''), text: s.text }, back: { mode: 'list' } };
                    switchPane('sheets');
                    renderSheets();
                } else openSpell(s.name, s.level);
            } });
        });
    });
    STATUS_DEFS.forEach(function(d) {
        if (has(d.name)) out.push({ kind: '状态', text: d.icon + ' ' + d.name, sub: d.desc, run: function() {
            sheetView = { mode: 'preview', tmp: { kind: 'item', name: d.name, meta: '状态', text: d.desc }, back: { mode: 'list' } };
            switchPane('sheets');
            renderSheets();
        } });
    });
    out = out.slice(0, 30);
    out.push({ kind: '不全书', text: '在不全书中搜索「' + q + '」', sub: '怪物、魔法物品、法术、规则…', run: function() {
        var el = $('lkQ');
        if (el) el.value = q;
        openLookup(q);
    } });
    return out;
}

function renderSearch() {
    var box = $('searchResults'), q = $('globalSearch').value.trim();
    if (!q) { box.style.display = 'none'; searchState.results = []; return; }
    searchState.results = searchAll(q);
    searchState.idx = Math.min(searchState.idx, searchState.results.length - 1);
    box.innerHTML = searchState.results.map(function(r, i) {
        return '<div class="sr-row' + (i === searchState.idx ? ' active' : '') + '" data-sr="' + i + '"><span class="sr-kind">' + escapeHtml(r.kind) + '</span>' +
            '<span class="sr-text">' + escapeHtml(r.text) + '</span>' + (r.sub ? '<span class="sr-sub">' + escapeHtml(r.sub) + '</span>' : '') + '</div>';
    }).join('');
    box.style.display = '';
}

function runSearchResult(i) {
    var r = searchState.results[i];
    if (!r) return;
    $('searchResults').style.display = 'none';
    $('globalSearch').blur();
    if (compactScreen.matches) showDrawer('');
    r.run();
}

function initStatus() {
    var input = $('globalSearch'), box = $('searchResults');
    input.addEventListener('input', function() { searchState.idx = 0; renderSearch(); });
    input.addEventListener('focus', renderSearch);
    input.addEventListener('blur', function() { setTimeout(function() { box.style.display = 'none'; }, 150); });
    input.addEventListener('keydown', function(e) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            var n = searchState.results.length;
            if (!n) return;
            searchState.idx = (searchState.idx + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
            renderSearch();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            runSearchResult(searchState.idx);
        } else if (e.key === 'Escape') {
            input.value = '';
            renderSearch();
            input.blur();
        }
        e.stopPropagation();
    });
    box.addEventListener('mousedown', function(e) {
        var row = e.target.closest('[data-sr]');
        if (row) { e.preventDefault(); runSearchResult(parseInt(row.dataset.sr, 10)); }
    });
    window.addEventListener('keydown', function(e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && $('table').style.display !== 'none') {
            e.preventDefault();
            if (compactScreen.matches) showDrawer('menu');
            input.focus();
            input.select();
        }
    });
    $('bossBars').addEventListener('click', function(e) {
        var b = e.target.closest('[data-boss]');
        if (b) focusToken(b.dataset.boss);
    });
}
