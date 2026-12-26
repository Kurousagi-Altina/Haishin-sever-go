package main

import "testing"

func TestHiddenTokenInitiative(t *testing.T) {
	type obj = map[string]interface{}
	sc := &TTScene{ID: "map", Props: obj{}, Items: map[string]obj{
		"old": {"kind": "token", "hidden": true, "init": 20.0, "initMod": 3.0},
		"one": {"kind": "token", "init": 16.0},
		"two": {"kind": "token", "init": 12.0, "initHidden": true},
	}}
	sc.Props["combat"] = ttCombatState(1, obj{"id": "old", "init": 20.0})
	room := &TTRoom{Active: "map", Scenes: []*TTScene{sc}}
	room.normalize()
	if state := sc.Props["combat"].(obj); state["turn"] != "one" {
		t.Fatal("restored a hidden token as current actor")
	}
	u := ttUser{name: "GM"}
	apply := func(req *ttOpRequest) {
		t.Helper()
		if code, msg := room.apply(u, true, req); code != 0 {
			t.Fatal(msg)
		}
	}
	apply(&ttOpRequest{Op: "items", Items: []obj{
		{"id": "old", "init": 10.0, "initRolled": true},
		{"id": "new", "kind": "token", "hidden": true, "init": 0.0},
	}})
	for _, id := range []string{"old", "new"} {
		if _, ok := sc.Items[id]["init"]; ok {
			t.Fatalf("hidden token %s entered initiative", id)
		}
	}
	if code, _ := room.apply(u, true, &ttOpRequest{Op: "init", Action: "roll", IDs: []string{"old", "new"}}); code == 0 {
		t.Fatal("rolled initiative for hidden tokens")
	}
	apply(&ttOpRequest{Op: "items", Items: []obj{{"id": "one", "hidden": true}}})
	if state := sc.Props["combat"].(obj); state["turn"] != "two" || len(sc.initOrder()) != 1 {
		t.Fatal("the visible token with a private initiative entry should act next")
	}
	apply(&ttOpRequest{Op: "items", Items: []obj{{"id": "old", "hidden": nil}}})
	if len(sc.initOrder()) != 1 || room.initBonus(sc.Items["old"]) != 3 {
		t.Fatal("revealing a token restored its old initiative or lost its bonus")
	}
	apply(&ttOpRequest{Op: "items", Items: []obj{{"id": "two", "hidden": true}}})
	if sc.Props["combat"] != nil {
		t.Fatal("combat still has an actor with no eligible tokens")
	}
}

func TestFollowerInitiative(t *testing.T) {
	type obj = map[string]interface{}
	sc := &TTScene{ID: "map", Props: obj{}, Items: map[string]obj{
		"leader": {"kind": "token", "sheet": "pc", "init": 12.0},
		"pet":    {"kind": "token", "sheet": "petcard", "init": 17.0, "owner": "player"},
		"own":    {"kind": "token", "sheet": "owncard", "owner": "player"},
	}}
	other := &TTScene{ID: "other", Props: obj{}, Items: map[string]obj{
		"pet2": {"kind": "token", "sheet": "petcard"},
	}}
	room := &TTRoom{Active: "map", Scenes: []*TTScene{sc, other}, Sheets: map[string]obj{
		"pc":      {"kind": "pc", "owner": "player"},
		"petcard": {"kind": "summon", "owner": "player", "master": "pc"},
		"owncard": {"kind": "summon", "owner": "player", "master": "pc", "initMode": "own"},
	}}
	room.normalize()
	player := ttUser{name: "player"}
	apply := func(req *ttOpRequest) {
		t.Helper()
		if code, msg := room.apply(player, false, req); code != 0 {
			t.Fatal(msg)
		}
	}
	if len(sc.initOrder()) != 1 || len(room.companionsOf(sc, sc.Items["leader"])) != 1 {
		t.Fatal("follower loaded as an independent actor")
	}
	apply(&ttOpRequest{Op: "items", Items: []obj{{"id": "pet", "init": 16.0}}})
	apply(&ttOpRequest{Op: "init", Action: "roll", IDs: []string{"own", "pet"}})
	if len(sc.initOrder()) != 2 || sc.Items["pet"]["init"] != nil || sc.Items["own"]["initRolled"] != true {
		t.Fatal("batch initiative did not distinguish following and independent summons")
	}
	apply(&ttOpRequest{Op: "sheet", Sheet: obj{"id": "petcard", "initMode": "own"}})
	apply(&ttOpRequest{Op: "items", Items: []obj{{"id": "pet", "init": 25.0}}})
	other.Items["pet2"]["init"] = 13.0
	sc.Props["combat"] = ttCombatState(1, sc.Items["pet"])
	apply(&ttOpRequest{Op: "sheet", Sheet: obj{"id": "petcard", "initMode": nil}})
	if sc.Items["pet"]["init"] != nil || other.Items["pet2"]["init"] != nil || sc.Props["combat"].(obj)["turn"] == "pet" {
		t.Fatal("switching to follow mode retained independent initiative")
	}
}
