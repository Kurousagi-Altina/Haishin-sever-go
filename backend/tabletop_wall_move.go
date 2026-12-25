package main

import "math"

// Check a player's movement against the walls on the starting floor before
// accepting any part of the batch, including intermediate drag updates.
func (sc *TTScene) blockedTokenMove(token, patch map[string]interface{}) bool {
	oldX, _ := ttNum(token["x"])
	oldY, _ := ttNum(token["y"])
	x, hasX := ttNum(patch["x"])
	y, hasY := ttNum(patch["y"])
	if !hasX {
		x = oldX
	}
	if !hasY {
		y = oldY
	}
	if x == oldX && y == oldY {
		return false
	}
	ax, ay := ttItemCenter(token)
	bx, by := ax+(x-oldX), ay+(y-oldY)
	for _, wall := range sc.Items {
		if wall["kind"] != "wall" || ttPortalLayer(wall) != ttPortalLayer(token) {
			continue
		}
		if (wall["wtype"] == "door" || wall["wtype"] == "secret") && ttBool(wall["open"]) {
			continue
		}
		ox, _ := ttNum(wall["x"])
		oy, _ := ttNum(wall["y"])
		points, _ := wall["points"].([]interface{})
		var px, py float64
		havePrevious := false
		for _, raw := range points {
			point, ok := raw.([]interface{})
			if !ok || len(point) < 2 {
				havePrevious = false
				continue
			}
			dx, validX := ttNum(point[0])
			dy, validY := ttNum(point[1])
			if !validX || !validY {
				havePrevious = false
				continue
			}
			qx, qy := ox+dx, oy+dy
			if havePrevious && ttCrossesWall(ax, ay, bx, by, px, py, qx, qy) {
				return true
			}
			px, py, havePrevious = qx, qy, true
		}
	}
	return false
}

func ttCrossesWall(ax, ay, bx, by, px, py, qx, qy float64) bool {
	const epsilon = 1e-7
	dx, dy := qx-px, qy-py
	length := math.Hypot(dx, dy)
	if length < epsilon {
		return false
	}
	// Signed distance from each end of the movement to the wall's line.
	start := ((ax-px)*dy - (ay-py)*dx) / length
	end := ((bx-px)*dy - (by-py)*dx) / length
	if (start > epsilon && end > epsilon) || (start < -epsilon && end < -epsilon) {
		return false
	}
	project := func(x, y float64) float64 {
		return ((x-px)*dx + (y-py)*dy) / length
	}
	a, b := project(ax, ay), project(bx, by)
	if math.Abs(start) < epsilon && math.Abs(end) < epsilon {
		return math.Max(a, b) >= -epsilon && math.Min(a, b) <= length+epsilon
	}
	// Allow a token already on a wall in an older scene to step off it.
	if math.Abs(start) < epsilon {
		return false
	}
	hit := a + (b-a)*start/(start-end)
	return hit >= -epsilon && hit <= length+epsilon
}
