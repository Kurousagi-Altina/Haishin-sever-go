// PHB 2024. These effects depend on slot level, form or turn, independently of the initial damage.
var summonStats = {
    野兽召唤术:[11,30,5], 亡灵召唤术:[11,30,10], 妖精召唤术:[12,30,10], 异怪召唤术:[11,40,10],
    元素召唤术:[11,50,10], 构装召唤术:[13,40,15], 巨虫术:[11,30,10], 天界召唤术:[11,40,10],
    龙类召唤术:[14,50,10], 邪魔召唤术:[12,50,15]
};
function isViperSpell(name) {
    return /^(?:(?:希伦的)?剧毒灵蛇|sylun[eé]['’]s\s+viper)$/i.test(String(name || '').trim());
}
// 规则数据同时列出召唤和撕咬。只有召唤是施法，旧版数据也按这两步处理。
function viperCastRule(r) {
    return { name:'希伦的剧毒灵蛇', level:3, school:'咒法', source:r && r.source, castingTime:{unit:'bonus'},
        range:{type:'self'}, tempHp:'15', upcast:{from:3, perLevelFlat:5} };
}
function viperLevel(tok) {
    if (!tok || !(num(tok.hpTemp, 0) > 0)) return 0;
    var st = statusList(tok).find(function(s) { return s.id === 'viper'; });
    return st && st.slotLevel >= 3 && st.slotLevel <= 9 ? +st.slotLevel : 0;
}
function openViperBite(tok, sh) {
    var lv = viperLevel(tok);
    if (!lv || !sh || tok.sheet !== sh.id || !canEdit(tok)) return notice('请先用自己的棋子召唤剧毒灵蛇', true);
    openActionDialog(cxBase({ name:'剧毒灵蛇·毒牙撕咬', kind:'attack', cost:'a', range:50, viperBite:lv,
        attack:normBonus((sheetCasting(sh) || {}).atk) || '+0', damage:(lv-2)+'d6', dtype:'力场',
        isSpell:true, spellAttack:true, magic:true, school:'咒法',
        status:'poisoned', also:['incapacitated'], stDep:true, until:'srcStart',
        scaleNote:lv+' 环灵蛇 · 魔法动作，不再扣法术位。命中后中毒至你下回合开始，此次中毒期间同时失能。'
    }), tok, sh);
}
function spellDetails(a, lv) {
    var name = a.ruleName, n = lv - a.spellLevel, area = a.area, s = summonStats[name];
    if (Array.isArray(s)) {
        var hp = s[1] + n*s[2], ac = s[0]+lv;
        var hitPoints = {野兽召唤术:'空中 '+(hp-10)+'，陆地或水中 '+hp, 亡灵召唤术:'骷髅 '+(hp-10)+'，其他 '+hp,
            邪魔召唤术:'恶魔 '+hp+'，魔鬼 '+(hp-10)+'，尤格罗斯魔 '+(hp+10)};
        return '随从卡按 '+lv+' 环填写，AC '+ac+(name==='天界召唤术'?'（守御者 '+(ac+2)+'）':'')+
            '，HP '+(hitPoints[name]||hp)+'，多重攻击 '+Math.floor(lv/2)+' 次'+(name==='龙类召唤术'?'，另有吐息':'');
    }
    switch(name) {
    case '希伦的剧毒灵蛇':
        a.status='viper'; a.rounds=600; a.selfOnly=true;
        a.damage=String(15+5*n);
        return '获得 '+a.damage+' 点临时生命，攀爬速度等于自身速度。持续 1 小时，临时生命耗尽时提前结束。点「毒牙撕咬」进行 50 尺远程法术攻击（'+(1+n)+'d6 力场）。';
    case '云雾术': area.size=20*lv; return '半径 '+area.size+' 尺';
    case '困惑术': area.size=10+5*n; return '半径 '+area.size+' 尺';
    case '造水术/枯水术': area.size=30+5*n; return 10*lv+' 加仑，或边长 '+area.size+' 尺的立方体';
    case '造物术': area.size=5+5*n; return '最大边长 '+area.size+' 尺';
    case '魔邓肯私人密室': area.shape='cube'; area.size=100*(1+n); return '最大边长 '+area.size+' 尺，可调小';
    case '降咒':
        a.conc=lv<5; a.damage=''; a.dtype='';
        return ['专注 1 分钟','专注 10 分钟','8 小时','8 小时','24 小时','24 小时','直至解除'][n]+'。选择诅咒效果。额外 1d8 黯蚀仅在选择增伤且之后造成伤害时另算';
    case '高级幻影': a.conc=lv<4; return a.conc?'专注 10 分钟':'无需专注，直至解除';
    case '脆弱诅咒': return '专注 '+(lv===2?4:lv<3?1:lv<5?8:24)+' 小时';
    case '猎人印记': return '专注 '+(lv<3?1:lv<5?8:24)+' 小时';
    case '支配类人': case '支配野兽': return '专注 '+['1 分钟','10 分钟','1 小时','8 小时'][Math.min(3,n)];
    case '支配怪物': return '专注 '+(n?8:1)+' 小时';
    case '动物信使': return '持续 '+(24+n*48)+' 小时';
    case '防护法阵': return '持续 '+(n+1)+' 小时。跨越边界时才进行相应豁免';
    case '异界誓缚': return '持续 '+[1,10,30,180,366][n]+' 天';
    case '指使术': a.damage=''; a.dtype=''; return (lv===9?'直至解除':lv>=7?'365 天':'30 天')+'。违令时另受 5d10 心灵，每日最多一次';
    case '群体暗示术': return '持续 '+[1,10,30,366][n]+' 天';
    case '篡改记忆': return '可追溯 '+['24 小时','7 天','30 天','365 天','任意时间'][n];
    case '解除魔法': return '自动解除 ≤'+lv+' 环，较高环逐项检定 DC 10 + 对方法术环阶';
    case '法术无效结界': return '阻挡 '+(lv-1)+' 环及以下法术';
    case '唤起亡灵': return ['3 食尸鬼','4 食尸鬼','5 食尸鬼或 2 妖鬼/尸妖','6 食尸鬼、3 妖鬼/尸妖或 2 木乃伊'][n];
    case '亡者丧钟': a.woundedDice=a.damage.replace('d8','d12'); return '缺血目标改掷 '+a.woundedDice+'，以结算时生命值为准';
    case '冰刃': a.blast=(2+n)+'d6'; return '无论命中与否，随后对目标及周围 5 尺确认敏捷豁免，失败受 '+a.blast+' 寒冷';
    case '马友夫强酸箭': a.missHalf=true; a.lateDice=(2+n)+'d4'; return '未中仅首段半伤。命中后目标下回合末再受 '+a.lateDice+' 强酸';
    case '浓酸球': a.lateDice='5d4'; return '成功仅首段半伤。失败者下回合末再受 5d4 强酸';
    case '怪影杀手': a.choose=true; a.repeatSave=true; return '自选目标，恐慌者回合末感知豁免失败再受 5d10 心灵，成功解除';
    case '巫术箭': return '后续回合可用附赠动作续电 1d12，首击未中也可以。超距或完全掩护终止';
    case '冰墙术': return '冰墙破坏后，首次穿越寒气另作体质豁免，'+(5+n)+'d6 寒冷，成功半伤';
    case '棘墙术': return '成墙穿刺，后续进入或结束回合改为挥砍，每回合一次';
    case '复仇风暴': a.half=false; return '后续回合开始时点区域结算，按轮次选择。第 3 轮选六个不同目标';
    case '海啸术': a.oncePerTurn=true; return '后续回合手动移动水墙 50 尺，选择轮次。只选巨型及以下，力量成功不受伤';
    case '火焰护盾':
        a.kind='effect'; a.damage=''; a.dtype=''; a.selfOnly=true; a.status='fireshield'; a.rounds=100;
        a.stResist=[a.variant?'火焰':'寒冷']; return '抗'+a.stResist[0]+'。5 尺内近战命中后用战报按钮反伤 2d8';
    case '哈达之欲':
        a.zoneWhen='se'; a.status=''; a.damage=(2+(a.variant?0:n))+'d6'; a.acidDice=(2+(a.variant?n:0))+'d6';
        return '区内目盲手动处理。开始自动 '+a.damage+' 寒冷，结束敏捷失败 '+a.acidDice+' 强酸';
    case '灵体卫士': a.dtype=a.variant?'黯蚀':'光耀'; a.choose=true; return '指定豁免者，其他生物区内速度减半。每回合至多受伤一次';
    case '虹光喷射': a.damage=''; a.dtype=''; a.status=''; a.rays=true; return '逐目标掷 d8，8 为两束。靛色后续体质三成解除、三败石化。紫色下回合初感知失败传送，后续手动处理';
    case '虹光法墙':
        a.noCast=true; a.status=''; a.damage=''; a.dtype=''; a.half=false;
        return '墙覆盖生物则施法无效。近墙目盲或依次穿过尚存各层时点区域选择。靛、紫后续手动处理';
    }
    return '';
}
function refreshSpellDetails(a) {
    if (!a.ruleName) return;
    a.detail=spellDetails(a,a.slotLevel);
}
var spellVariants={火焰护盾:['暖盾 · 抗寒','冷盾 · 抗火'],灵体卫士:['善良或中立 · 光耀','邪恶 · 黯蚀'],哈达之欲:['强化寒冷','强化强酸']};
function showSpellDetails(a) {
    var choices=spellVariants[a.ruleName], sel=$('acVariant');
    sel.style.display=Array.isArray(choices)?'':'none';
    if(Array.isArray(choices)) {
        sel.innerHTML=choices.map(function(s){return '<option>'+s+'</option>';}).join('');
        sel.selectedIndex=a.variant||0;
    }
    $('acScaleNote').textContent=[a.detail,a.scaleNote].filter(Boolean).join(' · ');
}
function spellHitEffects(a,body) {
    if (a.ruleName==='希伦的剧毒灵蛇' && body.status && body.status.id==='viper') body.status.slotLevel=a.slotLevel;
    if (a.viperBite) body.viperBite=a.viperBite;
    if(a.kind==='save' && a.rays) body.prismatic=true;
    if(a.kind==='save' && a.woundedDice && /^([1-4])d8$/.test(a.damage)) body.woundedDice=a.damage.replace('d8','d12');
    if(a.lateDice && (a.kind==='attack'||a.kind==='save') && !body.status)
        body.status={id:'acidlate',name:a.ruleName+'余酸',dot:{when:'end',type:'强酸',dice:a.lateDice,once:true}};
    if(a.ruleName==='怪影杀手' && body.status && body.status.save) body.status.save.weird=true;
}
function spellFollowup(a,ids,caster,sh) {
    if(!a.blast || a.kind!=='attack' || !ids.length) return;
    var target=scene.items[ids[0]], casting=sheetCasting(sh);
    if(!target) return;
    var blast=cxBase({name:'冰刃（爆炸）',kind:'save',save:'dex',dc:a.dc||+(casting&&casting.dc)||0,damage:a.blast,dtype:'寒冷',magic:true,
        area:{shape:'circle',size:5,width:5},scaleNote:'中心为原目标，包含目标及周围 5 尺的所有生物，确认后结算，不再扣位'});
    openActionDialog(blast,caster,sh);
    $('acHidden').checked=!!a.hidden;
    act.presetTargets=[target.id];
    blast.centerId=target.id;
}
function zoneStages(a) {
    var auto=function(label,damage,dtype){return {label:label,kind:'auto',damage:damage,dtype:dtype,status:'',save:'',half:false};};
    var save=function(label,damage,dtype,ab,half,status){return {label:label,kind:'save',damage:damage,dtype:dtype,save:ab,half:half,status:status||''};};
    switch(a.ruleName) {
    case '冰墙术': return [save('穿过破损处寒气',(5+a.slotLevel-6)+'d6','寒冷','con',true)];
    case '哈达之欲': return [auto('回合开始',a.damage,'寒冷'),save('回合结束',a.acidDice,'强酸','dex',false)];
    case '复仇风暴': return [auto('第 2 轮','4d6','强酸'),save('第 3 轮 · 选六个不同目标','10d6','闪电','dex',true),auto('第 4 轮','2d6','钝击'),auto('第 5–10 轮','1d6','寒冷')];
    case '海啸术': return [5,4,3,2,1].map(function(d){return save('第 '+(7-d)+' 轮',d+'d10','钝击','str',false);});
    case '虹光法墙':
        return [save('20 尺内目盲','','','con',false,'blinded')].concat(['火焰','强酸','闪电','毒素','寒冷'].map(function(t,i){
            return save('第 '+(i+1)+' 层','12d6',t,'dex',true);
        }),[save('第 6 层 · 束缚','','','dex',false,'restrained'),save('第 7 层 · 目盲','','','dex',false,'blinded')]);
    }
}
function setZoneStage(a,i) {
    var s=a.stages[i];
    if(!s) return;
    Object.assign(a,s);
    a.stage=i; a.name=a.ruleName+'（'+s.label+'）';
    a.rounds=a.ruleName==='虹光法墙' && !i?10:0;
}
function zoneStagePicker(a) {
    if(!a.stages || a.stages.length<2) return '';
    return '<select class="tt-select" id="zoneStage">'+a.stages.map(function(s,i){
        return '<option value="'+i+'"'+(i===a.stage?' selected':'')+'>'+s.label+' '+s.damage+s.dtype+'</option>';
    }).join('')+'</select>';
}

// War log triggers keep the same caster and target and never consume another slot.
function ongoingSpell(e,t) {
    var r=e.act, c=scene.items[r.casterId], tok=scene.items[t.id];
    if(!tok || !c || r.kind!=='attack') return;
    if (r.name==='巫术箭' && canEdit(c) && creatureDist(c,tok)<=60 &&
        statusList(c).some(function(s){return s.id==='concentration' && s.castId===e.id;}))
        return {caster:c,target:tok,name:'巫术箭（续电）',cost:'b',damage:'1d12',dtype:'闪电',key:c.id+':bolt:'+turnKey()};
    var shield=statusList(tok).find(function(s){return s.id==='fireshield';});
    if(shield && canEdit(tok) && r.melee && /^(hit|crit)$/.test(t.hit) && creatureDist(c,tok)<=5)
        return {caster:tok,target:c,name:'火焰护盾（反伤）',cost:'n',damage:'2d8',dtype:(shield.resist||[])[0]==='火焰'?'寒冷':'火焰',key:hitRef(e,t)+':shield'};
}
function ongoingSpellBtn(e,t) {
    var x=ongoingSpell(e,t);
    if(!x || masteryDone[x.key]) return '';
    return '<button class="tt-btn small" data-ongoing="'+escapeHtml(e.id)+'" data-pos="'+e.act.targets.indexOf(t)+'">'+x.name+x.damage+x.dtype+'</button>';
}
function useOngoingSpell(d) {
    var e=logEntries.find(function(x){return x.id===d.ongoing;});
    var x=e && e.act && e.act.targets[d.pos] && ongoingSpell(e,e.act.targets[d.pos]);
    if(!x || masteryDone[x.key]) return notice('触发条件已变化或本次已经结算',true);
    openActionDialog(cxBase({name:x.name,kind:'auto',damage:x.damage,dtype:x.dtype,magic:true,cost:x.cost,
        afterOk:function(){masteryDone[x.key]=true;}}),x.caster,sheets[x.caster.sheet]);
    act.presetTargets=[x.target.id];
}
