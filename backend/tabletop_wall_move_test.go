package main

import "testing"

func TestWallMovement(t *testing.T) {
	token := map[string]any{"id": "pc", "kind": "token", "owner": "player", "x": 0.0, "y": 0.0, "w": 20.0, "h": 20.0}
	wall := map[string]any{"id": "w", "kind": "wall", "x": 20.0, "y": 10.0, "points": []any{[]any{0.0, 0.0}, []any{0.0, 80.0}}}
	sc := &TTScene{ID: "scene", Items: map[string]map[string]any{"pc": token, "w": wall}}
	room := &TTRoom{Active: sc.ID, Scenes: []*TTScene{sc}}
	for _, kind := range []string{"wall", "window", "door", "secret"} {
		wall["wtype"] = kind
		for _, x := range []float64{10, 30} {
			req := &ttOpRequest{Op: "items", Drag: true, Items: []map[string]any{{"id": "pc", "x": x}}}
			if status, _ := room.apply(ttUser{name: "player"}, false, req); status != 409 || token["x"] != 0.0 {
				t.Fatalf("%s: movement to %v should be rejected before updating the token", kind, x)
			}
		}
	}
	wall["open"] = true
	if sc.blockedTokenMove(token, map[string]any{"x": 30.0}) {
		t.Fatal("open door blocked movement")
	}
	wall["wtype"] = "window"
	wall["layer"] = "other"
	if sc.blockedTokenMove(token, map[string]any{"x": 30.0}) {
		t.Fatal("wall on another floor blocked movement")
	}
	wall["layer"] = "base"
	token["y"] = -5.0
	if sc.blockedTokenMove(token, map[string]any{"x": 30.0}) {
		t.Fatal("movement around the end of the wall was blocked")
	}
}
