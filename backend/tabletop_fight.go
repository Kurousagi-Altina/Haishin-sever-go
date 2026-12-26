package main

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// 战斗提示（docs/战斗规则.md）：回合开始 / 结束时的处理、专注豁免、状态的重复豁免与持续伤害、
// 借机攻击提示、怪物的传奇动作 / 传奇抗性 / 充能。原则是只提示、不强制，每类都能在房间设置里关掉：
// hintOA（借机攻击）、hintEcon（动作经济）、hintTurn（回合开始 / 结束效果）、hintLegend（传奇 / 充能）。

var (
	ttLRRe       = regexp.MustCompile(`传奇抗性\s*[（(]\s*(\d+)\s*[/／]\s*日`)
	ttLARe       = regexp.MustCompile(`(?:传奇动作使用次数|使用次数)\s*[：:]\s*(\d+)|(\d+)\s*次传奇动作`)
	ttRechargeRe = regexp.MustCompile(`充能\s*(\d)(?:\s*[-–—~～]\s*6)?`)
)

// ttStatusMaps returns the token's status entries as maps (in place, so changes stick).
func ttStatusMaps(it map[string]interface{}) []map[string]interface{} {
	var out []map[string]interface{}
	for _, x := range ttStatusList(it) {
		if m, ok := x.(map[string]interface{}); ok {
			out = append(out, m)
		}
	}
	return out
}

// moveDamageHints: 轰雷剑——带「mv」的棋子移动了 5 尺以上：提示控制者和 GM（是不是主动移动由他们判断），点按钮结算
func (room *TTRoom) moveDamageHints(sc *TTScene, moved []ttMove) {
	grid, _ := ttNum(sc.Props["gridSize"])
	if grid <= 0 {
		grid = 70
	}
	for _, m := range moved {
		it := sc.Items[m.id]
		if it == nil || it["kind"] != "token" {
			continue
		}
		dx, dy := m.dx, m.dy
		if dx < 0 {
			dx = -dx
		}
		if dy < 0 {
			dy = -dy
		}
		if dx < grid*0.9 && dy < grid*0.9 {
			continue
		}
		hinted := false
		for _, st := range ttStatusMaps(it) {
			mv, ok := st["mv"].(map[string]interface{})
			if !ok || ttBool(st["mvh"]) {
				continue
			}
			st["mvh"] = true // 同一个效果只提示一次
			hinted = true
			name, _ := st["name"].(string)
			dice, _ := mv["dice"].(string)
			typ, _ := mv["type"].(string)
			room.hint(it, ttItemLabel(it)+" 移动了 5 尺以上：如果是主动移动，「"+name+"」造成 "+dice+" "+typ+"伤害并结束（被推开等非自愿移动不算）", "mv:"+m.id+":"+name)
		}
		if hinted {
			room.broadcastItems([]map[string]interface{}{it})
		}
	}
}

func ttStatusByName(it map[string]interface{}, name string) map[string]interface{} {
	for _, m := range ttStatusMaps(it) {
		if n, _ := m["name"].(string); n == name {
			return m
		}
	}
	return nil
}

// ttRemoveStatusNamed removes the statuses called name. When one of them leads a group (一个法术同时施加的几种状态：
// 催眠图纹的魅惑 + 失能，塔莎狂笑术的失能 + 倒地), the rest of that group goes too.
func ttRemoveStatusNamed(it map[string]interface{}, name string) {
	grps := map[string]bool{}
	for _, x := range ttStatusList(it) {
		if m, ok := x.(map[string]interface{}); ok && m["name"] == name && ttBool(m["lead"]) {
			if g, _ := m["grp"].(string); g != "" {
				grps[g] = true
			}
		}
	}
	var keep []interface{}
	for _, x := range ttStatusList(it) {
		if m, ok := x.(map[string]interface{}); ok {
			if g, _ := m["grp"].(string); m["name"] == name || (g != "" && grps[g]) {
				continue
			}
		}
		keep = append(keep, x)
	}
	if len(keep) > 0 {
		it["status"] = keep
	} else {
		delete(it, "status")
	}
}

// ===================== 怪物资源：传奇动作 / 传奇抗性 / 充能 =====================

type ttMonRes struct {
	name   string
	max    int
	kind   string // la / lr / rc
	rcMin  int
	sortBy int
}

// ttMonsterRes reads a monster sheet's Legendary Actions (uses per round), Legendary Resistance (x/day)
// and Recharge abilities.
func ttMonsterRes(sh map[string]interface{}) []ttMonRes {
	if sh == nil || sh["kind"] == "pc" {
		return nil
	}
	var out []ttMonRes
	seen := map[string]bool{}
	add := func(r ttMonRes) {
		if !seen[r.name] && r.max > 0 && len(out) < 8 {
			seen[r.name] = true
			out = append(out, r)
		}
	}
	scan := func(title string, entries []map[string]interface{}) {
		for _, e := range entries {
			name, _ := e["name"].(string)
			text, _ := e["text"].(string)
			if m := ttLRRe.FindStringSubmatch(name + " " + text); m != nil && strings.Contains(name, "传奇抗性") {
				n, _ := strconv.Atoi(m[1])
				add(ttMonRes{name: "传奇抗性", max: n, kind: "lr"})
			}
			if m := ttRechargeRe.FindStringSubmatch(name); m != nil {
				min, _ := strconv.Atoi(m[1])
				base := strings.TrimSpace(regexp.MustCompile(`[（(][^）)]*充能[^）)]*[）)]`).ReplaceAllString(name, ""))
				base = strings.TrimSuffix(base, "。")
				if base == "" {
					base = "充能能力"
				}
				if min >= 2 && min <= 6 {
					add(ttMonRes{name: ttCleanName("充能·"+base, 20, "充能能力"), max: 1, kind: "rc", rcMin: min})
				}
			}
		}
		if strings.Contains(title, "传奇动作") {
			n := 0
			for _, e := range entries {
				text, _ := e["text"].(string)
				name, _ := e["name"].(string)
				if m := ttLARe.FindStringSubmatch(name + " " + text); m != nil {
					if m[1] != "" {
						n, _ = strconv.Atoi(m[1])
					} else {
						n, _ = strconv.Atoi(m[2])
					}
					break
				}
			}
			if n <= 0 || n > 9 {
				n = 3
			}
			add(ttMonRes{name: "传奇动作", max: n, kind: "la"})
		}
	}
	for _, sec := range ttSheetList(sh, "sections") {
		title, _ := sec["title"].(string)
		scan(title, ttSheetList(sec, "entries"))
	}
	scan("", ttSheetList(sh, "features"))
	return out
}

// ensureMonsterRes adds the monster's legendary / recharge counters to the token once (they can be
// edited or deleted afterwards like any token resource). Reports whether the token changed.
func (room *TTRoom) ensureMonsterRes(it map[string]interface{}) bool {
	if ttBool(it["monRes"]) {
		return false
	}
	defs := ttMonsterRes(room.tokenSheet(it))
	if len(defs) == 0 {
		return false
	}
	it["monRes"] = true
	res, _ := it["res"].([]interface{})
	have := map[string]bool{}
	for _, x := range res {
		if m, ok := x.(map[string]interface{}); ok {
			n, _ := m["name"].(string)
			have[n] = true
		}
	}
	for _, d := range defs {
		if have[d.name] || len(res) >= 12 {
			continue
		}
		r := map[string]interface{}{"id": ttRandomID(6), "name": d.name, "type": "count", "cur": float64(d.max), "max": float64(d.max), "icon": "gem", d.kind: true}
		if d.kind == "rc" {
			r["rc"] = float64(d.rcMin)
		}
		res = append(res, r)
	}
	it["res"] = res
	return true
}

func ttResList(it map[string]interface{}) []map[string]interface{} {
	var out []map[string]interface{}
	if list, ok := it["res"].([]interface{}); ok {
		for _, x := range list {
			if m, ok := x.(map[string]interface{}); ok {
				out = append(out, m)
			}
		}
	}
	return out
}

// ttLegendRes finds the token's legendary-action ("la") / legendary-resistance ("lr") counter.
func ttLegendRes(it map[string]interface{}, kind string) map[string]interface{} {
	name := map[string]string{"la": "传奇动作", "lr": "传奇抗性"}[kind]
	for _, r := range ttResList(it) {
		if ttBool(r[kind]) || r["name"] == name {
			return r
		}
	}
	return nil
}

// ===================== 回合开始 / 结束 =====================

func (room *TTRoom) hint(it map[string]interface{}, text, ref string) {
	e := newLogEntry("sys", "⏱")
	e.Text = text
	e.GMOnly = true
	e.For, _ = it["owner"].(string)
	e.Ref = ref
	room.addLog(e)
}

// turnStart runs when a creature's turn begins (combat start / next).
func (room *TTRoom) turnStart(sc *TTScene, it map[string]interface{}) {
	if it == nil {
		return
	}
	changed := false
	if _, ok := it["econ"]; ok { // 动作、附赠动作、反应在自己回合开始时恢复
		delete(it, "econ")
		changed = true
	}
	id, _ := it["id"].(string)
	label := ttItemLabel(it)
	room.expireBySource(sc, id, "start")
	if room.setting("hintTurn", true) {
		if ttStatusIDs(it)["dodging"] { // 闪避持续到自己下个回合开始
			ttRemoveStatus(it, "dodging")
			changed = true
		}
		for _, st := range ttStatusMaps(it) { // 「直到你下回合开始」的状态（吸收元素的抗性等）
			if st["until"] == "start" {
				name, _ := st["name"].(string)
				ttRemoveStatusNamed(it, name)
				changed = true
			}
		}
		for _, st := range ttStatusMaps(it) {
			name, _ := st["name"].(string)
			if dot, ok := st["dot"].(map[string]interface{}); ok && dot["when"] != "end" {
				dice, _ := dot["dice"].(string)
				typ, _ := dot["type"].(string)
				room.hint(it, label+" 回合开始：「"+name+"」造成 "+dice+" "+typ+"伤害", "dot:"+id+":"+name)
			}
			if sv, ok := st["save"].(map[string]interface{}); ok && sv["when"] == "start" {
				room.hint(it, label+" 回合开始：「"+name+"」"+ttSaveText(sv), "ssave:"+id+":"+name)
			}
		}
	}
	if room.setting("hintLegend", true) {
		if room.ensureMonsterRes(it) {
			changed = true
		}
		for _, r := range ttResList(it) {
			max, _ := ttNum(r["max"])
			cur, _ := ttNum(r["cur"])
			if ttBool(r["la"]) && cur < max { // 传奇动作在自己回合开始时全部恢复
				r["cur"] = max
				changed = true
			}
			if min, ok := ttNum(r["rc"]); ok && min > 0 && cur < max {
				res, err := RollTabletopDice("1d6")
				if err != nil {
					continue
				}
				name, _ := r["name"].(string)
				e := newLogEntry("roll", "⏱")
				e.Label = ttCleanName(label+"·"+name+" 充能", 50, "充能")
				e.Roll = res
				if float64(res.Total) >= min {
					r["cur"] = max
					e.Text = "掷出 " + strconv.Itoa(res.Total) + "（需要 " + strconv.Itoa(int(min)) + "–6）：恢复了"
					changed = true
				} else {
					e.Text = "掷出 " + strconv.Itoa(res.Total) + "（需要 " + strconv.Itoa(int(min)) + "–6）：还没恢复"
				}
				e.Hidden = ttConcealed(it) || it["owner"] == nil || it["owner"] == ""
				room.addLog(e)
			}
		}
	}
	if changed {
		room.broadcastItems([]map[string]interface{}{it})
	}
}

func ttSaveText(sv map[string]interface{}) string {
	ab, _ := sv["ab"].(string)
	dc, _ := ttNum(sv["dc"])
	return "需要" + ttAbilityCN[ab] + "豁免 DC " + strconv.Itoa(int(dc)) + "，成功则结束"
}

// turnEnd runs when a creature ends its turn (before "next" moves on).
func (room *TTRoom) turnEnd(sc *TTScene, it map[string]interface{}, order []map[string]interface{}) {
	if it == nil {
		return
	}
	id, _ := it["id"].(string)
	label := ttItemLabel(it)
	room.expireBySource(sc, id, "end")
	if room.setting("hintTurn", true) {
		if ttStatusIDs(it)["disengaged"] { // 撤离只在本回合有效
			ttRemoveStatus(it, "disengaged")
			room.broadcastItems([]map[string]interface{}{it})
		}
		if room.setting("hintClass", true) && room.setting("hcMonk", true) && ttClassLevel(room.tokenSheet(it), "武僧") >= 10 { // 武僧·返本还元：回合结束时可以移除魅惑、恐慌或中毒之一
			var cs []string
			conds := ttStatusIDs(it)
			for _, c := range [][2]string{{"charmed", "魅惑"}, {"frightened", "恐慌"}, {"poisoned", "中毒"}} {
				if conds[c[0]] {
					cs = append(cs, c[1])
				}
			}
			if len(cs) == 1 {
				room.hint(it, label+" 回合结束：返本还元，可以移除「"+cs[0]+"」", "selfrest:"+id)
			} else if len(cs) > 1 {
				room.hint(it, label+" 回合结束：返本还元，可以移除「"+strings.Join(cs, "」「")+"」中的一个", "selfrest:"+id)
			}
		}
		ended := false
		for _, st := range ttStatusMaps(it) { // 「直到本回合结束」的状态（哨兵的阻拦等）
			if st["until"] == "end" {
				name, _ := st["name"].(string)
				ttRemoveStatusNamed(it, name)
				ended = true
			}
		}
		if ended {
			room.broadcastItems([]map[string]interface{}{it})
		}
		for _, st := range ttStatusMaps(it) {
			name, _ := st["name"].(string)
			if sv, ok := st["save"].(map[string]interface{}); ok && sv["when"] != "start" {
				room.hint(it, label+" 回合结束：「"+name+"」"+ttSaveText(sv), "ssave:"+id+":"+name)
			}
			if dot, ok := st["dot"].(map[string]interface{}); ok && dot["when"] == "end" {
				dice, _ := dot["dice"].(string)
				typ, _ := dot["type"].(string)
				room.hint(it, label+" 回合结束：「"+name+"」造成 "+dice+" "+typ+"伤害", "dot:"+id+":"+name)
			}
		}
	}
	if room.setting("hintLegend", true) { // 另一个生物的回合结束：传奇动作的使用时机
		var names, ids []string
		for _, o := range order {
			if o["id"] == id {
				continue
			}
			conds := ttStatusIDs(o)
			if conds["dead"] || ttIncapacitated(conds) {
				continue
			}
			if r := ttLegendRes(o, "la"); r != nil {
				if cur, _ := ttNum(r["cur"]); cur > 0 {
					max, _ := ttNum(r["max"])
					names = append(names, ttItemLabel(o)+"（剩 "+strconv.Itoa(int(cur))+"/"+strconv.Itoa(int(max))+"）")
					ids = append(ids, o["id"].(string))
				}
			}
		}
		if len(ids) > 0 {
			e := newLogEntry("sys", "⏱")
			e.Text = label + " 的回合结束：可以使用传奇动作 —— " + strings.Join(names, "、")
			e.GMOnly = true
			e.Ref = "la:" + strings.Join(ids, ",")
			room.addLog(e)
		}
	}
}

// ensureCombatRes gives every monster in the tracker its legendary / recharge counters at combat start.
func (room *TTRoom) ensureCombatRes(order []map[string]interface{}) {
	if !room.setting("hintLegend", true) {
		return
	}
	var changed []map[string]interface{}
	for _, it := range order {
		if room.ensureMonsterRes(it) {
			changed = append(changed, it)
		}
	}
	if len(changed) > 0 {
		room.broadcastItems(changed)
	}
}

// ===================== 豁免、持续伤害、借机攻击 =====================

// rollTokenSave rolls a saving throw for a token like actions do: the sheet's save bonus, judgement
// modifiers (bonuses and advantage), conditions, bless / bane and exhaustion. adv adds sources of advantage.
func (room *TTRoom) rollTokenSave(it map[string]interface{}, ab string, adv, disSrc []string) (*TTDiceResult, []string, error) {
	conds := ttStatusIDs(it)
	if (ab == "str" || ab == "dex") && (conds["paralyzed"] || conds["stunned"] || conds["unconscious"] || conds["petrified"]) {
		return nil, []string{"自动失败"}, nil
	}
	tr := room.traitsOf(it)
	sb := room.saveBonus(it, ab)
	more, bonusNotes, advSrc := tr.saveMods(ab, false, false, "", "", conds)
	sb += more
	if ab == "dex" && conds["slowspell"] { // 缓慢术：敏捷豁免 −2
		sb -= 2
		bonusNotes = append(bonusNotes, "缓慢术-2")
	}
	advSrc = append(advSrc, adv...)
	if conds["lucky"] { // 幸运：用掉一个幸运点换来的优势
		advSrc = append(advSrc, "幸运")
		ttRemoveStatus(it, "lucky")
		room.broadcastItems([]map[string]interface{}{it})
	}
	hasAdv := ab == "dex" && (conds["hasted"] || conds["dodging"]) || len(advSrc) > 0
	dis := ab == "dex" && conds["restrained"] || len(disSrc) > 0
	var notes []string
	if len(bonusNotes) > 0 {
		notes = append(notes, "豁免 "+ttJoinNotes(bonusNotes))
	}
	if len(advSrc) > 0 {
		notes = append(notes, "优势："+ttJoinNotes(advSrc))
	}
	if len(disSrc) > 0 {
		notes = append(notes, "劣势："+ttJoinNotes(disSrc))
	}
	expr := "1d20"
	if hasAdv && !dis {
		expr = "2d20kh1"
	} else if dis && !hasAdv {
		expr = "2d20kl1"
	}
	if sb != 0 {
		expr += ttSigned(sb)
	}
	if conds["blessed"] { // 祝福、灾祸同时存在时各算各的
		expr += "+1d4"
	}
	if conds["baned"] {
		expr += "-1d4"
	}
	if lv := ttStatusLevel(it, "exhaustion"); lv > 0 {
		expr += ttSigned(-2 * lv)
	}
	r, err := RollTabletopDice(expr)
	return r, notes, err
}

// applyFight: ops "fight.save" (Mode conc: concentration save at DC; Mode status: the repeated save of the
// status named Text), "fight.dot" (ongoing damage of the status named Text) and "oa.hint" (IDs = [enemy, mover]).
func (room *TTRoom) applyFight(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	if len(req.IDs) == 0 {
		return http.StatusBadRequest, "缺少目标"
	}
	it := sc.Items[req.IDs[0]]
	if it == nil || it["kind"] != "token" {
		return http.StatusBadRequest, "棋子不在当前场景"
	}
	owner, _ := it["owner"].(string)
	mine := gm || (owner != "" && owner == u.name)
	label := ttItemLabel(it)
	switch req.Op {
	case "fight.save":
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子掷豁免"
		}
		weird := false
		var ab, title, statusName string
		var dc int
		var adv, dis []string
		if req.Mode == "conc" {
			if !ttStatusIDs(it)["concentration"] {
				return http.StatusBadRequest, label + " 已经不在专注了"
			}
			if req.Text != "" {
				for _, old := range room.Log {
					if old.ID==req.Text && old.Act!=nil {idx:=req.HitIndex;for _,h:=range old.Act.Targets{if h.ID!=req.IDs[0]{continue};if idx==0 && (h.Amount>=0 || h.ConcCast!="" && h.ConcCast!=ttActiveCast(it)){return http.StatusBadRequest,"原伤害或专注已改变"};idx--};if idx>=0 || req.HitIndex<0{return http.StatusBadRequest,"找不到这次伤害"}}
 if old.Ref == "conc:"+req.Text+":"+req.IDs[0]+ttHitSuffix(req.HitIndex) {
						return http.StatusBadRequest, "这次专注豁免已结算"
					}
				}
			}
			ab, dc, title = "con", req.DC, "专注豁免"
			if dc < 10 {
				dc = 10
			}
			if dc > 30 {
				dc = 30
			}
			if room.setting("hintFeat", true) && ttSheetHas(room.tokenSheet(it), "战争施法者", "战地施法者", "warcaster") { // 专长开关
				adv = append(adv, "战地施法者")
			}
			for i := len(room.Log) - 1; i >= 0 && ttIDRe.MatchString(req.Text); i-- { // 伤害来源有巫师杀手：劣势
				if room.Log[i].ID != req.Text {
					continue
				}
				if room.Log[i].Act != nil {
					for _, h := range room.Log[i].Act.Targets {
						if h.ID == req.IDs[0] && strings.Contains(h.Note, "巫师杀手") {
							dis = append(dis, "巫师杀手")
						}
					}
				}
				break
			}
		} else {
			st := ttStatusByName(it, req.Text)
			sv, _ := st["save"].(map[string]interface{})
			if sv == nil {
				return http.StatusBadRequest, "这个状态已经结束了"
			}
			weird = ttBool(sv["weird"])
			ab, _ = sv["ab"].(string)
			v, _ := ttNum(sv["dc"])
			dc, statusName, title = int(v), req.Text, "「"+req.Text+"」豁免"
			if _, ok := ttAbilityCN[ab]; !ok || dc <= 0 {
				return http.StatusBadRequest, "状态的豁免设置不完整"
			}
			if req.Mode == "statusadv" { // 塔莎狂笑术：受到伤害触发的这次豁免具有优势
				if !ttBool(st["dmgSave"]) {
					return http.StatusBadRequest, "这个状态受伤时不能重新豁免"
				}
				adv = append(adv, "受伤触发")
			}
		}
		r, notes, err := room.rollTokenSave(it, ab, adv, dis)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		if r != nil && req.Mode == "conc" && room.setting("hintClass", true) && room.setting("hcDruid", true) { // 星辰结社·巨龙座：维持专注的豁免，d20 掷出 9 或更低视为 10
			for _, st := range ttStatusMaps(it) {
				if st["id"] == "starry" && st["form"] == "dragon" {
					if nat := ttNaturalD20(r); nat > 0 && nat < 10 {
						r.Total += 10 - nat
						notes = append(notes, "巨龙座：d20 "+strconv.Itoa(nat)+" 视为 10")
					}
				}
			}
		}
		ok := r != nil && r.Total >= dc
		e := newLogEntry("roll", u.name)
		if req.Mode == "conc" && ttIDRe.MatchString(req.Text) {
			e.Ref = "conc:" + req.Text + ":" + req.IDs[0] + ttHitSuffix(req.HitIndex) // 这次受伤的专注豁免已经掷过：按钮不再显示
		}
		e.Label = ttCleanName(label+"·"+title+" DC "+strconv.Itoa(dc), 50, title)
		e.Roll = r
		e.Hidden = ttConcealed(it)
		res := "失败"
		if ok {
			res = "成功"
		} else if r == nil {
			res = "自动失败"
		}
		if req.Mode == "conc" {
			if ok {
				res += "，保持专注"
			} else {
				spell := ""
				if st := ttStatusByName(it, "专注"); st != nil {
					spell, _ = st["spell"].(string)
				}
				ttRemoveStatus(it, "concentration")
				res += "，专注结束" + map[bool]string{true: "（" + spell + "）", false: ""}[spell != ""]
				id, _ := it["id"].(string)
				room.broadcastItems(append([]map[string]interface{}{it}, room.endConc(room.activeScene(), id, nil)...)) // 专注法术施加的状态一起结束
			}
		} else if ok {
			ttRemoveStatusNamed(it, statusName)
			res += "，「" + statusName + "」结束"
			room.broadcastItems([]map[string]interface{}{it})
		} else {
			res += "，「" + statusName + "」继续"
		}
		e.Text = strings.TrimSpace(res + " " + strings.Join(notes, " "))
		room.addLog(e)
		if !ok && weird {
			return room.applyAction(u, true, &ttOpRequest{Act: &TTActionReq{Name: "怪影杀手（恐慌）", Kind: "auto", Magic: true, Damage: "5d10", DamageType: "心灵", Targets: []TTActionTarget{{ID: req.IDs[0]}}}})
		}

	case "fight.portent": // 预言师·预兆：长休后掷两枚（14 级三枚）d20 记在棋子上，之后可以替换 d20 检定
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子掷预兆"
		}
		n := 2
		if ttClassLevel(room.tokenSheet(it), "法师") >= 14 {
			n = 3
		}
		var vals []interface{}
		var txt []string
		for i := 0; i < n; i++ {
			r, err := RollTabletopDice("1d20")
			if err != nil {
				return http.StatusBadRequest, err.Error()
			}
			vals = append(vals, float64(r.Total))
			txt = append(txt, strconv.Itoa(r.Total))
		}
		it["portent"] = vals
		room.broadcastItems([]map[string]interface{}{it})
		e := newLogEntry("sys", u.name)
		e.Text = "🔮 " + label + " 的预兆：" + strings.Join(txt, "、") + "（每回合可以用一个替换你或看得见的生物的 d20 检定）"
		room.addLog(e)

	case "fight.surge": // 狂野魔法浪涌：check = 先掷 d20，20 才掷浪涌表；table = 直接掷浪涌表。结果写进记录，所有人可见
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子掷浪涌"
		}
		hidden := ttConcealed(it)
		if req.Mode == "check" {
			r, err := RollTabletopDice("1d20")
			if err != nil {
				return http.StatusBadRequest, err.Error()
			}
			e := newLogEntry("roll", u.name)
			e.Label = ttCleanName("🌀 狂野魔法浪涌检定·"+label, 50, "狂野魔法浪涌检定")
			e.Roll = r
			e.Hidden = hidden
			if r.Total != 20 {
				e.Text = "没掷出 20，这次没有浪涌"
				room.addLog(e)
				break
			}
			e.Text = "掷出 20：在狂野魔法浪涌表上掷 d100！"
			room.addLog(e)
		} else if req.Mode != "table" {
			return http.StatusBadRequest, "无效的浪涌操作"
		}
		return room.rollSurge(u, label, ttCleanName(req.Text, 20, ""), hidden)

	case "fight.mv": // 轰雷剑：主动移动后结算「mv」伤害，效果随即结束
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子结算"
		}
		st := ttStatusByName(it, req.Text)
		mv, _ := st["mv"].(map[string]interface{})
		if mv == nil {
			return http.StatusBadRequest, "这个效果已经结束了"
		}
		dice, _ := mv["dice"].(string)
		typ, _ := mv["type"].(string)
		ttRemoveStatusNamed(it, req.Text)
		room.broadcastItems([]map[string]interface{}{it})
		return room.applyAction(u, true, &ttOpRequest{Act: &TTActionReq{Name: req.Text + "（主动移动）", Kind: "auto", Damage: dice, DamageType: typ, Magic: true, Spell: true,
			Targets: []TTActionTarget{{ID: req.IDs[0]}}}})

	case "fight.dot":
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子结算"
		}
		st := ttStatusByName(it, req.Text)
		dot, _ := st["dot"].(map[string]interface{})
		if dot == nil {
			return http.StatusBadRequest, "这个状态已经结束了"
		}
		dice, _ := dot["dice"].(string)
		typ, _ := dot["type"].(string)
		once := ttBool(dot["once"])
		code, msg := room.applyAction(u, true, &ttOpRequest{Act: &TTActionReq{Name: req.Text + "（持续伤害）", Kind: "auto", Damage: dice, Magic: once, DamageType: typ, Targets: []TTActionTarget{{ID: req.IDs[0]}}}})
		if code == 0 && once {
			ttRemoveStatusNamed(it, req.Text)
			room.broadcastItems([]map[string]interface{}{it})
		}
		return code, msg

	case "fight.escape": // 挣脱擒抱：力量（运动）或敏捷（特技）检定，取高的，对抗擒抱时的 DC
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子挣脱"
		}
		var st map[string]interface{}
		for _, m := range ttStatusMaps(it) {
			if m["id"] == "grappled" {
				st = m
			}
		}
		if st == nil {
			return http.StatusBadRequest, label + " 没有被擒抱"
		}
		dc := 0
		if v, ok := ttNum(st["dc"]); ok {
			dc = int(v)
		}
		if dc <= 0 && req.DC > 0 {
			dc = req.DC
		}
		if dc <= 0 {
			return http.StatusBadRequest, "不知道这次擒抱的 DC（在状态的 ⏱ 里设置，或由 GM 处理）"
		}
		sh := room.abilSheet(room.tokenSheet(it))
		best, how := -99, ""
		for _, c := range []struct{ skill, ab string }{{"运动", "str"}, {"特技", "dex"}} {
			v, found := 0, false
			for _, sk := range ttSheetList(sh, "skills") {
				if n, _ := sk["name"].(string); strings.Contains(n, c.skill) {
					if b, ok := ttNum(strings.ReplaceAll(ttStr(sk["bonus"]), "+", "")); ok {
						v, found = int(b), true
					}
				}
			}
			if !found {
				v = ttSheetAbilityMod(sh, c.ab)
			}
			if v > best {
				best, how = v, c.skill
			}
		}
		expr := "1d20"
		if lv := ttStatusLevel(it, "exhaustion"); lv > 0 {
			best -= 2 * lv
		}
		if best != 0 {
			expr += ttSigned(best)
		}
		r, err := RollTabletopDice(expr)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		e := newLogEntry("roll", u.name)
		e.Label = ttCleanName(label+"·挣脱擒抱（"+how+"）DC "+strconv.Itoa(dc), 50, "挣脱擒抱")
		e.Roll = r
		e.Hidden = ttConcealed(it)
		if r.Total >= dc {
			ttRemoveStatus(it, "grappled")
			room.broadcastItems([]map[string]interface{}{it})
			e.Text = "成功，挣脱了擒抱"
		} else {
			e.Text = "失败，仍被擒抱"
		}
		room.addLog(e)

	case "fight.counter": // 法术反制：施法者体质豁免对抗反制者的法术 DC，失败则这次施法作废
		if !mine {
			return http.StatusForbidden, "只能替自己的棋子施放法术反制"
		}
		var e *TTLogEntry
		for i := range room.Log {
			if room.Log[i].ID == req.Text {
				e = &room.Log[i]
			}
		}
		if e == nil || e.Act == nil || !e.Act.Spell {
			return http.StatusBadRequest, "找不到这次施法（太久远的记录不能再反制）"
		}
		if e.Act.Zone {
			return http.StatusBadRequest, "这是持续区域的重新结算，不是施法，不能反制"
		}
		if e.Act.Ongoing {
			return http.StatusBadRequest, "持续法术的后续行动不能反制"
		}
		after := false // 法术反制是施法当下的反应：之后已经有别的行动结算了就不能再反制（回滚会抹掉后面的伤害）
		for i := range room.Log {
			if room.Log[i].ID == req.Text {
				after = true
			} else if after && room.Log[i].Kind == "action" && room.Log[i].Ref == "" {
				return http.StatusBadRequest, "这次施法之后已经有别的行动结算了，不能再反制（请 GM 手动处理）"
			}
		}
		if e.Scene != "" && e.Scene != room.activeScene().ID {
			return http.StatusBadRequest, "这次施法是在别的场景"
		}
		ref := "cs:" + req.Text
		for _, x := range room.Log {
			if x.Ref == ref {
				return http.StatusBadRequest, "这道法术已经被反制过了"
			}
		}
		sh := room.tokenSheet(it)
		if !ttSheetHasSpell(sh, "法术反制") && !ttSheetHas(sh, "法术反制", "counterspell") {
			return http.StatusBadRequest, "角色卡上没有「法术反制」"
		}
		if econ, _ := it["econ"].(map[string]interface{}); econ != nil && ttBool(econ["r"]) {
			return http.StatusBadRequest, label + " 这一轮已经用过反应了"
		}
		caster := sc.Items[e.Act.CasterID]
		if caster == nil {
			return http.StatusBadRequest, "看不到施法者，请 GM 手动处理（撤销这次结算即可）"
		}
		dc := 0
		if c := ttCastPick(sh); c != nil {
			dc = ttCastDC(c)
		}
		if dc <= 0 {
			return http.StatusBadRequest, "角色卡上没有法术豁免 DC"
		}
		r, notes, err := room.rollTokenSave(caster, "con", nil, nil)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		econ, _ := it["econ"].(map[string]interface{})
		if econ == nil {
			econ = map[string]interface{}{}
		}
		econ["r"] = true
		it["econ"] = econ
		room.broadcastItems([]map[string]interface{}{it})
		le := newLogEntry("roll", u.name)
		le.Label = ttCleanName(label+"·法术反制 DC "+strconv.Itoa(dc), 50, "法术反制")
		le.Roll = r
		le.Ref = ref
		if r != nil && r.Total >= dc {
			le.Text = ttItemLabel(caster) + " 体质豁免成功，「" + e.Act.Name + "」照常生效"
		} else {
			le.Text = "反制成功：「" + e.Act.Name + "」被打断，效果作废"
			if _, ok := room.revertAction(req.Text); !ok {
				le.Text += "（结算记录太久远，请 GM 手动撤销效果）"
			}
			if lv := e.Act.SlotLevel; lv > 0 { // 2024：被反制的法术不消耗法术位
				if csh := room.tokenSheet(caster); csh != nil {
					for _, sl := range ttSheetList(csh, "slots") {
						if l, _ := ttNum(sl["level"]); int(l) == lv {
							cur, _ := ttNum(sl["cur"])
							if cur == 0 {
								cur, _ = ttNum(ttStr(sl["cur"]))
							}
							max, _ := ttNum(sl["max"])
							if max == 0 {
								max, _ = ttNum(ttStr(sl["max"]))
							}
							if cur < max {
								sl["cur"] = strconv.Itoa(int(cur) + 1)
								room.broadcastSheet(csh)
								room.syncToTokens(csh) // 棋子上的「N环法术位」也退回
								le.Text += "，" + strconv.Itoa(lv) + " 环法术位已退回"
							}
						}
					}
				}
			}
		}
		if len(notes) > 0 {
			le.Text += "（" + strings.Join(notes, " ") + "）"
		}
		room.addLog(le)

	case "oa.hint":
		if len(req.IDs) < 2 || !room.setting("hintOA", true) {
			return 0, ""
		}
		mover := sc.Items[req.IDs[1]]
		if mover == nil {
			return http.StatusBadRequest, "棋子不在当前场景"
		}
		if mo, _ := mover["owner"].(string); !gm && (mo == "" || mo != u.name) {
			return http.StatusForbidden, "无权操作"
		}
		ref := "oa:" + req.IDs[0] + ":" + req.IDs[1]
		if req.Mode == "enter" { // 进入触及（长柄武器大师）和离开触及分开去重
			ref += ":in"
		}
		for i := len(room.Log) - 1; i >= 0 && i >= len(room.Log)-5; i-- { // 同一次移动不重复提示
			if room.Log[i].Ref == ref {
				return 0, ""
			}
		}
		e := newLogEntry("sys", "⚔")
		switch req.Mode {
		case "enter": // 长柄武器大师：进入触及范围
			e.Text = ttItemLabel(mover) + " 进入了 " + label + " 的触及范围：" + label + " 可以用反应攻击（长柄武器大师）"
		case "sentinel": // 哨兵：撤离也照样能借机
			e.Text = ttItemLabel(mover) + " 撤离后离开了 " + label + " 的触及范围：" + label + " 有哨兵，仍可以用反应借机攻击"
		default:
			e.Text = ttItemLabel(mover) + " 离开了 " + label + " 的触及范围：" + label + " 可以用反应借机攻击"
		}
		e.GMOnly = true
		e.For = owner
		e.Ref = ref
		room.addLog(e)
	}
	return 0, ""
}

// applyZoneHint: op "zone.hint" — IDs = [zone item, mover]. Sent by the mover's client after a move:
// Mode "move" = it travelled Text feet inside a zone that hurts per 5 ft moved (荆棘丛生),
// Mode "enter" = it entered a zone that triggers on entering (死云术…), Mode "aura" = a following aura
// (灵体卫士) was carried onto it. Logs a hint for the
// zone's controller (GM-only, For = zone owner); the client's button opens the zone's resolve.
func (room *TTRoom) applyZoneHint(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	sc := room.activeScene()
	if len(req.IDs) < 2 {
		return http.StatusBadRequest, "缺少目标"
	}
	z, mover := sc.Items[req.IDs[0]], sc.Items[req.IDs[1]]
	if z == nil || mover == nil || mover["kind"] != "token" {
		return http.StatusBadRequest, "棋子不在当前场景"
	}
	zone, _ := z["zone"].(map[string]interface{})
	act, _ := zone["act"].(map[string]interface{})
	if act == nil {
		return http.StatusBadRequest, "不是持续区域"
	}
	mo, _ := mover["owner"].(string)
	zo, _ := z["owner"].(string)
	if !gm && (mo == "" || mo != u.name) && (zo == "" || zo != u.name) { // 自己的棋子走进区域，或自己的光环跟着自己移到别人身上
		return http.StatusForbidden, "无权操作"
	}
	name, _ := act["name"].(string)
	if name == "" {
		name = ttItemLabel(z)
	}
	e := newLogEntry("sys", "⚡")
	switch req.Mode {
	case "move":
		ft, _ := ttNum(req.Text)
		n := int(ft) / 5
		if n < 1 {
			return 0, ""
		}
		if n > 40 {
			n = 40
		}
		dmg, _ := act["damage"].(string)
		dt, _ := act["dtype"].(string)
		e.Text = ttItemLabel(mover) + " 在「" + name + "」里移动了 " + strconv.Itoa(n*5) + " 尺：每 5 尺受 " + dmg + " " + dt + "，共 " + strconv.Itoa(n) + " 次"
		e.Ref = "zm:" + req.IDs[0] + ":" + req.IDs[1] + ":" + strconv.Itoa(n) + ":" + e.ID // 每次移动单独结算
	case "enter", "aura":
		ref := "zn:" + req.IDs[0] + ":" + req.IDs[1]
		for i := len(room.Log) - 1; i >= 0 && i >= len(room.Log)-5; i-- { // 同一次移动不重复提示
			if room.Log[i].Ref == ref {
				return 0, ""
			}
		}
		if req.Mode == "aura" {
			e.Text = "「" + name + "」的光环移到了 " + ttItemLabel(mover) + " 身上：要结算这个区域对它的效果"
		} else {
			e.Text = ttItemLabel(mover) + " 进入了「" + name + "」：要结算这个区域对它的效果"
		}
		e.Ref = ref
	default:
		return http.StatusBadRequest, "未知模式"
	}
	e.GMOnly = true
	if !ttConcealed(mover) { // 隐藏的怪物移动不告诉玩家
		e.For, _ = z["owner"].(string)
	}
	room.addLog(e)
	return 0, ""
}

// ttCombatTurnKey: 当前回合的标识「轮数:行动者」
func ttCombatTurnKey(c map[string]interface{}) string {
	r, _ := ttNum(c["round"])
	t, _ := c["turn"].(string)
	return strconv.Itoa(int(r)) + ":" + t
}

// expireBySource: 施放者 src 的回合开始 / 结束时，移除它施加的「直到它的下一回合开始 / 结束」的状态。
// 状态 exp = {id: 施放者, when: start|end, k: 施加时的回合}；在施加的同一个回合里不会结束（那是「下一」回合）。
func (room *TTRoom) expireBySource(sc *TTScene, src, when string) {
	c, _ := sc.Props["combat"].(map[string]interface{})
	if c == nil || src == "" {
		return
	}
	now := ttCombatTurnKey(c)
	var changed []map[string]interface{}
	for _, t := range sc.Items {
		if t["kind"] != "token" {
			continue
		}
		removed := false
		for _, st := range ttStatusMaps(t) {
			ex, _ := st["exp"].(map[string]interface{})
			if ex == nil || ex["id"] != src || ex["when"] != when {
				continue
			}
			if k, _ := ex["k"].(string); when == "end" && k == now {
				continue // 本回合刚施加的：要到下一回合结束
			}
			name, _ := st["name"].(string)
			ttRemoveStatusNamed(t, name)
			removed = true
		}
		if removed {
			changed = append(changed, t)
		}
	}
	if len(changed) > 0 {
		room.broadcastItems(changed)
	}
}

// 主施法属性（和客户端 castPick 一致）：角色卡上手动选的 castAbility → 按职业猜 → DC 最高的一行
var ttCastByClass = []struct {
	re *regexp.Regexp
	ab string
}{
	{regexp.MustCompile(`(?i)魔契师|术士|吟游诗人|圣武士|warlock|sorcerer|bard|paladin`), "魅力"},
	{regexp.MustCompile(`(?i)牧师|德鲁伊|游侠|cleric|druid|ranger`), "感知"},
	{regexp.MustCompile(`(?i)法师|奇械师|wizard|artificer`), "智力"},
}
var ttAbilCN = map[string]string{"str": "力量", "dex": "敏捷", "con": "体质", "int": "智力", "wis": "感知", "cha": "魅力"}

func ttCastDC(c map[string]interface{}) int {
	v, _ := ttNum(strings.TrimSpace(ttStr(c["dc"])))
	if v == 0 {
		v, _ = ttNum(c["dc"])
	}
	return int(v)
}

func ttCastPick(sh map[string]interface{}) map[string]interface{} {
	cs := ttSheetList(sh, "casting")
	if len(cs) == 0 {
		return nil
	}
	by := func(ab string) map[string]interface{} {
		if ab == "" {
			return nil
		}
		if cn, ok := ttAbilCN[ab]; ok {
			ab = cn
		}
		for _, c := range cs {
			if ttStr(c["ability"]) == ab {
				return c
			}
		}
		return nil
	}
	if c := by(ttStr(sh["castAbility"])); c != nil {
		return c
	}
	cls, guess, at := ttStr(sh["class"]), "", -1
	for _, x := range ttCastByClass {
		if loc := x.re.FindStringIndex(cls); loc != nil && (at < 0 || loc[0] < at) {
			at, guess = loc[0], x.ab
		}
	}
	if c := by(guess); c != nil {
		return c
	}
	best := cs[0]
	for _, c := range cs[1:] {
		if ttCastDC(c) > ttCastDC(best) {
			best = c
		}
	}
	return best
}
