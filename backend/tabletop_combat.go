package main

import (
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Combat helpers for the tabletop: initiative order, turns, attack resolution and
// the per-player view of tokens.
//
// Token fields (free-form item map, shape defined by the client):
//   init       initiative count (presence = the token is in the initiative tracker)
//   initMod    initiative bonus used when rolling (falls back to the linked sheet's "init")
//   initRolled true once rolled this combat
//   initD20 / initB  the kept d20 and the bonus of the last server roll (init = initD20 + initB)
//   initTie    stable random tiebreaker in [0,1) (Owlbear initiative-tracker compatible)
//   ac         armour class — hidden from players on GM-controlled tokens
// Scene prop "combat": {"round": n, "turn": tokenId} while a combat is running.

// ttNum reads numbers that may arrive as JSON numbers or numeric strings ("+3", "15").
func ttNum(v interface{}) (float64, bool) {
	switch x := v.(type) {
	case float64:
		return x, !math.IsNaN(x) && !math.IsInf(x, 0)
	case int:
		return float64(x), true
	case string:
		s := strings.TrimSpace(strings.TrimPrefix(strings.ReplaceAll(x, " ", ""), "+"))
		f, err := strconv.ParseFloat(s, 64)
		return f, err == nil
	}
	return 0, false
}

// ttInitHidden: the token's initiative entry is hidden from players — set by the GM
// (initHidden), or a GM-controlled creature that is hiding (躲藏 status).
func ttInitHidden(it map[string]interface{}) bool {
	if _, in := it["init"]; !in {
		return false
	}
	if ttBool(it["initHidden"]) {
		return true
	}
	owner, _ := it["owner"].(string)
	return owner == "" && ttStatusIDs(it)["hidden"]
}

// ttConcealed: kept from players — hidden by the GM, or a GM-controlled creature that is 躲藏.
func ttConcealed(it map[string]interface{}) bool {
	if ttBool(it["hidden"]) {
		return true
	}
	owner, _ := it["owner"].(string)
	return it["kind"] == "token" && owner == "" && ttStatusIDs(it)["hidden"]
}

// ttHiddenFrom: concealed from this player. A token's owner always sees it.
func ttHiddenFrom(it map[string]interface{}, name string) bool {
	if !ttConcealed(it) {
		return false
	}
	owner, _ := it["owner"].(string)
	return owner == "" || owner != name
}

var ttInitKeys = map[string]bool{"init": true, "initMod": true, "initRolled": true, "initTie": true, "initHidden": true, "initD20": true, "initB": true}

func ttFollowsMaster(sh map[string]interface{}) bool {
	master, _ := sh["master"].(string)
	return sh["kind"] == "summon" && master != "" && sh["initMode"] != "own"
}

func (room *TTRoom) canEnterInitiative(it map[string]interface{}) bool {
	return it["kind"] == "token" && !ttBool(it["hidden"]) && !ttFollowsMaster(room.tokenSheet(it))
}

// 地图隐藏或跟随主控的棋子退出独立先攻，保留先攻加值。
func ttClearInitiative(it map[string]interface{}) bool {
	changed := false
	for _, k := range []string{"init", "initRolled", "initTie", "initHidden", "initD20", "initB", "turnStart"} {
		if _, ok := it[k]; ok {
			delete(it, k)
			changed = true
		}
	}
	return changed
}

// ttHPStep: how coarse players see the HP of GM-controlled tokens, in percent
// (scene prop hpStep; default 25 = the bar moves in quarters, 0 = exact numbers).
func ttHPStep(props map[string]interface{}) float64 {
	if v, ok := ttNum(props["hpStep"]); ok && v >= 0 && v <= 100 {
		return v
	}
	return 25
}

// ttPlayerItem strips GM-only fields: players don't learn the AC of tokens they don't
// control, nor the initiative of tokens hidden from the initiative bar, and see the HP
// of GM-controlled tokens only as a percentage rounded up to hpStep (exact HP stays
// server-side unless the boss bar is set to public numbers).
// party: 关联玩家角色卡（或主控是玩家角色的随从）的棋子——队友的血量 / AC 玩家都能看到，即使暂时由 GM 代管
func ttPlayerItem(it map[string]interface{}, hpStep float64, party bool) map[string]interface{} {
	if it["kind"] == "portal" {
		return ttPlayerPortal(it)
	}
	// secret doors: a closed one looks like a plain wall, an opened one like an open (locked) door
	if it["kind"] == "wall" && it["wtype"] == "secret" {
		cp := make(map[string]interface{}, len(it))
		for k, v := range it {
			cp[k] = v
		}
		if ttBool(it["open"]) {
			cp["wtype"], cp["locked"] = "door", true
		} else {
			cp["wtype"] = "wall"
			delete(cp, "open")
		}
		return cp
	}
	owner, _ := it["owner"].(string)
	_, hasAC := it["ac"]
	gmOnly := owner == "" && !party
	stripAC := hasAC && gmOnly
	stripInit := ttInitHidden(it)
	max, hasMax := ttNum(it["hpMax"])
	coarseHP := hasMax && max > 0 && gmOnly && hpStep > 0 && !ttBool(it["bossExact"])
	// earlier forms (transform stack) and raw Owlbear metadata carry exact HP / AC
	_, hasForms := it["forms"]
	_, hasObr := it["obr"]
	stripExtra := gmOnly && it["kind"] == "token" && (hasForms || hasObr)
	_, hasEnc := it["enc"] // 遭遇编组名（GM 备团用）
	stripEnc := hasEnc && owner == ""
	if !stripAC && !stripInit && !coarseHP && !stripExtra && !stripEnc {
		return it
	}
	cp := make(map[string]interface{}, len(it))
	for k, v := range it {
		if (stripAC && k == "ac") || (stripInit && ttInitKeys[k]) || (coarseHP && (k == "hpTemp" || k == "hp" || k == "hpMax")) ||
			(stripExtra && (k == "forms" || k == "obr")) || (stripEnc && k == "enc") {
			continue
		}
		cp[k] = v
	}
	if coarseHP {
		hp, ok := ttNum(it["hp"])
		if !ok {
			hp = max
		}
		pct := 0.0
		if hp > 0 {
			pct = math.Ceil(hp/max*100/hpStep) * hpStep
			if pct > 100 {
				pct = 100
			}
		}
		cp["hp"], cp["hpMax"], cp["hpPct"] = pct, 100.0, true
	}
	return cp
}

func (room *TTRoom) ttPlayerItems(items []map[string]interface{}, hpStep float64) []map[string]interface{} {
	out := make([]map[string]interface{}, len(items))
	for i, it := range items {
		out[i] = ttPlayerItem(it, hpStep, room.partyToken(it))
	}
	return out
}

// propsFor: players never get the initiative sort key, and see the acting token as "?"
// while it is hidden on the map or in the initiative bar.
func (sc *TTScene) propsFor(gm bool) map[string]interface{} {
	c, _ := sc.Props["combat"].(map[string]interface{})
	if gm || c == nil {
		return sc.Props
	}
	turn, _ := c["turn"].(string)
	if it := sc.Items[turn]; it == nil || ttConcealed(it) || ttInitHidden(it) {
		turn = "?"
	}
	cp := make(map[string]interface{}, len(sc.Props))
	for k, v := range sc.Props {
		cp[k] = v
	}
	cp["combat"] = map[string]interface{}{"round": c["round"], "turn": turn}
	return cp
}

func (room *TTRoom) broadcastProps(sc *TTScene) {
	gmMsg := ttMsg(map[string]interface{}{"type": "props", "props": sc.propsFor(true)})
	playerMsg := ttMsg(map[string]interface{}{"type": "props", "props": sc.propsFor(false)})
	for sub := range room.subs {
		if sub.gm {
			room.send(sub, gmMsg)
		} else {
			room.send(sub, playerMsg)
		}
	}
}

// ttInitKey / ttSortsAfter: initiative order (init desc, bonus desc, tiebreak desc, id asc),
// remembered in the combat state so "next" still works after the acting token leaves.
// ttTieBonus: 先攻同值时比加值——棋子上填的加值，否则用掷先攻时记下的加值（角色卡的先攻）
func ttTieBonus(it map[string]interface{}) float64 {
	if m, ok := ttNum(it["initMod"]); ok {
		return m
	}
	m, _ := ttNum(it["initB"])
	return m
}

func ttInitKey(it map[string]interface{}) []interface{} {
	a, _ := ttNum(it["init"])
	m := ttTieBonus(it)
	t, _ := ttNum(it["initTie"])
	return []interface{}{a, m, t, it["id"]}
}

func ttSortsAfter(it map[string]interface{}, key []interface{}) bool {
	if len(key) != 4 {
		return false
	}
	k := ttInitKey(it)
	for i := 0; i < 3; i++ {
		a, _ := ttNum(k[i])
		b, _ := ttNum(key[i])
		if a != b {
			return a < b
		}
	}
	ai, _ := k[3].(string)
	bi, _ := key[3].(string)
	return ai > bi
}

func ttCombatState(round int, it map[string]interface{}) map[string]interface{} {
	return map[string]interface{}{"round": float64(round), "turn": it["id"], "key": ttInitKey(it)}
}

func (sc *TTScene) hasActiveInitiative() bool {
	for _, it := range sc.Items {
		if it["kind"] == "token" && !ttOutOfTurn(it) {
			if _, ok := ttNum(it["init"]); ok {
				return true
			}
		}
	}
	return false
}

// 旧存档可能停在已退出独立先攻的棋子上。恢复时只推进顺序，不重复执行回合效果。
func (sc *TTScene) restoreVisibleTurn(state map[string]interface{}) {
	key, _ := state["key"].([]interface{})
	r, _ := ttNum(state["round"])
	round := max(1, int(r))
	var first map[string]interface{}
	for _, it := range sc.initOrder() {
		if ttOutOfTurn(it) {
			continue
		}
		if first == nil {
			first = it
		}
		if len(key) != 4 || ttSortsAfter(it, key) {
			sc.Props["combat"] = ttCombatState(round, it)
			return
		}
	}
	if first != nil {
		sc.Props["combat"] = ttCombatState(round+1, first)
	} else {
		delete(sc.Props, "combat")
	}
}

// 当前行动者退出独立先攻时，沿原排序键继续轮转。
func (room *TTRoom) advanceRemovedTurn(u ttUser, sc *TTScene) {
	if sc.hasActiveInitiative() {
		room.applyCombat(u, true, &ttOpRequest{Action: "next"})
	} else {
		delete(sc.Props, "combat")
		room.broadcastProps(sc)
	}
}

// 同一张随从卡可能在多个场景有棋子。只有当前场景需要广播并执行回合效果。
func (room *TTRoom) clearFollowerInitiative(u ttUser, id string) {
	active := room.activeScene()
	var changed []map[string]interface{}
	advance := false
	for _, st := range room.sheetTokens(id) {
		if !ttClearInitiative(st.it) {
			continue
		}
		state, _ := st.sc.Props["combat"].(map[string]interface{})
		if st.sc == active {
			changed = append(changed, st.it)
			advance = advance || state["turn"] == st.it["id"]
		} else if state["turn"] == st.it["id"] {
			st.sc.restoreVisibleTurn(state)
		}
	}
	if len(changed) > 0 {
		room.broadcastItems(changed)
	}
	if advance {
		room.advanceRemovedTurn(u, active)
	}
}

func ttItemLabel(it map[string]interface{}) string {
	if s, _ := it["label"].(string); strings.TrimSpace(s) != "" {
		return strings.TrimSpace(s)
	}
	return "未命名棋子"
}

// initOrder returns the tokens in the tracker, highest initiative first
// (ties: higher bonus, then the stored tiebreaker, then id for stability).
func (sc *TTScene) initOrder() []map[string]interface{} {
	var list []map[string]interface{}
	for _, it := range sc.Items {
		if it["kind"] != "token" || ttBool(it["hidden"]) {
			continue
		}
		if _, ok := ttNum(it["init"]); ok {
			list = append(list, it)
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		a, _ := ttNum(list[i]["init"])
		b, _ := ttNum(list[j]["init"])
		if a != b {
			return a > b
		}
		ma, mb := ttTieBonus(list[i]), ttTieBonus(list[j])
		if ma != mb {
			return ma > mb
		}
		ta, _ := ttNum(list[i]["initTie"])
		tb, _ := ttNum(list[j]["initTie"])
		if ta != tb {
			return ta > tb
		}
		return list[i]["id"].(string) < list[j]["id"].(string)
	})
	return list
}

// initBonus: the token's own initiative bonus, else the linked sheet's.
func (room *TTRoom) initBonus(it map[string]interface{}) int {
	if v, ok := ttNum(it["initMod"]); ok {
		return int(v)
	}
	if id, _ := it["sheet"].(string); id != "" {
		if sh := room.Sheets[id]; sh != nil {
			if v, ok := ttNum(sh["init"]); ok {
				return int(v)
			}
		}
	}
	return 0
}

// applyInit handles {op:"init", action:"roll", ids, mode}: server-side initiative rolls.
func (room *TTRoom) applyInit(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	if req.Action != "roll" || len(req.IDs) == 0 || len(req.IDs) > 200 {
		return http.StatusBadRequest, "无效的先攻操作"
	}
	var changed []map[string]interface{}
	for _, id := range req.IDs {
		it := sc.Items[id]
		if !room.canEnterInitiative(it) {
			continue
		}
		owner, _ := it["owner"].(string)
		if !gm && (owner == "" || owner != u.name) {
			continue
		}
		bonus := room.initBonus(it)
		expr := "1d20"
		switch req.Mode {
		case "adv":
			expr = "2d20kh1"
		case "dis":
			expr = "2d20kl1"
		}
		if bonus != 0 {
			expr += ttSigned(bonus)
		}
		res, err := RollTabletopDice(expr)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		it["init"] = float64(res.Total)
		it["initRolled"] = true
		it["initD20"] = float64(res.Total - bonus) // 显示成「骰值 + 加值」
		it["initB"] = float64(bonus)
		if _, ok := ttNum(it["initTie"]); !ok {
			it["initTie"] = ttRandomFloat()
		}
		changed = append(changed, it)
		e := newLogEntry("roll", u.name)
		e.Label = ttCleanName(ttItemLabel(it)+"·先攻", 40, "先攻")
		e.Roll = res
		e.Hidden = ttConcealed(it) || ttInitHidden(it) || req.Hidden
		room.addLog(e)
	}
	if len(changed) == 0 {
		return http.StatusForbidden, "没有可以掷先攻的棋子"
	}
	room.broadcastItems(changed)
	return 0, ""
}

// applyCombat handles {op:"combat", action:"start"|"next"|"prev"|"end"}.
// GMs run the combat; a player may only end the turn of a token they control.
func (room *TTRoom) applyCombat(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	state, _ := sc.Props["combat"].(map[string]interface{})
	order := sc.initOrder()
	turn := ""
	round := 1
	if state != nil {
		turn, _ = state["turn"].(string)
		if r, ok := ttNum(state["round"]); ok && r >= 1 {
			round = int(r)
		}
	}
	idx := -1
	for i, it := range order {
		if it["id"] == turn {
			idx = i
		}
	}
	// the acting token left the tracker (removed / deleted): continue from its old place
	var key []interface{}
	if state != nil {
		key, _ = state["key"].([]interface{})
	}
	gone := idx < 0 && state != nil && len(key) == 4
	after := len(order)
	if gone {
		for i, it := range order {
			if ttSortsAfter(it, key) {
				after = i
				break
			}
		}
	}
	if !gm {
		if req.Action != "next" || idx < 0 {
			return http.StatusForbidden, "仅 GM 可管理战斗"
		}
		if owner, _ := order[idx]["owner"].(string); owner == "" || owner != u.name {
			return http.StatusForbidden, "现在不是你的回合"
		}
	}
	sys := func(text string) {
		e := newLogEntry("sys", u.name)
		e.Text = text
		room.addLog(e)
	}
	switch req.Action {
	case "start":
		if len(order) == 0 {
			return http.StatusBadRequest, "先攻列表是空的"
		}
		first := -1
		for i, it := range order { // 从第一个没有死亡 / 隐藏的开始
			if !ttOutOfTurn(it) {
				first = i
				break
			}
		}
		if first < 0 {
			return http.StatusBadRequest, "先攻列表里没有可以行动的单位（都隐藏或死亡了）"
		}
		sc.Props["combat"] = ttCombatState(1, order[first])
		sys("开始了战斗 · 第 1 轮")
		room.ensureCombatRes(order)
		room.turnStart(sc, order[first])
		for _, c := range room.companionsOf(sc, order[first]) {
			room.turnStart(sc, c)
		}
	case "next", "prev":
		if state == nil || len(order) == 0 {
			return http.StatusBadRequest, "战斗尚未开始"
		}
		if req.Action == "next" {
			if idx >= 0 {
				room.turnEnd(sc, order[idx], order) // 回合结束：重复豁免提示、撤离结束、传奇动作时机
				// timed conditions count down at the END of the affected creature's turn,
				// so "1 round" lasts through its next turn
				room.tickStatus(order[idx])
				// 跟随主控的随从和主控一起结束回合
				for _, c := range room.companionsOf(sc, order[idx]) {
					room.turnEnd(sc, c, nil)
					room.tickStatus(c)
				}
			}
			if gone {
				idx = after - 1
			}
			for step := 0; step < len(order); step++ { // dead / GM-hidden creatures are skipped
				idx++
				if idx >= len(order) {
					idx = 0
					round++
					sys("第 " + strconv.Itoa(round) + " 轮")
				}
				if !ttOutOfTurn(order[idx]) {
					break
				}
			}
			room.turnStart(sc, order[idx]) // 回合开始：恢复动作 / 反应、闪避结束、传奇动作恢复、充能
			for _, c := range room.companionsOf(sc, order[idx]) {
				room.turnStart(sc, c)
			}
		} else {
			if gone {
				idx = after
			}
			for step := 0; step < len(order); step++ {
				idx--
				if idx < 0 {
					if round > 1 {
						round--
					}
					idx = len(order) - 1
				}
				if !ttOutOfTurn(order[idx]) {
					break
				}
			}
		}
		sc.Props["combat"] = ttCombatState(round, order[idx])
	case "set": // GM: jump to a token's turn (no countdown — it's a correction, not a new turn)
		if state == nil {
			return http.StatusBadRequest, "战斗尚未开始"
		}
		var found map[string]interface{}
		for _, it := range order {
			if len(req.IDs) > 0 && it["id"] == req.IDs[0] {
				found = it
			}
		}
		if found == nil {
			return http.StatusBadRequest, "该单位不在先攻里"
		}
		sc.Props["combat"] = ttCombatState(round, found)
	case "round": // GM: correct the round counter
		if state == nil {
			return http.StatusBadRequest, "战斗尚未开始"
		}
		if req.Round < 1 || req.Round > 9999 {
			return http.StatusBadRequest, "无效的轮数"
		}
		next := map[string]interface{}{"round": float64(req.Round), "turn": turn}
		if key != nil {
			next["key"] = key
		}
		sc.Props["combat"] = next
	case "end":
		if state == nil {
			return 0, ""
		}
		delete(sc.Props, "combat")
		for _, t := range sc.Items {
			delete(t, "savageTurn")
		}
		// 结束战斗：先攻列表清空（棋子全部移出先攻，先攻加值 initMod 保留），下次开战重新加入、重新掷
		var changed []map[string]interface{}
		for _, it := range order {
			ttClearInitiative(it)
			changed = append(changed, it)
		}
		if len(changed) > 0 {
			room.broadcastItems(changed)
		}
		sys("结束了战斗")
	default:
		return http.StatusBadRequest, "无效的战斗操作"
	}
	// a new turn: remember where the acting creature started it (shown on the map until its turn ends)
	if req.Action == "start" || req.Action == "next" || req.Action == "prev" || req.Action == "set" {
		if c, _ := sc.Props["combat"].(map[string]interface{}); c != nil {
			id, _ := c["turn"].(string)
			if it := sc.Items[id]; it != nil {
				x, _ := ttNum(it["x"])
				y, _ := ttNum(it["y"])
				r, _ := ttNum(c["round"])
				it["turnStart"] = map[string]interface{}{"x": x, "y": y, "k": strconv.Itoa(int(r)) + ":" + id}
				room.broadcastItems([]map[string]interface{}{it})
			}
		}
	}
	room.broadcastProps(sc)
	return 0, ""
}

// resolveAttack fills e.Target / e.Hit for an attack roll aimed at a token.
// The AC never leaves the server for GM-controlled tokens; cover (+2 / +5) is
// computed by the client from walls and creatures in the way.
func (room *TTRoom) resolveAttack(e *TTLogEntry, gm bool, req *ttOpRequest) {
	it := room.activeScene().Items[req.Target]
	if it == nil || it["kind"] != "token" || (!gm && ttConcealed(it)) {
		return
	}
	e.Target = ttCleanName(ttItemLabel(it), 40, "目标")
	switch req.Cover {
	case 2:
		e.Cover = "半身掩护"
	case 5:
		e.Cover = "四分之三掩护"
	}
	ac, ok := room.ttTargetAC(it) // 加速 / 缓慢术 / 判定修正（和行动结算一致）
	if !ok || ac <= 0 || e.Roll == nil {
		return
	}
	cover := 0
	if req.Cover == 2 || req.Cover == 5 {
		cover = req.Cover
	}
	nat := ttNaturalD20(e.Roll)
	if nat == 0 { // not a single kept d20: no verdict (otherwise a flat roll would probe the AC)
		return
	}
	switch {
	case nat == 20:
		e.Hit = "crit"
	case nat == 1:
		e.Hit = "fumble"
	case float64(e.Roll.Total) >= ac+float64(cover):
		e.Hit = "hit"
		if req.AutoCrit { // 麻痹 / 昏迷的目标被 5 尺内命中 = 重击
			e.Hit = "crit"
		} else if !ttConcealed(it) {
			e.TargetID, e.Scene = req.Target, room.activeScene().ID
		}
	default:
		e.Hit = "miss"
	}
}

// ttNaturalD20 returns the kept d20 of an attack roll (0 when there isn't exactly one).
func ttNaturalD20(r *TTDiceResult) int {
	v, n := 0, 0
	for _, t := range r.Terms {
		if t.Sides != 20 {
			continue
		}
		for _, d := range t.Rolls {
			if !d.Dropped {
				v = d.Value
				n++
			}
		}
	}
	if n != 1 {
		return 0
	}
	return v
}

func ttSigned(n int) string {
	if n >= 0 {
		return "+" + strconv.Itoa(n)
	}
	return strconv.Itoa(n)
}

// tickStatus counts down timed conditions (item["status"] = [{id,name,rounds,...}]) when
// the token's turn starts; expired ones are removed and announced.
func (room *TTRoom) tickStatus(it map[string]interface{}) {
	// clients send []interface{}; a freshly imported .ob2 room still holds the
	// importer's []map[string]interface{} until it is reloaded from disk
	var list []interface{}
	switch v := it["status"].(type) {
	case []interface{}:
		list = v
	case []map[string]interface{}:
		for _, m := range v {
			list = append(list, m)
		}
	}
	if len(list) == 0 {
		return
	}
	kept := make([]interface{}, 0, len(list))
	var ended []string
	changed := false
	for _, raw := range list {
		st, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		if r, ok := ttNum(st["rounds"]); ok && r > 0 {
			changed = true
			if r <= 1 {
				name, _ := st["name"].(string)
				ended = append(ended, name)
				continue
			}
			st["rounds"] = r - 1
		}
		kept = append(kept, st)
	}
	if !changed {
		return
	}
	if len(kept) == 0 {
		delete(it, "status")
	} else {
		it["status"] = kept
	}
	room.broadcastItems([]map[string]interface{}{it})
	if len(ended) > 0 && !ttConcealed(it) && !ttInitHidden(it) {
		e := newLogEntry("sys", ttItemLabel(it))
		e.Text = "的「" + strings.Join(ended, "」「") + "」结束了"
		room.addLog(e)
	}
}

// ttMove is a token that moved by (dx, dy) in an items op.
type ttMove struct {
	id     string
	dx, dy float64
}

// moveFollowers moves tokens that follow a moved token (item["follow"] = leader id) by the
// same offset — mounts, familiars, attached effects. Chains are followed (A ← B ← C), each
// token at most once; tokens moved in the same batch keep their own position.
func (sc *TTScene) moveFollowers(moved []ttMove, inBatch map[string]bool) []map[string]interface{} {
	var out []map[string]interface{}
	done := make(map[string]bool, len(inBatch))
	for id := range inBatch {
		done[id] = true
	}
	for len(moved) > 0 {
		m := moved[0]
		moved = moved[1:]
		for id, it := range sc.Items {
			if done[id] || it["follow"] != m.id {
				continue
			}
			x, _ := ttNum(it["x"])
			y, _ := ttNum(it["y"])
			it["x"] = x + m.dx
			it["y"] = y + m.dy
			done[id] = true
			out = append(out, it)
			moved = append(moved, ttMove{id, m.dx, m.dy})
		}
	}
	return out
}

// ===== Manual HP changes → log =====

type ttHPChange struct {
	it     map[string]interface{}
	before float64
}

// logHPChanges writes manual HP edits (panel, ±, group damage, long rest, undo) to the log.
// Players see exact numbers only where they'd see them on the token anyway; changes to
// tokens hidden from players go into a GM-only entry.
func (room *TTRoom) logHPChanges(u ttUser, sc *TTScene, list []ttHPChange) {
	hpStep := ttHPStep(sc.Props)
	var public []string
	secret := map[string][]string{} // owner ("" = GM only) → parts
	for _, c := range list {
		after, ok := ttNum(c.it["hp"])
		if !ok {
			continue
		}
		d := after - c.before
		if d == 0 {
			continue
		}
		part := ttCleanName(ttItemLabel(c.it), 40, "单位") + " "
		if d < 0 {
			part += "−" + strconv.FormatFloat(-d, 'f', -1, 64)
		} else {
			part += "+" + strconv.FormatFloat(d, 'f', -1, 64)
		}
		exact := part + "（" + strconv.FormatFloat(c.before, 'f', -1, 64) + " → " + strconv.FormatFloat(after, 'f', -1, 64) + "）"
		owner, _ := c.it["owner"].(string)
		switch {
		case ttConcealed(c.it):
			secret[owner] = append(secret[owner], exact)
		case owner != "" || hpStep <= 0 || ttBool(c.it["bossExact"]):
			public = append(public, exact)
		default:
			public = append(public, part)
		}
	}
	if len(public) > 0 {
		e := newLogEntry("sys", u.name)
		e.Text = "调整生命值：" + strings.Join(public, "，")
		room.addLog(e)
	}
	for owner, parts := range secret { // hidden tokens: the GM and the token's own player
		e := newLogEntry("sys", u.name)
		e.Text = "调整生命值（隐藏单位，仅 " + map[bool]string{true: "GM ", false: "GM 和控制者"}[owner == ""] + "可见）：" + strings.Join(parts, "，")
		e.GMOnly = true
		e.For = owner
		room.addLog(e)
	}
}

// ===== Death saving throws =====

var ttStableStatus = map[string]interface{}{"id": "stable", "name": "稳定", "color": "#90a4ae", "icon": "💤"}
var ttDeadStatus = map[string]interface{}{"id": "dead", "name": "死亡", "color": "#424242", "icon": "💀"}

func ttDeathSaves(it map[string]interface{}) (s, f int) {
	if ds, ok := it["ds"].(map[string]interface{}); ok {
		a, _ := ttNum(ds["s"])
		b, _ := ttNum(ds["f"])
		return int(a), int(b)
	}
	return 0, 0
}

func ttRemoveStatus(it map[string]interface{}, ids ...string) {
	drop := map[string]bool{}
	for _, id := range ids {
		drop[id] = true
	}
	var out []interface{}
	for _, x := range ttStatusList(it) {
		if m, ok := x.(map[string]interface{}); ok {
			if id, _ := m["id"].(string); drop[id] {
				continue
			}
		}
		out = append(out, x)
	}
	if len(out) == 0 {
		delete(it, "status")
	} else {
		it["status"] = out
	}
}

// ttSetDeathSaves stores the tally and applies 稳定 / 死亡; returns a short outcome text.
func ttSetDeathSaves(it map[string]interface{}, s, f int) string {
	if f >= 3 {
		delete(it, "ds")
		ttRemoveStatus(it, "stable")
		ttAddStatus(it, ttDeadStatus)
		return "死亡"
	}
	if s >= 3 {
		delete(it, "ds")
		ttAddStatus(it, ttStableStatus)
		return "伤势稳定"
	}
	it["ds"] = map[string]interface{}{"s": float64(s), "f": float64(f)}
	return ""
}

// isPC: a player character — controlled by a player or linked to a PC sheet. Only player
// characters make death saving throws; everything else dies at 0 HP.
// companionsOf: summons that act on this token's turn — their sheet is kind "summon" with
// master = this token's sheet, initMode isn't "own" and they are not in the tracker themselves.
func (room *TTRoom) companionsOf(sc *TTScene, it map[string]interface{}) []map[string]interface{} {
	mid, _ := it["sheet"].(string)
	if mid == "" {
		return nil
	}
	var out []map[string]interface{}
	for _, o := range sc.Items {
		if o["kind"] != "token" {
			continue
		}
		if _, in := o["init"]; in {
			continue
		}
		sh := room.tokenSheet(o)
		if !ttFollowsMaster(sh) || sh["master"] != mid || room.isDeadToken(o) || ttBool(o["hidden"]) { // 倒下的 / 隐藏的随从：没有回合效果
			continue
		}
		out = append(out, o)
	}
	return out
}

// partyToken: 队伍一方的棋子（关联玩家角色卡，或主控是玩家角色卡的随从）
func (room *TTRoom) partyToken(it map[string]interface{}) bool {
	sh := room.tokenSheet(it)
	if sh == nil {
		return false
	}
	if sh["kind"] == "pc" {
		return true
	}
	if sh["kind"] == "summon" {
		if mid, _ := sh["master"].(string); mid != "" {
			if m := room.Sheets[mid]; m != nil && m["kind"] == "pc" {
				return true
			}
		}
	}
	return false
}

// ttOutOfTurn: 先攻轮转跳过的单位——死亡状态，或被 GM 隐藏（隐藏的棋子不参与任何判定，显示出来后再加入）
func ttOutOfTurn(it map[string]interface{}) bool {
	return ttStatusIDs(it)["dead"] || ttBool(it["hidden"])
}

// isDeadToken: 死亡状态，或不是玩家角色、生命值归零（和客户端 isDeadToken 一致）——不参与任何判定
func (room *TTRoom) isDeadToken(it map[string]interface{}) bool {
	if ttStatusIDs(it)["dead"] {
		return true
	}
	if room.isPC(it) {
		return false
	}
	max, _ := ttNum(it["hpMax"])
	if max <= 0 {
		return false
	}
	hp, ok := ttNum(it["hp"])
	return ok && hp <= 0
}

// ttReviveRe: 复活类法术可以对死亡的角色结算
var ttReviveRe = regexp.MustCompile(`(?i)复活|复生|起死回生|祈愿|revivify|raise\s*dead|resurrection|reincarnat|wish`)

func (room *TTRoom) isPC(it map[string]interface{}) bool {
	// 随从 / 召唤物（kind summon）倒下就是摧毁，没有死亡豁免
	if sh := room.tokenSheet(it); sh != nil && sh["kind"] == "summon" {
		return false
	}
	if owner, _ := it["owner"].(string); owner != "" {
		return true
	}
	sh := room.tokenSheet(it)
	return sh != nil && sh["kind"] == "pc"
}

// ttDamageAtZero: a player character at 0 HP that takes damage fails a death save (two on a
// critical hit); damage of at least its HP maximum kills it outright. Anyone else simply dies.
func ttDamageAtZero(it map[string]interface{}, dmg int, crit, pc bool) string {
	if ttStatusIDs(it)["dead"] {
		return ""
	}
	if !pc {
		delete(it, "ds")
		ttAddStatus(it, ttDeadStatus)
		return "倒下了"
	}
	max, _ := ttNum(it["hpMax"])
	if max > 0 && float64(dmg) >= max {
		delete(it, "ds")
		ttAddStatus(it, ttDeadStatus)
		return "伤害不低于生命上限：当场死亡"
	}
	s, f := ttDeathSaves(it)
	ttRemoveStatus(it, "stable")
	f++
	if crit {
		f++
	}
	if out := ttSetDeathSaves(it, s, f); out != "" {
		return "死亡豁免失败 → " + out
	}
	return "死亡豁免失败 " + strconv.Itoa(f) + "/3"
}

// applyDeath handles {op:"death", ids}: roll death saves for tokens at 0 HP
// (GM, or the player controlling the token).
func (room *TTRoom) applyDeath(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	var changed []map[string]interface{}
	for _, id := range req.IDs {
		it := sc.Items[id]
		if it == nil || it["kind"] != "token" {
			continue
		}
		if owner, _ := it["owner"].(string); !gm && (owner == "" || owner != u.name) {
			continue
		}
		max, _ := ttNum(it["hpMax"])
		hp, hasHP := ttNum(it["hp"])
		if !hasHP { // 没写 hp = 满血（和 ttApplyHP 一致）
			hp = max
		}
		conds := ttStatusIDs(it)
		if max <= 0 || hp > 0 || conds["dead"] || conds["stable"] || !room.isPC(it) { // 只有玩家角色做死亡豁免
			continue
		}
		dexpr := "1d20"
		if conds["hope"] { // 希望信标：死亡豁免优势
			dexpr = "2d20kh1"
		}
		res, err := RollTabletopDice(dexpr)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		s, f := ttDeathSaves(it)
		nat := res.Total
		outcome := ""
		switch {
		case nat == 20:
			it["hp"] = 1.0
			delete(it, "ds")
			ttRemoveStatus(it, "unconscious", "stable") // 恢复意识
			outcome = "天然 20：恢复 1 点生命值，醒了过来"
		case nat == 1:
			f += 2
		case nat >= 10:
			s++
		default:
			f++
		}
		if nat != 20 {
			if out := ttSetDeathSaves(it, s, f); out != "" {
				outcome = out
			} else {
				outcome = "成功 " + strconv.Itoa(s) + "/3 · 失败 " + strconv.Itoa(f) + "/3"
			}
		}
		changed = append(changed, it)
		e := newLogEntry("roll", u.name)
		e.Label = ttCleanName(ttItemLabel(it)+"·死亡豁免", 40, "死亡豁免")
		e.Roll = res
		e.Text = outcome
		e.Hidden = ttConcealed(it) || req.Hidden
		room.addLog(e)
	}
	if len(changed) == 0 {
		return http.StatusBadRequest, "没有需要进行死亡豁免的棋子（只有 0 生命值的玩家角色才做死亡豁免）"
	}
	room.broadcastItems(changed)
	return 0, ""
}

// ===== Portals =====
// Legacy portals (new ones are item kind "portal", see tabletop_portal.go):
// A portal is a token with item["portal"] = {tag, r} (r = trigger radius in scene units).
// {op:"portal", ids:[token], from:portalId (scene), target:portalId (optional)} moves the
// token (and its followers) to another portal with the same tag. Hidden portals work as
// one-way exits: players can't see them, but a portal with a single partner sends them there.
func ttPortal(it map[string]interface{}) (tag string, r float64, ok bool) {
	p, is := it["portal"].(map[string]interface{})
	if !is || it["kind"] != "token" {
		return "", 0, false
	}
	tag, _ = p["tag"].(string)
	r, _ = ttNum(p["r"])
	return strings.TrimSpace(tag), r, true
}

func ttItemCenter(it map[string]interface{}) (float64, float64) {
	x, _ := ttNum(it["x"])
	y, _ := ttNum(it["y"])
	w, ok := ttNum(it["w"])
	if !ok {
		w = 70
	}
	h, ok := ttNum(it["h"])
	if !ok {
		h = w
	}
	return x + w/2, y + h/2
}

func (room *TTRoom) applyPortal(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	from := sc.Items[req.Scene]
	if from != nil && from["kind"] == "portal" { // 新版传送门（tabletop_portal.go）
		return room.usePortal(u, gm, sc, from, req)
	}
	tag, radius, ok := ttPortal(from)
	if !ok || len(req.IDs) == 0 || (!gm && ttHiddenFrom(from, u.name)) {
		return http.StatusBadRequest, "不是传送门"
	}
	var dest map[string]interface{}
	var candidates []map[string]interface{}
	for id, it := range sc.Items {
		if t2, _, ok := ttPortal(it); ok && it["id"] != from["id"] && t2 == tag && (gm || !ttHiddenFrom(it, u.name)) {
			candidates = append(candidates, it)
			if id == req.Target {
				dest = it
			}
		}
	}
	if dest == nil {
		if len(candidates) != 1 {
			return http.StatusBadRequest, "请选择要去的传送门"
		}
		dest = candidates[0]
	}
	fx, fy := ttItemCenter(from)
	dx, dy := ttItemCenter(dest)
	var moved []ttMove
	var changed []map[string]interface{}
	for i, id := range req.IDs {
		it := sc.Items[id]
		if it == nil || it["kind"] != "token" || it["portal"] != nil {
			continue
		}
		owner, _ := it["owner"].(string)
		if !gm && (ttHiddenFrom(it, u.name) || ((owner == "" || owner != u.name) && (ttBool(it["locked"]) || !room.setting("playerMoveOthers", true)))) {
			continue
		}
		cx, cy := ttItemCenter(it)
		if radius > 0 && math.Hypot(cx-fx, cy-fy) > radius*1.5 {
			continue // must be standing on the entrance
		}
		// arrivals spread out a little so several travellers don't stack
		ox, oy := 0.0, 0.0
		if i > 0 {
			a := float64(i) * 2.4
			ox, oy = math.Cos(a)*float64(20+i*8), math.Sin(a)*float64(20+i*8)
		}
		nx, ny := dx-cx+ox, dy-cy+oy
		x, _ := ttNum(it["x"])
		y, _ := ttNum(it["y"])
		it["x"], it["y"] = x+nx, y+ny
		moved = append(moved, ttMove{id, nx, ny})
		changed = append(changed, it)
	}
	if len(changed) == 0 {
		return http.StatusBadRequest, "没有可以传送的棋子（需要站在传送门上）"
	}
	if !gm {
		req.setPortalFocus(changed)
	}
	inBatch := map[string]bool{}
	for _, m := range moved {
		inBatch[m.id] = true
	}
	changed = append(changed, sc.moveFollowers(moved, inBatch)...)
	room.broadcastItems(changed)
	if !ttConcealed(dest) {
		room.broadcastAll(ttMsg(map[string]interface{}{"type": "fx", "from": u.name, "color": ttColorFor(u.name),
			"fx": map[string]interface{}{"t": "portal", "x": dx, "y": dy}}))
	}
	return 0, ""
}
