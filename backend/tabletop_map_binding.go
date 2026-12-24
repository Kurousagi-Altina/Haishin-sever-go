package main

import "math/rand/v2"

// Player characters and their party tokens can travel independently of terrain.
func (room *TTRoom) freeTerrainToken(it map[string]interface{}) bool {
	if it["kind"] != "token" {
		return false
	}
	owner, _ := it["owner"].(string)
	return owner != "" || room.partyToken(it)
}

// Resolve a roaming token's floor only when it leaves its current floor's terrain.
// Overlapping floors require an explicit floor change or a portal.
func (sc *TTScene) roamingLayer(it map[string]interface{}) string {
	x, y := ttItemCenter(it)
	current := ttPortalLayer(it)
	best, bestLayer, bestZ := "", current, 0.0
	for id, tile := range sc.Items {
		if tile["kind"] != "tile" {
			continue
		}
		tx, a := ttNum(tile["x"])
		ty, b := ttNum(tile["y"])
		w, c := ttNum(tile["w"])
		h, d := ttNum(tile["h"])
		if !a || !b || !c || !d || w <= 0 || h <= 0 || x < tx || y < ty || x > tx+w || y > ty+h {
			continue
		}
		layer := ttPortalLayer(tile)
		if layer == current {
			return current
		}
		z, _ := ttNum(tile["z"])
		if best == "" || z > bestZ || (z == bestZ && id < best) {
			best, bestLayer, bestZ = id, layer, z
		}
	}
	return bestLayer
}

// mapBind caches the terrain currently underneath an item. It is recalculated
// when the item is moved by hand. False explicitly disables automatic following.
func (sc *TTScene) bindingTerrain(it map[string]interface{}) string {
	return sc.bindingTerrainKeeping(it, "")
}

func (sc *TTScene) bindingTerrainKeeping(it map[string]interface{}, preferred string) string {
	x, okx := ttNum(it["x"])
	y, oky := ttNum(it["y"])
	if !okx || !oky {
		return ""
	}
	if w, ok := ttNum(it["w"]); ok {
		x += w / 2
	}
	if h, ok := ttNum(it["h"]); ok {
		y += h / 2
	}
	if pts, ok := it["points"].([]interface{}); ok && len(pts) > 0 {
		// Points are relative to the item's origin.
		var minX, minY, maxX, maxY float64
		n := 0
		for _, p := range pts {
			pair, ok := p.([]interface{})
			if !ok || len(pair) < 2 {
				continue
			}
			px, a := ttNum(pair[0])
			py, b := ttNum(pair[1])
			if !a || !b {
				continue
			}
			if n == 0 || px < minX {
				minX = px
			}
			if n == 0 || px > maxX {
				maxX = px
			}
			if n == 0 || py < minY {
				minY = py
			}
			if n == 0 || py > maxY {
				maxY = py
			}
			n++
		}
		if n > 0 {
			x += (minX + maxX) / 2
			y += (minY + maxY) / 2
		}
	}
	var candidates []string
	for id, tile := range sc.Items {
		if tile["kind"] != "tile" || ttPortalLayer(tile) != ttPortalLayer(it) {
			continue
		}
		tx, a := ttNum(tile["x"])
		ty, b := ttNum(tile["y"])
		w, c := ttNum(tile["w"])
		h, d := ttNum(tile["h"])
		if !a || !b || !c || !d || w <= 0 || h <= 0 || x < tx || y < ty || x > tx+w || y > ty+h {
			continue
		}
		// Keep an existing association in an overlap until the item leaves it.
		if id == preferred {
			return id
		}
		candidates = append(candidates, id)
	}
	if len(candidates) == 0 {
		return ""
	}
	return candidates[rand.IntN(len(candidates))]
}

func (room *TTRoom) autoBindTerrain(sc *TTScene) bool {
	changed := false
	for _, it := range sc.Items {
		if room.freeTerrainToken(it) {
			if it["mapBind"] != false {
				it["mapBind"] = false
				changed = true
			}
			continue
		}
		if it["kind"] == "tile" || it["mapBind"] == false || !room.setting("mapBinding", true) {
			continue
		}
		old, _ := it["mapBind"].(string)
		id := sc.bindingTerrainKeeping(it, old)
		if id != old {
			if id == "" {
				delete(it, "mapBind")
			} else {
				it["mapBind"] = id
			}
			changed = true
		}
	}
	return changed
}

// Move bound items before ordinary token followers. Items explicitly moved in the
// same request already have their new coordinates and must not move twice.
func (sc *TTScene) moveTerrainBindings(moved []ttMove, explicit map[string]bool) ([]ttMove, []map[string]interface{}) {
	var changes []map[string]interface{}
	for _, m := range append([]ttMove(nil), moved...) {
		if tile := sc.Items[m.id]; tile == nil || tile["kind"] != "tile" {
			continue
		}
		for id, it := range sc.Items {
			bound, _ := it["mapBind"].(string)
			if bound != m.id || explicit[id] || it["kind"] == "tile" {
				continue
			}
			x, a := ttNum(it["x"])
			y, b := ttNum(it["y"])
			if !a || !b {
				continue
			}
			it["x"], it["y"] = x+m.dx, y+m.dy
			explicit[id] = true
			changes = append(changes, it)
			moved = append(moved, ttMove{id, m.dx, m.dy})
		}
	}
	return moved, changes
}
