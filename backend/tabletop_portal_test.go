package main

import "testing"

func TestPortalCamera(t *testing.T) {
	for _, tc := range []struct {
		name               string
		legacy, gm, denied bool
	}{
		{"random group", false, false, false},
		{"legacy group", true, false, false},
		{"GM", false, true, false},
		{"rejected", false, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sc := &TTScene{ID: "map", Items: map[string]map[string]any{
				"a":     {"id": "a", "kind": "portal", "to": []any{"b", "c"}, "pick": "random"},
				"b":     {"id": "b", "kind": "portal", "x": 700.0, "y": 370.0},
				"c":     {"id": "c", "kind": "portal", "x": -200.0, "y": 130.0},
				"one":   {"id": "one", "kind": "token", "owner": "player", "w": 50.0, "h": 60.0},
				"two":   {"id": "two", "kind": "token", "owner": "player", "w": 80.0, "h": 40.0},
				"other": {"id": "other", "kind": "token", "locked": true, "owner": "other"},
				"prop":  {"id": "prop", "kind": "draw", "follow": "one", "x": 2000.0},
			}}
			if tc.legacy {
				for _, id := range []string{"a", "b"} {
					sc.Items[id]["kind"] = "token"
					sc.Items[id]["portal"] = map[string]any{"tag": "old"}
				}
			}
			room := TTRoom{Active: "map", Scenes: []*TTScene{sc}}
			req := &ttOpRequest{Op: "portal", Scene: "a", IDs: []string{"other", "one", "two"}}
			if tc.denied {
				req.IDs = []string{"other"}
			}
			code, msg := room.applyPortal(ttUser{name: "player"}, tc.gm, req)
			if (code != 0) != tc.denied {
				t.Fatalf("unexpected result: %d %s", code, msg)
			}
			if tc.denied || tc.gm {
				if req.portalFocus != nil {
					t.Fatal("unexpected camera movement")
				}
				return
			}
			x, y := ttItemCenter(sc.Items["one"])
			u, v := ttItemCenter(sc.Items["two"])
			want := [2]float64{(x + u) / 2, (y + v) / 2}
			if req.portalFocus == nil || *req.portalFocus != want {
				t.Fatalf("want traveller midpoint %v, got %v", want, req.portalFocus)
			}
		})
	}
}
