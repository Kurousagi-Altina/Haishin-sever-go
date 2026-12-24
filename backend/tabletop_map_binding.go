package main

// mapBind is a terrain item ID, or false for an explicitly detached item.
// Missing values are resolved from the item's current floor and position.
// Only translation is inherited. Appearance, size and rotation remain independent.
func (sc *TTScene) bindingTerrain(it map[string]interface{}) string {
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
	best, bestZ := "", 0.0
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
		z, _ := ttNum(tile["z"])
		if best == "" || z > bestZ || (z == bestZ && id < best) {
			best, bestZ = id, z
		}
	}
	return best
}

func (sc *TTScene) autoBindTerrain() bool {
	changed := false
	for _, it := range sc.Items {
		if it["kind"] == "tile" || it["mapBind"] != nil {
			continue
		}
		if id := sc.bindingTerrain(it); id != "" {
			it["mapBind"] = id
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
