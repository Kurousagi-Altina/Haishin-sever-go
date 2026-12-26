package main

import (
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// Judgement modifiers (判定修正): everything about a creature that changes how an action
// resolves against it — Evasion, save bonuses / advantage (Magic Resistance, Danger Sense,
// Fey Ancestry, Aura of Protection, items), extra damage resistances / immunities /
// vulnerabilities, condition immunities and extra AC. Three sources are merged:
//   1. the sheet's manual list `mods` (players / GM add them in the 判定修正 section);
//   2. traits recognised by NAME on the sheet (features / stat block entries / props) —
//      ttAutoTraits below, mirrored for display by autoMods() in www/js/tabletop-sheets.js;
//      Magic Resistance-like traits read their TEXT for the scope (which saves, against what);
//   3. the token's conditions (raging, petrified).
// Every modifier that changes a result is named in the action log, so nothing is silent.
// Reactions after a hit (拨挡攻击 / 直觉闪避 / 盾牌术) are at the bottom (op action.react).

type ttSaveAdv struct {
	ab    string // ability key, or "all"
	vs    string // "" = always, "spell" = against spells, "magic" = spells and magical effects, "school:<学派>", else a status id
	noInc bool   // not while incapacitated (Danger Sense)
	src   string
}

type ttTraits struct {
	evasion    string // source name; "" = none
	saveBonus  map[string]int
	bonusSrc   map[string][]string
	saveAdv    []ttSaveAdv
	resist     map[string]string // damage type (or "全部") -> source
	immune     map[string]string
	vuln       map[string]string
	nonmagic   map[string]bool   // "resist:火焰" etc.: only against non-magical attacks
	condImmune map[string]string // status id -> source
	ac         int
	acSrc      []string
	legendary  bool
	ownAura    string         // 自己有守护灵光（auraOfProtection 用）
	dr         map[string]int // 伤害类型（或 物理 / 全部）→ 每次减伤（专长模块的 dr 修正）
	drSrc      map[string]string
}

func newTTTraits() *ttTraits {
	return &ttTraits{saveBonus: map[string]int{}, bonusSrc: map[string][]string{}, resist: map[string]string{}, immune: map[string]string{},
		vuln: map[string]string{}, nonmagic: map[string]bool{}, condImmune: map[string]string{}, dr: map[string]int{}, drSrc: map[string]string{}}
}

// condition names (2014 / 2024 translations) -> status ids
var ttCondNames = map[string]string{
	"目盲": "blinded", "魅惑": "charmed", "耳聋": "deafened", "力竭": "exhaustion", "恐慌": "frightened", "恐惧": "frightened",
	"受擒": "grappled", "擒抱": "grappled", "失能": "incapacitated", "隐形": "invisible", "麻痹": "paralyzed", "石化": "petrified",
	"中毒": "poisoned", "倒地": "prone", "束缚": "restrained", "震慑": "stunned", "昏迷": "unconscious",
}

var ttPhysical = []string{"钝击", "穿刺", "挥砍"}

var ttSchools = []string{"防护", "咒法", "预言", "附魔", "塑能", "幻术", "死灵", "变化"}

// ttAdvScope reads a save-advantage trait's text: which saves (abilities named next to 豁免,
// else defAb) against what (schools, conditions, 魔法 → spells and magical effects, 法术 → spells).
func ttAdvScope(text, src string, defAb []string, defVs string) []ttSaveAdv {
	seg := ""
	for _, s := range strings.FieldsFunc(text, func(r rune) bool { return r == '。' || r == '\n' }) {
		if strings.Contains(s, "豁免") {
			seg = s
			break
		}
	}
	var abs []string
	for _, k := range []string{"str", "dex", "con", "int", "wis", "cha"} {
		if seg != "" && strings.Contains(seg, ttAbilityCN[k]) {
			abs = append(abs, k)
		}
	}
	if len(abs) == 0 {
		abs = defAb
	}
	var vs []string
	for _, s := range ttSchools {
		if strings.Contains(seg, s+"学派") || strings.Contains(seg, s+"系") || strings.Contains(seg, s+"法术") {
			vs = append(vs, "school:"+s)
		}
	}
	for cn, id := range ttCondNames {
		if strings.Contains(seg, cn) {
			vs = append(vs, id)
		}
	}
	if len(vs) == 0 {
		switch {
		case seg == "":
			vs = []string{defVs}
		case strings.Contains(seg, "魔法"):
			vs = []string{"magic"}
		case strings.Contains(seg, "法术"):
			vs = []string{"spell"}
		default:
			vs = []string{""}
		}
	}
	var out []ttSaveAdv
	for _, ab := range abs {
		for _, v := range vs {
			out = append(out, ttSaveAdv{ab: ab, vs: v, src: src})
		}
	}
	return out
}

// ttAutoTraits: traits recognised by name. exact = the cleaned name must equal one of the
// names (for short words like 闪避 / 勇气 that also appear inside unrelated names).
// Keep in sync with AUTO_TRAITS in www/js/tabletop-sheets.js.
var ttAutoTraits = []struct {
	names []string
	exact bool
	skip  []string // a name containing one of these is not this trait
	apply func(t *ttTraits, src, text string, sh map[string]interface{})
}{
	{[]string{"反射闪避", "引导闪避", "evasion", "leadingevasion"}, false, []string{"戒指", "ring"}, func(t *ttTraits, src, _ string, _ map[string]interface{}) { t.evasion = src }},
	{[]string{"闪避"}, true, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) { t.evasion = src }},
	{[]string{"侏儒魔法抗性", "侏儒狡黠", "gnomishcunning", "gnomishmagicresistance"}, false, nil, func(t *ttTraits, src, text string, _ map[string]interface{}) {
		t.saveAdv = append(t.saveAdv, ttAdvScope(text, src, []string{"int", "wis", "cha"}, "")...)
	}},
	{[]string{"魔法抗性", "magicresistance"}, false, []string{"侏儒", "gnomish"}, func(t *ttTraits, src, text string, _ map[string]interface{}) {
		t.saveAdv = append(t.saveAdv, ttAdvScope(text, src, []string{"all"}, "magic")...)
	}},
	{[]string{"危机感应", "dangersense"}, false, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) {
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "dex", noInc: true, src: src})
	}},
	{[]string{"矮人体魄", "矮人抗性", "矮人韧性", "dwarvenresilience"}, false, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) {
		t.resist["毒素"] = src
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "all", vs: "poisoned", src: src})
	}},
	{[]string{"妖精血统", "精类血统", "feyancestry"}, false, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) {
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "all", vs: "charmed", src: src})
	}},
	{[]string{"勇气", "brave"}, true, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) {
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "all", vs: "frightened", src: src})
	}},
	{[]string{"勇气灵光", "勇气光环", "auraofcourage"}, false, nil, func(t *ttTraits, src, _ string, _ map[string]interface{}) { t.condImmune["frightened"] = src }},
	{[]string{"守护灵光", "守护光环", "auraofprotection"}, false, nil, func(t *ttTraits, src, _ string, sh map[string]interface{}) {
		t.ownAura = src // 加值在 auraOfProtection 里统一算：和别人的灵光取最高、失能时无效
	}},
	{[]string{"传奇抗性", "legendaryresistance"}, false, nil, func(t *ttTraits, _, _ string, _ map[string]interface{}) { t.legendary = true }},
}

var ttTraitNameStrip = regexp.MustCompile(`[（(\[【].*?[）)\]】]|[\s·・。．.，,：:0-9/／]+`)

// ttTraitKey normalises a feature name: drops parentheticals, digits, punctuation and spaces,
// lower-cases English ("反射闪避 Evasion" → "反射闪避evasion").
func ttTraitKey(name string) string {
	return strings.ToLower(ttTraitNameStrip.ReplaceAllString(name, ""))
}

func ttMatchTrait(key string, names []string, exact bool) bool {
	for _, n := range names {
		if exact {
			// exact: the Chinese part must be the whole name (an English name after it is fine)
			cn := strings.TrimRightFunc(key, func(r rune) bool { return r < 128 })
			if cn == n || key == n {
				return true
			}
		} else if strings.Contains(key, n) {
			return true
		}
	}
	return false
}

func (t *ttTraits) addSaveBonus(ab string, v int, src string) {
	if v == 0 || v < -10 || v > 10 {
		return
	}
	t.saveBonus[ab] += v
	t.bonusSrc[ab] = append(t.bonusSrc[ab], src+ttSigned(v))
}

func ttSheetList(sh map[string]interface{}, key string) []map[string]interface{} {
	var out []map[string]interface{}
	switch v := sh[key].(type) {
	case []interface{}:
		for _, x := range v {
			if m, ok := x.(map[string]interface{}); ok {
				out = append(out, m)
			}
		}
	case []map[string]interface{}:
		out = v
	}
	return out
}

// ttSheetAbilityMod: an ability modifier from the sheet's abilities (mod, else from score).
func ttSheetAbilityMod(sh map[string]interface{}, ability string) int {
	for _, a := range ttSheetList(sh, "abilities") {
		if a["key"] != ability && a["name"] != ttAbilityCN[ability] {
			continue
		}
		if v, ok := ttNum(a["mod"]); ok {
			return int(v)
		}
		if v, ok := ttNum(a["score"]); ok {
			return int(v)/2 - 5
		}
	}
	return 0
}

// ttSheetEntries: (name, text) of the sheet's features and stat block entries.
func ttSheetEntries(sh map[string]interface{}) [][2]string {
	var out [][2]string
	add := func(m map[string]interface{}) {
		n, _ := m["name"].(string)
		t, _ := m["text"].(string)
		if n != "" {
			out = append(out, [2]string{n, t})
		}
	}
	for _, f := range ttSheetList(sh, "features") {
		add(f)
	}
	for _, sec := range ttSheetList(sh, "sections") {
		for _, e := range ttSheetList(sec, "entries") {
			add(e)
		}
	}
	if list, ok := sh["featsAdd"].([]interface{}); ok { // 角色卡「专长」里手动添加的
		for _, x := range list {
			if n, _ := x.(string); n != "" && len(out) < 400 {
				out = append(out, [2]string{n, ""})
			}
		}
	}
	if list, ok := sh["featsOff"].([]interface{}); ok && len(list) > 0 { // 手动停用的：当作卡上没有
		off := map[string]bool{}
		for _, x := range list {
			if n, _ := x.(string); n != "" {
				off[ttCanonicalFeat(n)] = true
			}
		}
		kept := out[:0]
		for _, e := range out {
			if !off[ttCanonicalFeat(e[0])] { // 「巨武器大师（Great Weapon Master）」停用「巨武器大师」也算
				kept = append(kept, e)
			}
		}
		out = kept
	}
	return out
}

// Alias pairs from FEAT_MODS (tabletop-feats.js).
var ttFeatAliases = map[string]string{
	"savageattacker":            "凶蛮打手",
	"dualwielder":               "双持客",
	"two-weaponfighting":        "双武器战斗",
	"sentinel":                  "哨兵",
	"greatweaponmaster":         "巨武器大师",
	"巨型武器大师":                    "巨武器大师",
	"greatweaponfighting":       "巨武器战斗",
	"mageslayer":                "巫师杀手",
	"法师杀手":                      "巫师杀手",
	"lucky":                     "幸运",
	"crossbowexpert":            "强弩专家",
	"弩炮专家":                      "强弩专家",
	"unarmedfighting":           "徒手战斗",
	"warcaster":                 "战地施法者",
	"战争施法者":                     "战地施法者",
	"interception":              "拦截",
	"grappler":                  "擒抱者",
	"擒抱手":                       "擒抱者",
	"weaponmaster":              "武器大师",
	"shieldmaster":              "盾牌大师",
	"sharpshooter":              "神射手",
	"tavernbrawler":             "酒馆斗殴者",
	"酒馆斗士":                      "酒馆斗殴者",
	"polearmmaster":             "长柄武器大师",
	"长柄大师":                      "长柄武器大师",
	"defensiveduelist":          "防御式决斗",
	"防御决斗":                      "防御式决斗",
	"elementaladept":            "元素掌控",
	"slasher":                   "劈砍者",
	"piercer":                   "穿刺者",
	"crusher":                   "粉碎者",
	"charger":                   "冲锋手",
	"spellsniper":               "法术射手",
	"telekinetic":               "念动力",
	"poisoner":                  "毒师",
	"mountedcombatant":          "骑乘战斗",
	"protection":                "守护",
	"blindfighting":             "盲斗",
	"thrownweaponfighting":      "投掷武器战斗",
	"archery":                   "箭术",
	"dueling":                   "对决",
	"defense":                   "防御",
	"boonofirresistibleoffense": "无敌攻势之恩惠",
	"boonofcombatprowess":       "英勇战斗之恩惠",
	"heavyarmormaster":          "重甲大师",
	"durable":                   "耐性",
	"tough":                     "健壮",
	"resilient":                 "强健身心",
	"healer":                    "医疗师",
	"chef":                      "大厨",
	"inspiringleader":           "领袖之证",
	"musician":                  "音乐家",
	"boonoffortitude":           "超凡强韧之恩惠",
	"boonofenergyresistance":    "能量抗性之恩惠",
	"boonofrecovery":            "强力恢复之恩惠",
	"boonoffate":                "扭曲命运之恩惠",
	"boonofspeed":               "神行无拘之恩惠",
	"boonofdimensionaltravel":   "次元旅行之恩惠",
	"boonofspellrecall":         "法术溯回之恩惠",
	"boonofthenightspirit":      "暗夜精魂之恩惠",
	"boonoftruesight":           "真实视觉之恩惠",
	"boonofskill":               "博学多才之恩惠",
	"fey-touched":               "妖精触碰",
	"shadowtouched":             "影界触碰",
	"shadow-touched":            "影界触碰",
	"magicinitiate":             "魔法学徒",
	"telepathic":                "心灵感应",
	"心电感应":                      "心灵感应",
	"ritualcaster":              "仪式施法者",
	"alert":                     "警戒",
	"keenmind":                  "敏锐心灵",
	"observant":                 "观察力",
	"skulker":                   "隐伏者",
	"speedy":                    "飙速跑者",
	"athlete":                   "运动精英",
	"actor":                     "演员",
	"crafter":                   "巧匠",
	"skilled":                   "熟习",
	"skillexpert":               "技艺专家",
	"mediumarmormaster":         "中甲大师",
	"moderatelyarmored":         "中甲运用",
	"lightlyarmored":            "轻甲运用",
	"heavilyarmored":            "重甲运用",
	"martialweapontraining":     "军用武器训练",
	"abilityscoreimprovement":   "属性值提升",
}

func ttCanonicalFeat(n string) string {
	k := ttFeatBase(ttFeatKey(n))
	if name := ttFeatAliases[k]; name != "" {
		return name
	}
	return k
}

// ttFeatBase: 去掉名字后面的括号部分（英文名 / 注释）
func ttFeatBase(k string) string {
	if i := strings.IndexAny(k, "（("); i > 0 {
		return k[:i]
	}
	return k
}

// ttFeatOff: 这张卡在专长栏里停用了这个名字
func ttFeatOff(sh map[string]interface{}, name string) bool {
	list, _ := sh["featsOff"].([]interface{})
	k := ttCanonicalFeat(name)
	for _, x := range list {
		if n, _ := x.(string); n != "" && ttCanonicalFeat(n) == k {
			return true
		}
	}
	return false
}

// ttFeatKey: 专长名的比较键（去掉空格和点号，英文小写）——和客户端 featNameKey 一致
func ttFeatKey(s string) string {
	return strings.ToLower(strings.NewReplacer(" ", "", "\t", "", "·", "", "・", "", "。", "", "\u3000", "").Replace(s))
}

// ttSheetHas: the sheet has a feature / stat block entry with one of these names.
func ttSheetHas(sh map[string]interface{}, names ...string) bool {
	if sh == nil {
		return false
	}
	for _, e := range ttSheetEntries(sh) {
		if ttMatchTrait(ttTraitKey(e[0]), names, false) {
			return true
		}
	}
	return false
}

// traitsOf collects a token's judgement modifiers (see the file comment).
func (room *TTRoom) traitsOf(it map[string]interface{}) *ttTraits {
	t := newTTTraits()
	conds := ttStatusIDs(it)
	sh := room.tokenSheet(it)
	if sh != nil {
		// 2. traits by name
		off := map[string]bool{} // auto traits switched off on the sheet (already counted in its numbers)
		if list, ok := sh["modsOff"].([]interface{}); ok {
			for _, x := range list {
				if s, ok := x.(string); ok {
					off[ttTraitKey(s)] = true
				}
			}
		}
		auto := room.setting("autoTraits", true) // 设置：按特性名自动识别判定修正
		for _, e := range ttSheetEntries(sh) {
			key := ttTraitKey(e[0])
			if off[key] || !auto {
				continue
			}
			for _, r := range ttAutoTraits {
				if ttMatchTrait(key, r.names, r.exact) && !ttMatchTrait(key, r.skip, false) {
					r.apply(t, strings.TrimSpace(strings.TrimSuffix(e[0], "。")), e[1], sh)
				}
			}
		}
		// props: condition immunities (monsters: 免疫 "毒素；中毒、魅惑") and save advantages (cards: 优势 "…魅惑状态的豁免")
		for _, p := range ttSheetList(sh, "props") {
			label, _ := p["label"].(string)
			value, _ := p["value"].(string)
			switch {
			case strings.Contains(label, "免疫"):
				for cn, id := range ttCondNames {
					if strings.Contains(value, cn) {
						t.condImmune[id] = "状态免疫"
					}
				}
			case label == "优势":
				for _, part := range strings.FieldsFunc(value, func(r rune) bool { return strings.ContainsRune("、，,；;", r) }) {
					if strings.Contains(part, "豁免") {
						t.saveAdv = append(t.saveAdv, ttAdvScope(part, "优势："+part, []string{"all"}, "")...)
					}
				}
			}
		}
		// 1. manual modifiers
		mods := ttSheetList(sh, "mods")
		if room.setting("hintFeat", true) { // 专长模块同步过来的（tabletop-feats.js）；房间关了「专长」就不算
			for _, m := range ttSheetList(sh, "featMods") {
				if n, _ := m["name"].(string); n != "" && ttFeatOff(sh, n) { // 停用了的专长：客户端还没来得及同步，这里先不算
					continue
				}
				mods = append(mods, m)
			}
		}
		for _, m := range mods { // 手动修正 + 专长
			if ttBool(m["off"]) {
				continue
			}
			typ, _ := m["t"].(string)
			ab, _ := m["ab"].(string)
			if _, ok := ttAbilityCN[ab]; !ok {
				ab = "all"
			}
			src, _ := m["name"].(string)
			src = ttCleanName(src, 20, "")
			dt, _ := m["dt"].(string)
			dt = strings.TrimSuffix(strings.TrimSpace(dt), "伤害")
			v, _ := ttNum(m["v"])
			switch typ {
			case "evasion":
				t.evasion = ttFirst(src, "反射闪避")
			case "save":
				t.addSaveBonus(ab, int(v), ttFirst(src, "豁免加值"))
			case "saveAdv":
				vs, _ := m["vs"].(string)
				if vs != "" && vs != "spell" && vs != "magic" && !strings.HasPrefix(vs, "school:") && !ttIDRe.MatchString(vs) {
					vs = ""
				}
				t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: ab, vs: vs, src: ttFirst(src, "豁免优势")})
			case "resist", "immune", "vuln":
				if dt == "" {
					continue
				}
				target := map[string]map[string]string{"resist": t.resist, "immune": t.immune, "vuln": t.vuln}[typ]
				list := []string{dt}
				if dt == "物理" {
					list = ttPhysical
				}
				for _, d := range list {
					target[d] = ttFirst(src, "")
					t.nonmagic[typ+":"+d] = ttBool(m["nm"])
				}
			case "condImmune":
				if id, _ := m["id"].(string); ttIDRe.MatchString(id) {
					t.condImmune[id] = ttFirst(src, "状态免疫")
				}
			case "dr": // 受到这类伤害时每次减 v（重甲大师）
				if dt != "" && v > 0 && v <= 30 {
					t.dr[dt] += int(v)
					t.drSrc[dt] = ttFirst(src, "减伤")
				}
			case "ac":
				if v != 0 && v >= -10 && v <= 10 {
					t.ac += int(v)
					t.acSrc = append(t.acSrc, ttFirst(src, "AC")+ttSigned(int(v)))
				}
			}
		}
	}
	// 3. conditions
	if conds["raging"] {
		for _, d := range ttPhysical {
			if _, ok := t.resist[d]; !ok {
				t.resist[d] = "狂暴"
			}
		}
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "str", src: "狂暴"})
		if _, ok := t.condImmune["charmed"]; !ok && ttSheetHas(sh, "无我狂暴", "mindlessrage") {
			t.condImmune["charmed"], t.condImmune["frightened"] = "无我狂暴", "无我狂暴"
		}
	}
	autoTr := room.setting("autoTraits", true)
	if autoTr && ttSheetHas(sh, "战争化身", "avatarofbattle") { // 战争领域 17 级：钝击 / 穿刺 / 挥砍抗性
		for _, d := range ttPhysical {
			if _, ok := t.resist[d]; !ok {
				t.resist[d] = "战争化身"
			}
		}
	}
	if race, _ := sh["race"].(string); autoTr && sh != nil && (strings.Contains(race, "战俑") || strings.Contains(strings.ToLower(race), "warforged")) {
		if _, ok := t.resist["毒素"]; !ok { // 战俑·构装坚韧：毒素抗性，对抗中毒的豁免优势
			t.resist["毒素"] = "构装坚韧"
		}
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "all", vs: "poisoned", src: "构装坚韧"})
	}
	if race, _ := sh["race"].(string); autoTr && sh != nil && strings.Contains(race, "提夫林") {
		if dt := ttFiendLegacy(race); dt != "" { // 提夫林·邪魔遗赠：炼狱 火焰 / 深渊 毒素 / 冥界 黯蚀
			if _, ok := t.resist[dt]; !ok {
				t.resist[dt] = "邪魔遗赠"
			}
		}
	}
	if autoTr && sh != nil { // 特性名就是「寒冷抗性」「火焰抗性」这类：对这种伤害有抗性（霜身等种族）
		for _, e := range ttSheetEntries(sh) {
			if dt := ttResistFeature(e[0]); dt != "" {
				if _, ok := t.resist[dt]; !ok {
					t.resist[dt] = strings.TrimSpace(e[0])
				}
			}
		}
	}
	if race, _ := sh["race"].(string); autoTr && sh != nil && (strings.Contains(race, "龙裔") || strings.Contains(strings.ToLower(race), "dragonborn")) {
		if dt := ttDragonAncestry(race); dt != "" { // 龙裔·伤害抗性：对血统的伤害类型有抗性
			if _, ok := t.resist[dt]; !ok {
				t.resist[dt] = "龙裔血统"
			}
		}
	}
	if conds["giantmight"] { // 符文骑士·巨人之力：力量豁免优势
		t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: "str", src: "巨人之力"})
	}
	if conds["frostrune"] { // 符文骑士·寒霜符文：力量 / 体质豁免 +2
		t.addSaveBonus("str", 2, "寒霜符文")
		t.addSaveBonus("con", 2, "寒霜符文")
	}
	for _, st := range ttStatusMaps(it) { // 状态带的豁免优势（守望者的意志：智力 / 感知 / 魅力）
		if v, ok := ttNum(st["sv"]); ok && v != 0 && v >= -5 && v <= 5 { // 状态带的豁免加值（守护之链 +1）
			name, _ := st["name"].(string)
			t.addSaveBonus("all", int(v), ttFirst(name, "状态"))
		}
		if list, ok := st["adv"].([]interface{}); ok {
			name, _ := st["name"].(string)
			for _, x := range list {
				if ab, _ := x.(string); ttAbilityCN[ab] != "" {
					t.saveAdv = append(t.saveAdv, ttSaveAdv{ab: ab, src: ttFirst(name, "豁免优势")})
				}
			}
		}
	}
	if autoTr {
		room.auraOfProtection(it, t)
	}
	for _, st := range ttStatusMaps(it) { // 状态带的临时抗性（吸收元素等）
		if list, ok := st["resist"].([]interface{}); ok {
			name, _ := st["name"].(string)
			for _, x := range list {
				if d, _ := x.(string); d != "" {
					if _, has := t.resist[d]; !has {
						t.resist[d] = name
					}
				}
			}
		}
	}
	if conds["petrified"] {
		t.resist["全部"] = "石化" // 2024：全部伤害抗性 + 免疫「中毒」状态（毒素伤害按抗性减半，不是免疫）
		t.condImmune["poisoned"] = "石化"
	}
	return t
}

func ttFirst(s, def string) string {
	if s != "" {
		return s
	}
	return def
}

// ttIncapacitated: Evasion / Danger Sense stop working while incapacitated.
func ttIncapacitated(conds map[string]bool) bool {
	return conds["incapacitated"] || conds["paralyzed"] || conds["stunned"] || conds["unconscious"] || conds["petrified"]
}

// saveMods: extra save bonus and the sources of advantage for this save.
func (t *ttTraits) saveMods(ability string, spell, magic bool, school, statusID string, conds map[string]bool) (bonus int, notes []string, adv []string) {
	bonus = t.saveBonus["all"] + t.saveBonus[ability]
	notes = append(append(notes, t.bonusSrc["all"]...), t.bonusSrc[ability]...)
	seen := map[string]bool{}
	for _, a := range t.saveAdv {
		if a.ab != "all" && a.ab != ability {
			continue
		}
		ok := false
		switch {
		case a.vs == "":
			ok = true
		case a.vs == "spell":
			ok = spell
		case a.vs == "magic":
			ok = spell || magic
		case strings.HasPrefix(a.vs, "school:"):
			ok = spell && school != "" && strings.TrimPrefix(a.vs, "school:") == school
		default:
			ok = a.vs == statusID
		}
		if !ok || (a.noInc && ttIncapacitated(conds)) {
			continue
		}
		if !seen[a.src] {
			seen[a.src] = true
			adv = append(adv, a.src)
		}
	}
	return
}

// damageMod merges the modifiers with the sheet's 抗性 / 免疫 / 易伤 (damageFactor).
func (t *ttTraits) damageMod(f float64, note, dtype string, magic bool) (float64, string) {
	dtype = strings.TrimSuffix(strings.TrimSpace(dtype), "伤害")
	if dtype == "" || f == 0 {
		return f, note
	}
	find := func(kind string, m map[string]string) (string, bool) {
		for k, src := range m {
			if (k == "全部" || ttHasDamageType(k, dtype) || ttHasDamageType(dtype, k)) && !(magic && t.nonmagic[kind+":"+k]) {
				return src, true
			}
		}
		return "", false
	}
	if src, ok := find("immune", t.immune); ok {
		return 0, "免疫" + dtype + ttSrcTag(src)
	}
	resist, vuln := f == 0.5 || f == -1, f == 2 || f == -1
	extra := ""
	if src, ok := find("resist", t.resist); ok && !resist {
		resist = true
		extra = "抗性" + ttSrcTag(src)
	}
	if src, ok := find("vuln", t.vuln); ok && !vuln {
		vuln = true
		extra = strings.TrimSpace(extra + " 易伤" + ttSrcTag(src))
	}
	if extra == "" {
		return f, note
	}
	switch {
	case resist && vuln:
		return -1, "抗性+易伤"
	case resist:
		return 0.5, extra
	default:
		return 2, extra
	}
}

func ttSrcTag(src string) string {
	if src == "" || src == "状态免疫" {
		return ""
	}
	return "（" + src + "）"
}

func ttJoinNotes(list []string) string {
	return strings.Join(list, "、")
}

// ===== reactions after being hit =====
// The attack has already been resolved; the target's controller (or the GM) answers with
//   deflect  拨挡攻击 / 拨挡飞弹: the attack's damage included 钝击 / 穿刺 / 挥砍 → reduce the WHOLE
//            attack's damage (magic parts too) by 1d10 + Dex mod + monk level;
//   uncanny  直觉闪避: halve the attack's damage;
//   shield   盾牌术 (in the sheet's spells): +5 AC — if the roll no longer hits, the attack misses.
// The damage taken is given back as HP (works even if other things happened since), a new
// log entry with ref "<log id>:<token id>" records it (one reaction per target per attack).

var ttMonkLevelRe = regexp.MustCompile(`武僧\s*(\d+)`)

func ttMonkLevel(sh map[string]interface{}) int {
	class, _ := sh["class"].(string)
	if m := ttMonkLevelRe.FindStringSubmatch(class); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n
	}
	lv, _ := ttNum(sh["level"])
	return int(lv)
}

func ttSheetHasSpell(sh map[string]interface{}, name string) bool {
	if sh == nil {
		return false
	}
	for _, s := range ttSheetList(sh, "spells") {
		if n, _ := s["name"].(string); strings.EqualFold(strings.TrimSpace(n), name) || (name != "Shield" && strings.Contains(n, name)) {
			return true
		}
	}
	return false
}

// reduceHit re-applies a hit as if it had dealt `left` damage instead of `taken`, starting from the
// target's state right before the hit (kept in memory for GM undo): temporary HP absorbs first again,
// and dropping to 0 HP, instant death, death-save failures and lost concentration are re-derived from
// the reduced damage. Changes made to the token since the hit (healing, other damage) are kept.
// ok = false when the state before the hit is no longer known.
func (room *TTRoom) reduceHit(it map[string]interface{}, logID string, taken, left int, crit bool) (string, bool) {
	var pre map[string]interface{}
	for _, r := range room.actUndo[logID] {
		if r.id == it["id"] {
			pre = r.vals
		}
	}
	if pre == nil {
		return "", false
	}
	max, _ := ttNum(it["hpMax"])
	if max <= 0 {
		return "", false
	}
	hpBefore, ok := ttNum(pre["hp"])
	if !ok {
		hpBefore = max
	}
	tempBefore, _ := ttNum(pre["hpTemp"])
	split := func(d int) (float64, float64) { // damage → (taken by temp HP, taken by HP)
		t := float64(d)
		if t > tempBefore {
			t = tempBefore
		}
		h := float64(d) - t
		if h > hpBefore {
			h = hpBefore
		}
		return t, h
	}
	oldT, oldH := split(taken)
	newT, newH := split(left)
	hp, ok := ttNum(it["hp"])
	if !ok {
		hp = max
	}
	temp, _ := ttNum(it["hpTemp"])
	hp += oldH - newH
	if hp > max {
		hp = max
	}
	temp += oldT - newT
	it["hp"] = hp
	if temp > 0 {
		it["hpTemp"] = temp
	} else {
		delete(it, "hpTemp")
	}
	preStatus := map[string]map[string]interface{}{}
	if list, ok := pre["status"].([]interface{}); ok {
		for _, x := range list {
			if m, ok := x.(map[string]interface{}); ok {
				if id, _ := m["id"].(string); id != "" {
					preStatus[id] = m
				}
			}
		}
	}
	// 减伤改判后临时生命并未耗尽，恢复本次伤害提前结束的灵蛇。
	if st := preStatus["viper"]; st != nil && oldT == tempBefore && newT < tempBefore && !ttStatusIDs(it)["viper"] {
		ttAddStatus(it, st)
	}
	restoreDS := func() {
		if ds, ok := pre["ds"].(map[string]interface{}); ok {
			cp := map[string]interface{}{}
			for k, v := range ds {
				cp[k] = v
			}
			it["ds"] = cp
		} else {
			delete(it, "ds")
		}
	}
	// undo what the hit's damage did at 0 HP, then redo it with the reduced damage
	for _, id := range []string{"unconscious", "dead", "stable"} {
		if preStatus[id] == nil {
			ttRemoveStatus(it, id)
		}
	}
	restoreDS()
	if hpBefore > 0 {
		if c := preStatus["concentration"]; c != nil && !ttStatusIDs(it)["concentration"] && hp > 0 {
			ttAddStatus(it, c) // 不再倒地：专注也没有因为倒地而中断
		}
		return room.dropToZero(it, hpBefore, left-int(newT)), true // 溢出伤害 = 扣完临时生命后的伤害 − 原生命值
	}
	if left-int(newT) > 0 {
		return ttDamageAtZero(it, left-int(newT), crit, room.isPC(it)), true
	}
	return "", true
}

func (room *TTRoom) reactAction(u ttUser, gm bool, logID, tokenID, mode, reactorID, extraID string, hitIndex int) (int, string) {
	var e *TTLogEntry
	for i := range room.Log {
		if room.Log[i].ID == logID {
			e = &room.Log[i]
		}
	}
	if e != nil && e.Scene != "" && e.Scene != room.activeScene().ID {
		return http.StatusBadRequest, "这次结算是在别的场景发生的"
	}
	if e == nil || e.Act == nil || (e.Act.Kind != "attack" && !((mode == "legendary" || mode == "interpose" || mode == "indomitable" || mode == "disciplined" || mode == "flash" || mode == "portent") && e.Act.Kind == "save") && mode != "absorb") {
		return http.StatusBadRequest, "找不到这次结算（太久远的记录不能再反应）"
	}
	var h *TTActionHit
	occ := 0
	for _, x := range e.Act.Targets {
		if x.ID == tokenID {
			if occ == hitIndex {
				h = x
				break
			}
			occ++
		}
	}
	if h == nil {
		return http.StatusBadRequest, "这次攻击没有打到这个棋子"
	}
	ref := logID + ":" + tokenID + ttHitSuffix(hitIndex)
	switch mode { // 别人的反应 / 不是反应的特性，和目标自己的反应互不影响
	case "intercept":
		ref += ":ic"
	case "runeshield":
		ref += ":rs"
	case "cloud":
		ref += ":cr"
	case "indomitable":
		ref += ":ind"
	case "disciplined":
		ref += ":dsc"
	case "guided":
		ref += ":gs"
	case "flash":
		ref += ":fg"
	case "portent":
		ref += ":pt"
	}
	for _, x := range room.Log {
		if x.Ref == ref {
			return http.StatusBadRequest, "这次攻击已经用过反应了"
		}
	}
	sc := room.activeScene()
	it := sc.Items[tokenID]
	if it == nil {
		return http.StatusBadRequest, "目标不在当前场景"
	}
	rx := it // the token spending its reaction (拦截 / 符文之盾 / 云雾符文: another token)
	if mode == "intercept" || mode == "runeshield" || mode == "cloud" || mode == "guided" || mode == "flash" || mode == "portent" {
		rx = sc.Items[reactorID]
		if rx == nil || rx["kind"] != "token" || (reactorID == tokenID && (mode == "intercept" || mode == "runeshield")) {
			return http.StatusBadRequest, "找不到用反应的棋子"
		}
	}
	if owner, _ := rx["owner"].(string); !gm && (owner == "" || owner != u.name) {
		return http.StatusForbidden, "只能替自己的棋子使用反应"
	}
	if mode != "legendary" && mode != "absorb" && mode != "interpose" && mode != "indomitable" && mode != "disciplined" && mode != "guided" && mode != "flash" && mode != "portent" && h.Hit != "hit" && h.Hit != "crit" {
		return http.StatusBadRequest, "这次攻击没有命中"
	}
	if ec, _ := rx["econ"].(map[string]interface{}); ttBool(ec["r"]) && !(mode == "guided" && reactorID == e.Act.CasterID) && mode != "portent" && mode != "legendary" && mode != "indomitable" && mode != "disciplined" && room.setting("hintEcon", true) {
		return http.StatusBadRequest, "反应已用"
	}
	sh := room.tokenSheet(it)
	taken := 0
	if h.Amount < 0 {
		taken = -h.Amount
	}
	var roll *TTDiceResult
	name, note, back, after, removeStatus := "", "", 0, 0, false
	absorbType := ""
	var redirect map[string]interface{}                   // 云雾符文：改成的新目标
	reapply, reapplyCrit, failFlip := false, false, false // 导引打击 / 预兆：失手改命中、豁免成功改失败 → 重新结算
	hitFlip, saveFlip := false, false                     // 命中改为未命中 / 豁免失败改为成功（写回原记录，见下）
	noReaction := mode == "portent"                       // 预兆不是反应
	switch mode {
	case "deflect":
		if !ttSheetHas(sh, "拨挡攻击", "拨挡飞弹", "拨挡", "deflectattacks", "deflectmissiles") {
			return http.StatusBadRequest, "角色卡上没有「拨挡攻击」"
		}
		if !h.Phys && ttMonkLevel(sh) < 13 { // 13 级拨挡能量：任何伤害类型都能拨挡
			return http.StatusBadRequest, "这次攻击没有钝击 / 穿刺 / 挥砍伤害，不能拨挡（13 级拨挡能量后才可以）"
		}
		if taken <= 0 {
			return http.StatusBadRequest, "这次攻击没有造成伤害"
		}
		expr := "1d10"
		if v := ttSheetAbilityMod(sh, "dex"); v != 0 {
			expr += ttSigned(v)
		}
		if v := ttMonkLevel(sh); v > 0 {
			expr += ttSigned(v)
		}
		r, err := RollTabletopDice(expr)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		roll = r
		left := taken - r.Total
		if left < 0 {
			left = 0
		}
		back, after = taken-left, left
		name = "拨挡攻击"
		note = "减伤 " + strconv.Itoa(r.Total) + "：伤害 " + strconv.Itoa(taken) + " → " + strconv.Itoa(left)
	case "uncanny":
		if !ttSheetHas(sh, "直觉闪避", "uncannydodge") {
			return http.StatusBadRequest, "角色卡上没有「直觉闪避」"
		}
		if taken <= 0 {
			return http.StatusBadRequest, "这次攻击没有造成伤害"
		}
		left := taken / 2
		back, after = taken-left, left
		name = "直觉闪避"
		note = "伤害减半：" + strconv.Itoa(taken) + " → " + strconv.Itoa(left)
	case "shield":
		if !ttSheetHasSpell(sh, "Shield") && !ttSheetHasSpell(sh, "盾牌术") && !ttSheetHasSpell(sh, "护盾术") && !ttSheetHas(sh, "盾牌术", "护盾术") { // 2024 译名「护盾术」
			return http.StatusBadRequest, "角色卡上没有「护盾术」"
		}
		if h.Attack == nil || ttNaturalD20(h.Attack) == 20 {
			return http.StatusBadRequest, "天然 20 必定命中，盾牌术挡不住"
		}
		if ttStatusIDs(it)["shieldspell"] { // 已经在护盾术里：AC 已经 +5（这次攻击就是按 +5 判定的），不能再叠
			return http.StatusBadRequest, "护盾术已经生效（AC 已经 +5），不能再叠加"
		}
		ac, ok := room.ttTargetAC(it) // 加速 / 缓慢术 / 判定修正都算
		if !ok || ac <= 0 {
			return http.StatusBadRequest, "棋子没有 AC"
		}
		ac += 5
		if float64(h.Attack.Total) >= ac+float64(h.Cover) {
			return http.StatusBadRequest, "加上盾牌术后 AC " + strconv.Itoa(int(ac)) + "，攻击 " + strconv.Itoa(h.Attack.Total) + " 仍然命中"
		}
		back, after = taken, 0
		hitFlip = true
		removeStatus = h.Status != ""
		name = "盾牌术"
		note = "AC " + strconv.Itoa(int(ac)) + "（+5），攻击 " + strconv.Itoa(h.Attack.Total) + " 改为未命中"
	case "parry": // 防御式决斗：持灵巧武器被近战攻击命中时，AC + 熟练加值
		if !ttSheetHas(sh, "防御式决斗", "防御决斗", "defensiveduelist") {
			return http.StatusBadRequest, "角色卡上没有「防御式决斗」"
		}
		if !e.Act.Melee {
			return http.StatusBadRequest, "防御式决斗只能对近战攻击使用"
		}
		if h.Attack == nil || ttNaturalD20(h.Attack) == 20 {
			return http.StatusBadRequest, "天然 20 必定命中，招架挡不住"
		}
		ac, ok := room.ttTargetAC(it)
		if !ok || ac <= 0 {
			return http.StatusBadRequest, "棋子没有 AC"
		}
		pb := ttSheetProf(sh)
		ac += float64(pb)
		if float64(h.Attack.Total) >= ac+float64(h.Cover) {
			return http.StatusBadRequest, "加上熟练加值后 AC " + strconv.Itoa(int(ac)) + "，攻击 " + strconv.Itoa(h.Attack.Total) + " 仍然命中"
		}
		back, after = taken, 0
		hitFlip = true
		removeStatus = h.Status != ""
		name = "防御式决斗"
		note = "AC " + strconv.Itoa(int(ac)) + "（+" + strconv.Itoa(pb) + "），攻击 " + strconv.Itoa(h.Attack.Total) + " 改为未命中"
	case "intercept": // 拦截（战斗风格）：5 尺内的盟友被命中时，减伤 1d10 + 熟练加值
		rsh := room.tokenSheet(rx)
		if !ttSheetHas(rsh, "拦截", "interception") {
			return http.StatusBadRequest, "角色卡上没有「拦截」"
		}
		if taken <= 0 {
			return http.StatusBadRequest, "这次攻击没有造成伤害"
		}
		r, err := RollTabletopDice("1d10" + ttSigned(ttSheetProf(rsh)))
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		roll = r
		left := taken - r.Total
		if left < 0 {
			left = 0
		}
		back, after = taken-left, left
		name = "拦截"
		note = ttItemLabel(rx) + " 拦截，减伤 " + strconv.Itoa(r.Total) + "：伤害 " + strconv.Itoa(taken) + " → " + strconv.Itoa(left)
	case "interpose": // 盾牌大师·介入盾牌：敏捷豁免成功、本该受一半伤害时改为不受伤害
		if !ttSheetHas(sh, "盾牌大师", "介入盾牌", "shieldmaster") {
			return http.StatusBadRequest, "角色卡上没有「盾牌大师」"
		}
		if e.Act.Save != "dex" || !e.Act.Half || h.Saved != "yes" {
			return http.StatusBadRequest, "只有敏捷豁免成功、本该受一半伤害时才能用介入盾牌"
		}
		if taken <= 0 {
			return http.StatusBadRequest, "这次没有受到伤害"
		}
		back, after = taken, 0
		name = "介入盾牌"
		note = "敏捷豁免成功，伤害 " + strconv.Itoa(taken) + " → 0"
	case "absorb": // 吸收元素：这次的强酸 / 寒冷 / 火焰 / 闪电 / 雷鸣伤害减半，并抗性到下回合开始
		if !ttSheetHasSpell(sh, "Absorb Elements") && !ttSheetHasSpell(sh, "吸收元素") && !ttSheetHas(sh, "吸收元素", "absorbelements") {
			return http.StatusBadRequest, "角色卡上没有「吸收元素」"
		}
		best, amt := "", 0
		for ty, v := range h.Types {
			if ttElemental[ty] && v > amt {
				best, amt = ty, v
			}
		}
		if amt <= 0 {
			return http.StatusBadRequest, "这次伤害里没有强酸 / 寒冷 / 火焰 / 闪电 / 雷鸣"
		}
		red := amt - amt/2
		back, after = red, taken-red
		absorbType = best
		name = "吸收元素"
		note = best + "伤害减半：" + strconv.Itoa(amt) + " → " + strconv.Itoa(amt/2) + "，直到下回合开始对" + best + "有抗性"
	case "indomitable", "disciplined": // 战士·不屈（9 级，加战士等级）/ 武僧·圆融自在（14 级，花 1 功力）：豁免失败时重掷，必须用新结果（不是反应）
		if h.Saved != "no" {
			return http.StatusBadRequest, "只有豁免失败时才能重掷"
		}
		flv := 0
		if mode == "indomitable" {
			flv = ttClassLevel(sh, "战士")
			if flv < 9 {
				return http.StatusBadRequest, "需要 9 级战士的「不屈」"
			}
		} else if ttClassLevel(sh, "武僧") < 14 {
			return http.StatusBadRequest, "需要 14 级武僧的「圆融自在」"
		}
		ab := e.Act.Save
		if ab == "strdex" {
			ab = "str"
			if room.saveBonus(it, "dex") > room.saveBonus(it, "str") {
				ab = "dex"
			}
		}
		r, notes, err := room.rollTokenSave(it, ab, nil, nil)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		if r == nil {
			return http.StatusBadRequest, "这次豁免是自动失败（麻痹 / 震慑等），重掷也没用"
		}
		roll = r
		total := r.Total + flv
		name = "不屈"
		note = "重掷豁免 " + strconv.Itoa(r.Total) + " + 战士等级 " + strconv.Itoa(flv) + " = " + strconv.Itoa(total)
		if mode == "disciplined" {
			name = "圆融自在"
			note = "花 1 功力重掷豁免：" + strconv.Itoa(total)
		}
		if len(notes) > 0 {
			note += "（" + strings.Join(notes, "；") + "）"
		}
		if total < e.Act.DC {
			note += "，仍低于 DC " + strconv.Itoa(e.Act.DC) + "：还是失败"
		} else {
			left := ttSaveLeft(e.Act, taken)
			back, after = taken-left, left
			saveFlip = true
			removeStatus = h.Status != ""
			note += "，达到 DC " + strconv.Itoa(e.Act.DC) + "：豁免成功"
			if taken > 0 {
				note += "，伤害 " + strconv.Itoa(taken) + " → " + strconv.Itoa(left)
			}
		}
	case "runeshield": // 符文骑士·符文之盾（7 级）：60 尺内另一个生物被命中时，用反应让攻击者重掷 d20
		if !ttSheetHas(room.tokenSheet(rx), "符文之盾", "runicshield") && ttClassLevel(room.tokenSheet(rx), "战士") < 7 {
			return http.StatusBadRequest, "角色卡上没有「符文之盾」"
		}
		if h.Attack == nil {
			return http.StatusBadRequest, "这次攻击没有命中骰"
		}
		ac, ok := room.ttTargetAC(it)
		if !ok || ac <= 0 {
			return http.StatusBadRequest, "棋子没有 AC"
		}
		r, err := RollTabletopDice("1d20")
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		roll = r
		bonus := h.Attack.Total - ttNaturalD20(h.Attack)
		nt := r.Total + bonus
		name = "符文之盾"
		if r.Total == 20 || (r.Total != 1 && float64(nt) >= ac+float64(h.Cover)) {
			note = ttItemLabel(rx) + " 的符文之盾：攻击者重掷 d20 = " + strconv.Itoa(r.Total) + "，攻击 " + strconv.Itoa(nt) + "：仍然命中"
		} else {
			back, after = taken, 0
			hitFlip = true
			removeStatus = h.Status != ""
			note = ttItemLabel(rx) + " 的符文之盾：攻击者重掷 d20 = " + strconv.Itoa(r.Total) + "，攻击 " + strconv.Itoa(nt) + "：改为未命中"
		}
	case "cloud": // 符文骑士·云雾符文：你或 30 尺内的生物被命中时，把这次攻击改给 30 尺内另一个生物（同一个命中值）
		if !ttSheetHas(room.tokenSheet(rx), "云之符文", "云雾符文", "cloudrune") {
			return http.StatusBadRequest, "角色卡上没有「云雾符文」"
		}
		redirect = sc.Items[extraID]
		if redirect == nil || redirect["kind"] != "token" || extraID == tokenID || extraID == e.Act.CasterID {
			return http.StatusBadRequest, "新目标无效（不能是原目标或攻击者）"
		}
		back, after = taken, 0
		hitFlip = true
		removeStatus = h.Status != ""
		name = "云雾符文"
		note = ttItemLabel(rx) + " 的云雾符文：这次攻击改为指向 " + ttItemLabel(redirect)
	case "guided": // 战争领域·导引打击：你或 30 尺内的生物攻击失手时，花引导神力让这次攻击检定 +10（替别人用要花反应）
		if !ttSheetHas(room.tokenSheet(rx), "导引打击", "guidedstrike", "神助打击", "引导神力-征服", "征服") {
			return http.StatusBadRequest, "角色卡上没有「导引打击 / 神助打击」"
		}
		if h.Hit != "miss" || h.Attack == nil {
			return http.StatusBadRequest, "只有攻击失手（不是天然 1）时才能用导引打击"
		}
		ac, ok := room.ttTargetAC(it)
		if !ok {
			return http.StatusBadRequest, "目标没有 AC"
		}
		noReaction = reactorID == e.Act.CasterID
		nt := h.Attack.Total + 10
		name = "导引打击"
		if float64(nt) >= ac+float64(h.Cover) {
			reapply = true
			note = ttItemLabel(rx) + " 的导引打击：攻击 " + strconv.Itoa(h.Attack.Total) + " + 10 = " + strconv.Itoa(nt) + "，改为命中"
		} else {
			note = ttItemLabel(rx) + " 的导引打击：攻击 " + strconv.Itoa(nt) + "，仍然未命中"
		}
	case "flash": // 奇械师·灵光一闪：你或 30 尺内的生物豁免失败时，用反应加上你的智力调整值
		rsh := room.tokenSheet(rx)
		if !ttSheetHas(rsh, "灵光一闪", "flashofgenius") && ttClassLevel(rsh, "奇械师") < 7 {
			return http.StatusBadRequest, "角色卡上没有「灵光一闪」"
		}
		if h.Saved != "no" || h.Save == nil {
			return http.StatusBadRequest, "只有豁免失败时才能用灵光一闪"
		}
		im := ttSheetAbilityMod(rsh, "int")
		if im < 1 {
			im = 1
		}
		nt := h.Save.Total + im
		name = "灵光一闪"
		note = ttItemLabel(rx) + " 的灵光一闪：豁免 " + strconv.Itoa(h.Save.Total) + " + 智力 " + strconv.Itoa(im) + " = " + strconv.Itoa(nt)
		if nt >= e.Act.DC {
			left := ttSaveLeft(e.Act, taken)
			back, after = taken-left, left
			saveFlip = true
			removeStatus = h.Status != ""
			note += "，达到 DC " + strconv.Itoa(e.Act.DC) + "：豁免成功"
		} else {
			note += "，仍低于 DC " + strconv.Itoa(e.Act.DC) + "：还是失败"
		}
	case "portent": // 预言师·预兆：用记下的一个 d20 替换这次豁免 / 攻击的 d20（不是反应）
		vals, _ := rx["portent"].([]interface{})
		idx, err := strconv.Atoi(extraID)
		if err != nil || idx < 0 || idx >= len(vals) {
			return http.StatusBadRequest, "这个预兆已经用掉了"
		}
		vf, _ := ttNum(vals[idx])
		val := int(vf)
		spend := func() { // 校验都通过了才用掉这个预兆
			rest := append(append([]interface{}{}, vals[:idx]...), vals[idx+1:]...)
			if len(rest) > 0 {
				rx["portent"] = rest
			} else {
				delete(rx, "portent")
			}
			room.broadcastItems([]map[string]interface{}{rx})
		}
		name = "预兆"
		if e.Act.Kind == "save" {
			if h.Save == nil {
				return http.StatusBadRequest, "这个目标没有掷豁免"
			}
			spend()
			nat := ttNaturalD20(h.Save)
			nt := val + h.Save.Total - nat
			was, now := h.Saved == "yes", nt >= e.Act.DC
			note = ttItemLabel(rx) + " 的预兆 " + strconv.Itoa(val) + " 替换 d20（" + strconv.Itoa(nat) + "）：豁免 " + strconv.Itoa(nt)
			switch {
			case !was && now:
				left := ttSaveLeft(e.Act, taken)
				back, after = taken-left, left
				saveFlip = true
				removeStatus = h.Status != ""
				note += "，改为成功"
			case was && !now:
				failFlip = true
				note += "，改为失败"
			default:
				note += "，结果不变"
			}
		} else {
			if h.Attack == nil {
				return http.StatusBadRequest, "这次攻击没有命中骰"
			}
			ac, ok := room.ttTargetAC(it)
			if !ok {
				return http.StatusBadRequest, "目标没有 AC"
			}
			spend()
			nat := ttNaturalD20(h.Attack)
			nt := val + h.Attack.Total - nat
			wasHit, nowHit := h.Hit == "hit" || h.Hit == "crit", val == 20 || (val != 1 && float64(nt) >= ac+float64(h.Cover))
			note = ttItemLabel(rx) + " 的预兆 " + strconv.Itoa(val) + " 替换攻击者的 d20（" + strconv.Itoa(nat) + "）：攻击 " + strconv.Itoa(nt)
			switch {
			case wasHit && !nowHit:
				back, after = taken, 0
				hitFlip = true
				removeStatus = h.Status != ""
				note += "，改为未命中"
			case !wasHit && nowHit:
				reapply, reapplyCrit = true, val == 20
				note += "，改为命中"
			default:
				note += "，结果不变"
			}
		}
	case "legendary": // 传奇抗性：豁免失败改为成功
		if h.Saved != "no" {
			return http.StatusBadRequest, "只有豁免失败时才能用传奇抗性"
		}
		lr := ttLegendRes(it, "lr")
		if lr == nil {
			return http.StatusBadRequest, "这个棋子没有「传奇抗性」资源"
		}
		cur, _ := ttNum(lr["cur"])
		if cur <= 0 {
			return http.StatusBadRequest, "传奇抗性已经用完了"
		}
		lr["cur"] = cur - 1
		left := ttSaveLeft(e.Act, taken)
		back, after = taken-left, left
		saveFlip = true
		removeStatus = h.Status != ""
		name = "传奇抗性"
		max, _ := ttNum(lr["max"])
		note = "豁免改为成功（剩 " + strconv.Itoa(int(cur-1)) + "/" + strconv.Itoa(int(max)) + "）"
		if taken > 0 {
			note += "：伤害 " + strconv.Itoa(taken) + " → " + strconv.Itoa(left)
		}
	default:
		return http.StatusBadRequest, "未知的反应"
	}
	if mode == "shield" || mode == "absorb" {
		if !room.payReactionSlot(sh) {
			return http.StatusBadRequest, "没有可用的一环或更高环法术位"
		}
	}
	if mode != "legendary" && mode != "indomitable" && mode != "disciplined" && !noReaction &&
		(room.setting("hintEcon", true) || room.setting("hintReactionNotice", true)) { // 提醒也需要知道反应是否已用
		econ, _ := rx["econ"].(map[string]interface{})
		if econ == nil {
			econ = map[string]interface{}{}
		}
		econ["r"] = true
		rx["econ"] = econ
		if rx["id"] != it["id"] {
			room.broadcastItems([]map[string]interface{}{rx})
		}
	}
	snap := ttSnapHP(sc, it)
	concBefore := ttStatusIDs(it)["concentration"]
	if back > 0 {
		// 按减伤重新结算：从这次攻击之前的状态出发，用减少后的伤害重新扣一次
		// Undo snapshots precede the entire action, including the other hits on this token.
		other := 0
		for _, x := range e.Act.Targets {
			if x != h && x.ID == tokenID && x.Amount < 0 {
				other -= x.Amount
			}
		}
		if extra, ok := room.reduceHit(it, logID, other+taken, other+after, h.Hit == "crit"); ok {
			if extra != "" {
				note += "；" + extra
			}
		} else { // 攻击前的状态已经不在内存里（服务器重启过 / 太久远）：直接把减免的生命值加回去
			ttApplyHP(it, back)
			if hp, _ := ttNum(it["hp"]); hp > 0 {
				delete(it, "ds")
				ttRemoveStatus(it, "stable", "unconscious", "dead")
			}
			note += "（攻击太久远，按回血处理，临时生命值没有恢复）"
		}
		if ttStatusIDs(it)["concentration"] || concBefore {
			if after > 0 {
				dc := after / 2
				if dc < 10 {
					dc = 10
				}
				if dc > 30 { // 2024：专注豁免 DC 上限 30
					dc = 30
				}
				note += "；专注豁免改为 DC " + strconv.Itoa(dc)
			} else {
				note += "；不用再做专注豁免"
			}
		}
	}
	if removeStatus { // the attack missed: its condition doesn't apply（同一法术施加的一组状态一起去掉）
		ttRemoveStatusNamed(it, h.Status)
	}
	if mode == "shield" { // 护盾术：AC +5 一直持续到自己下回合开始（之后的攻击也按 +5 判定）
		ttAddStatus(it, map[string]interface{}{"id": "shieldspell", "name": "护盾术", "icon": "🛡", "color": "#64b5f6", "ac": float64(5),
			"exp": map[string]interface{}{"id": tokenID, "when": "start"}})
	}
	if absorbType != "" { // 吸收元素：抗性持续到自己下回合开始（turnStart 去掉 until=start 的状态）
		ttAddStatus(it, map[string]interface{}{"id": "absorb", "name": "吸收" + absorbType, "icon": "🛡", "color": "#4fc3f7",
			"resist": []interface{}{absorbType}, "until": "start"})
	}
	room.broadcastItems([]map[string]interface{}{it})
	// 结果写回原记录：之后别的反应 / 翻转按当前结果判断——同一次攻击、豁免不会被重复翻转，减伤也按剩下的伤害算
	if back > 0 && taken > 0 {
		h.Amount = -after
	}
	switch {
	case failFlip:
		h.Saved = "no"
	case saveFlip:
		h.Saved = "yes"
	}
	switch {
	case reapply && reapplyCrit:
		h.Hit = "crit"
	case reapply:
		h.Hit = "hit"
	case hitFlip:
		h.Hit = "miss"
	}
	ne := newLogEntry("action", u.name)
	ne.Label = name
	ne.Ref = ref
	ne.Hidden = e.Hidden
	ne.Act = &TTActionResult{Name: name + "（" + e.Act.Name + "）", Kind: "react", Roll: roll,
		Targets: []*TTActionHit{{ID: tokenID, Name: h.Name, Amount: back, Note: note}}}
	room.addLog(ne)
	room.rememberUndo(ne.ID, []ttUndoRec{snap})
	if redirect != nil { // 云雾符文：同一个命中值对新目标判定，命中则重新掷伤害
		room.cloudRedirect(u, e, h, redirect)
	}
	if reapply { // 导引打击 / 预兆：失手改为命中——按原来的伤害骰和状态结算到这个目标
		room.reapplyAction(u, e, tokenID, name+"：改为命中", reapplyCrit, 0)
	}
	if failFlip { // 预兆：豁免成功改为失败——补上成功时少受的伤害和状态
		extra := 0
		if e.Act.Roll != nil {
			extra = e.Act.Roll.Total
			if e.Act.KeepDmg { // 伤害本来就是全额：只补状态
				extra = 0
			} else if e.Act.Half {
				extra -= e.Act.Roll.Total / 2
			}
		}
		room.reapplyAction(u, e, tokenID, name+"：豁免改为失败", false, extra)
	}
	return 0, ""
}

// resolveManualSave settles a save that was left "pending" because the target rolls its own saves (token
// manualSave): mode "roll" = the server rolls it now, "yes" / "no" = the player's physical roll. The original
// shared damage roll is reused (flat), so the outcome is what it would have been; the new entry carries ref
// <log>:<token>:sv so the buttons disappear.
func (room *TTRoom) resolveManualSave(u ttUser, gm bool, logID, tokenID, mode string) (int, string) {
	if mode != "roll" && mode != "yes" && mode != "no" {
		return http.StatusBadRequest, "无效的结算方式"
	}
	var e *TTLogEntry
	for i := range room.Log {
		if room.Log[i].ID == logID {
			e = &room.Log[i]
		}
	}
	if e == nil || e.Act == nil || e.Act.Kind != "save" {
		return http.StatusBadRequest, "找不到这次豁免（太久远的记录不能再结算）"
	}
	var h *TTActionHit
	for _, x := range e.Act.Targets {
		if x.ID == tokenID && x.Saved == "pending" {
			h = x
		}
	}
	if h == nil {
		return http.StatusBadRequest, "这个目标没有待掷的豁免"
	}
	ref := logID + ":" + tokenID + ":sv"
	for _, x := range room.Log {
		if x.Ref == ref {
			return http.StatusBadRequest, "这次豁免已经结算过了"
		}
	}
	it := room.activeScene().Items[tokenID]
	if it == nil {
		return http.StatusBadRequest, "目标不在当前场景"
	}
	if owner, _ := it["owner"].(string); !gm && (owner == "" || owner != u.name) {
		return http.StatusForbidden, "只能替自己的角色掷豁免"
	}
	dmg := ""
	if e.Act.Roll != nil {
		dmg = strconv.Itoa(e.Act.Roll.Total)
	}
	var parts []TTDamagePart
	for _, p := range e.Act.Parts {
		if p.Roll != nil {
			parts = append(parts, TTDamagePart{Dice: strconv.Itoa(p.Roll.Total), Type: p.Type})
		}
	}
	source := ""
	if e.Act.ConcCast != "" {
		for id, c := range room.activeScene().Items {
			if ttActiveCast(c) == e.Act.ConcCast {
				source = id
				break
			}
		}
		if source == "" {
			return http.StatusBadRequest, "原施法已结束专注"
		}
	}
	if e.Act.WoundedDice != "" {
		dmg = e.Act.DmgExpr
	}
	why := map[string]string{"roll": "补掷豁免", "yes": "自己掷：成功", "no": "自己掷：失败"}[mode]
	req := &ttOpRequest{Op: "action", Hidden: e.Hidden, Act: &TTActionReq{Name: e.Act.Name + "（" + why + "）", Kind: "save", Damage: dmg, DamageType: e.Act.DamageType,
		Prismatic: e.Act.Prismatic, WoundedDice: e.Act.WoundedDice, ConcBy: source, Save: e.Act.Save, DC: e.Act.DC, Half: e.Act.Half, KeepDmg: e.Act.KeepDmg, CondHP: e.Act.CondHP, Status: e.Act.StatusDef, Caster: e.Act.CasterID, Magic: e.Act.Magic, Spell: e.Act.Spell, Parts: parts,
		School: e.Act.School, Targets: []TTActionTarget{{ID: tokenID, Forced: mode, Cover: h.Cover, Mode: h.SMode}}, Ref: ref}}
	return room.applyAction(u, true, req)
}

// reapplyAction re-resolves part of an action on one target: a miss that became a hit (flat < 0: roll the stored
// damage dice, doubled on a crit) or a save that became a failure (flat = the damage the success avoided, before
// resistances), plus the stored condition. Runs through applyAction kind auto / effect so resistances, temp HP,
// 0 HP and concentration all apply.
func (room *TTRoom) reapplyAction(u ttUser, e *TTLogEntry, id, why string, crit bool, flat int) {
	dmg, parts := e.Act.DmgExpr, e.Act.DmgParts
	if e.Act.Kind == "save" {
		dmg, parts = "", nil
		if flat > 0 {
			dmg = strconv.Itoa(flat)
		}
	} else if crit {
		dmg = ttDoubleDice(dmg)
		var ps []TTDamagePart
		for _, p := range parts {
			ps = append(ps, TTDamagePart{Dice: ttDoubleDice(p.Dice), Type: p.Type})
		}
		parts = ps
	}
	if dmg == "" && e.Act.StatusDef == nil {
		ne := newLogEntry("sys", u.name)
		ne.Text = why + "：没有记下伤害骰，请手动结算"
		ne.Hidden = e.Hidden
		room.addLog(ne)
		return
	}
	kind := "auto"
	if dmg == "" {
		kind = "effect"
	}
	req := &ttOpRequest{Op: "action", Hidden: e.Hidden, Act: &TTActionReq{Name: e.Act.Name + "（" + why + "）", Kind: kind, Damage: dmg, DamageType: e.Act.DamageType,
		Parts: parts, Status: e.Act.StatusDef, Caster: e.Act.CasterID, Magic: e.Act.Magic, Spell: e.Act.Spell, Targets: []TTActionTarget{{ID: id}}}}
	if st, msg := room.applyAction(u, true, req); st != 0 {
		ne := newLogEntry("sys", u.name)
		ne.Text = why + " 时出错：" + msg
		ne.Hidden = e.Hidden
		room.addLog(ne)
	}
}

// tokenBaseAC: the token's own ac, else its linked PC sheet's（和客户端 tokenAC 一致：棋子上没写 AC 的玩家角色用角色卡上的，去掉括号里的说明）
func (room *TTRoom) tokenBaseAC(it map[string]interface{}) (float64, bool) {
	if v, ok := ttNum(it["ac"]); ok {
		return v, true
	}
	sh := room.tokenSheet(it)
	if sh == nil || sh["kind"] != "pc" {
		return 0, false
	}
	s := strings.TrimSpace(ttStr(sh["ac"]))
	if i := strings.IndexAny(s, "（("); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	return ttNum(s)
}

// ttTargetAC: a token's AC for re-checks (haste and AC modifiers included, cover not).
func (room *TTRoom) ttTargetAC(it map[string]interface{}) (float64, bool) {
	ac, ok := room.tokenBaseAC(it)
	if !ok || ac <= 0 {
		return 0, false
	}
	ac, _ = room.statusAC(it, ac+float64(room.traitsOf(it).ac))
	return ac, true
}

// statusAC: the AC after the statuses on the token — 加速 +2、缓慢术 −2、状态带的 ac（护盾术 +5、虔诚护盾 +2、
// 守护之链 +1）加在一起，然后看 AC 下限：acMin（树肤术 17）、acDex（法师护甲 13 + 敏捷调整值），低于下限就按下限。
// ac 传进来时已经算上角色卡的判定修正；掩护另算（不受下限影响）。
func (room *TTRoom) statusAC(it map[string]interface{}, ac float64) (float64, []string) {
	var notes []string
	conds := ttStatusIDs(it)
	if conds["hasted"] {
		ac += 2
		notes = append(notes, "加速 AC +2")
	}
	if conds["slowspell"] {
		ac -= 2
		notes = append(notes, "缓慢术 AC −2")
	}
	floor, floorSrc := 0.0, ""
	for _, st := range ttStatusMaps(it) {
		id, _ := st["id"].(string)
		if id == "hasted" || id == "slowspell" {
			continue
		}
		name, _ := st["name"].(string)
		if v, ok := ttNum(st["ac"]); ok && v != 0 && v >= -10 && v <= 10 {
			ac += v
			notes = append(notes, ttFirst(name, "状态")+" AC "+ttSigned(int(v)))
		}
		if v, ok := ttNum(st["acMin"]); ok && v > floor {
			floor, floorSrc = v, ttFirst(name, "状态")
		}
		if v, ok := ttNum(st["acDex"]); ok && v > 0 {
			sh := room.abilSheet(room.tokenSheet(it))
			if sh != nil {
				if f := v + float64(ttSheetAbilityMod(sh, "dex")); f > floor {
					floor, floorSrc = f, ttFirst(name, "状态")
				}
			}
		}
	}
	if floor > 0 && ac < floor {
		notes = append(notes, floorSrc+"：AC 按 "+strconv.Itoa(int(floor))+" 算")
		ac = floor
	}
	return ac, notes
}

// cloudRedirect: 云雾符文把整次攻击改给新目标——同一个命中值对比新目标的 AC（加速 / 缓慢术 / 判定修正都算，掩护在客户端，这里不算），
// 命中则主伤害、全部附加伤害段和攻击附带的状态都按原攻击结算到新目标（reapplyAction）。只针对原目标的加成（咒剑诅咒、脆弱诅咒、
// 近身麻痹自动重击、19 重击）不跟过去；只有天然 20 在新目标身上算重击。
func (room *TTRoom) cloudRedirect(u ttUser, e *TTLogEntry, h *TTActionHit, nt map[string]interface{}) {
	id, _ := nt["id"].(string)
	label := ttItemLabel(nt)
	sys := func(text string) {
		ne := newLogEntry("sys", u.name)
		ne.Text = text
		ne.Hidden = e.Hidden
		room.addLog(ne)
	}
	if h.Attack == nil {
		sys("云雾符文：攻击改给 " + label + "，这次攻击没有命中值，请手动结算")
		return
	}
	total := strconv.Itoa(h.Attack.Total)
	ac, ok := room.ttTargetAC(nt)
	if !ok {
		sys("云雾符文：攻击改给 " + label + "（命中值 " + total + "），新目标没有 AC，请手动判定")
		return
	}
	acs := strconv.Itoa(int(ac))
	nat := ttNaturalD20(h.Attack)
	if nat != 20 && float64(h.Attack.Total) < ac {
		sys("云雾符文：攻击改给 " + label + "，命中值 " + total + " 对 AC " + acs + " 未命中")
		return
	}
	why := "云雾符文转移：命中值 " + total + " 对 AC " + acs
	if nat == 20 {
		why += "，天然 20 重击"
	}
	if e.Act.DmgExpr != "" || len(e.Act.DmgParts) > 0 || e.Act.StatusDef != nil {
		room.reapplyAction(u, e, id, why, nat == 20, 0)
		return
	}
	if h.Damage == nil || h.Damage.Expr == "" { // 旧记录：没有记下伤害骰
		sys("云雾符文：攻击改给 " + label + "（" + why + "），这次攻击没有记下伤害骰，请手动结算")
		return
	}
	req := &ttOpRequest{Op: "action", Hidden: e.Hidden, Act: &TTActionReq{Name: e.Act.Name + "（" + why + "）", Kind: "auto", Damage: h.Damage.Expr,
		DamageType: e.Act.DamageType, Caster: e.Act.CasterID, Magic: e.Act.Magic, Targets: []TTActionTarget{{ID: id}}}}
	if st, msg := room.applyAction(u, true, req); st != 0 {
		sys("云雾符文：攻击改给 " + label + " 时出错：" + msg)
	}
}

// ttClassLevel: the level in one class from the sheet's class text (「战士 5」「战士 3 / 游荡者 2」), else the total level
// when the class is named without a number, else 0.
func ttClassLevel(sh map[string]interface{}, cn string) int {
	if sh == nil {
		return 0
	}
	class, _ := sh["class"].(string)
	sub, _ := sh["subclass"].(string)
	s := class + " " + sub
	if m := regexp.MustCompile(regexp.QuoteMeta(cn) + `\s*(\d+)`).FindStringSubmatch(s); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n
	}
	if strings.Contains(s, cn) {
		lv, _ := ttNum(sh["level"])
		if lv < 1 {
			lv = 1
		}
		return int(lv)
	}
	return 0
}

// ttSheetProf: the sheet's proficiency bonus (written on the sheet, else from level / CR).
func ttSheetProf(sh map[string]interface{}) int {
	if sh == nil {
		return 2
	}
	if v, ok := ttNum(sh["prof"]); ok && v > 0 {
		return int(v)
	}
	if cr, ok := ttNum(sh["cr"]); ok && sh["kind"] != "pc" && cr >= 1 {
		return 2 + (int(cr)-1)/4
	}
	lv := 1
	if v, ok := ttNum(sh["level"]); ok && v > 1 {
		lv = int(v)
	}
	return 2 + (lv-1)/4
}

// ttElemental: the damage types 吸收元素 can absorb.
var ttElemental = map[string]bool{"强酸": true, "寒冷": true, "火焰": true, "闪电": true, "雷鸣": true}

// ttDragonAncestry: 龙裔种族文字里的血统颜色 → 伤害类型（和 tabletop-class.js 的 DRAGON_TYPES 一致）
func ttDragonAncestry(race string) string {
	for _, p := range [][2]string{{"黑龙", "强酸"}, {"蓝龙", "闪电"}, {"黄铜", "火焰"}, {"青铜", "闪电"}, {"赤铜", "强酸"}, {"铜龙", "强酸"}, {"金龙", "火焰"}, {"绿龙", "毒素"}, {"红龙", "火焰"}, {"银龙", "寒冷"}, {"白龙", "寒冷"}} {
		if strings.Contains(race, p[0]) {
			return p[1]
		}
	}
	return ""
}

// ttFiendLegacy: 提夫林的邪魔遗赠给的伤害抗性。
func ttFiendLegacy(race string) string {
	switch {
	case strings.Contains(race, "炼狱"):
		return "火焰"
	case strings.Contains(race, "深渊"):
		return "毒素"
	case strings.Contains(race, "冥界") || strings.Contains(race, "幽冥"):
		return "黯蚀"
	}
	return ""
}

var ttResistFeatureRe = regexp.MustCompile(`^(强酸|钝击|寒冷|火焰|力场|闪电|黯蚀|暗蚀|死灵|穿刺|毒素|心灵|光耀|挥砍|雷鸣)(?:伤害)?抗性$`)

// ttResistFeature: a feature named after one damage resistance (「寒冷抗性」) → that type.
func ttResistFeature(name string) string {
	m := ttResistFeatureRe.FindStringSubmatch(ttTraitKey(name))
	if m == nil {
		return ""
	}
	if m[1] == "暗蚀" || m[1] == "死灵" {
		return "黯蚀"
	}
	return m[1]
}

// ttSideOf: ally / enemy / neutral (token side override, else a player's token or the party's sheet = ally).
func (room *TTRoom) ttSideOf(it map[string]interface{}) string {
	if s, _ := it["side"].(string); s == "ally" || s == "ally2" || s == "ally3" || s == "ally4" || s == "enemy" || s == "neutral" {
		return s
	}
	if owner, _ := it["owner"].(string); owner != "" || room.partyToken(it) {
		return "ally"
	}
	return "enemy"
}

// auraOfProtection: 守护灵光（圣武士 6 级）— 10 尺内同一阵营、没有失能的圣武士给豁免加它的魅力调整值（至少 +1），
// 只取最高的一个。圣武士自己的那份已经按特性名加过（ttAutoTraits），这里只管别人。
func (room *TTRoom) auraOfProtection(it map[string]interface{}, t *ttTraits) {
	id, _ := it["id"].(string)
	sc := room.activeScene()
	if id == "" || sc == nil || sc.Items[id] == nil || it["kind"] != "token" {
		return
	}
	side := room.ttSideOf(it)
	if side == "neutral" {
		return
	}
	g, _ := ttNum(sc.Props["gridSize"])
	if g <= 0 {
		g = 70
	}
	scale, _ := ttNum(sc.Props["gridScale"])
	if scale <= 0 {
		scale = 5
	}
	cx, cy := ttItemCenter(it)
	w, _ := ttNum(it["w"])
	best, src := 0, ""
	for oid, o := range sc.Items {
		if o["kind"] != "token" || ttBool(o["hidden"]) { // 自己的灵光也在这里算（取最高，不叠加）；GM 隐藏的棋子不提供灵光
			continue
		}
		osh := room.tokenSheet(o)
		if osh == nil || !ttSheetHas(osh, "守护灵光", "守护光环", "auraofprotection") || room.ttSideOf(o) != side {
			continue
		}
		if oid == id && t.ownAura == "" { // 自己的灵光在卡上「判定修正」里关掉了（豁免数值已经含魅力）
			continue
		}
		reach := 10.0
		if ttClassLevel(osh, "圣武士") >= 18 || ttSheetHas(osh, "灵光增效", "auraexpansion") { // 18 级灵光增效：30 尺
			reach = 30
		}
		conds := ttStatusIDs(o)
		if ttIncapacitated(conds) || conds["dead"] {
			continue
		}
		ox, oy := ttItemCenter(o)
		ow, _ := ttNum(o["w"])
		ft := math.Hypot(cx-ox, cy-oy) / g * scale
		if ft > reach+(w+ow)/2/g*scale+0.5 { // 10 尺内（中心距离减去两边各自的半个身位）
			continue
		}
		v := ttSheetAbilityMod(osh, "cha")
		if v < 1 {
			v = 1
		}
		if v > best {
			best, src = v, "守护灵光·"+ttCleanName(ttItemLabel(o), 12, "圣武士")
		}
	}
	if best > 0 {
		t.addSaveBonus("all", best, src)
	}
}

// damageReduce: flat reduction for one damage amount of this type (专长模块的 dr 修正：物理 = 钝穿挥，全部 = 任何类型)。
// used = 这次攻击里已经减掉的量：减伤是「每次被攻击命中」一次，几段同类伤害合起来最多减这么多。返回减后的伤害、累计已减、说明。
func (t *ttTraits) damageReduce(amt int, dtype string, used int) (int, int, string) {
	dtype = strings.TrimSuffix(strings.TrimSpace(dtype), "伤害")
	if amt <= 0 || len(t.dr) == 0 {
		return amt, used, ""
	}
	cut, src := 0, ""
	for k, v := range t.dr {
		if k == "全部" || (k == "物理" && ttPhysicalType(dtype)) || (dtype != "" && (ttHasDamageType(k, dtype) || ttHasDamageType(dtype, k))) {
			cut += v
			src = t.drSrc[k]
		}
	}
	cut -= used
	if cut <= 0 {
		return amt, used, ""
	}
	if cut > amt {
		cut = amt
	}
	return amt - cut, used + cut, src + " 减伤 " + strconv.Itoa(cut)
}

// ttSaveLeft: damage that stays after a save turns into a success (half / none; KeepDmg = the save never affected the damage)
func ttSaveLeft(r *TTActionResult, taken int) int {
	if r.KeepDmg {
		return taken
	}
	if r.Half {
		return taken / 2
	}
	return 0
}

func ttHitSuffix(i int) string {
	if i > 0 {
		return ":hit" + strconv.Itoa(i)
	}
	return ""
}
func (room *TTRoom) payReactionSlot(sh map[string]interface{}) bool {
	var chosen map[string]interface{}
	min := 10
	for _, sl := range ttSheetList(sh, "slots") {
		lv, _ := ttNum(sl["level"])
		cur, _ := ttNum(sl["cur"])
		if cur >= 1 && lv >= 1 && int(lv) < min {
			chosen = sl
			min = int(lv)
		}
	}
	if chosen == nil {
		return false
	}
	cur, _ := ttNum(chosen["cur"])
	chosen["cur"] = strconv.Itoa(int(cur) - 1)
	room.broadcastSheet(sh)
	room.syncToTokens(sh)
	return true
}
