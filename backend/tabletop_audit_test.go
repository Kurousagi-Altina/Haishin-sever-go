package main

import (
	"strings"
	"testing"
)

func TestAuditBehavior(t *testing.T) {
	type obj = map[string]interface{}
	sc := &TTScene{ID: "map", Props: obj{}, Items: map[string]obj{}}
	room := &TTRoom{Active: "map", Scenes: []*TTScene{sc}}
	for _, id := range []string{"caster", "target", "second"} {
		sc.Items[id] = obj{"kind": "token", "id": id, "hp": 99999.0, "hpMax": 99999.0, "ac": 10.0}
	}
	u := ttUser{name: "Tester"}
	run := func(a *TTActionReq) *TTLogEntry {
		if code, msg := room.applyAction(u, true, &ttOpRequest{Op: "action", Act: a}); code != 0 {
			t.Fatal(msg)
		}
		return &room.Log[len(room.Log)-1]
	}
	three := []TTActionTarget{{ID: "target"}, {ID: "target"}, {ID: "target"}}
	target := sc.Items["target"]

	for n := 0; n < 100; n++ {
		before, _ := ttNum(target["hp"])
		a := &TTActionReq{Kind: "auto", Each: true, Damage: "1d4+1", Spell: true, Empower: 1, Targets: three}
		r := run(a).Act
		if a.empowered > 1 {
			t.Fatal(a.empowered)
		}
		if len(r.Targets) != 3 || r.Roll != nil {
			t.Fatal("missiles", r)
		}
		total := 0
		for i, h := range r.Targets {
			if h.Damage == nil || i > 0 && h.Damage == r.Targets[i-1].Damage {
				t.Fatal("shared damage")
			}
			total += h.Damage.Total
		}
		after, _ := ttNum(target["hp"])
		if int(before-after) != total {
			t.Fatal("HP", before, after, total)
		}
	}
	max := 0
	for n := 0; n < 100; n++ {
		r := run(&TTActionReq{Kind: "attack", Attack: "+20", Damage: "2d6", Spell: true, Empower: 1, Targets: three}).Act
		count := 0
		for _, h := range r.Targets {
			if strings.Contains(h.Note, "重掷") {
				count++
			}
		}
		if count > max {
			max = count
		}
	}
	if max > 1 {
		t.Fatal("rerolls", max)
	}
	for _, manual := range []bool{false, true} {
		target["manualSave"] = manual
		force := "no"
		if manual {
			force = ""
		}
		r := run(&TTActionReq{Kind: "save", Save: "wis", DC: 18, Spell: true, Concentration: true, Caster: "caster", Name: "缓慢术", Status: obj{"id": "slowspell", "name": "缓慢"}, Targets: []TTActionTarget{{ID: "target", Forced: force}}})
		if manual {
			if code, msg := room.resolveManualSave(u, true, r.ID, "target", "no"); code != 0 {
				t.Fatal(msg)
			}
		}
		if !ttStatusIDs(target)["slowspell"] {
			t.Fatal("missing slow")
		}
		room.endConc(sc, "caster", nil)
		if ttStatusIDs(target)["slowspell"] {
			t.Fatal("orphan slow", manual)
		}
	}

	late := run(&TTActionReq{Kind: "save", Save: "wis", DC: 18, Spell: true, Concentration: true, Caster: "caster", Name: "缓慢术", Status: obj{"id": "slowspell", "name": "缓慢"}, Targets: three}).ID
	run(&TTActionReq{Kind: "effect", Concentration: true, Caster: "caster", Name: "缓慢术"})
	if code, _ := room.resolveManualSave(u, true, late, "target", "no"); code == 0 {
		t.Fatal("new cast accepted old save")
	}
	target["manualSave"] = false
	target["sheet"] = "sh"
	target["ac"] = 15.0
	target["hp"] = 80.0
	target["hpMax"] = 100.0
	slot := obj{"level": "2", "cur": "0", "max": "2"}
	room.Sheets = map[string]obj{"sh": {"id": "sh", "spells": []any{obj{"name": "护盾术"}, obj{"name": "吸收元素"}}, "slots": []any{obj{"level": "1", "cur": "0"}, slot}}}
	shield := newLogEntry("action", u.name)
	shield.Act = &TTActionResult{Kind: "attack", Targets: []*TTActionHit{{ID: "target", Hit: "hit", Amount: -6, Attack: &TTDiceResult{Total: 17}}, {ID: "target", Hit: "miss"}}}
	room.addLog(shield)
	react := func(i int) int {
		code, _ := room.reactAction(u, true, shield.ID, "target", "shield", "", "", i)
		return code
	}
	if react(0) == 0 || target["hp"] != 80.0 {
		t.Fatal("no slots")
	}
	slot["cur"] = "2"
	attack := shield.Act.Targets[0].Attack
	attack.Terms = []TTDiceTerm{{Sides: 20, Rolls: []TTDieRoll{{Value: 20}}}}
	if react(0) == 0 || slot["cur"] != "2" {
		t.Fatal("natural 20")
	}
	attack.Terms = nil
	if react(1) == 0 || react(0) != 0 || react(0) == 0 || slot["cur"] != "1" || target["hp"] != 86.0 {
		t.Fatal("shield", slot, target)
	}
	delete(target, "econ")
	burn := run(&TTActionReq{Kind: "auto", Damage: "6", DamageType: "火焰", Targets: three[:1]})
	if code, msg := room.reactAction(u, true, burn.ID, "target", "absorb", "", "", 0); code != 0 || slot["cur"] != "0" {
		t.Fatal("absorb", msg, slot)
	}
	sc.Props["combat"] = obj{"round": 1, "turn": "caster"}
	sc.Items["caster"]["savageTurn"] = "1:caster"
	act := &TTActionReq{Kind: "attack", Caster: "caster", Savage: true, Attack: "+20", Damage: "1d6", Targets: three}
	run(act)
	if act.Savage {
		t.Fatal("second savage")
	}
	fail := []TTActionTarget{{ID: "target", Forced: "no"}, {ID: "second", Forced: "yes"}}
	acid := run(&TTActionReq{Kind: "save", Save: "dex", Damage: "10d4", Half: true, Targets: fail, Status: obj{"id": "acidlate", "name": "余酸", "dot": obj{"dice": "5d4", "type": "强酸", "when": "end", "once": true}}})
	if acid.Act.Targets[1].Status != "" || !ttStatusIDs(target)["acidlate"] {
		t.Fatal("acid")
	}
	dot := &ttOpRequest{Op: "fight.dot", IDs: []string{"target"}, Text: "余酸"}
	if code, msg := room.applyFight(u, true, dot); code != 0 {
		t.Fatal(msg)
	}
	if code, _ := room.applyFight(u, true, dot); code == 0 {
		t.Fatal("double acid")
	}
	sc.Items["second"]["hp"] = 99999.0
	toll := run(&TTActionReq{Kind: "save", Save: "wis", Damage: "3d8", WoundedDice: "3d12", Targets: fail})
	if toll.Act.Targets[0].Damage.Expr != "3d12" || toll.Act.Targets[1].Damage.Expr != "3d8" {
		t.Fatal("toll")
	}
	for i := 0; i < 25; i++ {
		spray := run(&TTActionReq{Kind: "save", Save: "dex", Half: true, Prismatic: true, Targets: fail})
		if spray.Act.Targets[1].Status != "" {
			t.Fatal("status on success")
		}
	}
	// Identical sources remain distinct after replaying a save from the log.
	target["status"] = []any{obj{"id": "concentration", "name": "专注"}}
	target["hp"] = 100.0
	hitlog := run(&TTActionReq{Kind: "auto", Damage: "1", Each: true, Targets: three}).ID
	save := &ttOpRequest{Op: "fight.save", Mode: "conc", Text: hitlog, IDs: []string{"target"}, DC: 10}
	for i := 0; i < 3; i++ {
		target["status"] = []any{obj{"id": "concentration", "name": "专注"}}
		save.HitIndex = i
		if code, msg := room.applyFight(u, true, save); code != 0 {
			t.Fatal(msg, room.Log[len(room.Log)-1].Act.Targets[i])
		}
		target["status"] = []any{obj{"id": "concentration", "name": "专注"}}
		if code, _ := room.applyFight(u, true, save); code == 0 {
			t.Fatal("duplicate save")
		}
	}
	if ttSheetHas(obj{"features": []any{obj{"name": "Great Weapon Master"}}, "featsOff": []any{"巨武器大师"}}, "greatweaponmaster") {
		t.Fatal("disabled")
	}
}
