// Run with node scripts/tt-audit/spell-effects.test.js
'use strict';
const assert = require('node:assert/strict');
const {load,rules}=require('./harness');
const tt=load();
assert.equal(tt.errors.length,0);
const spells=new Map(rules('法术.json').map(r=>[r.name,r]));
const cast=tt.get('spellActionFromRule'), scale=tt.get('applySlotLevel');
function at(name,lv,variant=0,level=11){
    const a=cast(spells.get(name),{level},null);
    a.variant=variant;
    scale(a,lv??a.spellLevel);
    return a;
}
const expected={
    云雾术:'180 尺',亡灵召唤术:'骷髅 80',元素召唤术:'HP 100',冰刃:'10d6',动物信使:'360 小时',
    唤起亡灵:'2 木乃伊',困惑术:'35 尺',天界召唤术:'守御者 22',妖精召唤术:'HP 90',巨虫术:'HP 80',
    异怪召唤术:'HP 90',异界誓缚:'366 天',指使术:'直至解除',支配怪物:'8 小时',支配类人:'8 小时',
    支配野兽:'8 小时',构装召唤术:'HP 115',法术无效结界:'8 环',猎人印记:'24 小时',篡改记忆:'任意时间',
    群体暗示术:'366 天',脆弱诅咒:'24 小时',解除魔法:'≤9 环','造水术/枯水术':'90 加仑',造物术:'25 尺',
    邪魔召唤术:'恶魔 95',野兽召唤术:'空中 55',防护法阵:'7 小时',降咒:'直至解除',高级幻影:'无需专注',
    魔邓肯私人密室:'600 尺',龙类召唤术:'HP 90'
};
assert.equal(Object.keys(expected).length,32);
for(const [name,text] of Object.entries(expected)){
    const a=at(name), initial=a.detail;
    for(let l=a.spellLevel;l<=9;l++){
        scale(a,l);
        assert.ok(a.detail && !/undefined|NaN/.test(a.detail),name+l);
    }
    assert.ok(a.detail.includes(text),name+' '+a.detail);
    scale(a,a.spellLevel);
    assert.equal(a.detail,initial,name);
}
for(const [name,limit] of [['降咒',5],['高级幻影',4]]){
    const a=at(name,limit);assert.equal(a.conc,false);
    scale(a,limit-1);assert.equal(a.conc,true);
}
for(const name of ['指使术','降咒','火焰护盾','虹光法墙','虹光喷射']) assert.equal(at(name).damage,'',name);
const stages=a=>tt.get('zoneStages')(tt.get('zoneAct')(a));
const effects=a=>{const body={};tt.get('spellHitEffects')(a,body);return body;};
for(const level of [1,5,11,17]) assert.equal(effects(at('亡者丧钟',0,0,level)).woundedDice,([1,5,11,17].indexOf(level)+1)+'d12');
assert.equal(at('冰刃',5).damage,'1d10');
assert.equal(at('冰刃',5).blast,'6d6');
assert.equal(stages(at('冰墙术',8))[0].damage,'7d6');
assert.equal(stages(at('冰墙术',8))[0].save,'con');
assert.equal(stages(at('哈达之欲',5))[0].damage,'4d6');
assert.equal(stages(at('哈达之欲',5))[1].damage,'2d6');
assert.equal(stages(at('哈达之欲',5,1))[1].damage,'4d6');
assert.equal(at('复仇风暴').half,false);
assert.equal(stages(at('复仇风暴')).map(x=>x.damage).join(),'4d6,10d6,2d6,1d6');
assert.equal(at('巫术箭',3).damage,'4d12');
assert.equal(at('怪影杀手').repeatSave,true);
assert.equal(tt.get('zoneAct')(at('棘墙术',7)).trigType,'挥砍');
assert.equal(at('棘墙术',7).damage,'8d8');
assert.equal(effects(at('浓酸球',8)).status.dot.dice,'5d4');
assert.equal(stages(at('海啸术')).map(x=>x.damage).join(),'5d10,4d10,3d10,2d10,1d10');
assert.equal(at('火焰护盾',4,1).stResist[0],'火焰');
assert.equal(at('灵体卫士',5,1).dtype,'黯蚀');
assert.equal(effects(at('虹光喷射')).prismatic,true);
assert.equal(stages(at('虹光法墙')).map(x=>x.dtype).join(),',火焰,强酸,闪电,毒素,寒冷,,');
assert.equal(at('马友夫强酸箭',5).missHalf,true);
assert.equal(at('马友夫强酸箭',5).damage,'7d4');
assert.equal(effects(at('马友夫强酸箭',5)).status.dot.dice,'5d4');
for(const f of tt.get('FEAT_MODS')){
    if(!f.en)continue;
    const sh={features:[{name:f.en}],featsOff:[f.name]};
    assert.equal(tt.get('sheetHasEntry')(sh,/.+/),false,f.en);
}
console.log('PASS 32 upcasts, 15 multi-effect spells, feat aliases');
