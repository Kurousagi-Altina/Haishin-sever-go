package main

import "testing"

func TestViperCastAndBite(t *testing.T) {
	type obj = map[string]interface{}
	caster := obj{"id": "src", "kind": "token", "hpMax": 40.0, "hp": 40.0}
	target := obj{"id": "dst", "kind": "token", "hpMax": 999.0, "hp": 999.0, "ac": 10.0, "sheet": "enemy"}
	combat := obj{"round": 1, "turn": "src"}
	sc := &TTScene{ID: "map", Items: map[string]obj{"src": caster, "dst": target}, Props: obj{"combat": combat}}
	room := &TTRoom{Active: sc.ID, Scenes: []*TTScene{sc}, Sheets: map[string]obj{"enemy": {"kind": "monster"}}}
	u := ttUser{name: "GM"}
	run := func(a *TTActionReq) TTLogEntry {
		t.Helper()
		if code, msg := room.applyAction(u, true, &ttOpRequest{Op: "action", Act: a}); code != 0 {
			t.Fatal(msg)
		}
		return room.Log[len(room.Log)-1]
	}
	invalid := func(a *TTActionReq) {
		t.Helper()
		if code, _ := room.applyAction(u, true, &ttOpRequest{Op: "action", Act: a}); code == 0 {
			t.Fatalf("unexpectedly accepted %s", a.Name)
		}
	}
	cast := &TTActionReq{Name: "希伦的剧毒灵蛇", Caster: "src", Kind: "temp", Spell: true, SlotLevel: 4,
		Damage: "20", Targets: []TTActionTarget{{ID: "src"}}, Status: obj{"id": "viper", "name": "剧毒灵蛇", "slotLevel": 4, "rounds": 600}}
	bite := &TTActionReq{Name: "毒牙撕咬", Caster: "src", Kind: "attack", Spell: true, ViperBite: 4,
		Attack: "+10", Damage: "2d6", DamageType: "力场", Targets: []TTActionTarget{{ID: "dst"}},
		Status: obj{"id": "poisoned", "name": "中毒", "dep": true, "exp": obj{"when": "start"},
			"also": []interface{}{obj{"id": "incapacitated", "name": "失能"}}}}
	invalid(bite)
	cast.Targets[0].ID = "dst"
	invalid(cast)
	cast.Targets[0].ID = "src"
	ttAddStatus(caster, obj{"id": "concentration", "name": "专注"})
	if e := run(cast); e.Act.SlotLevel != 4 || e.Act.Ongoing || ttViperLevel(caster) != 4 || caster["hpTemp"] != 20.0 || !ttStatusIDs(caster)["concentration"] {
		t.Fatal("initial cast", caster, e.Act)
	}
	caster["hpTemp"] = 25.0
	cast.SlotLevel = 0
	run(cast)
	if ttViperLevel(caster) != 4 || caster["hpTemp"] != 25.0 {
		t.Fatal("free cast with existing temporary HP", caster)
	}
	bite.ViperBite = 3
	invalid(bite)
	bite.ViperBite = 4

	// Natural 1 and 20 override AC. Retry only when those rolls defeat the intended test.
	check := func(wantHit, immune bool) {
		t.Helper()
		target["ac"] = 10.0
		if !wantHit {
			target["ac"] = 40.0
		}
		for i := 0; i < 25; i++ {
			delete(target, "status")
			ttAddStatus(target, obj{"id": "concentration", "name": "专注"})
			before := target["hp"].(float64)
			e := run(bite)
			h := e.Act.Targets[0]
			hit := h.Hit == "hit" || h.Hit == "crit"
			if !e.Act.Ongoing || e.Act.SlotLevel != 0 || e.Act.Melee || h.Saved != "" || (target["hp"].(float64) < before) != hit {
				t.Fatal("bite resolution", e.Act, h)
			}
			ids := ttStatusIDs(target)
			affected := hit && !immune
			if ids["poisoned"] != affected || ids["incapacitated"] != affected || ids["concentration"] == affected {
				t.Fatal("condition dependency", h, target)
			}
			if hit == wantHit {
				return
			}
		}
		t.Fatal("no matching attack roll")
	}
	check(false, false)
	check(true, false)
	room.expireBySource(sc, "src", "end")
	room.expireBySource(sc, "dst", "start")
	if !ttStatusIDs(target)["incapacitated"] {
		t.Fatal("ended before caster's turn")
	}
	combat["round"] = 2
	room.expireBySource(sc, "src", "start")
	if len(ttStatusList(target)) != 0 {
		t.Fatal("did not expire", target)
	}
	check(true, false)
	ttRemoveStatusNamed(target, "中毒")
	if ttStatusIDs(target)["incapacitated"] {
		t.Fatal("incapacitated after poison removed")
	}
	room.Sheets["enemy"]["props"] = []interface{}{obj{"label": "状态免疫", "value": "中毒"}}
	check(true, true)

	ttApplyHP(caster, -24)
	if ttViperLevel(caster) != 4 {
		t.Fatal("lost viper too early")
	}
	e := run(&TTActionReq{Kind: "auto", Damage: "3", Targets: []TTActionTarget{{ID: "src"}}})
	if ttStatusIDs(caster)["viper"] {
		t.Fatal("viper survived loss of temporary HP")
	}
	invalid(bite)
	if _, ok := room.reduceHit(caster, e.ID, 3, 0, false); !ok || ttViperLevel(caster) != 4 {
		t.Fatal("damage reduction failed to restore viper", caster)
	}
	sheetToToken(obj{"hp": obj{"cur": 40, "max": 40, "temp": 0}}, caster, "pc")
	caster["hpTemp"] = 10.0
	invalid(bite)
	run(cast)
	ttStatusByName(caster, "剧毒灵蛇")["rounds"] = 1
	room.tickStatus(caster)
	invalid(bite)
}
