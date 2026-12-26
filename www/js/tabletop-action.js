// 跑团桌面：行动（攻击 / 法术 / 能力）—— 选目标、看范围、一键结算
// - 从武器、法术说明、怪物动作文字里自动识别：攻击加值、伤害骰与类型、治疗、豁免属性与 DC、
//   成功减半、射程 / 触及、范围形状（球 / 锥 / 线 / 立方）与大小、目标数、附带状态、专注
// - 行动框里所有字段都可以手动改；也可以「自定义行动」从空白开始填
// - 地图上显示射程圈和范围模板，点选目标或放置范围；确认后由服务器掷骰并结算到每个目标
//   （攻击对 AC、豁免对 DC、抗性 / 免疫 / 易伤、治疗、临时生命、状态、专注）
// 依赖 tabletop.js / tabletop-sheets.js / tabletop-combat.js / tabletop-status.js 的全局状态与函数

var ABIL_KEY = { '力量': 'str', '敏捷': 'dex', '体质': 'con', '智力': 'int', '感知': 'wis', '魅力': 'cha' };
var CN_NUM = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
var DMG_TYPES = '强酸|钝击|寒冷|火焰|力场|闪电|黯蚀|暗蚀|死灵|穿刺|毒素|心灵|光耀|挥砍|雷鸣';
var SPELL_BUFFS = { '祝福术': 'blessed', '灾祸术': 'baned', '加速术': 'hasted', '侵扰术': 'hexed', '脆弱诅咒': 'hexed', '神导术': 'guidance', '隐形术': 'invisible', '缓慢术': 'slowspell', '猎人印记': 'huntmark',
    '护盾术': 'shieldspell', '虔诚护盾': 'shieldfaith', '树肤术': 'barkskin', '法师护甲': 'magearmor', '守护之链': 'wardbond' }; // AC 类：服务器 statusAC 读状态的 ac / acMin / acDex
// 标记类法术（施放时只挂标记，之后施放者每次攻击命中这个目标才加伤，见 tabletop-class2.js 的 x2TargetMods）
var MARK_SPELLS = { '脆弱诅咒': { st: 'hexed', dice: '1d6', type: '黯蚀' }, '侵扰术': { st: 'hexed', dice: '1d6', type: '黯蚀' }, '猎人印记': { st: 'huntmark', dice: '1d6', type: '力场' } };
// 范围内「由你选择」：pick = 范围内至多 a.targets 名（缓慢术、群体疗伤术），choose = 范围内任意数量（睡眠术、光耀祷词）。
// 放下范围后按阵营默认选上（有益的选友方，有害的选敌方），再点范围内的生物增减；范围外的点不进来。
// 没列在这里的：带范围又写了「至多N名」的按 pick，正文写「你选择的生物」的按 choose（finishAction → spellAreaRules）
var AREA_PICK = { '缓慢术': 'pick', '群体疗伤术': 'pick', '英雄宴': 'pick', '睡眠术': 'choose', '光耀祷词': 'choose', '湮灭波': 'choose',
    '悠兰德王者威仪': 'choose', '咒唤圣光': 'choose', '圣洁灵光': 'choose', '生命灵光': 'choose', '咒唤林地卫士': 'choose' };
// 范围只在施放那一刻圈目标、效果跟着生物走的持续法术：不在地图上留区域（否则移动区域会提示重新结算）
var NO_ZONE = { '缓慢术': 1, '催眠图纹': 1, '恐惧术': 1, '妖火': 1, '安定心神': 1, '困惑术': 1, '睡眠术': 1, '怪影杀手': 1, '龙息术': 1 };
// 持续区域什么时候再结算（12/12 按不全书 2024 原文核对；规则库摘要大多没写）：w = e 在区域里结束回合 / s 开始回合 / n 进入（含区域移到生物身上）/ m 每移动 5 尺，
// once = 一个生物每回合只结算一次，trigKind / trigType = 之后触发时跟施放当下不一样（火墙：直接受伤不豁免；棘墙：挥砍）
var ZONE_TIMING = {
    '剑刃护壁': { w: 'en', once: 1 }, '匕首之云': { w: 'en', once: 1 }, '月华之光': { w: 'en', once: 1 }, '死云术': { w: 'en', once: 1 }, '焚云术': { w: 'en', once: 1 },
    '疫病虫群': { w: 'en', once: 1 }, '艾伐黑触手': { w: 'en', once: 1 }, '贾拉兹光辉风暴': { w: 'en', once: 1 }, '棘墙术': { w: 'en', once: 1, trigType: '挥砍' },
    '火墙术': { w: 'en', trigKind: 'auto' }, '灵体卫士': { w: 'en', once: 1 }, '咒唤林地卫士': { w: 'en', once: 1 }, '悠兰德王者威仪': { w: 'en', once: 1 },
    '荆棘丛生': { w: 'm' }, '哈达之欲': { w: 's' }, '臭云术': { w: 's' }, '蛛网术': { w: 'sn' }
};
// 规则库数据跟法术本身对不上的地方
var SPELL_FIX = {
    '解离术': function(a) { a.area = { shape: '', size: 0, width: 5, self: false }; a.targets = 1; }, // 一道射线打一个目标；10尺立方只用于大型物件
    '连锁闪电': function(a) { a.targets = Math.max(a.targets || 1, 4); }, // 第一个目标 + 跳到另外三个
    '希望信标': function(a) { a.kind = 'effect'; a.save = ''; a.half = false; a.status = 'hope'; a.targets = Math.max(a.targets || 1, 20); }, // 任意数量的友方：感知 / 死亡豁免优势、治疗取最大
    '睡眠术': function(a) { if (a.kind === 'save') { a.status = 'incapacitated'; a.dmgEnd = true; } }, // 2024：失败先失能，下回合结束再失败才昏迷（第二次豁免手动）；受到伤害时结束
    // 多状态法术（一组状态，见 statusGroupExtras / 服务器 applyAction 的 also）
    '催眠图纹': function(a) { a.kind = 'save'; a.save = 'wis'; a.half = false; a.status = 'charmed'; a.also = ['incapacitated']; a.dmgEnd = true; a.stSpd0 = true; a.stDep = true;
        a.scaleNote = '催眠图纹：范围内看得见图纹的生物感知豁免，失败魅惑，魅惑期间失能、速度为 0（一组状态，免疫魅惑的整组不受影响）；受到任何伤害自动结束，别人用动作摇醒时请移除「魅惑」（失能一起去掉）'; },
    '塔莎狂笑术': function(a) { a.kind = 'save'; a.save = 'wis'; a.half = false; a.status = 'incapacitated'; a.also = ['prone']; a.repeatSave = true; a.dmgSave = true;
        a.scaleNote = '塔莎狂笑术：失败则失能并倒地（一组状态，期间不能自己站起来）；每回合结束重复感知豁免，每次受到伤害也可以再豁免且具有优势（自动提示），成功则结束'; },
    '假死术': function(a) { a.kind = 'effect'; a.status = 'incapacitated'; a.also = ['blinded']; a.stSpd0 = true; // 自愿目标：看起来像死了
        a.stResist = ['强酸', '钝击', '寒冷', '火焰', '力场', '闪电', '黯蚀', '死灵', '穿刺', '毒素', '光耀', '挥砍', '雷鸣'];
        a.scaleNote = '假死术：自愿的生物失能、目盲、速度为 0，除心灵外所有伤害抗性，免疫中毒状态（手动）；1 小时，移除「失能」时一组一起结束'; },
    '贾拉兹光辉风暴': function(a) { a.status = ''; // 目盲 + 耳聋是「在区域里」就有，跟豁免无关；结算只管伤害
        a.scaleNote = '贾拉兹光辉风暴：区域里的生物目盲、耳聋，不能施放有声音成分的法术（离开区域就结束，请手动加 / 去状态）；体质豁免只决定伤害（失败 2d10 光耀 + 2d10 雷鸣，成功减半），进入或在区域内结束回合时再豁免，每回合一次'; },
    '篡改记忆': function(a) { a.kind = 'save'; a.save = 'wis'; a.half = false; a.status = 'charmed'; a.also = ['incapacitated']; a.stDep = true; a.dmgEnd = true; // 规则库写成了魅力豁免
        a.scaleNote = '篡改记忆：感知豁免（正在和你战斗的目标豁免具有优势，请手动选优势），失败魅惑，魅惑期间失能、察觉不到周围（一组状态）；受到任何伤害自动结束，成为另一个法术的目标时也结束（手动）；改写记忆请 GM 描述'; },
    '护盾术': function(a) { a.kind = 'effect'; a.status = 'shieldspell'; a.until = 'srcStart'; a.selfOnly = true; a.cost = 'r';
        a.scaleNote = '护盾术：反应，AC +5 到你下个回合开始（之后的攻击服务器自动按 +5 判定）。被攻击命中后在记录里点「护盾术」会连这次攻击一起重新判定'; },
    '圣洁灵光': function(a) { a.kind = 'effect'; a.save = ''; a.half = false; a.damage = ''; a.parts = []; a.status = 'holyaura'; }, // 给友方的增益，目盲只针对攻击他们的邪魔 / 亡灵
    // 以下 12/11 批量核对（scripts/tt-audit/spells.js）发现
    '活力灵光': function(a) { a.area = { shape: '', size: 0, width: 5, self: false }; a.range = 30; a.targets = 1; // 光环里每次只治一名（施放时和之后每回合附赠动作）
        a.scaleNote = '活力灵光：施放时和之后每回合用附赠动作，让 30 尺内一名生物恢复 2d6（之后的治疗再施放这一条，取消勾选「消耗法术位」、消耗改附赠动作）'; },
    '生命灵光': function(a) { a.kind = 'effect'; a.heal = ''; a.damage = ''; // 盟友黯蚀抗性、0 HP 的盟友回合开始回 1 点——不是给范围里所有人治疗
        a.scaleNote = '生命灵光：30 尺内的盟友黯蚀抗性、生命值上限不会被降低；0 HP 的盟友在其回合开始时恢复 1 点（手动）'; },
    '律令巩固': function(a) { if (a.kind === 'temp') a.temp = '20'; // 共 120 点临时生命分给至多六名：默认平均每人 20
        a.scaleNote = '律令巩固：共 120 点临时生命分给至多六名生物，默认每人 20（不平均分配请改「临时生命」）'; },
    '魅影之力': function(a) { a.area = { shape: '', size: 0, width: 5, self: false }; a.targets = 1; }, // 一个目标看到的幻象，10尺立方只是幻象大小
    '哈达之欲': function(a) { a.kind = 'auto'; a.save = ''; a.half = false; a.status = 'blinded'; a.noCast = true; a.zoneWhen = 's'; // 区域里目盲；回合开始 2d6 寒冷（不豁免）
        a.scaleNote = '哈达之欲：施放时不造成伤害（确认后只放区域）；之后在区域里开始回合受 2d6 寒冷并目盲（回合提示里结算）；在区域里结束回合要敏捷豁免，失败受 2d6 强酸（手动）'; },
    // 12/12 核对：施放当下不造成伤害、之后靠「进入 / 移动 / 回合开始结束」触发的区域法术（a.noCast → 确认时只放区域）
    '荆棘丛生': function(a) { a.kind = 'auto'; a.save = ''; a.half = false; a.noCast = true; a.zoneWhen = 'm';
        a.scaleNote = '荆棘丛生：施放时不造成伤害。生物进入区域或在其中移动，每移动 5 尺受 2d4 穿刺（拖动棋子后自动提示，按移动的尺数结算）；区域是困难地形'; },
    '灵体卫士': function(a) { a.noCast = true; a.zoneWhen = 'en'; // 规则库摘要写成「回合开始」，原文是进入或结束回合
        a.scaleNote = '灵体卫士：施放时不结算。光环进入生物所在的空间、生物进入光环或在光环里结束回合时，感知豁免（每回合一次）；指定的生物不受影响，其余生物在光环里速度减半（手动）'; },
    '咒唤林地卫士': function(a) { a.noCast = true; a.zoneWhen = 'en';
        a.scaleNote = '咒唤林地卫士：施放时不结算。光环进入你看得见的生物的空间、它进入光环或在光环里结束回合时，你可以让它感知豁免（每回合一次）'; },
    '悠兰德王者威仪': function(a) { a.noCast = true; a.zoneWhen = 'en';
        a.scaleNote = '悠兰德王者威仪：施放时不结算。光环进入你看得见的生物的空间、它进入光环或在光环里结束回合时，你可以让它感知豁免（每回合一次），失败还可以把它推开 10 尺（手动）'; },
    '蛛网术': function(a) { a.kind = 'save'; a.save = 'dex'; a.half = false; a.damage = ''; a.parts = []; a.status = 'restrained'; a.noCast = true; a.zoneWhen = 'sn';
        a.scaleNote = '蛛网术：施放时不结算。生物在一个回合里第一次进入蛛网、或在蛛网里开始回合时敏捷豁免，失败束缚（用动作进行力量（运动）检定挣脱）；被火烧的 5 尺蛛网对在火里开始回合的生物造成 2d4 火焰（手动）'; },
    '臭云术': function(a) { a.noCast = true; a.zoneWhen = 's';
        a.scaleNote = '臭云术：施放时不结算。在云团里开始回合的生物体质豁免，失败中毒到这个回合结束，期间不能执行动作和附赠动作（回合结束请移除中毒）'; },
    '魔法飞弹': function(a) { a.each = true; // 原文「每发飞镖对目标造成 1d4+1」：每发单独掷
        a.scaleNote = '魔法飞弹：每发飞镖单独掷 1d4+1 力场（同一个目标点几次就中几发）'; },
    '冰刃': function(a) { a.noUpcast = true; // 升环加的是爆炸的寒冷伤害，不是穿刺
        a.scaleNote = '冰刃：命中与否都会爆炸——目标和它 5 尺内的生物敏捷豁免，失败受 2d6 寒冷（每升一环 +1d6），请另外结算'; }
};
// 有益的状态（范围法术默认选友方）
var GOOD_STATUS = { shieldspell: 1, shieldfaith: 1, barkskin: 1, magearmor: 1, wardbond: 1, hope: 1, blessed: 1, hasted: 1, invisible: 1, guidance: 1, holyaura: 1, heroic: 1, watchwill: 1, advantage: 1, resist: 1, bardic: 1 };
function areaHelps(a) { return a.kind === 'heal' || a.kind === 'temp' || (a.kind === 'effect' && (!a.status || !!GOOD_STATUS[a.status])); }
function spellAreaRules(a) {
    var nm = String(a.name || '').trim(), mode = AREA_PICK[nm];
    if (!mode && a.area && a.area.shape && (a.targets || 1) > 1) mode = 'pick';
    if (!mode && a.area && a.area.shape && a.chooseText) mode = 'choose';
    a.pick = mode === 'pick';
    a.choose = mode === 'choose';
}
var ACT_KINDS = [['attack', '攻击检定'], ['save', '豁免'], ['auto', '自动命中伤害'], ['heal', '治疗'], ['temp', '临时生命'], ['effect', '仅附加状态']];
var AREA_SHAPES = [['', '无（点选目标）'], ['circle', '球形 / 圆形（半径）'], ['cone', '锥形（长度）'], ['line', '直线（长度）'], ['cube', '立方（边长）'],
    ['wall', '直墙（点两下定起点和方向）'], ['path', '自由形状墙（连续路径）'], ['ring', '环形墙（直径）']];
// 大小那一栏的含义
var AREA_SIZE_LABEL = { circle: '半径', cone: '长度', line: '长度', cube: '边长', wall: '最长', path: '总长至多', ring: '直径' };
// 在地图上逐点放置的形状（直墙、自由路径、不从自身发出的直线）
function isPathShape(ar) { return ar && (ar.shape === 'wall' || ar.shape === 'path' || (ar.shape === 'line' && !ar.self)); }
function hasWidth(ar) { return ar && (ar.shape === 'line' || ar.shape === 'wall' || ar.shape === 'path' || ar.shape === 'ring'); }

var act = null;        // 行动框里正在编辑的行动
var actionMode = null; // 地图选目标状态 { act, caster, targets:{}, aim, locked }

function cnInt(s) { return /^\d+$/.test(s) ? parseInt(s, 10) : (CN_NUM[s] || 0); }
function ftToPx(ft) { return ft / num(scene.props.gridScale, 5) * gridSize(); }

// ===== 从文字识别行动 =====
// 持续区域在什么时候对里面的生物生效：在其中开始回合（月华之光、灵体卫士旧版）/ 结束回合（2024 灵体卫士）
function zoneWhenOf(t) {
    t = String(t || '');
    var w = '';
    if (/(?:在|于)(?:其中|该区域内?|区域内|范围内|光环内|其内)?\s*开始(?:其|它的|他的|该生物的)?回合|(?:进入|或)[^。；;]{0,6}回合开始|回合开始时(?:位于|处于|仍在|身处)/.test(t)) w += 's';
    if (/(?:在|于)(?:其中|该区域内?|区域内|范围内|光环内|其内)\s*结束(?:其|它的|他的|该生物的)?回合|结束(?:其|它的)?回合时(?:位于|处于|仍在|身处)|回合结束时(?:位于|处于|仍在|身处)|(?:进入|或)[^。；;]{0,6}回合结束/.test(t)) w += 'e';
    if (/每移动\s*5\s*尺/.test(t)) w += 'm'; // 荆棘丛生：在区域里每移动 5 尺受一次伤害
    else if (/进入(?:或|该|此|这|区域|光环|球状|立方|柱状|云|墙|棘墙|蛛网|漩涡|风暴|虫群)/.test(t)) w += 'n'; // 进入区域时结算（移动后提示）
    return w;
}

// 范围法术只影响敌人：「光环内敌人」「敌对生物」「指定任意生物不受影响」
var ENEMIES_ONLY = /(?:光环|范围|区域|散发)内(?:的)?敌人|(?:每个|所有)敌对生物|指定任意(?:数量|数目)?(?:的)?生物(?:不受|免受)/;
function parseActionText(name, text, meta) {
    var t = String(meta || '') + '\n' + String(text || '');
    var a = { name: name || '行动', range: 0, area: { shape: '', size: 0, width: 5, self: false }, targets: 1 };
    var m;
    // 伤害：「10（2d6+3）点挥砍伤害」「受到8d6点火焰伤害」
    m = t.match(new RegExp('[（(]\\s*(\\d+d\\d+(?:\\s*[+＋\\-－]\\s*\\d+)?)\\s*[)）]\\s*点?\\s*(' + DMG_TYPES + ')?\\s*伤害'));
    if (m) { a.damage = m[1]; a.dtype = m[2] || ''; }
    else if ((m = t.match(new RegExp('(\\d+d\\d+(?:\\s*[+＋\\-－]\\s*\\d+)?)(\\s*[+＋]\\s*你?的?施法属性调整值)?\\s*(?:点|的)?\\s*(' + DMG_TYPES + ')?\\s*伤害')))) {
        a.damage = m[1]; a.dtype = m[3] || ''; a.dmgMod = !!m[2];
    }
    if (a.damage) a.damage = a.damage.replace(/\s/g, '').replace(/＋/g, '+').replace(/[－−]/g, '-');
    if (a.dtype === '暗蚀') a.dtype = '黯蚀'; // 2024 版译作「暗蚀」
    a.parts = parseDamageParts(t, a.damage, a.dtype);
    // 治疗 / 临时生命
    var heal = t.match(/(?:恢复|回复)[^。\n]{0,30}?(\d+d\d+(?:\s*[+＋]\s*\d+)?)([^。\n]{0,20})/);
    if (heal && /生命/.test(heal[0] + heal[2])) { a.heal = heal[1].replace(/\s|＋/g, function(c) { return c === '＋' ? '+' : ''; }); a.healMod = /施法属性调整值/.test(heal[2]); }
    var temp = t.match(/(\d+d\d+(?:\s*[+＋]\s*\d+)?)[^。\n]{0,12}临时生命/) || t.match(/临时生命[^。\n]{0,12}?(\d+d\d+(?:\s*[+＋]\s*\d+)?)/);
    if (temp) a.temp = temp[1].replace(/\s/g, '');
    // 豁免
    m = t.match(/(力量|敏捷|体质|智力|感知|魅力)豁免/);
    if (m) a.save = ABIL_KEY[m[1]];
    m = t.match(/DC\s*(\d+)/i);
    if (m) a.dc = parseInt(m[1], 10);
    a.half = /减半|一半伤害|伤害的一半|半数伤害|半伤/.test(t);
    // 攻击
    if (/法术攻击/.test(t)) a.spellAttack = true;
    m = t.match(/(?:攻击检定|命中)\s*[：:]?\s*([+＋\-－]\s*\d+)/);
    if (m) a.attack = m[1].replace(/\s/g, '').replace('＋', '+').replace(/[－−]/, '-');
    // 射程 / 触及
    m = t.match(/射程\s*(\d+)\s*[\/／]\s*(\d+)/);
    if (m) { a.range = +m[1]; a.rangeLong = +m[2]; }
    else if ((m = t.match(/(?:施法距离|射程)\s*[：:]?\s*(\d+)\s*尺/))) a.range = +m[1];
    if ((m = t.match(/触及\s*(\d+)\s*尺/))) a.reach = +m[1];
    String(meta || '').split(/\s*·\s*/).forEach(function(part) {
        if (/^\d+\s*尺$/.test(part)) a.range = parseInt(part, 10);
        else if (/^触碰/.test(part)) a.reach = 5;
        else if (/^自身/.test(part)) a.area.self = true;
    });
    if (/施法距离[：:]\s*触碰/.test(t)) a.reach = 5;
    if (/施法距离[：:]\s*自身/.test(t)) a.area.self = true;
    // 范围
    // 光环 / 散发 / 以自身所在空间为中心 → 从自身展开
    var selfCenter = /光环|散发|以(?:它|你|其|自身)所在(?:的)?空间为中心|以(?:你|自身)为中心/.test(t);
    // 取正文里最先出现的范围描述（妖火「20尺立方区域」在前，后面「10尺半径的微光」只是照明）
    var areaCands = [];
    var areaCand = function(re, mk) { var mm = re.exec(t); if (mm) areaCands.push({ i: mm.index, area: mk(mm) }); };
    var selfNow = a.area.self;
    [/(\d+)\s*尺\s*半径/, /半径\s*(\d+)\s*尺/, /(\d+)\s*尺\s*的?\s*(?:光环|散发)/].forEach(function(re) {
        areaCand(re, function(mm) { return { shape: 'circle', size: +mm[1], width: 5, self: selfNow || selfCenter }; });
    });
    areaCand(/(\d+)\s*尺\s*的?\s*(?:长的?)?\s*锥/, function(mm) { return { shape: 'cone', size: +mm[1], width: 5, self: true }; });
    // 「长100尺、宽5尺的直线」
    areaCand(/长\s*(\d+)\s*尺\s*[、，,]?\s*(?:宽\s*(\d+)\s*尺)?\s*的?\s*(?:直线|线状|线形)/, function(mm) { return { shape: 'line', size: +mm[1], width: +(mm[2] || 5), self: true }; });
    areaCand(/(\d+)\s*尺\s*(?:长)?(?:[，,、]?\s*(\d+)\s*尺\s*宽)?\s*的?\s*(?:直线|线状|线形)/, function(mm) { return { shape: 'line', size: +mm[1], width: +(mm[2] || 5), self: true }; });
    // 「20尺立方」「20尺见方」「20尺方格区域」「20尺方状区域」
    areaCand(/(\d+)\s*尺\s*的?\s*(?:立方|见方|方格|方形|方状|方块|正方)/, function(mm) { return { shape: 'cube', size: +mm[1], width: 5, self: selfNow }; });
    // 2024 怪物卡的光环写法：「15尺内魔蝠可见的生物」「其10尺内的每个生物」（豁免类才算；「60尺内一名生物」是射程不是范围）
    if (a.save && !/攻击检定/.test(t)) areaCand(/(?:^|[^触射距])(\d+)\s*尺(?:范围)?内(?![^。，,；;]{0,12}?(?:一名|一个|一只|一位))[^。，,；;]{0,12}?(?:生物|敌人|目标)/, function(mm) { return { shape: 'circle', size: +mm[1], width: 5, self: true }; });
    if (areaCands.length) a.area = areaCands.sort(function(x, y) { return x.i - y.i; })[0].area;
    // 墙：「长至多50尺、高15尺、厚1尺」「可塑造为任意形状 / 连续路径」「直径至多20尺的环形墙」「十块10尺×10尺的嵌板」
    if (/墙|屏障|护壁/.test(t)) {
        var wl = t.match(/长(?:度)?\s*(?:为|可达|达)?\s*(?:至多|最多|不超过|不过)?\s*(\d+)\s*尺/);
        var panels = t.match(/([一二两三四五六七八九十\d]+)\s*(?:块|片|个)[^。\d一二两三四五六七八九十]{0,8}?(\d+)\s*(?:尺)?\s*[×xX＊*乘]\s*\d+\s*尺/);
        var th = t.match(/厚(?:度)?\s*(?:为|达)?\s*(?:至多|最多|不超过|不过)?\s*(\d+)\s*尺/) || t.match(/(\d+)\s*尺\s*厚/);
        var ringM = t.match(/直径\s*(?:为)?\s*(?:至多|最多|不超过|不过)?\s*(\d+)\s*尺[^。；;]{0,24}环/) || t.match(/环形[^。；;]{0,20}?直径\s*(?:至多|最多|不超过|不过)?\s*(\d+)\s*尺/);
        var free = /任意形状|任何形状|连续(?:的)?路径|形状由你决定|蜿蜒|相邻/.test(t);
        // 有嵌板时按嵌板算总长（冰墙术「半球状（半径最长10尺）……十个10尺×10尺的方板块」）
        var len = panels ? (cnInt(panels[1]) || 1) * +panels[2] : wl ? +wl[1] : 0;
        if (len) a.area = { shape: free || panels ? 'path' : 'wall', size: len, width: th ? +th[1] : (panels ? 1 : 1), self: false };
        else if (ringM) a.area = { shape: 'ring', size: +ringM[1], width: th ? +th[1] : 1, self: false };
        if (ringM) a.area.ringSize = +ringM[1];
    }
    // 范围内「你选择的生物」「任意数量的生物」：放下范围后自己挑（spellAreaRules）
    if (a.area.shape && /你(?:所)?选择的(?:任意数量的?|每个|每一个)?生物|由你选择的?生物|任意数量(?:的)?(?:你能看见的)?生物/.test(t) && !/指定任意(?:数量|数目)?(?:的)?生物(?:不受|免受)/.test(t)) a.chooseText = true;
    // 目标数
    if ((m = t.match(/至多\s*([一二两三四五六七八九十\d]+)\s*(?:名|个)/))) a.targets = cnInt(m[1]) || 1;
    // 魔法飞弹「三枚飞镖」、灼热射线「三道射线」：每一发可以打不同目标
    else if ((m = t.match(/(?:创造|射出|发射|造出)\s*([一二两三四五六七八九十\d]+)\s*(?:枚|支|道|发|束)/))) a.targets = cnInt(m[1]) || 1;
    // 附带状态
    var buff = Object.keys(SPELL_BUFFS).filter(function(k) { return (name || '').indexOf(k) >= 0; })[0];
    if (buff) a.status = SPELL_BUFFS[buff];
    else {
        // 取正文里最早出现的状态；「免疫力竭状态」「无法受益于隐形状态」「结束束缚状态」这类否定说法不算
        var best = -1;
        STATUS_DEFS.forEach(function(d) {
            if (['concentration', 'advantage', 'disadvantage', 'hidden', 'bardic', 'guidance', 'dodging', 'raging'].indexOf(d.id) >= 0) return;
            [d.name + '状态', '陷入' + d.name, '变得' + d.name].forEach(function(w) {
                for (var i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + 1)) {
                    // 只看紧挨着的前几个字：「免疫力竭状态」「无法受益于隐形状态」「结束其束缚状态」算否定，「回合结束陷入失能状态」不算
                    var before = t.slice(Math.max(0, i - 8), i);
                    if (/(?:免疫|无法受益于?|不受|不会|结束|解除|移除|终止|摆脱|不再)(?:其|该|此|所有|此类)?(?:的)?$/.test(before)) continue;
                    // 「你陷入失能时提前结束」「当它陷入恐慌时」是条件，不是效果
                    if (/^(?:状态)?(?:时|期间|之时|的时候)/.test(t.slice(i + w.length, i + w.length + 4))) continue;
                    if (best < 0 || i < best) { best = i; a.status = d.id; }
                    break;
                }
            });
        });
    }
    // 状态持续时间：「直到/持续至 X 的下个回合结束 / 开始」（X 是施放者 → 跟着施放者的回合走；X 是目标 → 1 轮）、「1 分钟」「N 轮」
    if (a.status) {
        var du = t.match(/(?:直到|直至|持续(?:到|至)|至)\s*([^，。；;\n的]{0,8})的\s*下(?:一|个)?(?:个)?回合(结束|开始)/);
        if (du) {
            if (/目标|该生物|被命中|受术者|其$/.test(du[1]) && !/魔|龙|你/.test(du[1])) { if (du[2] === '结束') a.rounds = 1; }
            else a.until = du[2] === '结束' ? 'srcEnd' : 'srcStart';
        } else if ((m = t.match(/(\d+|一|十)\s*分钟/)) && !/小时/.test(m[0])) a.rounds = (cnInt(m[1]) || +m[1] || 1) * 10;
        else if ((m = t.match(/(?:持续|为期)\s*(\d+)\s*轮/))) a.rounds = +m[1];
    }
    a.conc = /专注/.test(String(meta || '')) || /持续时间[：:]\s*专注/.test(t);
    a.enemiesOnly = ENEMIES_ONLY.test(t); // 灵体卫士这类：范围只影响敌人
    a.zoneWhen = zoneWhenOf(t);
    // 「一名生物一回合只能受到一次」「每回合仅需进行一次该豁免」：同一个生物每回合只结算一次（持续区域用）
    a.oncePerTurn = /(?:一|每)(?:个)?回合(?:中|内)?(?:只|仅)[^。；;\n，,]{0,16}?一次/.test(t);
    // 类型
    if (a.attack || a.spellAttack) a.kind = 'attack';
    else if (a.save) a.kind = 'save';
    else if (a.heal) a.kind = 'heal';
    else if (a.temp) a.kind = 'temp';
    else if (a.damage) a.kind = 'auto';
    else if (a.status) a.kind = 'effect';
    a.cost = guessCost(a, t);   // 动作 / 附赠动作 / 反应（tabletop-fight.js）
    parseTurnEffects(a, t);     // 回合结束重复豁免 / 回合开始持续伤害
    return a;
}

// 附加伤害：「2d10 点钝击伤害和 4d6 点寒冷伤害」「外加 7（2d6）点毒素伤害」——和主伤害类型不同的另算一段，各自结算抗性。
// 升环 / 戏法强化之后的骰子不算；「或」「改为」后面的是替代说法（双手、换类型），也不算
function parseDamageParts(t, mainDice, mainType) {
    var up = t.search(/升环|更高环位|更高的法术位|戏法强化/), body = up > 0 ? t.slice(0, up) : t;
    var re = new RegExp('(\\d+d\\d+(?:\\s*[+＋\\-－]\\s*\\d+)?)\\s*[)）]?\\s*(?:点|的)?\\s*(' + DMG_TYPES + ')\\s*伤害', 'g'), m, out = [];
    while ((m = re.exec(body))) {
        var d = m[1].replace(/\s/g, '').replace(/＋/g, '+').replace(/[－−]/g, '-'), ty = m[2] === '暗蚀' ? '黯蚀' : m[2];
        if (!mainType || ty === mainType) continue;
        if (/(?:或|或者|改为|而非|替代)[^。；;，,]{0,8}$/.test(body.slice(Math.max(0, m.index - 10), m.index))) continue;
        if (out.some(function(p) { return p.type === ty; })) continue;
        if (out.length < 3) out.push({ dice: d, type: ty });
    }
    return out;
}

function partsText(parts) { return (parts || []).map(function(p) { return p.dice + ' ' + p.type; }).join('，'); }

// ===== 行动框：附加伤害（每段 骰子 + 类型，最多 4 段）与快捷骰 =====
var dmgFocus = null; // 快捷骰加到哪个伤害框：最近点过的，默认主伤害

function dmgTypeOptions(sel) {
    var types = DMG_TYPES.split('|').filter(function(t) { return t !== '暗蚀'; });
    if (sel && types.indexOf(sel) < 0) types.push(sel);
    return '<option value="">（无类型）</option>' + types.map(function(t) { return '<option value="' + escapeHtml(t) + '"' + (t === sel ? ' selected' : '') + '>' + escapeHtml(t) + '</option>'; }).join('');
}

function partRowHtml(p, first) {
    return '<div class="rd-row ac-part"><span class="rd-key">' + (first ? '附加伤害' : '') + '</span>' +
        '<input class="tt-input ac-pdice" placeholder="如 2d6（可留空）" value="' + escapeHtml(p.dice || '') + '" style="width:110px;flex:none;">' +
        '<select class="tt-select ac-ptype" title="这段伤害的类型（单独结算抗性 / 免疫 / 易伤）" style="width:96px;flex:none;">' + dmgTypeOptions(p.type === '暗蚀' ? '黯蚀' : p.type || '') + '</select>' +
        '<button class="tt-btn small" data-pdel title="删掉这一段">✕</button></div>';
}

function renderParts(parts) {
    parts = (parts || []).slice(0, 4);
    if (!parts.length) parts = [{ dice: '', type: '' }];
    $('acPartList').innerHTML = parts.map(function(p, i) { return partRowHtml(p, i === 0); }).join('');
    $('acPartAdd').style.display = parts.length >= 4 ? 'none' : '';
}

function readPartsUI() {
    var out = [];
    $('acPartList').querySelectorAll('.ac-part').forEach(function(row) {
        var d = row.querySelector('.ac-pdice').value.replace(/\s/g, '').replace(/＋/g, '+').replace(/[－−]/g, '-');
        if (d && out.length < 4) out.push({ dice: d, type: row.querySelector('.ac-ptype').value });
    });
    return out;
}

function onPartListClick(e) {
    var del = e.target.closest('[data-pdel]');
    if (!del) return;
    var parts = [];
    $('acPartList').querySelectorAll('.ac-part').forEach(function(row) {
        if (row.contains(del)) return;
        parts.push({ dice: row.querySelector('.ac-pdice').value, type: row.querySelector('.ac-ptype').value });
    });
    renderParts(parts);
    dmgFocus = null;
}

function addPartRow() {
    var parts = [];
    $('acPartList').querySelectorAll('.ac-part').forEach(function(row) {
        parts.push({ dice: row.querySelector('.ac-pdice').value, type: row.querySelector('.ac-ptype').value });
    });
    if (parts.length >= 4) return;
    parts.push({ dice: '', type: '' });
    renderParts(parts);
    var inputs = $('acPartList').querySelectorAll('.ac-pdice');
    dmgFocus = inputs[inputs.length - 1];
    dmgFocus.focus();
}

// 往公式里加一项：±n 合并到末尾的常数，XdY 合并到同面数的骰子
function addToDamage(expr, q) {
    expr = String(expr || '').replace(/\s/g, '').replace(/＋/g, '+').replace(/[－−]/g, '-');
    var dm = q.match(/^(\d+)d(\d+)$/);
    if (dm) {
        var re = new RegExp('(^|[+\\-])(\\d*)d' + dm[2] + '(?![\\d])');
        var hit = expr.match(re);
        if (hit && hit[1] !== '-') return expr.replace(re, function(all, sign, n) { return sign + ((parseInt(n, 10) || 1) + parseInt(dm[1], 10)) + 'd' + dm[2]; });
        return expr ? expr + '+' + q : q;
    }
    var n = parseInt(q, 10);
    var cm = expr.match(/([+\-]?)(\d+)$/);
    if (cm && !/d$/i.test(expr.slice(0, expr.length - cm[0].length)) && !/d\d*$/i.test(expr.slice(0, expr.length - cm[2].length))) {
        var head = expr.slice(0, expr.length - cm[0].length), val = (cm[1] === '-' ? -1 : 1) * parseInt(cm[2], 10) + n;
        if (!head) return String(val);
        return val === 0 ? head : head + (val > 0 ? '+' : '') + val;
    }
    if (!expr) return String(n);
    return expr + (n > 0 ? '+' : '') + n;
}

function onDiceChip(e) {
    var c = e.target.closest('[data-dq]');
    if (!c) return;
    var el = dmgFocus && document.body.contains(dmgFocus) ? dmgFocus : $('acDamage');
    el.value = c.dataset.dq === 'clear' ? '' : addToDamage(el.value, c.dataset.dq);
    el.focus();
}
function readParts(s) {
    var re = new RegExp('(\\d+d\\d+(?:[+\\-]\\d+)?)\\s*(' + DMG_TYPES + ')', 'g'), m, out = [];
    s = String(s || '').replace(/＋/g, '+').replace(/[－−]/g, '-');
    while ((m = re.exec(s)) && out.length < 4) out.push({ dice: m[1], type: m[2] === '暗蚀' ? '黯蚀' : m[2] });
    return out;
}

// 随从卡自己没有施法数据时用主控的（tabletop-summon.js）
function castingSheet(sh) {
    if (sh && sh.casting && sh.casting[0]) return sh;
    var m = typeof masterSheet === 'function' && masterSheet(sh);
    return m && m.casting && m.casting[0] ? m : sh;
}
// 主施法属性：卡上可以有好几行（智力 / 感知 / 魅力），用哪一行——玩家在角色卡「施法」栏手动选的（castAbility），
// 没选就按职业猜（魔契师 / 术士 / 吟游诗人 / 圣武士 = 魅力，牧师 / 德鲁伊 / 游侠 = 感知，法师 / 奇械师 = 智力；兼职取写在最前面的），再不行取 DC 最高的
var CAST_BY_CLASS = [[/魔契师|术士|吟游诗人|圣武士|warlock|sorcerer|bard|paladin/i, '魅力'], [/牧师|德鲁伊|游侠|cleric|druid|ranger/i, '感知'], [/法师|奇械师|wizard|artificer/i, '智力']];
function castGuess(sh) {
    var cls = String((sh && sh.class) || ''), best = null, at = 1e9;
    CAST_BY_CLASS.forEach(function(x) { var i = cls.search(x[0]); if (i >= 0 && i < at) { at = i; best = x[1]; } });
    return best;
}
function castPick(sh) {
    var list = sh && sh.casting || [];
    if (!list.length) return null;
    var by = function(ab) { return ab && list.filter(function(c) { return c.ability === ab || ABIL_KEY[c.ability] === ab || c.ability === ABILITY_NAMES[ab]; })[0]; };
    var c = by(sh.castAbility) || by(castGuess(sh));
    if (c) return c;
    return list.slice().sort(function(a, b) { return (parseInt(b.dc, 10) || 0) - (parseInt(a.dc, 10) || 0); })[0];
}
function sheetCasting(sh) { return castPick(castingSheet(sh)); }

function castingMod(sh) {
    var c = sheetCasting(sh);
    sh = castingSheet(sh);
    if (!c || !sh.abilities) return 0;
    var ab = sh.abilities.filter(function(a) { return a.name === c.ability || a.key === ABIL_KEY[c.ability]; })[0];
    return ab ? num(String(ab.mod || '0').replace('+', ''), 0) : 0;
}

// 施放者：从棋子打开的卡用那个棋子，否则关联这张卡的棋子（优先自己的），再否则当前攻击者
function casterFor(sh) {
    var tok = sheetView.tokenId && scene.items[sheetView.tokenId];
    if (tok && tok.sheet === (sh && sh.id)) return tok;
    if (sh) {
        var list = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === sh.id; });
        // 同一张怪物卡放了多个棋子：优先用正在行动的那个，其次是选中的那个
        var cs = combatState(), cur = cs && scene.items[cs.turn];
        if (cur && cur.sheet === sh.id && canEdit(cur)) return cur;
        var sel = list.filter(function(t) { return selected[t.id] && canEdit(t); })[0];
        if (sel) return sel;
        var mine = list.filter(function(t) { return canEdit(t); });
        if (mine.length || list.length) return (mine[0] || list[0]);
    }
    return attackerToken();
}

// 把识别结果补成可以直接用的行动（施法属性、DC、治疗调整值）
function finishAction(a, sh) {
    var c = sheetCasting(sh);
    var fix = SPELL_FIX[String(a.name || '').trim()];
    if (fix) fix(a);
    var zt = ZONE_TIMING[String(a.name || '').trim()];
    if (zt) { a.zoneWhen = zt.w; if (zt.once) a.oncePerTurn = true; a.trigKind = zt.trigKind || ''; a.trigType = zt.trigType || ''; }
    var mk = MARK_SPELLS[String(a.name || '').trim()];
    if (mk) { // 脆弱诅咒 / 猎人印记：施放 = 给目标挂标记（不造成伤害），之后命中它时自动加伤
        a.kind = 'effect'; a.status = mk.st; a.damage = ''; a.parts = []; a.save = ''; a.spellAttack = false; a.dmgMod = false;
        a.scaleNote = a.name + '：施放时只标记目标；之后你每次攻击命中它，自动额外 ' + mk.dice + ' ' + mk.type + '（确认目标时加上）';
    }
    if (a.spellAttack && !a.attack && c) a.attack = normBonus(c.atk) || '+0';
    if (a.save && !a.dc && c) a.dc = parseInt(c.dc, 10) || 0;
    if (a.kind === 'heal' && a.healMod) {
        var mod = castingMod(sh);
        if (mod) a.heal += signed(mod);
    }
    if (a.kind === 'heal' || a.kind === 'temp') a.damage = a.heal || a.temp;
    else if (a.dmgMod && a.damage) { // 「1d8+你的施法属性调整值」
        var dm = castingMod(sh);
        if (dm) a.damage += signed(dm);
    }
    spellAreaRules(a);
    return a;
}

// ===== 升环 / 戏法强化 =====
// 升环：「使用的法术位每比二环高一环，伤害增加1d10」「使用2环或更高的法术位…每高一环…提高1d8」
//       「每比一环高一环，就会多制造出一支飞镖」（多一个目标）
// 戏法强化：「5级（2d8）、11级（3d8）、17级（4d8）」按角色等级取对应的骰子
function parseScaling(t) {
    var out = {};
    t = String(t || '');
    var i = t.search(/升环|更高环位|更高的法术位/);
    if (i >= 0) {
        var s = t.slice(i, i + 180).split('\n')[0], from = 0, fm;
        if ((fm = s.match(/比\s*([一二三四五六七八九\d])\s*环高/) || s.match(/高于\s*([一二三四五六七八九\d])\s*环/))) from = cnInt(fm[1]);
        else if ((fm = s.match(/使用\s*([一二三四五六七八九\d])\s*环或更高/))) from = cnInt(fm[1]) - 1;
        var dice = s.match(/(?:增加|提高|多)\s*(\d+d\d+)/) || s.match(/(\d+d\d+)/);
        var extra = /(?:多|额外)(?:制造出?|发射|创造|射出)?\s*(?:一|1)\s*(?:支|道|枚|发|个|条|束)/.test(s);
        if (dice || extra) out.upcast = { from: from, dice: dice ? dice[1] : '', extra: !dice && extra };
    }
    var j = t.indexOf('戏法强化');
    if (j >= 0) {
        var tiers = [], re = /(\d+)\s*级[^（(，,、。\d]{0,6}(?:\d+d\d+)?\s*[（(]\s*(\d+d\d+)/g, mm, seg = t.slice(j, j + 220);
        while ((mm = re.exec(seg))) tiers.push([+mm[1], mm[2]]);
        if (tiers.length) out.cantrip = tiers;
    }
    return out;
}

// 给表达式加上 n 份骰子：同面数的合并（2d10 + 1d10 → 3d10），否则追加
function addDice(expr, inc, n) {
    var im = String(inc || '').match(/^(\d+)d(\d+)$/);
    if (!im || !(n > 0)) return expr;
    var cnt = +im[1] * n, die = im[2];
    var re = new RegExp('(^|[+\\-])(\\d+)d' + die + '(?!\\d)');
    if (re.test(expr)) return expr.replace(re, function(all, sign, c) { return sign + (+c + cnt) + 'd' + die; });
    return (expr ? expr + '+' : '') + cnt + 'd' + die;
}

// 法术：环阶、升环、戏法强化、是否持续（在地图上保留区域）
function applySpellScaling(a, sp, text, meta, sh) {
    var sc = parseScaling(text);
    a.spellLevel = parseInt(sp.level, 10) || 0;
    a.isSpell = true; // 魔法抗性等「对抗法术的豁免优势」看这个
    a.magic = true;   // 法术总是魔法：无视「非魔法攻击」的抗性
    var sm = (String(meta || '') + ' ' + String(text || '').slice(0, 80)).match(/(防护|咒法|预言|附魔|塑能|幻术|死灵|变化)/);
    if (sm) a.school = sm[1];
    if (a.spellLevel === 0 && sc.cantrip && a.damage) {
        var lv = parseInt(sh && sh.level, 10) || 1, pick = null;
        sc.cantrip.forEach(function(t) { if (lv >= t[0]) pick = t[1]; });
        if (pick) { a.damage = a.damage.replace(/^\d+d\d+/, pick); a.scaleNote = '戏法强化：' + lv + ' 级 → ' + pick; }
    }
    if (a.spellLevel > 0 && sc.upcast && !a.noUpcast) {
        a.upcast = sc.upcast;
        if (!a.upcast.from) a.upcast.from = a.spellLevel;
    }
    a.slotLevel = a.spellLevel;
    a.baseDamage = a.damage || '';
    a.baseTargets = a.targets || 1;
    // 持续时间：不全书正文里有「持续时间：专注，至多1分钟」，角色卡导入的法术可能写在 meta 的最后一段
    var dm = String(text || '').match(/持续时间[：:]\s*([^\n]+)/);
    var dur = dm ? dm[1] : (meta ? String(meta).split(/\s*·\s*/).pop() : '');
    a.lasting = !!(a.area && a.area.shape) && !!dur && !/立即/.test(dur) && /专注|分钟|小时|轮|天/.test(dur);
    a.zone = a.lasting && !NO_ZONE[String(a.name || '').trim()];
    return a;
}

// 角色卡上某一环的法术位（没有就 null）
function slotOf(sh, lv) {
    var list = sh && sh.slots || [];
    for (var i = 0; i < list.length; i++) if (parseInt(list[i].level, 10) === lv) return { idx: i, cur: num(list[i].cur, 0), max: num(list[i].max, 0) };
    return null;
}

// 换环阶：按升环规则重算伤害 / 治疗骰和目标数
function applySlotLevel(a, lv) {
    a.slotLevel = lv;
    if (!a.upcast) { refreshSpellDetails(a); return; }
    var n = Math.max(0, Math.floor((lv - a.upcast.from) / (a.upcast.step || 1)));
    if (a.upcast.dice) a.damage = addDice(a.baseDamage, a.upcast.dice, n);
    else if (a.upcast.flat) a.damage = a.baseDamage;
    if (a.upcast.flat && n > 0) a.damage = addToDamage(a.damage, '+' + a.upcast.flat * n);
    if (a.upcast.extra) a.targets = (a.baseTargets || 1) + n;
    refreshSpellDetails(a);
}

// 施放时扣法术位（勾了「消耗法术位」时）
function consumeSlot(a, sheetId, cast) {
    gearSpend(a);    // 装备上的法术：扣充能（tabletop-gear.js）
    wsFreeSpend(a);  // 免费次数（星图·光导箭等，tabletop-wspell.js）
    var sh = sheetId && sheets[sheetId];
    if (!a.useSlot || !(a.slotLevel > 0) || !sh || !canEditSheet(sh)) return;
    var s = slotOf(sh, a.slotLevel);
    if (s && s.cur > 0) { changeSlot(sh, s.idx, -1); notice('已消耗 1 个 ' + a.slotLevel + ' 环法术位（剩 ' + (s.cur - 1) + '）'); cxAfterSlot(a, sh, cast); }
    else notice('没有剩余的 ' + a.slotLevel + ' 环法术位（仍然施放了，可在角色卡上调整）', true);
}

function actionFromAttack(sh, at) {
    var rg = String(at.range || '').trim(); // 只写了「80/320」也按射程认
    var r = parseAttackRange((at.props || '') + ' ' + (/^\d+\s*[\/／]\s*\d+/.test(rg) ? '射程 ' + rg : rg));
    var dmgStr = String(at.damage || '').replace(/\s/g, '');
    var magic = /[+＋]\s*[1-3](?!\d)|魔法/.test((at.name || '') + ' ' + (at.props || ''));
    return { name: at.name, kind: 'attack', attack: normBonus(at.atk) || '+0', damage: dmgStr, dtype: at.type || '', magic: magic, mastery: normMastery(at.mastery), mastered: weaponMastered(sh, at), props: at.props || '',
        range: r.normal || 0, rangeLong: r.long || 0, reach: r.reach || 0, area: { shape: '', size: 0, width: 5, self: false }, targets: 1,
        parts: (at.parts || []).map(function(p) { return { dice: p.dice, type: p.type || '' }; }) }; // 装备的额外伤害（tabletop-gear.js）
}

// 打开行动框：kind = atk / spell / entry / feat
// opts：{ fresh: 不套用保存的判定, recalc: 「按当前属性重算」（武器按属性重算加值；保存过的一起替换）, caster }
function castFromSheet(sh, ds, opts) {
    if (!sh) return;
    opts = opts || {};
    sh = viewSheet(sh); // 随从：【…】按主控换算
    var caster = opts.caster || casterFor(sh);
    var tag = function(a, key) { a.src = { sheet: sh.id, ds: { kind: ds.kind, idx: ds.idx, sec: ds.sec } }; a.srcKey = key; if (!opts.fresh) keepRestore(a); return a; };
    var done = function(a) { if (opts.recalc) keepAfterRecalc(a, sh); };
    if (ds.kind === 'atk') {
        var at = sh.attacks[+ds.idx], aa = actionFromAttack(sh, at); aa.atkIdx = +ds.idx;
        if (opts.recalc) weaponRecalc(aa, sh, at);
        wsAdjustWeapon(aa, sh, caster, at); // 橡棍术（tabletop-wspell.js）
        tag(aa, 'atk|' + at.name); openActionDialog(aa, caster, sh); fillMasteryFromRules(aa, sh); done(aa); return;
    }
    if (ds.kind === 'spell') {
        var sp = sh.spells[+ds.idx];
        if (/人工生命仆从|homunculus\s*servant/i.test(sp.name || '') && typeof askSummonLevel === 'function' && !isSummonSheet(sh)) { // 召唤法术：直接建随从卡
            var msh = sheets[sh.id] || sh;
            askSummonLevel(msh).then(function(r) {
                if (!r) return;
                if (r.slot) { var sl = slotOf(msh, r.slot); if (sl && canEditSheet(msh)) changeSlot(msh, sl.idx, -1); }
                createSummonFor(msh, 'homunculus', r.L);
            });
            return;
        }
        // 本地规则库（data/5e）里有这道法术：直接用结构化数据，不用联网，也不靠文字猜
        (typeof ruleSpell === 'function' ? ruleSpell(sp.name) : ruleLookup('法术', sp.name)).then(function(rule) { // 名字差一个字（弹射 / 弹射术）也认
            if (wsCast(sp, sh, caster, rule, function(wa, key) { // 附在武器攻击上的法术（轰雷剑、斩击法术、神恩…，tabletop-wspell.js）
                tag(wa, key || 'spell|' + sp.name);
                pickSpellSlot(wa, sh);
                spellPost(wa, sh, sp, caster); // 装备法术扣充能 / 免费次数（tabletop-wspell.js）
                openActionDialog(wa, caster, sh);
                if (wa.selfOnly && act && act.a === wa && act.caster) act.presetTargets = [act.caster.id];
                done(wa);
            })) return;
            if (!rule && isViperSpell(sp.name)) rule = { name: sp.name };
            if (!rule) { castSpellFromText(sh, sp, caster, function(a) { tag(a, 'spell|' + sp.name); }, done); return; }
            var a = spellActionFromRule(rule, sh, sp);
            if (a.status === 'viper' && (!caster || caster.sheet !== sh.id || !canEdit(caster))) {
                notice('请先把施法者放到地图上并选择自己的棋子', true); return;
            }
            tag(a, 'spell|' + sp.name);
            pickSpellSlot(a, sh);
            spellPost(a, sh, sp, caster); // 装备法术扣充能 / 免费次数（tabletop-wspell.js）
            openActionDialog(a, caster, sh);
            done(a);
            if (a.ruleName === '希伦的剧毒灵蛇') return; // 后半段描述的是撕咬，不能再套到召唤上
            // 结构化数据里没有的细节（每回合限一次、回合结束重复豁免、回合开始伤害）从说明文字补上
            var extra = function(text) {
                if (!text || !act || act.a !== a || a.lateDice || a.rays || a.ruleName==="哈达之欲") return;
                var t = parseActionText(sp.name, text, '');
                if (t.repeatSave && !$('acRepeat').checked) { a.repeatSave = true; $('acRepeat').checked = true; }
                if (t.dot && !$('acDot').value) { a.dot = t.dot; $('acDot').value = t.dot; }
                if (t.oncePerTurn && !$('acOnce').checked) { a.oncePerTurn = true; $('acOnce').checked = true; }
            };
            if (sp.text) extra(sp.text);
            else findSpell(sp.name, sp.level).then(function(found) { if (found) extra(found.text); }).catch(function() { /* 离线也能用 */ });
        });
        return;
    }
    var en = ds.kind === 'entry' ? sh.sections[+ds.sec].entries[+ds.idx] : sh.features[+ds.idx];
    var name = (en.name || '').replace(/。$/, '');
    if (featRoute(sh, name, caster)) return; // 已经有职业按钮的特性（咒剑诅咒、圣疗……）：走按钮的流程（tabletop-class2.js）
    var ea = finishAction(parseActionText(name, en.text, ''), sh);
    if (ea.kind === 'attack' && sheetHasEntry(sh, /魔法武器|magicweapons/i)) ea.magic = true;
    tag(ea, 'feat|' + name);
    openActionDialog(ea, caster, sh);
    done(ea);
}

// 有法术位时默认选能用的最低一环
function pickSpellSlot(a, sh) {
    if (a.spellLevel > 0 && sh.slots && sh.slots.length) {
        for (var lv = a.spellLevel; lv <= 9; lv++) { var s = slotOf(sh, lv); if (s && s.cur > 0) { applySlotLevel(a, lv); break; } }
        a.useSlot = canEditSheet(sh);
    }
}

// 规则库里没有：按原来的方式从说明文字识别（角色卡带的文字，或在线查不全书）
function castSpellFromText(sh, sp, caster, pre, post) {
    {
        var go = function(text, meta) {
            var a = parseActionText(sp.name, text, meta);
            if (!a.kind && /法术攻击/.test(text)) a.kind = 'attack';
            a = applySpellScaling(finishAction(a, sh), sp, text, meta, sh);
            if (pre) pre(a); // 套用保存的判定（castFromSheet）
            // 有法术位时默认选能用的最低一环
            if (a.spellLevel > 0 && sh.slots && sh.slots.length) {
                for (var lv = a.spellLevel; lv <= 9; lv++) { var s = slotOf(sh, lv); if (s && s.cur > 0) { applySlotLevel(a, lv); break; } }
                a.useSlot = canEditSheet(sh);
            }
            spellPost(a, sh, sp, caster); // 装备法术扣充能 / 免费次数（tabletop-wspell.js）
            openActionDialog(a, caster, sh);
            if (post) post(a);
        };
        if (sp.text) { go(sp.text, sp.meta); return; }
        notice('正在查找「' + sp.name + '」的法术说明…');
        findSpell(sp.name, sp.level).then(function(found) {
            if (found) go(found.text, found.meta);
            else {
                notice('没找到法术说明，请手动填写（填好后可以「保存当前判定」，下次直接用）', true);
                var a0 = finishAction({ name: sp.name, area: { shape: '', size: 0, width: 5 }, targets: 1 }, sh);
                if (pre) pre(a0);
                openActionDialog(a0, caster, sh);
                if (post) post(a0);
            }
        });
    }
}

// ===== 本地规则库（data/5e，服务器 /api/tabletop/5e/rules） =====
var ruleCache = {};
function ruleLookup(type, name) {
    var key = type + '|' + String(name || '').trim();
    if (!String(name || '').trim()) return Promise.resolve(null);
    if (!ruleCache[key]) {
        ruleCache[key] = api('/api/tabletop/5e/rules?type=' + enc(type) + '&name=' + enc(String(name).trim()), 'GET')
            .then(function(d) { return d && d.entries && d.entries[0] || null; })
            .catch(function() { delete ruleCache[key]; return null; });
    }
    return ruleCache[key];
}

// 规则库的范围形状 → 行动框的形状
var RULE_AREA = { sphere: 'circle', cylinder: 'circle', emanation: 'circle', cube: 'cube', cone: 'cone', line: 'line', wall: 'wall', path: 'path' };

// 结构化的法术数据 → 行动框（伤害 / 治疗 / 豁免 / 范围 / 射程 / 专注 / 升环 / 戏法强化 / 消耗都按数据填）
function spellActionFromRule(r, sh, sp) {
    if (isViperSpell(r.name)) r = viperCastRule(r);
    var a = { name: r.name, range: 0, area: { shape: '', size: 0, width: 5, self: false }, targets: r.targets || 1, fromRules: r.source || true };
    var dmg = (r.damage || []).filter(function(d) { return d && /^\d*d\d+([+\-]\d+)?$|^\d+$/.test(String(d.dice || '').replace(/\s/g, '')); });
    if (r.attack) { a.kind = 'attack'; a.spellAttack = true; }
    else if (r.save) { a.kind = 'save'; a.save = r.save; a.half = r.onSave === 'half'; }
    else if (r.heal) { a.kind = 'heal'; a.heal = String(r.heal); a.healMod = !!r.healAddsMod; }
    else if (r.tempHp) { a.kind = 'temp'; a.temp = String(r.tempHp); }
    else if (dmg.length) a.kind = 'auto';
    else a.kind = 'effect';
    if (dmg.length && a.kind !== 'heal' && a.kind !== 'temp') {
        // 数据里的多条伤害不一定同时生效（「光耀或黯蚀」二选一、焚烧术之后每回合的 4d6……）；
        // 只有摘要里用「+」连在一起的（冰风暴「2d10钝击+4d6寒冷」）才算附加伤害
        var oneType = function(t) { t = String(t || '').split(/[\/或]/)[0]; return t === '暗蚀' ? '黯蚀' : t; };
        var sum = String(r.summary || '').replace(/\s|点/g, '');
        a.damage = String(dmg[0].dice).replace(/\s/g, '');
        a.dtype = oneType(dmg[0].type);
        a.parts = dmg.slice(1).filter(function(d) {
            return sum.indexOf('+' + String(d.dice).replace(/\s/g, '') + oneType(d.type)) >= 0;
        }).slice(0, 4).map(function(d) { return { dice: String(d.dice).replace(/\s/g, ''), type: oneType(d.type) }; });
    }
    var cond = (r.conditions || []).filter(function(c) { return STATUS_BY_ID[c]; })[0];
    if (SPELL_BUFFS[r.name]) a.status = SPELL_BUFFS[r.name];
    else if (cond) a.status = cond;
    if (a.kind === 'effect' && !a.status && !a.damage) a.kind = 'effect';
    var rg = r.range || {};
    if (rg.type === 'ft' && rg.ft > 0) a.range = rg.ft;
    else if (rg.type === 'touch') a.reach = 5;
    var ar = r.area;
    if (ar && RULE_AREA[ar.shape]) {
        a.area = { shape: RULE_AREA[ar.shape], size: num(ar.size, 0), width: num(ar.width, 0) || 5, self: ar.origin === 'self' || ar.shape === 'emanation' || (rg.type === 'self' && ar.shape !== 'wall') };
        if (ar.shape === 'line' && !ar.width) a.area.width = 5;
        if (ar.shape === 'wall' && ar.width) a.area.width = ar.width;
    }
    var du = r.duration || {};
    a.conc = !!du.concentration;
    a.enemiesOnly = ENEMIES_ONLY.test(String(r.summary || '') + ' ' + String(sp && sp.text || ''));
    a.zoneWhen = zoneWhenOf(String(r.summary || '') + ' ' + String(sp && sp.text || ''));
    var ct = r.castingTime || {};
    a.cost = ct.unit === 'bonus' ? 'b' : ct.unit === 'reaction' ? 'r' : 'a';
    a.school = r.school || '';
    a = finishAction(a, sh);
    // 环阶、升环、戏法强化
    a.spellLevel = parseInt(r.level, 10) || 0;
    a.isSpell = true;
    a.magic = true;
    if (a.spellLevel === 0 && r.cantripScaling && a.damage) {
        var lv = parseInt(sh && sh.level, 10) || 1, pick = null;
        r.cantripScaling.forEach(function(t) { if (lv >= t[0]) pick = t[1]; });
        if (pick) { a.damage = a.damage.replace(/^\d*d\d+/, pick); a.scaleNote = '戏法强化：' + lv + ' 级 → ' + pick; }
    }
    var up = r.upcast;
    if (a.spellLevel > 0 && up && !a.noUpcast && (up.perLevelDice || up.perLevelTargets > 0 || up.perLevelFlat > 0)) {
        a.upcast = { from: parseInt(up.from, 10) || a.spellLevel, dice: up.perLevelDice || '', extra: up.perLevelTargets > 0, flat: up.perLevelFlat || 0, step: parseInt(up.step, 10) || 1 };
    }
    a.slotLevel = a.spellLevel;
    a.baseDamage = a.damage || '';
    a.baseTargets = a.targets || 1;
    a.lasting = !!(a.area && a.area.shape) && !du.instant && (!!du.concentration || /分钟|小时|轮|天/.test(du.text || ''));
    a.zone = a.lasting && !NO_ZONE[String(a.name || '').trim()];
    a.ruleName=r.name;
    refreshSpellDetails(a);
    if (['冰刃','哈达之欲','灵体卫士'].includes(r.name)) a.scaleNote='';
    if (['哈达之欲','虹光法墙','复仇风暴','冰刃'].includes(r.name) && !a.dc) a.dc=parseInt((sheetCasting(sh)||{}).dc,10)||0;
    var src = r.source ? '数据：' + r.source : '';
    a.scaleNote = [a.scaleNote, src].filter(Boolean).join(' · ');
    return a;
}

function sheetHasEntry(sh, re) {
    var names = [];
    (sh && sh.features || []).forEach(function(f) { names.push(f.name || ''); });
    (sh && sh.sections || []).forEach(function(sec) { (sec.entries || []).forEach(function(e) { names.push(e.name || ''); }); });
    (sh && sh.featsAdd || []).forEach(function(n) { names.push(n); }); // 角色卡「专长」里手动添加的（tabletop-feats.js）
    var off = (sh && sh.featsOff || []).map(function(n) { return String(n).replace(/[\s·・。]/g, '').toLowerCase(); }); // 手动停用的
    return names.some(function(n) {
        var s = String(n).replace(/\s/g, ''), k = s.replace(/[·・。]/g, '').toLowerCase();
        if (off.length && typeof featByName==="function") { var feat=featByName(n); if(feat && off.some(function(x){return featByName(x)===feat;})) return false; }
        if (off.length && (off.indexOf(k) >= 0 || off.indexOf(k.replace(/[（(].*$/, '')) >= 0)) return false; // 「巨武器大师（Great Weapon Master）」停用「巨武器大师」也算
        return re.test(s);
    });
}

// 动作条目是否值得显示 ⚡ 按钮
function entryActionable(text) {
    var a = parseActionText('', text, '');
    return !!a.kind;
}

// ===== 行动框 =====
function openActionDialog(a, caster, sh) {
    a = a || { name: '自定义行动', kind: 'auto', area: { shape: '', size: 0, width: 5 }, targets: 1 };
    a.area = a.area || { shape: '', size: 0, width: 5 };
    if (a.kind === 'attack' && !a.status && /光导箭|guiding\s*bolt/i.test(a.name || '')) { // 光导箭：命中后目标挂「光导」——下一次对它的攻击优势，到施放者下回合结束
        a.status = 'gbolt'; a.until = 'srcEnd';
        if (!/下一次对它的攻击/.test(a.scaleNote || '')) a.scaleNote = [a.scaleNote || '', '光导箭：命中后目标挂「光导」，下一次对它的攻击检定自动优势（到你下回合结束）'].filter(Boolean).join('；');
    }
    act = { a: a, caster: caster || null, sheet: sh || null };
    a._refunds = (a._refunds || []).concat(spendTake()); // 打开前刚扣的次数（取消时退回）
    var f = function(id) { return $(id); };
    f('acName').value = a.name || '';
    f('acKind').innerHTML = ACT_KINDS.map(function(k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('');
    f('acKind').value = a.kind || 'auto';
    f('acAttack').value = a.attack || '';
    f('acDamage').value = a.damage || '';
    var types = DMG_TYPES.split('|');
    f('acDtype').innerHTML = '<option value="">（无类型）</option>' + types.map(function(t) { return '<option value="' + t + '">' + t + '</option>'; }).join('') +
        (a.dtype && types.indexOf(a.dtype) < 0 ? '<option value="' + escapeHtml(a.dtype) + '">' + escapeHtml(a.dtype) + '</option>' : '');
    f('acDtype').value = a.dtype || '';
    renderParts(a.parts);
    dmgFocus = null;
    f('acMagic').checked = !!(a.magic || a.isSpell);
    // 环阶（升环）
    if (a.spellLevel > 0) {
        var top = 9;
        if (sh && sh.slots && sh.slots.length) top = Math.max(a.spellLevel, Math.max.apply(null, sh.slots.map(function(s) { return parseInt(s.level, 10) || 0; })));
        var opts = '';
        for (var lv = a.spellLevel; lv <= top; lv++) {
            var s = slotOf(sh, lv);
            opts += '<option value="' + lv + '">' + lv + ' 环' + (s ? '（剩 ' + s.cur + '/' + s.max + '）' : sh && sh.slots && sh.slots.length ? '（没有法术位）' : '') + '</option>';
        }
        f('acSlot').innerHTML = opts;
        f('acSlot').value = a.slotLevel || a.spellLevel;
        f('acUseSlot').checked = !!a.useSlot;
        f('acUseSlot').parentNode.style.display = sh && sh.slots && sh.slots.length && canEditSheet(sh) ? '' : 'none';
        f('acUpHint').textContent = a.ruleName === '希伦的剧毒灵蛇' ? '每高一环，临时生命 +5，撕咬 +1d6' :
            a.upcast ? (a.upcast.dice ? '每高一环 +' + a.upcast.dice : '每高一环多 1 个目标') : '';
        f('acSlotRow').style.display = '';
    } else f('acSlotRow').style.display = 'none';
    showSpellDetails(a);
    f('acZone').checked = !!a.zone;
    f('acOnce').checked = !!a.oncePerTurn;
    f('acSave').value = a.save || 'dex';
    f('acDC').value = a.dc || '';
    f('acHalf').checked = !!a.half;
    f('acRange').value = a.range || (a.reach && !a.rangeLong ? a.reach : '') || '';
    f('acLong').value = a.rangeLong || '';
    f('acShape').innerHTML = AREA_SHAPES.map(function(s) { return '<option value="' + s[0] + '">' + s[1] + '</option>'; }).join('');
    f('acShape').value = a.area.shape || '';
    f('acSize').value = a.area.size || '';
    f('acWidth').value = a.area.width || '';
    f('acSelf').checked = !!a.area.self;
    f('acTargets').value = a.targets || 1;
    f('acStatus').innerHTML = '<option value="">（无）</option>' + STATUS_DEFS.map(function(d) { return '<option value="' + d.id + '">' + d.icon + ' ' + d.name + '</option>'; }).join('');
    f('acStatus').value = a.status || '';
    f('acStatus2').innerHTML = '<option value="">（无）</option>' + STATUS_DEFS.map(function(d) { return '<option value="' + d.id + '">' + d.icon + ' ' + d.name + '</option>'; }).join('');
    f('acStatus2').value = (a.also || [])[0] || '';
    f('acDmgEnd').checked = !!a.dmgEnd;
    f('acDmgSave').checked = !!a.dmgSave;
    f('acRounds').value = a.rounds || '';
    f('acUntil').value = a.until || '';
    f('acConc').checked = !!a.conc;
    f('acMastery').value = normMastery(a.mastery);
    f('acMastered').checked = a.mastered == null ? !!a.mastery : !!a.mastered; // 没精通这把武器：不出精通按钮
    f('acCost').value = a.cost || 'a';
    setTimeout(econWarnSync, 0); // 本回合动作 / 附赠 / 反应 / 法术位已用：提醒
    f('acRepeat').checked = !!a.repeatSave;
    f('acDot').value = a.dot || '';
    f('acHidden').checked = $('diceHidden').checked;
    f('acCaster').textContent = caster ? (caster.label || '未命名棋子') : '（未指定：先在地图上选中你的棋子再打开，或不限距离）';
    syncActionDialog();
    classDialogSync(a, caster, sh); // 狂暴伤害（tabletop-fight.js）
    applyActPreset(); // 反应法术 / 附赠攻击：施放者 / 预选目标 / 消耗
    featDialogSync(act.a, act.caster, sh); // 巨武器大师（附赠攻击不算攻击动作，默认不勾）
    cxDialogSync(act.a, act.caster, sh); // 元素同调触及 / 真力注拳（tabletop-class.js）
    if (casterDialogSync(act.a, act.caster, sh)) $('acFeatRow').style.display = ''; // 强力施法 / 奥法火器
    x2DialogSync(act.a, act.caster, sh); // 超魔 / 凶蛮打手 / 元素掌控 / 苦痛魔爆 / 先天术法（tabletop-class2.js）
    keepRowSync();
    if (a.selfOnly && caster && !act.presetTargets) act.presetTargets = [caster.id]; // 只能对自己施放（护盾术）：预先选好自己
    $('actDialog').style.display = 'flex';
}

// ===== 保存当前判定 / 按当前属性重算 =====
// 存在角色卡 actSaves 里，按「来源 + 名字」记（atk|匕首、spell|弹射、feat|吐息武器），重新导入人物卡也不丢。
// 只存框里填的数值，不存环阶、法术位、超魔这类每次施放才定的选项；法术存的是基础环阶的数值，升环照常自动加。
var KEEP_FIELDS = ['kind', 'attack', 'damage', 'dtype', 'parts', 'magic', 'save', 'dc', 'half', 'rangeField', 'rangeLong', 'area', 'targets',
    'status', 'also', 'dmgEnd', 'dmgSave', 'rounds', 'until', 'conc', 'mastery', 'mastered', 'cost', 'repeatSave', 'dot', 'zone', 'oncePerTurn'];
var KEEP_OPEN_FLAGS = ['potentAdded', 'agonAdded']; // 打开行动框时就加进伤害的（强力施法、苦痛魔爆）：存下来，套用时不再重复加
var KEEP_APPLY_FLAGS = ['rageAdded', 'gwmAdded', 'gwfAdded', 'firearmAdded', 'twinAdded', 'distAdded', 'adeptAdded', 'innateDC']; // 先天术法的 DC +1 也不能存进卡 // 选目标时才加进去的临时加值

function keepSheet(a) { var sh = a && a.src && sheets[a.src.sheet]; return sh && a.srcKey ? sh : null; }
function keepGet(a) {
    var sh = keepSheet(a), k = sh && sh.actSaves && sh.actSaves[a.srcKey];
    // 保留原存档，但不要再把旧版保存的撕咬挂到召唤上。
    if (k && a.ruleName === '希伦的剧毒灵蛇' && (k.kind !== 'temp' || k.status !== 'viper')) return null;
    return k || null;
}

function keepRestore(a) {
    var k = keepGet(a);
    if (!k) return;
    var melee = a.reach > 0 && !(a.range > 0) && !(a.rangeLong > 0) && !k.rangeLong;
    var freshDmg = a.damage || '';
    KEEP_FIELDS.forEach(function(f) { if (k[f] !== undefined && f !== 'rangeField' && f !== 'rangeLong') a[f] = JSON.parse(JSON.stringify(k[f])); });
    // 戏法强化 / 斩击法术的重击翻倍是按当下算的：保存的骰数不能把它们冻住——同面数的第一组骰子换回当下的骰数
    var fm = freshDmg.match(/^(\d+)d(\d+)/), km = String(a.damage || '').match(/^(\d+)d(\d+)/);
    if (fm && km && fm[2] === km[2] && fm[1] !== km[1] && ((a.isSpell && a.spellLevel === 0) || a.critDoubled)) a.damage = a.damage.replace(/^\d+d/, fm[1] + 'd');
    if (melee) a.reach = k.rangeField || a.reach;
    else { a.range = k.rangeField || 0; a.rangeLong = k.rangeLong || 0; }
    a.baseDamage = a.damage; a.baseTargets = a.targets; // 法术：升环在保存的数值上加
    KEEP_OPEN_FLAGS.forEach(function(f) { if (k[f]) a[f] = true; });
    a.keptAt = k.t || 1;
}

function readKeepFields() {
    var v = function(id) { return $(id).value.trim(); };
    var k = { kind: v('acKind'), attack: normBonus(v('acAttack')) || '', damage: v('acDamage').replace(/\s/g, ''), dtype: v('acDtype'), parts: readPartsUI(), magic: $('acMagic').checked,
        save: v('acSave'), dc: parseInt(v('acDC'), 10) || 0, half: $('acHalf').checked, rangeField: parseFloat(v('acRange')) || 0, rangeLong: parseFloat(v('acLong')) || 0,
        area: { shape: v('acShape'), size: parseFloat(v('acSize')) || 0, width: parseFloat(v('acWidth')) || 5, self: $('acSelf').checked },
        targets: Math.max(1, parseInt(v('acTargets'), 10) || 1), status: v('acStatus'), also: v('acStatus2') ? [v('acStatus2')] : [], dmgEnd: $('acDmgEnd').checked, dmgSave: $('acDmgSave').checked,
        rounds: parseInt(v('acRounds'), 10) || 0, until: v('acUntil'),
        conc: $('acConc').checked, mastered: $('acMastered').checked, mastery: v('acMastery'), cost: v('acCost') || 'a', repeatSave: $('acRepeat').checked,
        dot: v('acDot'), zone: $('acZone').checked, oncePerTurn: $('acOnce').checked, t: Date.now() };
    KEEP_OPEN_FLAGS.forEach(function(f) { if (act.a[f]) k[f] = true; });
    return k;
}

function keepWrite(sh, key, k) {
    var all = JSON.parse(JSON.stringify(sh.actSaves || {}));
    if (k) all[key] = k; else delete all[key];
    var keys = Object.keys(all);
    if (keys.length > 80) keys.sort(function(x, y) { return (all[x].t || 0) - (all[y].t || 0); }).slice(0, keys.length - 80).forEach(function(x) { delete all[x]; });
    sh.actSaves = all;
    op({ op: 'sheet', sheet: { id: sh.id, actSaves: Object.keys(all).length ? all : null } });
}

function keepRowSync() {
    var a = act && act.a, sh = keepSheet(a), row = $('acKeepRow');
    if (!row) return;
    var ok = !!sh && canEditSheet(sh);
    row.style.display = ok ? '' : 'none';
    if (!ok) return;
    var k = keepGet(a), d = k && k.t > 1 ? new Date(k.t) : null;
    $('acKeepHint').textContent = k ? '已套用保存的判定' + (d ? '（' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') + ' 保存）' : '') : '';
}

function actKeepSave() {
    var a = act && act.a, sh = keepSheet(a);
    if (!sh || !canEditSheet(sh)) return;
    if (KEEP_APPLY_FLAGS.some(function(f) { return a[f]; })) { notice('现在的伤害里已经加了狂暴 / 巨武器大师之类的临时加值：请关掉行动框重新打开，在选目标之前保存', true, 6000); return; }
    if (a.spellLevel > 0 && a.upcast) {
        var lv = parseInt($('acSlot').value, 10) || a.spellLevel;
        if (lv > a.spellLevel) { notice('请把环阶调回 ' + a.spellLevel + ' 环再保存：保存的是基础环阶的数值，升环时照常自动加', true, 6000); return; }
    }
    keepWrite(sh, a.srcKey, readKeepFields());
    keepRowSync();
    notice('已保存「' + a.srcKey.split('|').slice(1).join('|') + '」的判定：以后打开都直接用这些数值（要按属性重新算就点「按当前属性重算」）', false, 5000);
}

// 重新打开这一项：不套用保存的，按角色卡现在的数值算（武器按属性 + 熟练重算加值）
function actRecalc() {
    var a = act && act.a, sh = keepSheet(a);
    if (!sh || !a.src) return;
    var caster = act.caster;
    closeActionDialog(true);
    castFromSheet(sh, a.src.ds, { fresh: true, recalc: true, caster: caster });
}
function keepAfterRecalc(a, sh) {
    var real = sheets[sh.id];
    if (!real || !canEditSheet(real)) return;
    var had = real.actSaves && real.actSaves[a.srcKey];
    if (had) keepWrite(real, a.srcKey, readKeepFields()); // 保存过的：换成重算后的
    keepRowSync();
    notice('已按当前属性重算' + (had ? '，保存的判定也换成了新的数值' : '') + (a.recalcNote ? '：' + a.recalcNote : ''), false, 8000);
}

// 武器：命中 = 属性调整值 + 熟练加值 + 魔法加值（+ 箭术 +2），伤害 = 武器骰 + 属性调整值 + 魔法加值
// 属性：灵巧取力量 / 敏捷较高的，远程武器（弓、弩、吹箭、投石索、带「弹药」）用敏捷，其余用力量
function weaponRecalc(a, sh, at) {
    var txt = (at.name || '') + ' ' + (at.props || '');
    var str = sheetAbilityMod(sh, 'str'), dex = sheetAbilityMod(sh, 'dex');
    var finesse = /灵巧|finesse/i.test(txt), ranged = /弹药|ammunition|弓|弩|吹箭|投石/i.test(txt);
    var cand = finesse ? ['str', 'dex'] : ranged ? ['dex'] : ['str'], why = {};
    if (sheetHasEntry(sh, /巫咒战士|刃之魔契|hex\s*warrior|pact\s*of\s*the\s*blade/i)) { cand.push('cha'); why.cha = '刃之魔契 / 巫咒战士'; } // 契约武器用魅力
    if (!ranged && sheetHasEntry(sh, /^武艺$|martial\s*arts/i) && /匕首|短剑|棍|矛|手斧|轻锤|镰|短棒|徒手|simple|shortsword/i.test(txt)) { cand.push('dex'); why.dex = '武艺'; } // 武僧武器
    var ab = cand.reduce(function(b, k) { return sheetAbilityMod(sh, k) > sheetAbilityMod(sh, b) ? k : b; }, cand[0]), mod = sheetAbilityMod(sh, ab);
    var mg = txt.match(/[+＋]\s*([1-3])(?!\d)/), magic = mg ? +mg[1] : 0, prof = sheetProf(sh);
    var archery = ranged && sheetHasEntry(sh, /箭术|archery/i) ? 2 : 0;
    var dice = (String(at.damage || '').replace(/\s/g, '').match(/^\d*d\d+/) || [''])[0];
    a.attack = signed(mod + prof + magic + archery) || '+0';
    if (dice) a.damage = dice + (mod + magic ? signed(mod + magic) : '');
    a.recalcNote = '命中 ' + a.attack + '（' + ABILITY_NAMES[ab] + (why[ab] ? '·' + why[ab] : '') + ' ' + (signed(mod) || '+0') + ' + 熟练 +' + prof + (magic ? ' + 魔法 +' + magic : '') + (archery ? ' + 箭术 +2' : '') + '）' +
        (dice ? '，伤害 ' + a.damage : '') + '；人物卡上另外算进去的加值（如对决 +2）请自己补';
}

function readActionDialog() {
    var a = act.a, v = function(id) { return $(id).value.trim(); };
    a.name = v('acName') || '行动';
    a.kind = v('acKind');
    a.attack = normBonus(v('acAttack')) || (a.kind === 'attack' ? '+0' : '');
    a.damage = v('acDamage').replace(/\s/g, '');
    a.dtype = v('acDtype');
    a.parts = readPartsUI();
    a.magic = $('acMagic').checked;
    if (a.spellLevel > 0) { a.slotLevel = parseInt(v('acSlot'), 10) || a.spellLevel; a.useSlot = $('acUseSlot').checked; }
    a.zone = $('acZone').checked;
    a.oncePerTurn = $('acOnce').checked;
    a.save = v('acSave');
    a.dc = parseInt(v('acDC'), 10) || 0;
    a.half = $('acHalf').checked;
    if (a.meleeOnly == null) a.meleeOnly = a.reach > 0 && !(a.range > 0) && !(a.rangeLong > 0); // 第一次读：原本是近战
    a.range = parseFloat(v('acRange')) || 0;
    a.rangeLong = parseFloat(v('acLong')) || 0;
    if (a.meleeOnly && !a.rangeLong) { if (a.range) a.reach = a.range; a.range = 0; }
    var oldArea = a.area || {};
    a.area = { shape: v('acShape'), size: parseFloat(v('acSize')) || 0, width: parseFloat(v('acWidth')) || oldArea.width || 5, self: $('acSelf').checked, ringSize: oldArea.ringSize };
    a.targets = Math.max(1, parseInt(v('acTargets'), 10) || 1);
    a.status = v('acStatus');
    a.also = v('acStatus2') && v('acStatus2') !== a.status ? [v('acStatus2')] : [];
    a.dmgEnd = $('acDmgEnd').checked;
    a.dmgSave = $('acDmgSave').checked;
    a.rounds = parseInt(v('acRounds'), 10) || 0;
    a.until = v('acUntil');
    a.conc = $('acConc').checked;
    a.hidden = $('acHidden').checked;
    a.mastered = $('acMastered').checked;
    a.mastery = a.kind === 'attack' && a.mastered ? v('acMastery') : '';
    classDialogApply(a); // 勾了狂暴伤害：伤害加上
    featDialogApply(a);  // 勾了巨武器大师：伤害加熟练加值
    casterDialogApply(a); // 勾了奥法火器：伤害 +1d8
    a.cost = v('acCost') || 'a';
    x2DialogApply(a); // 勾了超魔 / 凶蛮打手 / 元素掌控（瞬发会把消耗改成附赠）
    fmDialogApply(a, $('acMetaRow'), act.caster, act.sheet || (act.caster && act.caster.sheet && sheets[act.caster.sheet]) || null); // 专长模块（不管「选项」行显没显示都要跑）
    a.repeatSave = $('acRepeat').checked;
    a.dot = v('acDot');
    return a;
}

function syncActionDialog() {
    var k = $('acKind').value, shape = $('acShape').value;
    $('acAttackRow').style.display = k === 'attack' ? '' : 'none';
    $('acMasteryRow').style.display = k === 'attack' ? '' : 'none';
    var mOn = $('acMastered').checked, mv = $('acMastery').value;
    $('acMasteryHint').textContent = !mv ? '' : mOn ? MASTERY[mv] || '' : '没有精通这把武器：不做精通判定（勾上「已精通」才会出「' + mv + '」按钮）';
    $('acMastery').style.opacity = mv && !mOn ? '0.55' : '';
    $('acSaveRow').style.display = k === 'save' || (act && (act.a.blast || act.a.ruleName==='哈达之欲')) ? '' : 'none';
    $('acDamageRow').style.display = k === 'effect' ? 'none' : '';
    $('acDamageLabel').textContent = k === 'heal' ? '治疗' : k === 'temp' ? '临时生命' : '伤害';
    $('acDtype').style.display = k === 'heal' || k === 'temp' ? 'none' : '';
    $('acPartsRow').style.display = k === 'attack' || k === 'save' || k === 'auto' ? '' : 'none';
    $('acDiceRow').style.display = k === 'effect' ? 'none' : '';
    $('acSizeWrap').style.display = shape ? '' : 'none';
    $('acSizeLabel').textContent = AREA_SIZE_LABEL[shape] || '大小';
    $('acWidthWrap').style.display = hasWidth({ shape: shape }) ? '' : 'none';
    $('acSelfLabel').style.display = shape === 'wall' || shape === 'path' ? 'none' : '';
    $('acZoneRow').style.display = shape ? '' : 'none';
    $('acTargetsWrap').style.display = shape ? 'none' : '';
}

// go = 继续（选目标 / 只掷骰 / 重算）；否则是取消：退回打开前扣的次数
function closeActionDialog(go) {
    $('actDialog').style.display = 'none';
    if (!go && act && act.a && act.a._refunds) { spendRefund(act.a._refunds); act.a._refunds = null; }
}

// 不选目标：只掷骰（原来的掷骰确认框）
function actionRollOnly() {
    var a = readActionDialog(), who = act.sheet ? act.sheet.name : (act.caster && act.caster.label) || '';
    if(a.kind!=='attack' && !a.damage) return notice('这个行动没有可以掷的骰子',true);
    a._refunds = null; // 只掷骰也算用掉了
    closeActionDialog(true);
    consumeSlot(a, act.sheet && act.sheet.id, sorCastContext(a, act.sheet, act.caster));
    econAfterAction(a, act.caster);
    if (a.kind === 'attack') openRollDialog({ hidden: a.hidden, who: who, label: a.name + ' 命中', bonus: a.attack, attack: true, caster: act.caster, range: { normal: a.range, long: a.rangeLong, reach: a.reach } });
    else if (a.damage) openRollDialog({ hidden: a.hidden, who: who, label: a.name + (a.kind === 'heal' ? ' 治疗' : a.kind === 'temp' ? ' 临时生命' : ' 伤害'), expr: a.each && a.targets>1 ? 'repeat('+a.targets+','+a.damage+')' : a.damage });
    else notice('这个行动没有可以掷的骰子', true);
}

// ===== 地图选目标 =====
function startActionTargeting() {
    var a = readActionDialog();
    if (a.kind === 'auto' && !a.damage && !a.status) { notice('填写伤害骰或要附加的状态', true); return; } // 豁免可以只掷（推撞推开、单纯检定）
    if ((a.kind === 'save'||a.blast||a.ruleName==='哈达之欲') && !a.dc) { notice('填写豁免 DC', true); return; }
    if ((a.kind === 'heal' || a.kind === 'temp') && !a.damage) { notice('填写治疗 / 临时生命的骰子', true); return; }
    closeActionDialog(true);
    if (compactScreen.matches) showDrawer('');
    actionMode = { act: a, caster: act.caster, targets: {}, aim: null, locked: false, sheetId: act.sheet ? act.sheet.id : '' };
    if (a.area.shape && a.area.self && act.caster) actionMode.aim = tokenCenter(act.caster);
    (act.presetTargets || []).forEach(function(id) { if (scene.items[id]) actionMode.targets[id] = true; }); // 触发区域：预先选好走进去的棋子
    act.presetTargets = null;
    if(a.centerId && scene.items[a.centerId]) {actionMode.aim=tokenCenter(scene.items[a.centerId]); actionMode.locked=true; recomputeAreaTargets();}
    setTool('select');
    selectOnly([]);
    renderActionBar();
    requestRender();
}

function cancelActionTargeting() {
    if (actionMode && actionMode.act && actionMode.act._refunds) { spendRefund(actionMode.act._refunds); actionMode.act._refunds = null; } // 取消选目标：退回次数
    actionMode = null;
    renderActionBar();
    requestRender();
}

function actionRangePx() {
    var a = actionMode.act, r = Math.max(a.range || 0, a.rangeLong || 0, a.reach || 0);
    return r > 0 ? ftToPx(r) : 0;
}

// 区域多边形 / 圆（世界坐标）；self 区域从施放者占格边缘朝鼠标方向展开
// ===== 逐点放置的墙 / 直线 =====
function pathLen(pts) {
    var l = 0;
    for (var i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return l;
}
// 下一个点：直线固定长度；直墙 / 自由路径不超过剩余长度
function clampNext(pts, w, ar) {
    var last = pts[pts.length - 1], dx = w.x - last[0], dy = w.y - last[1], d = Math.hypot(dx, dy);
    var maxPx = ftToPx(ar.size || 0);
    if (!d) return [last[0], last[1]];
    var len = ar.shape === 'line' ? maxPx : Math.min(d, Math.max(0, maxPx - pathLen(pts)));
    if (!(maxPx > 0)) len = d;
    return [last[0] + dx / d * len, last[1] + dy / d * len];
}
// 改了最长长度：把已经画好的路径截到新长度以内
function clampPath(pts, maxPx) {
    if (!(maxPx > 0) || pts.length < 2) return pts;
    var out = [pts[0]], left = maxPx;
    for (var i = 1; i < pts.length && left > 0; i++) {
        var a = out[out.length - 1], dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], d = Math.hypot(dx, dy);
        var k = d > left ? left / d : 1;
        out.push([a[0] + dx * k, a[1] + dy * k]);
        left -= d * k;
    }
    return out;
}

function actionShape() {
    var m = actionMode, a = m.act, ar = a.area;
    if (isPathShape(ar)) {
        var pts = (m.pts || []).slice(), wpx = ftToPx(ar.width || (ar.shape === 'line' ? 5 : 1));
        if (!pts.length) return m.aim ? { type: 'path', pts: [[m.aim.x, m.aim.y], [m.aim.x, m.aim.y]], w: wpx } : null;
        if (!m.locked && m.aim && !(ar.shape !== 'path' && pts.length >= 2)) pts.push(clampNext(pts, m.aim, ar));
        if (pts.length === 1) pts.push(pts[0]);
        return { type: 'path', pts: pts, w: wpx };
    }
    if (!ar.shape || !m.aim) return null;
    var size = ftToPx(ar.size || 0), c = m.caster ? tokenCenter(m.caster) : null;
    var half = m.caster ? hitPx(m.caster) : 0; // 从施放者判定圆的边缘展开
    if (ar.shape === 'ring') {
        var rc = ar.self && c ? c : m.aim;
        return { type: 'ring', x: rc.x, y: rc.y, r: size / 2, w: ftToPx(ar.width || 1) };
    }
    if (ar.shape === 'circle') {
        var center = ar.self && c ? c : m.aim;
        return { type: 'circle', x: center.x, y: center.y, r: size + (ar.self && c ? half : 0) };
    }
    var dirFrom = c && (ar.self || ar.shape !== 'cube') ? c : null;
    if (ar.shape === 'cube' && !dirFrom) {
        return { type: 'poly', pts: [[m.aim.x - size / 2, m.aim.y - size / 2], [m.aim.x + size / 2, m.aim.y - size / 2], [m.aim.x + size / 2, m.aim.y + size / 2], [m.aim.x - size / 2, m.aim.y + size / 2]] };
    }
    if (!dirFrom) dirFrom = { x: m.aim.x - 1, y: m.aim.y };
    var dx = m.aim.x - dirFrom.x, dy = m.aim.y - dirFrom.y, len = Math.hypot(dx, dy) || 1;
    var ux = dx / len, uy = dy / len, px = -uy, py = ux;
    var ox = dirFrom.x + ux * half, oy = dirFrom.y + uy * half;
    if (ar.shape === 'cone') { // 5e：锥形末端宽度 = 长度
        return { type: 'poly', pts: [[ox, oy], [ox + ux * size + px * size / 2, oy + uy * size + py * size / 2], [ox + ux * size - px * size / 2, oy + uy * size - py * size / 2]] };
    }
    var w = ar.shape === 'line' ? ftToPx(ar.width || 5) : size;
    return { type: 'poly', pts: [[ox + px * w / 2, oy + py * w / 2], [ox + ux * size + px * w / 2, oy + uy * size + py * w / 2],
        [ox + ux * size - px * w / 2, oy + uy * size - py * w / 2], [ox - px * w / 2, oy - py * w / 2]] };
}

// 生物的判定圆只要有一部分在区域内就算
function tokenInShape(t, sh) {
    var c = tokenCenter(t), r = hitPx(t);
    if (sh.type === 'circle') return Math.hypot(c.x - sh.x, c.y - sh.y) < sh.r + r;
    if (sh.type === 'ring') return Math.abs(Math.hypot(c.x - sh.x, c.y - sh.y) - sh.r) < sh.w / 2 + r;
    if (sh.type === 'path') {
        for (var k = 1; k < sh.pts.length; k++) {
            if (distToSeg(c.x, c.y, sh.pts[k - 1][0], sh.pts[k - 1][1], sh.pts[k][0], sh.pts[k][1]) < sh.w / 2 + r) return true;
        }
        return false;
    }
    if (pointInPoly(c.x, c.y, sh.pts)) return true;
    for (var i = 0; i < sh.pts.length; i++) {
        var p1 = sh.pts[i], p2 = sh.pts[(i + 1) % sh.pts.length];
        if (distToSeg(c.x, c.y, p1[0], p1[1], p2[0], p2[1]) < r) return true;
    }
    return false;
}

function actionCandidates() {
    return sortedItems().filter(function(t) { return t.kind === 'token' && isCreatureToken(t) && (!t.hidden || me.gm) && visibleToMe(t); });
}
// 点选目标：同一位置叠着尸体和活着的生物时，优先活着的
function actionHitAt(w) {
    var list = sortedItems().reverse().filter(function(t) { return t.kind === 'token' && hitItem(t, w) && seeable(t) && isCreatureToken(t) && visibleToMe(t); });
    return list.filter(function(t) { return !outOfPlay(t); })[0] || list[0] || null;
}

function inActionRange(t) {
    var m = actionMode, a = m.act;
    if (!m.caster) return true;
    var lim = Math.max(a.range || 0, a.rangeLong || 0, a.reach || 0);
    return !lim || t.id === m.caster.id || creatureDist(m.caster, t) <= lim;
}

function recomputeAreaTargets() {
    var m = actionMode, sh = actionShape(), a = m.act;
    m.targets = {};
    m.inArea = {};
    if (!sh) return;
    var sel = !!(a.pick || a.choose), help = sel && areaHelps(a), list = [];
    actionCandidates().forEach(function(t) {
        if (a.area.self && m.caster && t.id === m.caster.id && !help) return; // 从自身展开的范围默认不含自己（「由你选择」的增益可以含自己）
        if (outOfPlay(t)) return; // 尸体不算
        if (a.enemiesOnly && m.caster && !hostileTo(m.caster, t)) return; // 灵体卫士这类：只影响敌人
        if (!tokenInShape(t, sh)) return;
        m.inArea[t.id] = true;
        if (!sel) { m.targets[t.id] = true; return; }
        // 「由你选择」：默认有益的选非敌方，有害的选敌方；之后点范围内的生物增减
        if (m.caster && (help ? hostileTo(m.caster, t) : !hostileTo(m.caster, t))) return;
        list.push(t);
    });
    if (a.pick) { // 至多 N 名：先选离范围中心近的
        var cc = shapeCenter(sh);
        list.sort(function(x, y) { var p = tokenCenter(x), q = tokenCenter(y); return Math.hypot(p.x - cc.x, p.y - cc.y) - Math.hypot(q.x - cc.x, q.y - cc.y); });
        list = list.slice(0, a.targets || 1);
    }
    list.forEach(function(t) { m.targets[t.id] = true; });
}
function shapeCenter(sh) {
    if (sh.type === 'circle' || sh.type === 'ring') return { x: sh.x, y: sh.y };
    var sx = 0, sy = 0;
    sh.pts.forEach(function(p) { sx += p[0]; sy += p[1]; });
    return { x: sx / sh.pts.length, y: sy / sh.pts.length };
}

// 非范围的攻击 / 伤害（魔能爆的光束、灼热射线、魔法飞弹）：同一个目标可以选多次，每次单独结算
function multiHit(a) { return !!a && !(a.area && a.area.shape) && (a.kind === 'attack' || a.kind === 'auto') && a.targets > 1; }
function targetCount(m) { return Object.keys(m.targets).reduce(function(s, id) { return s + (+m.targets[id] || 1); }, 0); }
// 操作条上改目标数（只限非范围行动）；减到比已选的少时从最后选的开始去掉
function adjustTargets(dir) {
    var m = actionMode, a = m.act;
    a.targets = Math.max(1, Math.min(20, (a.targets || 1) + dir));
    var ids = Object.keys(m.targets);
    while (targetCount(m) > a.targets && ids.length) {
        var id = ids[ids.length - 1];
        if ((+m.targets[id] || 1) > 1) m.targets[id] = (+m.targets[id] || 1) - 1; else { delete m.targets[id]; ids.pop(); }
    }
    renderActionBar();
    requestRender();
}
function removeTargetOnce(id) {
    var m = actionMode;
    if (!m || !m.targets[id]) return;
    if ((+m.targets[id] || 1) > 1) m.targets[id] = (+m.targets[id] || 1) - 1; else delete m.targets[id];
    renderActionBar();
    requestRender();
}

function actionPointerDown(w, e) {
    var m = actionMode, a = m.act;
    var hit = actionHitAt(w);
    if (hit && outOfPlay(hit) && !m.targets[hit.id] && (hit.hidden || !reviveAction(a))) { // 死亡的角色不参与判定（复活类法术除外）；隐藏的一律不参与
        if (!a.area.shape || m.locked) { notice('「' + (hit.label || '') + '」' + (hit.hidden ? '是隐藏的，不参与判定（先显示出来）' : '已经死亡，不能作为目标（复活类法术除外）'), true); return; }
        hit = null;
    }
    if (isPathShape(a.area)) {
        if (m.locked && hit) { // 已放好：点生物切换是否包含
            if (m.targets[hit.id]) delete m.targets[hit.id]; else m.targets[hit.id] = true;
        } else if (m.locked || !m.pts || !m.pts.length) { // 起点（重新放置）
            if (m.caster && actionRangePx()) {
                var c0 = tokenCenter(m.caster);
                if (Math.hypot(w.x - c0.x, w.y - c0.y) > actionRangePx() + hitPx(m.caster)) { notice('起点超出施法距离', true); return; }
            }
            m.pts = [[w.x, w.y]];
            m.locked = false;
            m.targets = {};
        } else {
            var last = m.pts[m.pts.length - 1], nx = clampNext(m.pts, w, a.area);
            if (Math.hypot(nx[0] - last[0], nx[1] - last[1]) * view.s < 4) { if (m.pts.length > 1) finishPathShape(); } // 原地再点一下 = 完成
            else {
                m.pts.push(nx);
                if (a.area.shape !== 'path' || pathLen(m.pts) >= ftToPx(a.area.size || 0) - 0.5) finishPathShape();
            }
        }
        recomputeAreaTargets();
        renderActionBar();
        requestRender();
        return;
    }
    if (a.area.shape) {
        if (m.locked && hit) { // 已放置范围：点生物切换是否包含
            if (m.targets[hit.id]) delete m.targets[hit.id];
            else if ((a.pick || a.choose) && !(m.inArea || {})[hit.id]) notice('「' + (hit.label || '') + '」不在范围内：「' + a.name + '」只能选范围里的生物（右键重新放置范围）', true);
            else if (a.pick && Object.keys(m.targets).length >= (a.targets || 1)) notice('「' + a.name + '」最多选 ' + (a.targets || 1) + ' 名，先点掉一个再换', true);
            else m.targets[hit.id] = true;
        } else {
            if (!a.area.self && m.caster && actionRangePx()) {
                var c = tokenCenter(m.caster), lim = actionRangePx() + hitPx(m.caster);
                if (Math.hypot(w.x - c.x, w.y - c.y) > lim) { notice('超出射程', true); return; }
            }
            m.aim = { x: w.x, y: w.y };
            m.locked = true;
            recomputeAreaTargets();
        }
    } else if (hit) {
        var zz = m.zoneId && scene.items[m.zoneId];
        if (multiHit(a) && !m.zoneId && (m.targets[hit.id] || inActionRange(hit))) { // 光束 / 射线：再点一下 = 再打一次
            if (e && (e.shiftKey || e.altKey) && m.targets[hit.id]) removeTargetOnce(hit.id);
            else if (targetCount(m) >= a.targets) notice('已经选满 ' + a.targets + ' 次（操作条上的 ＋ 可以加目标数；右键撤销上一个，Shift+点击减一次）', true);
            else { m.targets[hit.id] = (+m.targets[hit.id] || 0) + 1; (m.clicks || (m.clicks = [])).push(hit.id); }
        } else if (m.targets[hit.id]) delete m.targets[hit.id];
        else if (zz && zoneOnce(zz) && zoneHitsNow(zz)[hit.id]) notice('「' + (hit.label || '') + '」本回合已经结算过「' + (zz.label || '') + '」（每回合限一次，可在区域属性里取消限制）', true);
        else if (!inActionRange(hit)) notice('「' + (hit.label || '') + '」超出射程 / 触及', true);
        else if (Object.keys(m.targets).length >= a.targets) notice('最多选择 ' + a.targets + ' 个目标（操作条上的 ＋ 可以加目标数）', true);
        else m.targets[hit.id] = true;
    }
    renderActionBar();
    requestRender();
}

function actionPointerMove(w) {
    var m = actionMode;
    if (!m.act.area.shape && (m.act.kind === 'attack' || m.act.save === 'dex')) {
        var hovered = actionHitAt(w);
        m.hoverTarget = hovered && !outOfPlay(hovered) && inActionRange(hovered) ? hovered.id : '';
    }
    if (m.act.area.shape && !m.locked) { m.aim = { x: w.x, y: w.y }; recomputeAreaTargets(); renderActionBar(); }
    requestRender();
}

// 自由路径画完（再点一下原地 / Enter / 「完成形状」）
function finishPathShape() {
    var m = actionMode;
    if (!m || !m.pts || m.pts.length < 2) { notice('至少要放两个点', true); return; }
    m.locked = true;
    recomputeAreaTargets();
    renderActionBar();
    requestRender();
}

// 选目标时右键（不拖动）：撤一步，方便重选。
// 自由路径 / 直墙撤掉上一个点；已放好的范围回到跟着鼠标瞄准；点选的目标去掉最后选的那个；
// 什么都没选时取消这次行动
function actionRightClick() {
    var m = actionMode;
    if (!m) return;
    var a = m.act;
    if (isPathShape(a.area) && m.pts && m.pts.length) { undoPathPoint(); return; }
    if (a.area.shape && m.locked && !m.zoneId) {
        m.locked = false;
        recomputeAreaTargets();
        renderActionBar();
        requestRender();
        notice('重新放置范围（再右键取消这次行动）');
        return;
    }
    var ids = Object.keys(m.targets);
    while (m.clicks && m.clicks.length && !m.targets[m.clicks[m.clicks.length - 1]]) m.clicks.pop(); // 已经减掉的
    if (m.clicks && m.clicks.length) { var lc = m.clicks.pop(); ids = ids.filter(function(x) { return x !== lc; }).concat([lc]); } // 光束：撤销最后一次点击
    if (ids.length && (!a.area.shape || m.zoneId)) {
        var last = scene.items[ids[ids.length - 1]];
        if ((+m.targets[ids[ids.length - 1]] || 1) > 1) { m.targets[ids[ids.length - 1]]--; ids.push(ids[ids.length - 1]); }
        else delete m.targets[ids[ids.length - 1]];
        renderActionBar();
        requestRender();
        notice('已取消目标「' + ((last && last.label) || '目标') + '」' + (ids.length > 1 ? '' : '（再右键取消这次行动）'));
        return;
    }
    cancelActionTargeting();
    notice('已取消「' + (a.name || '行动') + '」');
}

// 撤销上一个点（画完后也可以，回到继续画的状态）
function undoPathPoint() {
    var m = actionMode;
    if (!m || !m.pts || !m.pts.length) return;
    m.pts.pop();
    m.locked = false;
    recomputeAreaTargets();
    renderActionBar();
    requestRender();
}

// 重画：清掉已放置的范围，从头再放
function redrawArea() {
    var m = actionMode;
    if (!m) return;
    m.pts = [];
    m.locked = false;
    m.targets = {};
    renderActionBar();
    requestRender();
}

// 只放置区域、不结算：施法（扣法术位、进入专注）并把区域留在地图上，之后需要时再「对区域内结算」
function placeZoneOnly() {
    var m = actionMode;
    if (!m) return;
    var a = m.act;
    if (isPathShape(a.area) && !m.locked) { if (!m.pts || m.pts.length < 2) { notice('先把范围画好', true); return; } finishPathShape(); }
    var shp = actionShape();
    if (!shp) { notice('先把范围放到地图上', true); return; }
    if (a.conc && m.caster) endOldConcZones(m.caster.id);
    createZone(a, shp, m.caster);
    var caster = m.caster && scene.items[m.caster.id];
    if ((a.conc || a.noCast) && caster && canEdit(caster)) { // 记专注（也让这次施法能被法术反制、被反制时退位）
        op({ op: 'action', hidden: !!a.hidden, act: { name: a.name, kind: 'effect', detail:a.detail||'', caster: caster.id, concentration: !!a.conc, targets: [],
            spell: !!a.isSpell, magic: !!(a.magic || a.isSpell), school: a.school || '', slotLevel: slotWillSpend(a, m.sheetId) ? a.slotLevel : 0 } });
    }
    consumeSlot(a, m.sheetId, sorCastContext(a, sheets[m.sheetId], caster));
    a._refunds = null; // 已经施放
    cancelActionTargeting();
    notice('「' + a.name + '」已放到地图上；需要时选中区域边框点「⚡ 对区域内结算」');
}

// 放置时调整大小 / 宽度（操作条上的 − / ＋）
function adjustArea(which, dir) {
    var m = actionMode, ar = m.act.area;
    if (which === 'size') ar.size = Math.max(5, (ar.size || 0) + dir * 5);
    else { var st = (ar.width || 1) < 5 || ((ar.width || 1) === 5 && dir < 0) ? 1 : 5; ar.width = Math.max(1, (ar.width || 1) + dir * st); }
    if (which === 'size' && m.pts && m.pts.length > 1 && ar.shape !== 'line') m.pts = clampPath(m.pts, ftToPx(ar.size));
    if (which === 'size' && ar.shape === 'line' && m.pts && m.pts.length > 1) m.pts = [m.pts[0], clampNext([m.pts[0]], { x: m.pts[1][0], y: m.pts[1][1] }, ar)];
    if (m.locked || isPathShape(ar)) recomputeAreaTargets();
    renderActionBar();
    requestRender();
}

// 选目标和结算共用同一套掩护判定。只读缓存的几何结果，专长等修正仅作用于本次行动。
function actionTargetInfo(m, t) {
    var a = m.act, caster = m.caster && scene.items[m.caster.id];
    var dex = a.kind === 'save' && a.save === 'dex' && (a.area.self || !a.area.shape);
    if (!caster || t.id === caster.id || m.zoneId || (a.kind !== 'attack' && !dex)) return null;
    var ci = coverInfo(caster, t);
    var result = {dist: ci.dist, level: hintOn('autoCover') ? ci.level : 0, dex: dex, notes: []};
    if (a.oa) { // 借机攻击按离开触及前的位置计算
        result.dist = Math.min(ci.dist, a.reach || 5);
        result.level = 0;
    }
    if (dex) {
        if (result.level < 0) result.level = 0;
        return result;
    }
    if (result.level < 0) return result;
    result.fx = featAttackAdjust(a, caster, t, result.dist);
    var fcv = fortifiedCover(caster, t);
    if (fcv && !result.level) { result.level = 2; result.notes.push(fcv); }
    if (result.level && result.fx.noCover) {
        result.level = 0;
        result.notes.push(result.fx.noCover + '：无视掩护');
    }
    return result;
}

function drawActionCover(m, t, bb) {
    var info = actionTargetInfo(m, t);
    if (!info || !info.level) return;
    drawLabel(coverText(info.level, info.dex), (bb.x0 + bb.x1) / 2, bb.y1 + 6 / view.s, info.level < 0 ? '#ff8a80' : '#ffd180', true);
}

function drawActionOverlay() {
    var m = actionMode;
    if (!m) return;
    var c = m.caster ? tokenCenter(m.caster) : null;
    ctx.save();
    if (c && actionRangePx()) { // 射程圈
        var a = m.act, half = hitPx(m.caster);
        [[a.range || a.reach, 'rgba(100,181,246,0.9)'], [a.rangeLong, 'rgba(255,183,77,0.8)']].forEach(function(r) {
            if (!(r[0] > 0)) return;
            ctx.beginPath();
            ctx.arc(c.x, c.y, ftToPx(r[0]) + half, 0, Math.PI * 2);
            ctx.setLineDash([8 / view.s, 6 / view.s]);
            ctx.lineWidth = 2 / view.s;
            ctx.strokeStyle = r[1];
            ctx.stroke();
        });
        ctx.setLineDash([]);
    }
    var sh = actionShape();
    var heal0 = m.act.kind === 'heal' || m.act.kind === 'temp';
    if (sh && (sh.type === 'path' || sh.type === 'ring')) { // 墙：按厚度画出带子 + 中线
        ctx.beginPath();
        if (sh.type === 'ring') ctx.arc(sh.x, sh.y, sh.r, 0, Math.PI * 2);
        else sh.pts.forEach(function(p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(sh.w, 4 / view.s);
        ctx.strokeStyle = heal0 ? 'rgba(102,187,106,0.35)' : 'rgba(255,82,82,0.35)';
        ctx.stroke();
        ctx.lineWidth = 1.5 / view.s;
        ctx.strokeStyle = heal0 ? '#66bb6a' : '#ff5252';
        ctx.setLineDash([6 / view.s, 4 / view.s]);
        ctx.stroke();
        ctx.setLineDash([]);
        if (sh.type === 'path') sh.pts.forEach(function(p) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 / view.s, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); });
        sh = null;
    }
    if (sh) {
        ctx.beginPath();
        if (sh.type === 'circle') ctx.arc(sh.x, sh.y, sh.r, 0, Math.PI * 2);
        else sh.pts.forEach(function(p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        ctx.closePath();
        ctx.fillStyle = m.act.kind === 'heal' || m.act.kind === 'temp' ? 'rgba(102,187,106,0.22)' : 'rgba(255,82,82,0.2)';
        ctx.fill();
        ctx.lineWidth = 2 / view.s;
        ctx.strokeStyle = m.act.kind === 'heal' || m.act.kind === 'temp' ? '#66bb6a' : '#ff5252';
        ctx.stroke();
    }
    var good = m.act.kind === 'heal' || m.act.kind === 'temp' || m.act.kind === 'effect' && STATUS_BY_ID[m.act.status] && /增益|祝福|加速|神导|隐形/.test(STATUS_BY_ID[m.act.status].name + STATUS_BY_ID[m.act.status].desc);
    ctx.restore();
    // 所有可选生物显示判定圆，已选中的再加一圈
    actionCandidates().forEach(function(t) { drawHitCircle(t, m.targets[t.id] ? (good ? '#66bb6a' : '#ff5252') : '#b0bec5', !m.targets[t.id]); });
    var hovered = scene.items[m.hoverTarget];
    if (hovered && !m.targets[hovered.id] && visibleToMe(hovered)) drawActionCover(m, hovered, itemBBox(hovered));
    ctx.save();
    Object.keys(m.targets).forEach(function(id) {
        var t = scene.items[id];
        if (!t) return;
        var bb = itemBBox(t);
        ctx.beginPath();
        ctx.arc((bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2, Math.max(bb.x1 - bb.x0, bb.y1 - bb.y0) * 0.6, 0, Math.PI * 2);
        ctx.lineWidth = 3 / view.s;
        ctx.strokeStyle = good ? '#66bb6a' : '#ff5252';
        ctx.stroke();
        drawActionCover(m, t, bb);
        if ((+m.targets[id] || 1) > 1) { // 同一个目标选了几次
            var fs = Math.max(12 / view.s, (bb.x1 - bb.x0) * 0.3);
            ctx.font = 'bold ' + fs + 'px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 3 / view.s;
            ctx.strokeStyle = '#000';
            ctx.fillStyle = '#ffeb3b';
            ctx.strokeText('×' + m.targets[id], bb.x1, bb.y0);
            ctx.fillText('×' + m.targets[id], bb.x1, bb.y0);
        }
    });
    ctx.restore();
    if (m.caster) drawHitCircle(m.caster, '#64b5f6', false);
}

function actionTargetNames(m) {
    return Object.keys(m.targets).map(function(id) {
        var t = scene.items[id], count = +m.targets[id] || 1;
        if (!t) return '';
        var name = escapeHtml(t.label || '目标') + (count > 1 ? '×' + count : '');
        var info = actionTargetInfo(m, t);
        if (info && info.level) name += ' <span class="' + (info.level < 0 ? 'bad' : 'warn') + '">' + coverText(info.level, info.dex) + '</span>';
        return name;
    }).filter(Boolean).join('、') || '—';
}

function renderActionBar() {
    var bar = $('actionBar');
    aimBroadcast(); // 选目标的虚线箭头：让其他人看到（tabletop-action.js 末尾）
    if (!actionMode) { bar.style.display = 'none'; return; }
    var a = actionMode.act, n = targetCount(actionMode);
    var ar = a.area, m0 = actionMode, hint;
    if (isPathShape(ar)) {
        var np = (m0.pts || []).length;
        hint = m0.locked ? '已放好：点击生物可排除 / 加入，点空地重新放置' :
            !np ? '点击地图放起点' : ar.shape === 'path' ? '继续点击添加拐点（总长不超过上限），原地再点一下 / Enter 完成，Backspace 撤掉上一点' : '点击确定方向和终点';
    } else if (ar.shape && (a.pick || a.choose) && m0.locked) {
        hint = '已放置：范围内' + (a.pick ? '至多 ' + (a.targets || 1) + ' 名' : '任意数量的生物') + '由你选择，默认选了' + (areaHelps(a) ? '友方' : '敌方') + '；点击范围内的生物增减，点空地重新放置';
    } else hint = ar.shape ? (m0.locked ? '已放置范围：点击生物可排除 / 加入，点空地重新放置' : (ar.self ? '移动鼠标调整方向，点击确定' : '点击地图放置范围中心')) :
        (multiHit(a) ? '点击选择目标，同一个可以点多次（共 ' + a.targets + ' 次）；Shift+点击减一次' : '点击选择目标（最多 ' + a.targets + ' 个）');
    var shp0 = ar.shape ? actionShape() : null, sizeTxt = '';
    if (!ar.shape && !m0.zoneId) sizeTxt = '<span class="ab-size" title="目标数 / 次数（光束、射线、飞弹的数量）可以自己改">目标数 <button class="tt-btn small" data-ab="tg-">−</button> <b>' + (a.targets || 1) +
        '</b> <button class="tt-btn small" data-ab="tg+">＋</button></span>';
    if (ar.shape) {
        var used = shp0 && shp0.type === 'path' ? ' 已用 ' + fmtDist(Math.round(pxToFt(pathLen(shp0.pts)))) : '';
        sizeTxt = '<span class="ab-size">' + (AREA_SIZE_LABEL[ar.shape] || '大小') + ' <button class="tt-btn small" data-ab="sz-">−</button> <b>' + (ar.size || 0) + '</b> 尺' +
            ' <button class="tt-btn small" data-ab="sz+">＋</button>' + used + '</span>' +
            (hasWidth(ar) ? '<span class="ab-size">' + (ar.shape === 'line' ? '宽' : '厚') + ' <button class="tt-btn small" data-ab="w-">−</button> <b>' + (ar.width || 1) + '</b> 尺' +
                ' <button class="tt-btn small" data-ab="w+">＋</button></span>' : '') +
            (ar.shape === 'path' && !m0.locked && (m0.pts || []).length > 1 ? '<button class="tt-btn small primary" data-ab="finish">完成形状</button>' : '') +
            (isPathShape(ar) && (m0.pts || []).length ? '<button class="tt-btn small" data-ab="undo-pt" title="Backspace">↶ 撤销上一点</button>' : '') +
            ((m0.locked || (m0.pts || []).length) && !m0.zoneId ? '<button class="tt-btn small" data-ab="redraw">重画</button>' : '') +
            (a.pick && !m0.zoneId ? '<span class="ab-size" title="范围内最多能选几名">至多 <button class="tt-btn small" data-ab="tg-">−</button> <b>' + (a.targets || 1) +
                '</b> 名 <button class="tt-btn small" data-ab="tg+">＋</button></span>' : '');
    }
    if (m0.zoneMoved) hint = '「' + a.name + '」已移动：要对现在区域内的生物结算吗？（可点击生物增减）';
    var zDone = '';
    if (m0.zoneId && scene.items[m0.zoneId]) {
        var zz0 = scene.items[m0.zoneId], hz = zoneHitsNow(zz0);
        var dn = Object.keys(hz).map(function(id) { var t = scene.items[id]; return t ? (t.label || '?') + (hz[id] > 1 ? '×' + hz[id] : '') : ''; }).filter(Boolean);
        if (dn.length) zDone = '<div class="ab-line tt-hint">本回合已结算：' + escapeHtml(dn.join('、')) + (zoneOnce(zz0) ? '（每回合限一次，已自动排除）' : '') + '</div>';
        else if (zoneOnce(zz0)) zDone = '<div class="ab-line tt-hint">每个生物每回合只结算一次</div>';
    }
    bar.innerHTML = zoneStagePicker(a) + '<div class="ab-line"><b>⚡ ' + escapeHtml(a.name) + '</b><span class="tt-hint">' + escapeHtml(hint) + '</span></div>' +
        (a.kind === 'attack' && !m0.zoneId && luckyPointsAvailable(m0.caster) ? '<div class="ab-line tt-hint">🍀 可在攻击掷骰前使用幸运点获得优势</div>' : '') +
        (sizeTxt ? '<div class="ab-line">' + sizeTxt + '</div>' : '') + zDone +
        '<div class="ab-line"><span>目标 ' + n + (a.pick && ar.shape && !m0.zoneId ? ' / ' + (a.targets || 1) : '') + '：<span id="abTargets">' + actionTargetNames(m0) + '</span></span>' +
        '<button class="tt-btn small primary" data-ab="go"' + (a.noCast && a.zone && !m0.zoneId ? ' title="这个法术施放时不造成伤害：只把区域放到地图上（施法、扣法术位、专注），之后进入 / 移动 / 回合开始结束时再按提示结算">放置区域（Enter）' : '>' + (m0.zoneMoved ? '⚡ 结算（Enter）' : '结算（Enter）')) + '</button>' +
        (a.zone && !a.noCast && ar.shape && !m0.zoneId && (m0.locked || isPathShape(ar)) ? '<button class="tt-btn small" data-ab="place" title="只把区域放到地图上（施法、扣法术位、专注），现在不结算伤害">只放置，不结算</button>' : '') +
        (m0.zoneId ? '' : '<button class="tt-btn small" data-ab="edit">修改</button>') +
        '<button class="tt-btn small" data-ab="cancel" title="右键：撤销上一个目标 / 点，没有可撤的时候取消">' + (m0.zoneMoved ? '不结算（Esc）' : '取消（Esc）') + '</button>' +
        '<span class="tt-hint">右键撤销上一个</span></div>';
    bar.style.display = '';
}

// 确认：按目标算掩护、优劣势、自动重击，交给服务器结算
function confirmActionTargeting() {
    var m = actionMode;
    if (!m) return;
    if (m.caster) m.caster = scene.items[m.caster.id] || null; // 用最新的棋子数据（状态可能变了）
    if (m.act.noCast && m.act.zone && !m.zoneId && m.act.area && m.act.area.shape) { placeZoneOnly(); return; } // 荆棘丛生这类：施放时不结算，只放区域
    var a = m.act, ids = [];
    Object.keys(m.targets).forEach(function(id) { if (scene.items[id]) for (var k = 0; k < (multiHit(a) ? +m.targets[id] || 1 : 1); k++) ids.push(id); }); // 同一个目标选了几次就结算几次
    if(a.stages && a.ruleName==='复仇风暴' && a.stage===1 && ids.length>6) return notice('闪电最多选择六个不同目标',true);
    if (a.ruleName === '希伦的剧毒灵蛇' && (!m.caster || ids.length !== 1 || ids[0] !== m.caster.id)) return notice('剧毒灵蛇只能对自己施放', true);
    if (a.viperBite && viperLevel(m.caster) !== a.viperBite) return notice('灵蛇已消失或环阶已改变，请重新选择行动', true);
    if (a.viperBite && ids.length > 1) return notice('毒牙撕咬只能选择一个目标', true);
    if (!ids.length && !a.conc) { notice('还没有选择目标', true); return; }
    var melee = a.kind === 'attack' && !(a.range > 0 && !a.reach); // 近战攻击（防御式决斗、顺势斩）
    if (a.kind === 'save' && a.heighten && !m.hPick) { // 升阶法术：只有一个目标豁免劣势（规则），多个目标时让施法者选
        var hc = ids.filter(function(id, i) { return ids.indexOf(id) === i && (!m.caster || id !== m.caster.id); });
        if (hc.length > 1) {
            ttAsk({ title: '升阶法术', text: '规则只让一个目标豁免劣势，给谁？', choices: hc.map(function(id) { return { label: scene.items[id].label || '目标', value: id }; }) }).then(function(v) {
                if (!v || actionMode !== m) return;
                m.hPick = v;
                confirmActionTargeting();
            });
            return;
        }
        m.hPick = hc[0] || '';
    }
    a.hPick = m.hPick || '';
    var targets = ids.map(function(id, idx) {
        var t = scene.items[id], o = { id: id, cover: 0, mode: '', autoCrit: false };
        if (!m.caster || t.id === m.caster.id || m.zoneId) return o;
        var ci = actionTargetInfo(m, t);
        if (a.kind === 'attack') {
            if (ci.level < 0) return null; // 完全掩护：无法被直接攻击
            var fx = ci.fx, fn = ci.notes;
            o.cover = ci.level;
            var sm = hintOn('autoCond') ? statusAttackMods(m.caster, t, ci.dist) : { adv: [], dis: [], autoCrit: false, adj: 0, extra: '' }, adv = sm.adv.length > 0, dis = sm.dis.length > 0;
            if (fx.adv) { adv = true; fn.push(fx.adv); }
            if (a.recklessAdv) { adv = true; fn.push('鲁莽攻击：力量攻击优势'); } // 野蛮人（tabletop-fight.js classDialogApply）
            var v = rangeVerdict({ normal: a.range, long: a.rangeLong, reach: a.reach }, ci.dist);
            if (v && v.dis) { if (fx.noLong) fn.push(fx.noLong + '：远距离不劣势'); else dis = true; }
            if (a.range && !(a.reach && ci.dist <= a.reach)) {
                melee = false;
                if (hostileAdjacent(m.caster)) { if (fx.noAdj) fn.push(fx.noAdj + '：近身射击不劣势'); else dis = true; } // 近身有敌人：远程劣势
            }
            o.note = fn.join('；');
            o.extra = sm.extra || '';   // 祝福 / 灾祸
            o.adj = sm.adj || 0;        // 力竭
            o.mode = adv && dis ? '' : adv ? 'adv' : dis ? 'dis' : '';
            o.autoCrit = sm.autoCrit;
        } else if (ci && ci.dex) {
            o.cover = ci.level;
        }
        x2TargetMods(a, m.caster, t, o, idx === 0); // 咒剑诅咒 / 脆弱诅咒 / 先天术法 / 升阶法术（tabletop-class2.js）
        return o;
    }).filter(Boolean);
    if (ids.length && !targets.length) { notice('目标都处于完全掩护，无法攻击', true); return; }
    if (targets.length < ids.length) { // 有的目标处于完全掩护：跳过，并说一声
        var kept = {}; targets.forEach(function(o) { kept[o.id] = 1; });
        var skipMsg = '「' + ids.filter(function(id) { return !kept[id]; }).map(function(id) { return scene.items[id].label || '未命名'; }).join('」「') + '」处于完全掩护，这次跳过';
        setTimeout(function() { notice(skipMsg, true, 5000); }, 2600); // 等动作经济的提示显示完
    }
    var def = a.status && STATUS_BY_ID[a.status];
    var body = { op: 'action', hidden: !!a.hidden, act: {
        name: a.name, kind: a.kind, attack: a.attack || '', damage: a.damage || '', damageType: a.dtype || '',
        save: a.kind === 'save' ? a.save || '' : '', dc: a.kind === 'save' ? a.dc || 0 : 0, half: !!a.half,
        caster: m.caster && canEdit(m.caster) ? m.caster.id : '', concentration: !!a.conc && !m.zoneId, targets: targets, spell: !!a.isSpell,
        zone: !!m.zoneId, concBy: zoneConcBy(m.zoneId), // 区域重新结算：不能被反制；施加的状态算在施放者的专注上
        magic: !!(a.magic || a.isSpell), school: a.school || '', parts: a.parts || [], mastery: a.kind === 'attack' ? a.mastery || '' : '',
        slotLevel: !m.zoneId && slotWillSpend(a, m.sheetId) ? a.slotLevel : 0, melee: melee, onceDice: a.onceDice || '', // 真的会扣位才记（被反制时退还）
        savage: !!a.savage, empower: a.empower || 0, pierce: a.pierce || '', each: !!a.each && a.kind === 'auto',
        keepDmg: a.kind === 'save' && !!a.keepDmg, condHp: a.kind === 'save' ? a.condHp || 0 : 0, missHalf: a.kind === 'attack' && !!a.missHalf, // 斩击法术 / 放逐斩 / 闪电箭矢（tabletop-wspell.js）
        status: def ? statusWithTurnEffects(Object.assign({ id: def.id, name: def.name, color: def.color, icon: def.icon, rounds: a.rounds || 0 }, statusDefExtras(def),
            (def.id === 'hexcurse' || def.id === 'hexed' || def.id === 'huntmark') && m.caster ? { by: m.caster.id } : {}, statusGroupExtras(a)), a) : null // 诅咒 / 印记记下施加者（只有他的攻击加伤）
    } };
    if (!m.zoneId && a.detail) body.act.detail=a.detail;
    spellHitEffects(a,body.act);
    if (isPathShape(a.area) && !m.locked && m.pts && m.pts.length > 1) finishPathShape();
    var caster = m.caster, zoneId = m.zoneId, sheetId = m.sheetId, ids = targets.map(function(o) { return o.id; });
    var cast = zoneId ? null : sorCastContext(a, sheets[sheetId], caster);
    var shape = a.zone && a.area && a.area.shape && !zoneId ? actionShape() : null;
    var refunds = a._refunds; a._refunds = null;
    cancelActionTargeting();
    // 服务器接受了才扣法术位 / 资源、换专注区域、记动作经济（时停、骰式写错被拒时什么都不变，打开前扣的次数退回）
    op(body).then(function(ok) {
        if (!ok) { spendRefund(refunds); return; }
        if (a.conc && !zoneId && caster) endOldConcZones(caster.id);
        if (shape) createZone(a, shape, caster, ids);
        if (zoneId) recordZoneHits(zoneId, ids);
        if (!zoneId) consumeSlot(a, sheetId, cast);
        if (!zoneId) { econAfterAction(a, caster); rechargeAfterAction(a, caster); } // 动作经济：记上这次的消耗；充能能力扣掉充能
        if (ok.empowered===0 && a.empower && a.meta && a.meta.includes('强效')) {
            a.meta=a.meta.filter(function(m){return m!=='强效';});
            a.metaCost=Math.max(0,a.metaCost-1);
        }
        if (!zoneId) x2AfterAction(a, caster); // 扣超魔的术法点、记凶蛮打手（tabletop-class2.js）
        masteryAfterAttack(a, caster, ids); // 用掉「侵扰」「削弱」
        if (a.recklessNew && caster && !zoneId) recklessOn(scene.items[caster.id] || caster); // 这次攻击时决定鲁莽：挂上状态（tabletop-fight.js）
        if (!zoneId && a.blast) { spendTake(); spellFollowup(a,ids,caster,sheets[sheetId]); }
        if (typeof a.afterOk === 'function') a.afterOk(ids); // 结算成功后的后续（偷袭的「每回合一次」、诡诈打击的效果）
    });
}

// 区域重新结算时，施加的状态属于谁的专注（区域的 zone.conc = 专注中的施放者）
function zoneConcBy(zoneId) {
    var z = zoneId && scene.items[zoneId];
    return z && z.zone && z.zone.conc || '';
}
// 这次施法确实会扣掉一个法术位（勾了消耗、卡上这一环还有剩）
function slotWillSpend(a, sheetId) {
    var sh = sheetId && sheets[sheetId];
    if (!a.useSlot || !(a.slotLevel > 0) || !sh || !canEditSheet(sh)) return false;
    var s = slotOf(sh, a.slotLevel);
    return !!(s && s.cur > 0);
}

// 开始新的专注 = 结束旧的专注：先移除同一施放者之前留下的专注区域（服务器那边专注状态本来就只有一个）
function endOldConcZones(casterId) {
    var old = sortedItems().filter(function(z) { return z.zone && z.zone.conc === casterId && canEdit(z); });
    if (!old.length) return;
    old.forEach(function(z) { zoneGone[z.id] = true; });
    deleteItems(old.map(function(z) { return z.id; }));
    notice('开始新的专注，「' + old.map(function(z) { return z.label || '区域'; }).join('」「') + '」已结束', false, 3500);
}

// ===== 持续区域（月华之光、灵体卫士、匕首之云…）=====
// 地图上留一个半透明区域（绘制物件，带 zone 信息）：可拖动移动；以自身为中心的光环跟随施放者；
// 选中后可「对区域内结算」（生物进入 / 在其中结束回合时）；施放者失去专注时自动移除
function zoneAct(a) {
    return { ruleName:a.ruleName, slotLevel:a.slotLevel, acidDice:a.acidDice, name: a.name, kind: a.kind, attack: a.attack || '', damage: a.damage || '', dtype: a.dtype || '', save: a.save || '', dc: a.dc || 0,
        half: !!a.half, status: a.status || '', rounds: a.rounds || 0, oncePerTurn: !!a.oncePerTurn, isSpell: !!a.isSpell, trigKind: a.trigKind || '', trigType: a.trigType || '',
        magic: !!a.magic, school: a.school || '', parts: a.parts || [], enemiesOnly: !!a.enemiesOnly, zoneWhen: a.zoneWhen || '',
        choose: !!(a.choose || a.pick), repeatSave: !!a.repeatSave, dot: a.dot || '', until: a.until || '', keepDmg: !!a.keepDmg, hidden: !!a.hidden,
        also: a.also || [], dmgEnd: !!a.dmgEnd, dmgSave: !!a.dmgSave, stSpd0: !!a.stSpd0, stDep: !!a.stDep, stResist: a.stResist || null };
}

// 状态的「一组」设置：同时施加的其他状态（also）、受伤结束、受伤再豁免、速度 0、依附（第一个被免疫时整组不施加）
function statusGroupExtras(a) {
    var o = {};
    var also = (a.also || []).filter(function(id) { return id && id !== a.status && STATUS_BY_ID[id]; }).slice(0, 3);
    if (also.length) o.also = also.map(function(id) { var d = STATUS_BY_ID[id]; return { id: d.id, name: d.name, color: d.color, icon: d.icon }; });
    if (a.dmgEnd) o.dmgEnd = true;
    if (a.dmgSave) o.dmgSave = true;
    if (a.stSpd0) o.spd0 = true;
    if (a.stDep) o.dep = true;
    if (a.stResist && a.stResist.length) o.resist = a.stResist.slice(0, 14); // 假死术：除心灵外所有伤害抗性
    return o;
}

// 区域重新结算时这个生物默认算不算进去（zoneRetrigger 和回合提示共用）
function zoneEligible(z, t) {
    var a = z.zone.act, cst = scene.items[z.zone.caster] || null, help = a.choose && areaHelps(a);
    if(typeof sameTerrainLayer==='function' && !sameTerrainLayer(z,t))return false;
    if(cst && typeof sameTerrainLayer==='function' && !sameTerrainLayer(cst,t))return false;
    if (!isCreatureToken(t) || outOfPlay(t)) return false; // 尸体不算
    if (cst && t.id === cst.id && z.follow === cst.id && !help) return false; // 跟着施放者的光环不含施放者自己
    if (a.enemiesOnly && cst && !hostileTo(cst, t)) return false; // 灵体卫士这类：只影响敌人
    if (a.choose && cst && (help ? hostileTo(cst, t) : !hostileTo(cst, t))) return false; // 「由你选择」：默认有益选友方、有害选敌方
    return true;
}

// ===== 区域结算记录 =====
// zone.hits = { k: 回合标识（round:行动者，战斗外为空）, ids: { 棋子 id: 本回合结算次数 } }
// 换了回合就作废；每回合限一次的效果会自动排除本回合已结算过的生物
function zoneHitsNow(z) {
    var h = z && z.zone && z.zone.hits, k = turnKey();
    if (!k) return {}; // 战斗外只记次数，不做「每回合一次」的限制
    return h && h.ids && h.k === k ? h.ids : {};
}
function zoneHitsAfter(z, ids) {
    var cur = zoneHitsNow(z), next = {};
    for (var id in cur) next[id] = cur[id];
    ids.forEach(function(id) { next[id] = (next[id] || 0) + 1; });
    return { k: turnKey(), ids: next };
}
function zoneOnce(z) { return !!(z && z.zone && z.zone.act && z.zone.act.oncePerTurn); }
// 把这次结算的目标记到区域上（要能改这个区域；战斗外只记次数，不做限制）
function recordZoneHits(zid, ids) {
    var z = scene.items[zid];
    if (!z || !z.zone || !ids.length || !canEdit(z)) return;
    var zone = JSON.parse(JSON.stringify(z.zone));
    zone.hits = zoneHitsAfter(z, ids);
    patchItems([{ id: zid, zone: zone }]);
}

function createZone(a, shp, caster, hitIds) {
    if (!shp) return;
    if (!me.gm && !roomSetting('playerDraw', true)) { notice('GM 关闭了玩家绘制，区域没有保留在地图上', true); return; }
    var minZ = 0;
    for (var id in scene.items) minZ = Math.min(minZ, scene.items[id].z || 0);
    var good = a.kind === 'heal' || a.kind === 'temp';
    var it = { id: genId(), kind: 'draw', fill: true, width: 2, color: good ? '#66bb6a' : '#ff7043', z: minZ - 1, label: a.name,
        zone: { act: zoneAct(a), caster: caster ? caster.id : '', conc: a.conc && caster ? caster.id : '' } };
    if (hitIds && hitIds.length) it.zone.hits = zoneHitsAfter(null, hitIds);
    if (shp.type === 'circle') { it.shape = 'circle'; it.x = shp.x; it.y = shp.y; it.r = shp.r; }
    else if (shp.type === 'ring') { it.shape = 'circle'; it.x = shp.x; it.y = shp.y; it.r = shp.r; it.width = Math.max(shp.w, 3); it.fill = false; it.zone.geom = 'ring'; }
    else if (shp.type === 'path') {
        it.shape = 'line'; it.x = shp.pts[0][0]; it.y = shp.pts[0][1]; it.fill = false; it.width = Math.max(shp.w, 4); it.zone.geom = 'path';
        it.points = shp.pts.map(function(p) { return [p[0] - it.x, p[1] - it.y]; });
    } else { it.shape = 'poly'; it.x = shp.pts[0][0]; it.y = shp.pts[0][1]; it.points = shp.pts.map(function(p) { return [p[0] - it.x, p[1] - it.y]; }); }
    if (a.area.self && caster) it.follow = caster.id; // 光环跟着施放者走
    createItems([it]);
}

function zoneShapeOf(z) {
    var g0 = z.zone && z.zone.geom;
    if (g0 === 'ring') return { type: 'ring', x: z.x, y: z.y, r: z.r || 0, w: z.width || 3 };
    if (g0 === 'path') return { type: 'path', pts: (z.points || []).map(function(p) { return [p[0] + (z.x || 0), p[1] + (z.y || 0)]; }), w: z.width || 4 };
    return z.shape === 'circle' ? { type: 'circle', x: z.x, y: z.y, r: z.r || 0 } :
        { type: 'poly', pts: (z.points || []).map(function(p) { return [p[0] + (z.x || 0), p[1] + (z.y || 0)]; }) };
}

// 对区域内的生物再结算一次（目标已自动选好，可点选增减）
function zoneRetrigger(z, moved, phase) {
    if (!z || !z.zone || !z.zone.act) return;
    var a = JSON.parse(JSON.stringify(z.zone.act));
    if (a.trigKind === 'auto') { a.kind = 'auto'; a.save = ''; a.half = false; } // 火墙：之后进入 / 回合结束直接受伤，不豁免
    a.stages=zoneStages(a);
    if(a.stages) setZoneStage(a,a.ruleName==="哈达之欲" && phase==="e"?1:0);
    if (a.trigType) a.dtype = a.trigType; // 棘墙：之后的伤害是挥砍
    a.area = { shape: '', size: 0, width: 5, self: false };
    a.targets = 99; a.range = 0; a.rangeLong = 0; a.reach = 0;
    if (compactScreen.matches) showDrawer('');
    actionMode = { act: a, caster: scene.items[z.zone.caster] || null, targets: {}, aim: null, locked: false, zoneId: z.id, zoneMoved: !!moved };
    var shp = zoneShapeOf(z), done = zoneHitsNow(z), once = zoneOnce(z);
    actionMode.skipped = [];
    actionCandidates().forEach(function(t) {
        if(m.caster && typeof sameTerrainLayer==='function' && !sameTerrainLayer(m.caster,t))return;
        if (!tokenInShape(t, shp) || !zoneEligible(z, t)) return; // 不默认选的仍然可以再点
        if (once && done[t.id]) { actionMode.skipped.push(t.id); return; }
        actionMode.targets[t.id] = true;
    });
    setTool('select');
    selectOnly([]);
    renderActionBar();
    requestRender();
}

// times > 1：荆棘丛生按移动的尺数结算（每 5 尺一次，伤害骰 ×次数）；anyway = 不检查现在是否还在区域里（已经走出去了也要算路上的伤害）
function zoneResolveOn(z, tokId, times, anyway, phase) {
    var t = scene.items[tokId];
    if (!z || !z.zone || !z.zone.act || !t) return;
    zoneRetrigger(z,false,phase);
    if (!actionMode) return;
    actionMode.targets = {};
    if (anyway || tokenInShape(t, zoneShapeOf(z))) actionMode.targets[t.id] = true;
    else notice('「' + (t.label || '') + '」已经不在「' + (z.label || '区域') + '」里了', true);
    if (times > 1) {
        var a = actionMode.act;
        a.damage = diceTimes(a.damage, times);
        (a.parts || []).forEach(function(p) { p.dice = diceTimes(p.dice, times); });
        a.name = (a.name || '') + '（移动 ' + times * 5 + ' 尺）';
    }
    renderActionBar();
    requestRender();
}
// 「2d4」×3 →「6d4」，「1d6+2」×2 →「2d6+4」
function diceTimes(expr, n) {
    return String(expr || '').replace(/\s/g, '').replace(/(\d*)d(\d+)|(\d+)/g, function(m0, c, sd, flat) {
        return flat != null ? String(+flat * n) : ((+c || 1) * n) + 'd' + sd;
    });
}

// 棋子移动后（拖动 / 方向键，由移动的那一端发）：在「每移动 5 尺受伤」的区域里走了多远、有没有走进「进入时结算」的区域，
// 以及自己跟着走的光环有没有移到别的生物身上 → 服务器记一条给区域主人 / GM 的提示（op zone.hint），记录里点按钮结算
function zoneMoveCheck(id, orig, trail) {
    var t = scene.items[id];
    if (!t || t.kind !== 'token' || !orig || outOfPlay(t)) return;
    var g = gridSize(), hw = (t.w || g) / 2, hh = (t.h || g) / 2;
    var pts = [{ x: orig.x + hw, y: orig.y + hh }];
    (trail || []).forEach(function(p) { pts.push({ x: orig.x + hw + p.x, y: orig.y + hh + p.y }); });
    pts.push({ x: t.x + hw, y: t.y + hh });
    var total = 0;
    for (var i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (total < 1) return;
    // 沿路径每 ~1/8 格取一个点（最多 400 个）
    var step = Math.max(g / 8, total / 400), samples = [pts[0]];
    for (var k = 1; k < pts.length; k++) {
        var a0 = pts[k - 1], b0 = pts[k], L = Math.hypot(b0.x - a0.x, b0.y - a0.y), n = Math.max(1, Math.ceil(L / step));
        for (var j = 1; j <= n; j++) samples.push({ x: a0.x + (b0.x - a0.x) * j / n, y: a0.y + (b0.y - a0.y) * j / n });
    }
    var at = function(p) { var c = {}; for (var key in t) c[key] = t[key]; c.x = p.x - hw; c.y = p.y - hh; return c; };
    sortedItems().forEach(function(z) {
        var w = z.zone && z.zone.act && z.zone.act.zoneWhen;
        if (!w || z.id === id) return;
        if (z.follow === id) { // 自己的光环跟着自己走：移到了哪些生物身上
            if (w.indexOf('n') < 0) return;
            var shp0 = zoneShapeOf(z), dx = pts[pts.length - 1].x - pts[0].x, dy = pts[pts.length - 1].y - pts[0].y;
            if (shp0.type !== 'circle') return;
            var moved = Math.hypot((z.x || 0) - (orig.x + hw), (z.y || 0) - (orig.y + hh)) > 1; // 服务器可能已经把光环挪过来了
            var before = { type: 'circle', x: moved ? shp0.x - dx : shp0.x, y: moved ? shp0.y - dy : shp0.y, r: shp0.r };
            var after = { type: 'circle', x: before.x + dx, y: before.y + dy, r: shp0.r };
            sortedItems().forEach(function(o) {
                if (o.kind !== 'token' || o.id === id || !zoneEligible(z, o) || tokenInShape(o, before) || !tokenInShape(o, after)) return;
                op({ op: 'zone.hint', ids: [z.id, o.id], mode: 'aura' });
            });
            return;
        }
        if (!zoneEligible(z, t)) return;
        var shp = zoneShapeOf(z), inside = samples.map(function(p) { return tokenInShape(at(p), shp); });
        if (w.indexOf('m') >= 0) { // 在区域里移动的距离（取样点都在区域里的那一段）
            var px = 0;
            for (var q = 1; q < samples.length; q++) if (inside[q]) px += Math.hypot(samples[q].x - samples[q - 1].x, samples[q].y - samples[q - 1].y);
            var ft = pxToFt(px);
            if (ft >= 4.5) op({ op: 'zone.hint', ids: [z.id, id], mode: 'move', text: String(Math.round(ft)) });
        } else if (w.indexOf('n') >= 0 && !inside[0] && inside.some(Boolean)) {
            op({ op: 'zone.hint', ids: [z.id, id], mode: 'enter' });
        }
    });
}

// 换回合：刚结束回合 / 刚开始回合的生物在持续区域里 → 给控制区域的一端（GM 或施放者的玩家）一个结算按钮
var zonePrompts = [];
function zoneTurnPrompts(prevId, curId) {
    zonePrompts = [];
    sortedItems().forEach(function(z) {
        var w = z.zone && z.zone.act && z.zone.act.zoneWhen;
        if (!w || !canEdit(z) || !mineTok(z)) return; // 只提示一端：区域主人在线就给主人，否则给 GM
        var shp = zoneShapeOf(z), once = zoneOnce(z), done = zoneHitsNow(z);
        [[prevId, 'e', '结束了回合'], [curId, 's', '开始回合']].forEach(function(p) {
            var t = p[0] && scene.items[p[0]];
            if (!t || w.indexOf(p[1]) < 0 || !tokenInShape(t, shp) || !zoneEligible(z, t)) return;
            if (once && done[t.id]) return;
            zonePrompts.push({ phase:p[1], z: z.id, t: t.id, text: (z.label || '区域') + '：' + (t.label || '') + ' 在区域内' + p[2] });
        });
    });
    if (zonePrompts.length) notice('⚡ ' + zonePrompts.map(function(p) { return p.text; }).join('；') + '（先攻条下方点按钮结算）', false, 7000);
}

// 施放者不再专注 → 移除它的区域（由 GM 或区域的主人那一端执行；新建的区域先等几秒，等服务器加上专注）
var zoneSeen = {}, zoneGone = {};
function cleanupZones() {
    var now = Date.now();
    sortedItems().forEach(function(z) {
        if (!z.zone || !z.zone.conc || zoneGone[z.id]) return;
        if (!zoneSeen[z.id]) { zoneSeen[z.id] = now; return; }
        if (now - zoneSeen[z.id] < 4000 || !canEdit(z) || !(me.gm || z.owner === me.name)) return;
        var c = scene.items[z.zone.conc];
        if (c && hasStatus(c, 'concentration')) return;
        zoneGone[z.id] = true;
        deleteItems([z.id]);
        notice('「' + (z.label || '区域') + '」的专注结束，区域已移除', false, 3000);
    });
}

function onActionBarClick(e) {
    var b = e.target.closest('[data-ab]');
    if (!b || !actionMode) return;
    if (b.dataset.ab === 'go') confirmActionTargeting();
    else if (b.dataset.ab === 'sz-' || b.dataset.ab === 'sz+') adjustArea('size', b.dataset.ab === 'sz+' ? 1 : -1);
    else if (b.dataset.ab === 'w-' || b.dataset.ab === 'w+') adjustArea('width', b.dataset.ab === 'w+' ? 1 : -1);
    else if (b.dataset.ab === 'tg-' || b.dataset.ab === 'tg+') adjustTargets(b.dataset.ab === 'tg+' ? 1 : -1);
    else if (b.dataset.ab === 'finish') finishPathShape();
    else if (b.dataset.ab === 'undo-pt') undoPathPoint();
    else if (b.dataset.ab === 'redraw') redrawArea();
    else if (b.dataset.ab === 'place') placeZoneOnly();
    else if (b.dataset.ab === 'cancel') cancelActionTargeting();
    else if (b.dataset.ab === 'edit') {
        var m = actionMode;
        cancelActionTargeting();
        openActionDialog(m.act, m.caster, act && act.sheet);
    }
}

// ===== 记录 =====
function actionLogHtml(e) {
    var r = e.act, h = '<div class="act-log">';
    var here = !e.scene || e.scene === scene.id; // 别的场景（含复制出来的同 id 棋子）结算的：不出反应 / 后续按钮
    var KIND = { attack: '攻击', save: '豁免', auto: '伤害', heal: '治疗', temp: '临时生命', effect: '效果', react: '反应' };
    var strip = function(x) { return rollHtml(x).replace(/^<div class="log-roll">|<\/div>$/g, ''); };
    if (r.roll) h += '<div class="act-roll">' + (KIND[r.kind] || '') + (r.damageType ? '（' + escapeHtml(r.damageType) + '）' : '') + strip(r.roll) + '</div>';
    (r.parts || []).forEach(function(p) { h += '<div class="act-roll">＋（' + escapeHtml(p.type || '') + '）' + strip(p.roll) + '</div>'; });
    if (r.magic && r.kind !== 'react') h += '<div class="tt-hint">魔法</div>';
    if (r.save && r.kind === 'save') h += '<div class="tt-hint">' + ({ str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' }[r.save] || r.save) + '豁免 DC ' + r.dc + '</div>';
    (r.targets || []).forEach(function(t) {
        var parts = [];
        if (t.attack) {
            var HIT = { hit: ['命中', 'hit'], miss: ['未命中', 'miss'], crit: ['重击！', 'crit'], fumble: ['大失败', 'miss'] }[t.hit] || ['', ''];
            var tok0 = t.id && scene.items[t.id], seeAC = t.ac && (me.gm || (tok0 && tok0.owner && tok0.owner === me.name)); // 目标的 AC 只给 GM 和目标的玩家看
            parts.push(rollBreak(t.attack) + ' <span class="hit-tag ' + HIT[1] + '">' + HIT[0] + '</span>' + (seeAC ? '<span class="tt-hint">对 AC ' + t.ac + '（≥ 即命中）</span>' : ''));
        }
        if (t.saved === 'pending') parts.push('<span class="hit-tag">待掷豁免</span>'); // 手动豁免：等玩家掷
        else if (t.saved) parts.push(t.saved === 'auto' ? '<span class="hit-tag hit">豁免自动失败</span>' :
            '<span class="tt-hint">豁免</span> ' + (t.save ? rollBreak(t.save) : '') + ' <span class="hit-tag ' + (t.saved === 'yes' ? 'miss">成功' : 'hit">失败') + '</span>');
        if (t.damage) parts.push('<span class="tt-hint">伤害</span> ' + rollBreak(t.damage));
        (t.parts || []).forEach(function(p) { parts.push('<span class="tt-hint">＋</span> ' + rollBreak(p)); });
        if (t.amount && r.kind === 'react') parts.push('<b class="amt-heal">减免 ' + t.amount + '</b>');
        else if (t.amount) parts.push('<b class="' + (t.amount < 0 ? 'amt-dmg' : 'amt-heal') + '">' + (t.amount < 0 ? t.amount : '+' + t.amount) + (r.kind === 'temp' ? ' 临时' : '') + '</b>');
        if (t.status) parts.push('<span class="hit-tag crit">' + escapeHtml(t.status) + '</span>');
        if (t.note) parts.push('<span class="tt-hint">' + escapeHtml(t.note) + '</span>');
        if (here && r.kind === 'attack' && e.id) parts.push(reactButtons(e, t));
        if (here) parts.push(fightTargetBtns(e, t, r)); // 专注豁免 / 传奇抗性（tabletop-fight.js）
        h += '<div class="act-target">' + (r.kind === 'react' ? '🛡 ' : '🎯 ') + escapeHtml(t.name) + ' ' + parts.join(" ").replace(/<button /g, '<button data-hit-index="'+hitIndex(e,t)+'" ') + '</div>';
    });
    if (here) h += counterBtns(e, r) + featActBtns(e, r); // 法术反制 / 长柄打击 / 哨兵（tabletop-fight.js）
    else if (e.scene) h += '<div class="tt-hint">（在别的场景结算的，这里不再给后续按钮）</div>';
    if (r.note) h += '<div class="tt-hint">' + escapeHtml(r.note) + '</div>';
    return h + '</div>';
}

// 被命中后的反应：拨挡攻击（伤害含钝穿挥时减免整次攻击的伤害）、直觉闪避（减半）、盾牌术（AC+5 重新判定）
// 只给能控制这个棋子的人（GM / 棋子主人）看，并且角色卡上要有对应的特性 / 法术；每次攻击每个目标限一次
function reactOptions(tok, t) {
    var sh = tok && tok.sheet && sheets[tok.sheet];
    if (!sh || !(t.hit === 'hit' || t.hit === 'crit')) return [];
    var out = [];
    // 拨挡攻击：钝穿挥才能拨；13 级「拨挡能量」任何伤害类型都行（和服务器一致）
    if ((t.phys || classLevel(sh, '武僧') >= 13) && t.amount < 0 && clsOn('hcMonk') && sheetHasEntry(sh, /拨挡|deflect/i)) out.push(['deflect', '拨挡攻击', '用反应减少这次攻击的全部伤害（含魔法部分）：1d10 + 敏捷调整值 + 武僧等级']);
    if (t.amount < 0 && clsOn('hcOther') && sheetHasEntry(sh, /直觉闪避|uncannydodge/i)) out.push(['uncanny', '直觉闪避', '用反应让这次攻击的伤害减半']);
    if (t.hit === 'hit' && shieldAvailable(tok))
        out.push(['shield', '护盾术', '用反应施放护盾术：AC +5，攻击不再命中则这次伤害和状态作废（消耗 1 个一环或更高的法术位）']);
    return out;
}

function hitIndex(e,t) {
    var list=e.act.targets, i=list.indexOf(t);
    return i<0 ? 0 : list.slice(0,i).filter(function(x){return x.id===t.id;}).length;
}
function hitRef(e,t) {
    var i=hitIndex(e,t);
    return e.id + ":" + t.id + (i ? ":hit"+i : "");
}
function shieldAvailable(tok) {
    var sh = tok && sheets[tok.sheet];
    if (!sh || !hintOn('hintReact') || !canReact(tok) || !reactionSlot(tok) || hasStatus(tok, 'shieldspell')) return false;
    var shield = /盾牌术|护盾术|^shield(?:[（(]|$)/i;
    return (sh.spells || []).some(function(s) { return shield.test(String(s.name || '').trim()); }) || sheetHasEntry(sh, shield);
}

function reactionSlot(tok, minimum) {
    var sh=tok && sheets[tok.sheet];
    return sh && (sh.slots||[]).some(function(s){return +s.level>=(minimum || 1) && +s.level<=9 && +s.cur>=1;});
}
function reactButtons(e, t) {
    if (!t.id) return '';
    var tok = scene.items[t.id];
    if (!tok || !mineTok(tok) || !canReact(tok)) return ''; // 只给能用反应的人看；缓慢术 / 反应已用 / 失能时不出
    var ref = hitRef(e,t);
    if (logEntries.some(function(x) { return x.ref === ref; })) return '';
    return reactOptions(tok, t).map(function(o) {
        return '<button class="tt-btn small react-btn" data-react="' + o[0] + '" data-log="' + escapeHtml(e.id) + '" data-tok="' + escapeHtml(t.id) +
            '" data-react-ref="' + escapeHtml(ref) + '" title="' + escapeHtml(o[2]) + '">' + o[1] + '</button>';
    }).join('');
}

function useReaction(b) {
    var d = b.dataset;
    op({ op: 'action.react', hitIndex: +d.hitIndex || 0, text: d.log, target: d.tok, mode: d.react, ids: d.by ? [d.by] : [] });
}

function initAction() {
    $('acPartList').addEventListener('click', onPartListClick);
    $('acPartAdd').addEventListener('click', addPartRow);
    $('acDiceChips').addEventListener('click', onDiceChip);
    ['focusin', 'pointerdown', 'input'].forEach(function(ev) { // 快捷骰加到最近点过 / 改过的伤害框
        $('actDialog').addEventListener(ev, function(e) {
            if (e.target.id === 'acDamage' || (e.target.classList && e.target.classList.contains('ac-pdice'))) dmgFocus = e.target;
        });
    });
    $('actDialog').addEventListener('change', function(e) {
        if (e.target.id === 'acShape' && act) { // 换成环形墙时带出法术写的直径
            if (e.target.value === 'ring' && act.a.area && act.a.area.ringSize) $('acSize').value = act.a.area.ringSize;
            if (hasWidth({ shape: e.target.value }) && !$('acWidth').value) $('acWidth').value = e.target.value === 'line' ? 5 : 1;
        }
        if (e.target.id === 'acKind' || e.target.id === 'acShape' || e.target.id === 'acMastery' || e.target.id === 'acMastered') syncActionDialog();
        if (e.target.id === 'acMastered') masteredSave();
        if ((e.target.id === 'acSlot' || e.target.id==='acVariant') && act) { // 换环阶：自动改成对应的伤害 / 治疗公式和目标数
            act.a.variant=$('acVariant').selectedIndex>0?1:0;
            applySlotLevel(act.a, parseInt($('acSlot').value, 10) || act.a.spellLevel);
            showSpellDetails(act.a);
            if (act.a.ruleName==='降咒'||act.a.ruleName==='高级幻影') $('acConc').checked=act.a.conc;
            if (act.a.ruleName==='灵体卫士') $('acDtype').value=act.a.dtype;
            if (/^(云雾术|困惑术|造水术\/枯水术|造物术|魔邓肯私人密室)$/.test(act.a.ruleName)) $('acSize').value=act.a.area.size;
            $('acDamage').value = act.a.damage || '';
            $('acTargets').value = act.a.targets || 1;
        }
    });
    $('actDialog').addEventListener('click', function(e) { if (e.target === $('actDialog')) closeActionDialog(); });
    $('actDialog').addEventListener('keydown', function(e) {
        if (e.key === 'Escape') { e.preventDefault(); closeActionDialog(); }
        e.stopPropagation();
    });
    $('actionBar').addEventListener('click', onActionBarClick);
    $('actionBar').addEventListener('change',function(e){ if(actionMode && e.target.id==='zoneStage'){setZoneStage(actionMode.act,+e.target.value); renderActionBar();} });
    // GM 把角色卡分配给玩家：卡和关联的棋子都归他
    $('sheetPane').addEventListener('change', function(e) {
        var id = e.target.dataset && e.target.dataset.sheetowner;
        if (!id || !me.gm) return;
        var owner = e.target.value || null;
        op({ op: 'sheet', sheet: { id: id, owner: owner } });
        var toks = sortedItems().filter(function(t) { return t.kind === 'token' && t.sheet === id; });
        if (toks.length) patchItems(toks.map(function(t) { return { id: t.id, owner: owner }; }));
        notice(owner ? '已把角色卡和 ' + toks.length + ' 个棋子分配给 ' + owner : '已取消分配');
    });
    $('actionBar').addEventListener('pointerdown', function(e) { e.stopPropagation(); });
}

// ===== 选目标时的虚线箭头：其他人也能看到谁要对谁出手 =====
// 发送：选目标期间（改目标 / 移动范围时，外加每 2.5 秒心跳）发 fx「aim」{c 施放者, ids 目标, x/y 范围中心, n 行动名}，结束发「aim-end」。
// 暗骰（行动框勾了「暗骰」）和没有施放者的不发。接收方 6 秒没有更新就自动消失。
// 显示：施放者不在自己视野里（迷雾、动态视野、隐藏的怪）整组都不画；看不见的目标、看不见的范围中心也不画（GM 全都看得见）。
var aimSent = null, aimTimer = null, aimLast = 0;
function aimPayload(local) {
    var m = actionMode;
    if (!m || !m.caster || (!local && m.act.hidden) || !scene.items[m.caster.id]) return null;
    var p = { t: 'aim', kind: m.act.kind, c: m.caster.id, ids: Object.keys(m.targets).filter(function(id) { return scene.items[id] && id !== m.caster.id; }).slice(0, 20), n: String(m.act.name || '').slice(0, 20) };
    var shp = m.act.area && m.act.area.shape && (m.locked || m.aim) ? actionShape() : null;
    if (shp && shp.type === 'circle') { p.x = r1(shp.x); p.y = r1(shp.y); }
    else if (m.aim && m.act.area && m.act.area.shape && !m.act.area.self) { p.x = r1(m.aim.x); p.y = r1(m.aim.y); }
    return p;
}
function aimBroadcast(force) {
    var p = aimPayload();
    if (!p) {
        if (aimSent) { sendFx({ t: 'aim-end' }); aimSent = null; }
        clearInterval(aimTimer); aimTimer = null;
        return;
    }
    var key = JSON.stringify(p), now = Date.now();
    if (!force && key === aimSent && now - aimLast < 2500) return;
    if (!force && key !== aimSent && now - aimLast < 120) { // 移动范围时限流
        clearTimeout(aimBroadcast.t);
        aimBroadcast.t = setTimeout(function() { aimBroadcast(true); }, 130);
        return;
    }
    aimSent = key;
    aimLast = now;
    sendFx(p);
    if (!aimTimer) aimTimer = setInterval(function() { aimBroadcast(true); }, 2500);
}

// 这个点我看不看得见（GM 都看得见；玩家：动态视野内且没被迷雾盖住）
function pointSeen(x, y) {
    if (me.gm) return true;
    if (visionActive() && !pointVisible(x, y, computeVision())) return false;
    return !fogCovers(x, y);
}

function drawAimArrow(from, to, rFrom, rTo, color, now) {
    var dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy);
    if (!d) return;
    // 近战相邻时边缘间距不足，箭头向两枚棋子内各延伸一点。
    var head = Math.min(d * 0.4, Math.max(10 / view.s, gridSize() * 0.18));
    var inset = Math.max(0, (rFrom + rTo + head * 2 - d) / 2);
    rFrom = Math.max(0, rFrom - inset);
    rTo = Math.max(0, rTo - inset);
    var ux = dx / d, uy = dy / d, sx = from.x + ux * rFrom, sy = from.y + uy * rFrom, ex = to.x - ux * rTo, ey = to.y - uy * rTo;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(2 / view.s, gridSize() * 0.035);
    ctx.setLineDash([10 / view.s, 7 / view.s]);
    ctx.lineDashOffset = -(now / 40) / view.s; // 虚线朝目标流动
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex - ux * head * 0.8, ey - uy * head * 0.8);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - ux * head - uy * head * 0.55, ey - uy * head + ux * head * 0.55);
    ctx.lineTo(ex - ux * head + uy * head * 0.55, ey - uy * head - ux * head * 0.55);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

function aimRadius(t) { return Math.min(t.w || gridSize(), t.h || gridSize()) / 2; }

// 画一组箭头：施放者 → 每个目标（和范围中心）
function drawAimSet(aim, color, label, now) {
    var c = scene.items[aim.c];
    if (!c || !seeable(c)) return; // 施放者在视野外：整组不显示
    var from = tokenCenter(c), rc = aimRadius(c), n = 0;
    (aim.ids || []).forEach(function(id) {
        var t = scene.items[id];
        if (!t || !seeable(t)) return;
        drawAimArrow(from, tokenCenter(t), rc, aimRadius(t) + 2 / view.s, color, now);
        n++;
    });
    if (isFinite(aim.x) && isFinite(aim.y) && pointSeen(aim.x, aim.y)) {
        drawAimArrow(from, { x: aim.x, y: aim.y }, rc, 6 / view.s, color, now);
        ctx.save();
        ctx.beginPath();
        ctx.arc(aim.x, aim.y, 6 / view.s, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2 / view.s;
        ctx.stroke();
        ctx.restore();
        n++;
    }
    if (label && n) drawLabel(label, from.x, from.y - (c.h || gridSize()) / 2 - 14 / view.s, color, true);
}

// 渲染时调用：别人的（remote.aims）+ 自己正在选的
function drawAims(now) {
    for (var name in remote.aims) {
        var a = remote.aims[name];
        if (now - a.at > 6000) { delete remote.aims[name]; continue; }
        drawAimSet(a, a.color, '🎯 ' + name + (a.n ? '：' + a.n : ''), now);
    }
    var mine = aimPayload(true);
    if (mine) drawAimSet(mine, me.color || '#ffca28', '', now);
}

// 记录里的一次掷骰：骰面 + 调整值 = 总数（如「[16] + 5 = 21」），鼠标停留看原表达式
function rollBreak(r) {
    if (!r) return '';
    if (!(r.terms || []).length) return '<b>' + r.total + '</b>';
    var d = rollDetail(r);
    return '<span class="roll-break" title="' + escapeHtml(r.expr || '') + '">' + d.html + ' = <b class="' + d.cls + '">' + r.total + '</b></span>';
}
