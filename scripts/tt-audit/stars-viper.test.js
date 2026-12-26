'use strict';
// node scripts/tt-audit/stars-viper.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./harness');
const viper = JSON.parse(fs.readFileSync(path.join(__dirname, '../../dnd/rules/03-战役设定/被遗忘的国度/法术.json'), 'utf8'))
    .entries.find(r => r.name === '希伦的剧毒灵蛇');

function setup(level) {
    const tt = load();
    const tok = { id:'t', kind:'token', sheet:'s', init:15, res:[{name:'荒野变形', cur:2, max:2}], status:[] };
    const sh = { id:'s', name:'测试', kind:'pc', class:'德鲁伊', level, subclass:'星辰结社',
        features:[{name:'星耀形态', text:''}, {name:'宇宙预兆'}], spells:[{name:viper.name, level:3}], casting:[{ability:'感知', atk:'+7'}] };
    const result = { sh, tok, spent:[], call:(name, ...args) => tt.get(name)(...args) };
    Object.assign(tt.ctx, { me:{gm:true}, sheets:{s:sh}, sheetView:{tokenId:'t'},
        scene:{items:{t:tok}, props:{combat:{turn:'t'}}}, queueItems(){}, renderSelPanel(){}, renderCombatHud(){},
        notice(){}, refreshReactionHints(){}, econAfterAction(a){result.spent.push(a.cost);},
        openActionDialog(a){result.action=a;}, ttAsk(o){result.ask=o;return Promise.resolve(result.choice);},
        ruleSpell:async () => null });
    return result;
}

async function main() {
    for (const level of [3,6,9,10,14]) {
        const r = setup(level), {call,tok,sh} = r;
        assert.match(call('sheetHtml',sh,false), /选星座/);
        assert.equal(call('hasPortent',sh),false);
        assert.equal(call('hasPortent',{class:'法师',level:6,features:[{name:'预兆'}]}),true);
        assert.equal(call('starryChoices',tok,sh).length,3);
        call('cxSelAct','cx-dr-star-dragon',['t']);
        assert.equal(tok.res[0].cur,1);
        assert.equal(call('starryOf',tok).form,'dragon');
        call('starryOf',tok).rounds=19;
        const free = level >= 10;
        r.choice = free ? 'cx-dr-swap-archer' : 'cx-dr-star-archer';
        assert.ok(call('classRowHtml',tok).includes(r.choice));
        call('castFromSheet',sh,{kind:'feat',idx:0});
        await Promise.resolve();
        assert.equal(r.ask.choices.length,2);
        assert.equal(tok.status.length,1);
        const star = call('starryOf',tok);
        assert.equal(star.form,'archer');
        assert.equal(star.rounds,free ? 19 : 100);
        assert.equal(tok.res[0].cur,free ? 1 : 0);
        assert.deepEqual(r.spent,free ? ['b'] : ['b','b']);
        assert.equal(call('spendTake').length,0);
        if (level >= 14) assert.equal(star.resist.length,3);
        if (free) {
            assert.equal(r.action,undefined);
            tok.res[0].cur=0;
            call('cxSelAct','cx-dr-swap-chalice',['t']);
            assert.equal(call('starryOf',tok).form,'chalice');
        } else {
            assert.equal(r.action.cost,'n');
            call('cxSelAct','cx-dr-swap-chalice',['t']);
            call('cxSelAct','cx-dr-star-chalice',['t']);
            assert.equal(call('starryOf',tok).form,'archer');
            assert.equal(tok.res[0].cur,0);
        }
    }
    const r = setup(6), {call,tok,sh} = r;
    assert.equal(call('starryChoices',tok,{...sh, level:2}).length,0);
    assert.equal(call('starryChoices',tok,{...sh, subclass:'月亮结社', features:[]}).length,0);
    sh.actSaves = {['spell|'+viper.name]:{kind:'attack',damage:'1d6',status:'poisoned'}};
    sh.slots = [{level:3,cur:0,max:3},{level:4,cur:1,max:1}];
    call('castFromSheet',sh,{kind:'spell',idx:0});
    await Promise.resolve();
    assert.equal(r.action.kind,'temp');
    assert.equal(call('keepGet',r.action),null);
    assert.equal(r.action.damage,'20');
    assert.equal(r.action.useSlot,true);
    assert.ok(call('isViperSpell','剧毒灵蛇'));
    assert.ok(call('isViperSpell',"Syluné's Viper"));
    const a = call('spellActionFromRule',viper,sh,sh.spells[0]);
    assert.equal(a.kind,'temp');
    assert.equal(a.cost,'b');
    assert.ok(a.selfOnly && !a.conc && !a.attack && !a.spellAttack);
    assert.equal(a.status,'viper');
    assert.equal(a.rounds,600);
    assert.equal(a.damage,'15');
    for (const lv of [3,4,5,6,7,8,9,3]) {
        call('applySlotLevel',a,lv);
        assert.equal(a.damage,String(5*lv));
        const cast = {status:{id:a.status}};
        call('spellHitEffects',a,cast);
        assert.equal(cast.status.slotLevel,lv);
        tok.status=[cast.status];
        tok.hpTemp=1;
        assert.match(call('classRowHtml',tok), /cx-viper-bite/);
        assert.match(call('sheetHtml',sh,false), /data-act="viper-bite" title=/);
        call('cxSelAct','cx-viper-bite',['t']);
        const bite = r.action;
        assert.equal(bite.kind,'attack');
        assert.equal(bite.attack,'+7');
        assert.equal(bite.cost,'a');
        assert.equal(bite.range,50);
        assert.equal(bite.targets,1);
        assert.equal(bite.damage,(lv-2)+'d6');
        assert.equal(bite.dtype,'力场');
        assert.ok(bite.spellAttack && bite.isSpell && !bite.save && !bite.useSlot && !bite.spellLevel);
        const hit = {status:call('statusWithTurnEffects',{id:bite.status,...call('statusGroupExtras',bite)},bite)};
        call('spellHitEffects',bite,hit);
        assert.equal(hit.viperBite,lv);
        assert.equal(hit.status.id,'poisoned');
        assert.equal(hit.status.also[0].id,'incapacitated');
        assert.equal(hit.status.dep,true);
        assert.equal(hit.status.exp.when,'start');
        tok.hpTemp=0;
        assert.doesNotMatch(call('classRowHtml',tok), /cx-viper-bite/);
        assert.match(call('sheetHtml',sh,false), /data-act="viper-bite" style="display:none"/);
    }
    console.log('PASS 星耀形态选座、付费重开与免费换座，剧毒灵蛇施放、升环、撕咬与状态依附');
}
main().catch(err => { console.error(err); process.exitCode=1; });
