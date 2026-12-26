package main

// 角色卡 ↔ 棋子数据同步（服务器做，不依赖谁开着网页）。
//
//   玩家卡（kind pc，DnD）：卡上的 HP / 临时 HP / AC / 法术位 / 资源，和这张卡的所有棋子（所有场景）保持一致。
//     棋子变了（受伤、治疗、属性面板改、职业按钮扣资源……）→ 写回卡，并同步给同一张卡的其他棋子；
//     卡变了（角色卡上改 HP、AC、法术位、资源，长休，法术反制退法术位）→ 推给这张卡的所有棋子。
//   随从卡（kind summon）：只有一个棋子时同步 HP（AC 由装备槽推算，不回写卡）。
//   怪物卡不同步：同一张怪物卡放的几个棋子各自独立。COC 卡不动。
//
// 对应字段：卡 hp.cur / hp.max / hp.temp（字符串）↔ 棋子 hp / hpMax / hpTemp；卡 ac（「16（链甲）」取开头的数字）↔ 棋子 ac；
// 卡 slots[].cur/max ↔ 棋子 res「N环法术位」；卡 resources[].cur/max ↔ 棋子 res 同名项（名字截到 20 字，和放置时一样）。

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
)

var (
	ttSlotResRe = regexp.MustCompile(`^(\d)环法术位$`)
	ttLeadNumRe = regexp.MustCompile(`^\s*(\d+)`)
)

// syncMode: "pc" / "summon"（只有一个棋子）/ ""（不同步）
func (room *TTRoom) syncMode(sh map[string]interface{}) string {
	if sh == nil || sh["system"] == "coc" {
		return ""
	}
	switch sh["kind"] {
	case "pc":
		return "pc"
	case "summon":
		id, _ := sh["id"].(string)
		if len(room.sheetTokens(id)) == 1 {
			return "summon"
		}
	}
	return ""
}

type ttSheetTok struct {
	sc *TTScene
	it map[string]interface{}
}

// sheetTokens: 这张卡在所有场景里的棋子
func (room *TTRoom) sheetTokens(id string) []ttSheetTok {
	var out []ttSheetTok
	if id == "" {
		return out
	}
	for _, sc := range room.Scenes {
		for _, it := range sc.Items {
			if it["kind"] == "token" && it["sheet"] == id {
				out = append(out, ttSheetTok{sc, it})
			}
		}
	}
	return out
}

func ttSyncNum(v interface{}) (int, bool) {
	if f, ok := ttNum(v); ok {
		return int(f), true
	}
	return 0, false
}

func ttLeadNum(v interface{}) (int, bool) {
	switch x := v.(type) {
	case float64:
		return int(x), true
	case string:
		if m := ttLeadNumRe.FindStringSubmatch(x); m != nil {
			n, err := strconv.Atoi(m[1])
			return n, err == nil
		}
	}
	return 0, false
}

func ttResName(v interface{}) string {
	s := strings.TrimSpace(ttStr(v))
	if r := []rune(s); len(r) > 20 {
		s = string(r[:20])
	}
	return s
}

// tokenToSheet: 棋子的值写回卡，返回卡有没有变
func tokenToSheet(it, sh map[string]interface{}, mode string) bool {
	changed := false
	if max, ok := ttSyncNum(it["hpMax"]); ok && max > 0 {
		cur, _ := ttSyncNum(it["hp"])
		temp, _ := ttSyncNum(it["hpTemp"])
		hp, _ := sh["hp"].(map[string]interface{})
		if hp == nil {
			hp = map[string]interface{}{}
		}
		set := func(k string, v int) {
			if old, ok := ttSyncNum(hp[k]); !ok || old != v {
				if k == "temp" && v == 0 && !ok {
					return
				}
				hp[k] = strconv.Itoa(v)
				changed = true
			}
		}
		set("cur", cur)
		set("max", max)
		set("temp", temp)
		sh["hp"] = hp
	}
	if mode != "pc" {
		return changed
	}
	if ac, ok := ttSyncNum(it["ac"]); ok && ac > 0 {
		if old, ok := ttLeadNum(sh["ac"]); !ok || old != ac {
			s := ttStr(sh["ac"])
			if m := ttLeadNumRe.FindStringIndex(s); m != nil {
				s = strconv.Itoa(ac) + s[m[1]:] // 保留后面的说明（如「（链甲 + 盾牌）」）
			} else {
				s = strconv.Itoa(ac)
			}
			sh["ac"] = s
			changed = true
		}
	}
	slots, ress := ttSheetList(sh, "slots"), ttSheetList(sh, "resources")
	for _, r := range ttResList(it) {
		cur, ok := ttSyncNum(r["cur"])
		if !ok {
			continue
		}
		name := ttStr(r["name"])
		if m := ttSlotResRe.FindStringSubmatch(name); m != nil {
			for _, s := range slots {
				if lv, _ := ttSyncNum(s["level"]); strconv.Itoa(lv) == m[1] {
					if old, ok := ttSyncNum(s["cur"]); !ok || old != cur {
						s["cur"] = strconv.Itoa(cur)
						changed = true
					}
				}
			}
			continue
		}
		for _, s := range ress {
			if ttResName(s["name"]) == name {
				if old, ok := ttSyncNum(s["cur"]); !ok || old != cur {
					s["cur"] = strconv.Itoa(cur)
					changed = true
				}
			}
		}
	}
	return changed
}

// sheetToToken: 卡的值推给棋子，返回棋子有没有变
func sheetToToken(sh, it map[string]interface{}, mode string) bool {
	changed := false
	setNum := func(k string, v int, dropZero bool) {
		if dropZero && v == 0 {
			if _, has := it[k]; has {
				delete(it, k)
				changed = true
			}
			return
		}
		if old, ok := ttSyncNum(it[k]); !ok || old != v {
			it[k] = float64(v)
			changed = true
		}
	}
	if hp, _ := sh["hp"].(map[string]interface{}); hp != nil {
		if max, ok := ttSyncNum(hp["max"]); ok && max > 0 {
			cur, ok := ttSyncNum(hp["cur"])
			if !ok {
				cur = max
			}
			temp, _ := ttSyncNum(hp["temp"])
			setNum("hpMax", max, false)
			setNum("hp", cur, false)
			setNum("hpTemp", temp, true)
			if ttEndViperIfEmpty(it) {
				changed = true
			}
		}
	}
	if mode != "pc" {
		return changed
	}
	if ac, ok := ttLeadNum(sh["ac"]); ok && ac > 0 {
		setNum("ac", ac, false)
	}
	// 法术位 / 资源：棋子上有同名项就改，没有就补上（最多 12 项，和放置时一样）
	type want struct {
		name     string
		cur, max int
		icon     string
	}
	var wants []want
	for _, s := range ttSheetList(sh, "slots") {
		lv, _ := ttSyncNum(s["level"])
		max, _ := ttSyncNum(s["max"])
		if lv > 0 && max > 0 {
			cur, ok := ttSyncNum(s["cur"])
			if !ok {
				cur = max
			}
			wants = append(wants, want{strconv.Itoa(lv) + "环法术位", cur, max, "spellbook"})
		}
	}
	for _, s := range ttSheetList(sh, "resources") {
		max, _ := ttSyncNum(s["max"])
		if name := ttResName(s["name"]); name != "" && max > 0 {
			cur, ok := ttSyncNum(s["cur"])
			if !ok {
				cur = max
			}
			wants = append(wants, want{name, cur, max, "gem"})
		}
	}
	if len(wants) == 0 {
		return changed
	}
	res := ttResList(it)
	resChanged := false
	for _, w := range wants {
		found := false
		for _, r := range res {
			if ttStr(r["name"]) != w.name {
				continue
			}
			found = true
			if c, ok := ttSyncNum(r["cur"]); !ok || c != w.cur {
				r["cur"] = float64(w.cur)
				resChanged = true
			}
			if m, ok := ttSyncNum(r["max"]); !ok || m != w.max {
				r["max"] = float64(w.max)
				resChanged = true
			}
		}
		if !found && len(res) < 12 {
			res = append(res, map[string]interface{}{"id": ttRandomID(8), "name": w.name, "type": "count", "cur": float64(w.cur), "max": float64(w.max), "icon": w.icon})
			resChanged = true
		}
	}
	if resChanged {
		list := make([]interface{}, len(res))
		for i, r := range res {
			list[i] = r
		}
		it["res"] = list
		changed = true
	}
	return changed
}

// copyTokenState: 同一张玩家卡的另一个棋子跟着变（HP / 临时 HP / AC / 资源）
func copyTokenState(src, dst map[string]interface{}) bool {
	changed := false
	for _, k := range []string{"hp", "hpMax", "hpTemp", "ac"} {
		sv, sok := src[k]
		dv, dok := dst[k]
		if !sok {
			if dok && k == "hpTemp" {
				delete(dst, k)
				changed = true
			}
			continue
		}
		a, _ := ttSyncNum(sv)
		b, bok := ttSyncNum(dv)
		if !dok || !bok || a != b {
			dst[k] = sv
			changed = true
		}
	}
	if ttEndViperIfEmpty(dst) {
		changed = true
	}
	// 资源按名字合并：同名的改成一样，对方没有的补上，从不删（棋子独有的计数器不会被另一个棋子冲掉）
	if sres := ttResList(src); len(sres) > 0 {
		dres := ttResList(dst)
		resChanged := false
		for _, r := range sres {
			name := ttStr(r["name"])
			found := false
			for _, d := range dres {
				if ttStr(d["name"]) != name {
					continue
				}
				found = true
				for _, k := range []string{"cur", "max"} {
					a, _ := ttSyncNum(r[k])
					b, ok := ttSyncNum(d[k])
					if _, has := r[k]; has && (!ok || a != b) {
						d[k] = r[k]
						resChanged = true
					}
				}
			}
			if !found && len(dres) < 12 {
				var cp map[string]interface{}
				raw, _ := json.Marshal(r)
				json.Unmarshal(raw, &cp)
				dres = append(dres, cp)
				resChanged = true
			}
		}
		if resChanged {
			list := make([]interface{}, len(dres))
			for i, d := range dres {
				list[i] = d
			}
			dst["res"] = list
			changed = true
		}
	}
	return changed
}

// syncFromTokens: 棋子变了以后（broadcastItems 里调用）：写回角色卡，玩家卡的其他棋子跟着变
func (room *TTRoom) syncFromTokens(items []map[string]interface{}) {
	if room.syncing {
		return
	}
	room.syncing = true
	defer func() { room.syncing = false }()
	active := room.activeScene()
	sent := map[string]bool{}
	for _, it := range items {
		if id, _ := it["id"].(string); id != "" {
			sent[id] = true
		}
	}
	var sheetsChanged []map[string]interface{}
	var siblings []map[string]interface{}
	done := map[string]bool{}
	for _, it := range items {
		sid, _ := it["sheet"].(string)
		if it["kind"] != "token" || sid == "" || done[sid] {
			continue
		}
		sh := room.Sheets[sid]
		mode := room.syncMode(sh)
		if mode == "" {
			continue
		}
		done[sid] = true
		if tokenToSheet(it, sh, mode) {
			sheetsChanged = append(sheetsChanged, sh)
		}
		if mode != "pc" {
			continue
		}
		for _, st := range room.sheetTokens(sid) {
			oid, _ := st.it["id"].(string)
			if oid == it["id"] || sent[oid] {
				continue
			}
			if copyTokenState(it, st.it) && st.sc == active {
				siblings = append(siblings, st.it)
			}
		}
	}
	for _, sh := range sheetsChanged {
		room.broadcastSheet(sh)
	}
	if len(siblings) > 0 {
		room.broadcastItems(siblings)
	}
	if len(sheetsChanged) > 0 || len(siblings) > 0 {
		room.touch()
	}
}

// syncToTokens: 卡变了以后：推给这张卡的所有棋子
func (room *TTRoom) syncToTokens(sh map[string]interface{}) {
	mode := room.syncMode(sh)
	if mode == "" || room.syncing {
		return
	}
	room.syncing = true
	defer func() { room.syncing = false }()
	id, _ := sh["id"].(string)
	active := room.activeScene()
	var changed []map[string]interface{}
	any := false
	for _, st := range room.sheetTokens(id) {
		if sheetToToken(sh, st.it, mode) {
			any = true
			if st.sc == active {
				changed = append(changed, st.it)
			}
		}
	}
	if len(changed) > 0 {
		room.broadcastItems(changed)
	}
	if any {
		room.touch()
	}
}
