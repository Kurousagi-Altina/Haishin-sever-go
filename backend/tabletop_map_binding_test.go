package main

import "testing"

func TestTerrainBindingLeavesPlayerTokensFree(t *testing.T) {
	sc := &TTScene{Items: map[string]map[string]interface{}{
		"tile": {"id": "tile", "kind": "tile", "x": 0.0, "y": 0.0, "w": 100.0, "h": 100.0},
		"wall": {"id": "wall", "kind": "wall", "x": 10.0, "y": 10.0},
		"pc":   {"id": "pc", "kind": "token", "owner": "player", "mapBind": "tile", "x": 10.0, "y": 10.0},
	}}
	room := &TTRoom{}
	room.autoBindTerrain(sc)
	if sc.Items["wall"]["mapBind"] != "tile" || sc.Items["pc"]["mapBind"] != false {
		t.Fatal("walls should bind and player tokens should remain free")
	}
}

func TestRoamingTokenChangesFloorOutsideCurrentTerrain(t *testing.T) {
	sc := &TTScene{Items: map[string]map[string]interface{}{
		"a": {"kind": "tile", "layer": "base", "x": 0.0, "y": 0.0, "w": 100.0, "h": 100.0},
		"b": {"kind": "tile", "layer": "second", "x": 100.0, "y": 0.0, "w": 100.0, "h": 100.0},
	}}
	token := map[string]interface{}{"kind": "token", "layer": "base", "x": 120.0, "y": 10.0, "w": 20.0, "h": 20.0}
	if got := sc.roamingLayer(token); got != "second" {
		t.Fatalf("got %q", got)
	}
	sc.Items["a"]["w"] = 200.0
	if got := sc.roamingLayer(token); got != "base" {
		t.Fatalf("overlap should retain current floor, got %q", got)
	}
}

func TestTerrainBindingKeepsFirstOccupantAndReassignsOnManualMove(t *testing.T) {
	sc := &TTScene{Items: map[string]map[string]interface{}{
		"a": {"kind": "tile", "x": 0.0, "y": 0.0, "w": 100.0, "h": 100.0},
		"b": {"kind": "tile", "x": 50.0, "y": 0.0, "w": 100.0, "h": 100.0},
	}}
	wall := map[string]interface{}{"kind": "wall", "x": 75.0, "y": 20.0}
	if got := sc.bindingTerrainKeeping(wall, "a"); got != "a" {
		t.Fatalf("existing binding changed to %q", got)
	}
	if got := sc.bindingTerrain(wall); got != "a" && got != "b" {
		t.Fatalf("invalid overlap choice %q", got)
	}
	wall["x"] = 125.0
	if got := sc.bindingTerrainKeeping(wall, "a"); got != "b" {
		t.Fatalf("manual move should bind b, got %q", got)
	}
	wall["layer"] = "other"
	if got := sc.bindingTerrainKeeping(wall, "b"); got != "" {
		t.Fatalf("cross-folder binding %q", got)
	}
}
