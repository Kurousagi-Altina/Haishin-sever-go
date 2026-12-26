package main

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// Actions (行动): an attack / spell / ability resolved against one or more tokens in one
// go — attack rolls vs AC, saving throws vs DC (half damage on success), damage with
// resistance / immunity / vulnerability, healing, temporary HP and conditions. Everything
// is rolled here; the client only chooses the targets (it computes areas, range and cover).

type TTActionTarget struct {
	ID       string `json:"id"`
	Cover    int    `json:"cover"`    // +2 / +5 to AC (attacks) or to Dex saves
	Mode     string `json:"mode"`     // attack roll: "" / adv / dis; save: "dis" = the target saves with disadvantage (升阶法术)
	AutoCrit bool   `json:"autoCrit"` // paralysed / unconscious target within 5 ft
	// per-target extra damage on a hit (咒剑诅咒 +熟练加值, 脆弱诅咒 1d6 黯蚀, 神恩 1d4 光耀…), doubled on a crit; at most 4
	Bonus  []TTDamagePart `json:"bonus"`
	CritOn int            `json:"critOn"` // a natural d20 of at least this is a crit (咒剑诅咒: 19)
	Extra  string         `json:"extra"`  // attacker's +1d4 (bless) / -1d4 (bane)
	Adj    int            `json:"adj"`    // attacker's flat adjustment (exhaustion)
	Note   string         `json:"note"`   // judgement notes from the client (神射手 ignoring cover etc.)
	// set by the server only (手动豁免结算): "yes" / "no" = the player's own roll, "roll" = roll it now even if the token saves manually
	Forced string `json:"-"`
}

type TTActionReq struct {
	Detail        string `json:"detail"`
	empowered     int
	Prismatic     bool                   `json:"prismatic"`
	WoundedDice   string                 `json:"woundedDice"`
	Name          string                 `json:"name"`
	Kind          string                 `json:"kind"`   // attack / save / auto / heal / temp / effect
	Attack        string                 `json:"attack"` // attack bonus, "+5"
	Damage        string                 `json:"damage"` // damage / healing dice
	DamageType    string                 `json:"damageType"`
	Save          string                 `json:"save"` // str / dex / con / int / wis / cha
	DC            int                    `json:"dc"`
	Half          bool                   `json:"half"`
	Status        map[string]interface{} `json:"status"` // condition applied on hit / failed save / always
	Caster        string                 `json:"caster"` // token id
	Concentration bool                   `json:"concentration"`
	Spell         bool                   `json:"spell"`     // a spell (Magic Resistance etc.)
	Magic         bool                   `json:"magic"`     // a magical attack / effect (beats 非魔法 resistances; spells always are)
	School        string                 `json:"school"`    // spell school (防护 / 咒法 / … ) for school-specific save advantage
	Parts         []TTDamagePart         `json:"parts"`     // extra damage of other types (weapon + 2d6 火焰, 冰风暴's 钝击 + 寒冷)
	Mastery       string                 `json:"mastery"`   // weapon mastery (2024): 侵扰 / 削弱 / 失衡 / 推离 / 擦掠 / 横扫 / 缓速 / 迅击
	SlotLevel     int                    `json:"slotLevel"` // spell slot spent on it (法术反制 gives it back)
	ViperBite     int                    `json:"viperBite"` // 撕咬用已召唤灵蛇的环阶，不另耗法术位
	Melee         bool                   `json:"melee"`     // a melee attack (防御式决斗, 顺势斩)
	OnceDice      string                 `json:"onceDice"`  // 多目标攻击只加一次的骰子（奥法火器 +1d8）：加在第一个命中的目标上
	Savage        bool                   `json:"savage"`    // 凶蛮打手：第一个命中的目标，武器伤害掷两次取高
	Each          bool                   `json:"each"`      // auto：每个目标（每发飞镖）单独掷伤害（魔法飞弹）
	Empower       int                    `json:"empower"`   // 强效法术：伤害骰里至多 N 颗低于平均值的重掷一次
	Pierce        string                 `json:"pierce"`    // 元素掌控：这种伤害类型无视抗性
	KeepDmg       bool                   `json:"keepDmg"`   // 豁免只决定状态，伤害照常全额（斩击法术：额外伤害随攻击造成，豁免只防倒地 / 恐慌…）
	CondHP        int                    `json:"condHp"`    // 放逐斩：伤害结算后生命值 ≤ 这个数才需要豁免（状态）
	MissHalf      bool                   `json:"missHalf"`  // 闪电箭矢：攻击未命中也受一半伤害
	Zone          bool                   `json:"zone"`      // 持续区域的重新结算（不是施法本身：法术反制不能针对它）
	ConcBy        string                 `json:"concBy"`    // 区域重新结算：施加的状态属于这个施法者的专注（专注结束时一起移除），不重新开始专注
	Targets       []TTActionTarget       `json:"targets"`
	Ref           string                 `json:"-"` // server only: log ref of the resulting entry (手动豁免结算)
}

// TTDamagePart: one extra damage component, resisted separately.
type TTDamagePart struct {
	Dice string `json:"dice"`
	Type string `json:"type"`
}

// TTPartRoll: a shared roll of an extra damage component (save / auto actions).
type TTPartRoll struct {
	Type string        `json:"type"`
	Roll *TTDiceResult `json:"roll"`
}

type TTActionHit struct {
	ConcCast string          `json:"concCast,omitempty"`
	ID       string          `json:"id,omitempty"` // token id (reactions refer to it)
	Name     string          `json:"name"`
	Attack   *TTDiceResult   `json:"attack,omitempty"`
	Hit      string          `json:"hit,omitempty"` // hit / miss / crit / fumble
	Save     *TTDiceResult   `json:"save,omitempty"`
	Saved    string          `json:"saved,omitempty"` // yes / no / auto (automatic failure)
	Damage   *TTDiceResult   `json:"damage,omitempty"`
	Parts    []*TTDiceResult `json:"parts,omitempty"` // extra damage components (attack rolls)
	Phys     bool            `json:"phys,omitempty"`  // the damage included 钝击 / 穿刺 / 挥砍 (Deflect Attacks)
	Cover    int             `json:"cover,omitempty"` // cover bonus used against the attack (Shield re-check)
	AC       int             `json:"ac,omitempty"`    // effective AC the attack was compared against (base + statuses + modifiers + cover); hit = total >= AC
	Amount   int             `json:"amount"`          // HP change actually applied (−damage / +healing / temp HP)
	Note     string          `json:"note,omitempty"`
	Status   string          `json:"status,omitempty"`
	Types    map[string]int  `json:"types,omitempty"` // damage dealt per type after resistances (吸收元素)
	SMode    string          `json:"smode,omitempty"` // pending manual save: the save's mode ("dis" = 升阶法术)
}

type TTActionResult struct {
	Prismatic   bool          `json:"prismatic,omitempty"`
	WoundedDice string        `json:"woundedDice,omitempty"`
	ConcCast    string        `json:"concCast,omitempty"`
	Name        string        `json:"name"`
	Caster      string        `json:"caster,omitempty"` // the acting token's name (when players may see it)
	Kind        string        `json:"kind"`
	Roll        *TTDiceResult `json:"roll,omitempty"` // shared damage / healing roll (save, auto, heal, temp)
	DamageType  string        `json:"damageType,omitempty"`
	Save        string        `json:"save,omitempty"`
	DC          int           `json:"dc,omitempty"`
	Parts       []TTPartRoll  `json:"parts,omitempty"` // shared rolls of the extra damage components
	Magic       bool          `json:"magic,omitempty"`
	Half        bool          `json:"half,omitempty"`      // save for half damage (Legendary Resistance re-resolves with it)
	KeepDmg     bool          `json:"keepDmg,omitempty"`   // the save only decides the status; damage is always full
	CondHP      int           `json:"condHp,omitempty"`    // the save only happens when HP after the damage is at most this
	Mastery     string        `json:"mastery,omitempty"`   // weapon mastery of the attack (the client offers its follow-up)
	CasterID    string        `json:"casterId,omitempty"`  // acting token id (push direction, Vex)
	Spell       bool          `json:"spell,omitempty"`     // a spell (法术反制 can answer it)
	Ongoing     bool          `json:"ongoing,omitempty"`   // 持续法术的后续行动，不能反制
	School      string        `json:"school,omitempty"`    // spell school (manual saves re-resolve with it)
	SlotLevel   int           `json:"slotLevel,omitempty"` // slot level spent on the spell
	Melee       bool          `json:"melee,omitempty"`     // a melee attack
	Zone        bool          `json:"zone,omitempty"`      // a lasting zone re-resolving (not the casting: no counterspell)
	// the attack / save's damage dice, extra parts and condition (导引打击 / 预兆 re-apply a miss or a failed save)
	DmgExpr   string                 `json:"dmgExpr,omitempty"`
	DmgParts  []TTDamagePart         `json:"dmgParts,omitempty"`
	StatusDef map[string]interface{} `json:"statusDef,omitempty"`
	Targets   []*TTActionHit         `json:"targets"`
	Note      string                 `json:"note,omitempty"`
}

var (
	ttAbilityCN = map[string]string{"str": "力量", "dex": "敏捷", "con": "体质", "int": "智力", "wis": "感知", "cha": "魅力"}
	ttDiceTerm  = regexp.MustCompile(`(\d*)d(\d+)`)
)

func ttDoubleDice(expr string) string {
	return ttDiceTerm.ReplaceAllStringFunc(expr, func(m string) string {
		p := ttDiceTerm.FindStringSubmatch(m)
		n, _ := strconv.Atoi(p[1])
		if n == 0 {
			n = 1
		}
		return strconv.Itoa(n*2) + "d" + p[2]
	})
}

// ttStatusIDs lists the condition ids on a token (status list may be []interface{} or []map).
func ttStatusIDs(it map[string]interface{}) map[string]bool {
	out := map[string]bool{}
	add := func(m map[string]interface{}) {
		if id, _ := m["id"].(string); id != "" {
			out[id] = true
		}
	}
	switch v := it["status"].(type) {
	case []interface{}:
		for _, x := range v {
			if m, ok := x.(map[string]interface{}); ok {
				add(m)
			}
		}
	case []map[string]interface{}:
		for _, m := range v {
			add(m)
		}
	}
	return out
}

func ttStatusList(it map[string]interface{}) []interface{} {
	switch v := it["status"].(type) {
	case []interface{}:
		return v
	case []map[string]interface{}:
		out := make([]interface{}, 0, len(v))
		for _, m := range v {
			out = append(out, m)
		}
		return out
	}
	return nil
}

// addStatus puts (or refreshes) a condition on a token.
func ttAddStatus(it map[string]interface{}, st map[string]interface{}) {
	id, _ := st["id"].(string)
	list := ttStatusList(it)
	out := make([]interface{}, 0, len(list)+1)
	for _, x := range list {
		if m, ok := x.(map[string]interface{}); ok && m["id"] == id {
			continue
		}
		out = append(out, x)
	}
	cp := make(map[string]interface{}, len(st))
	for k, v := range st {
		cp[k] = v
	}
	if len(out) < 12 || id == "dead" || id == "stable" || id == "unconscious" {
		out = append(out, cp)
	}
	it["status"] = out
}

func (room *TTRoom) tokenSheet(it map[string]interface{}) map[string]interface{} {
	if id, _ := it["sheet"].(string); id != "" {
		return room.Sheets[id]
	}
	return nil
}

// abilSheet: 属性检定 / 豁免读哪张卡——魔能炮台（随从卡 cannon / abilFollow，或名字含「魔能炮台」）用主控的（和客户端 abilSheet 一致）
func (room *TTRoom) abilSheet(sh map[string]interface{}) map[string]interface{} {
	if sh == nil || sh["kind"] != "summon" {
		return sh
	}
	name, _ := sh["name"].(string)
	if !ttBool(sh["abilFollow"]) && !ttBool(sh["cannon"]) && !strings.Contains(name, "魔能炮台") {
		return sh
	}
	if mid, _ := sh["master"].(string); mid != "" {
		if m := room.Sheets[mid]; m != nil {
			return m
		}
	}
	return sh
}

// saveBonus: the linked sheet's saving throw for the ability (else its modifier).
func (room *TTRoom) saveBonus(it map[string]interface{}, ability string) int {
	gear := ttGearSum(room.tokenSheet(it), "save") // 随从装备槽：豁免加值（防护戒指等）
	sh := room.abilSheet(room.tokenSheet(it))
	if sh == nil {
		return gear
	}
	var list []interface{}
	switch v := sh["abilities"].(type) {
	case []interface{}:
		list = v
	case []map[string]interface{}:
		for _, m := range v {
			list = append(list, m)
		}
	}
	for _, x := range list {
		a, ok := x.(map[string]interface{})
		if !ok || (a["key"] != ability && a["name"] != ttAbilityCN[ability]) {
			continue
		}
		if v, ok := ttNum(a["save"]); ok {
			return int(v) + gear
		}
		if v, ok := ttNum(a["mod"]); ok {
			return int(v) + gear
		}
	}
	return gear
}

// ttGearList: 随从卡的装备槽（sheet.gear，空槽为 null）
func ttGearList(sh map[string]interface{}) []map[string]interface{} {
	if sh == nil || sh["kind"] != "summon" {
		return nil
	}
	var out []map[string]interface{}
	if list, ok := sh["gear"].([]interface{}); ok {
		for _, x := range list {
			if g, ok := x.(map[string]interface{}); ok {
				out = append(out, g)
			}
		}
	}
	return out
}

// ttGearSum: 装备槽里某个数值字段的合计（save = 豁免加值），每件限 −10..10
func ttGearSum(sh map[string]interface{}, key string) int {
	sum := 0
	for _, g := range ttGearList(sh) {
		if v, ok := ttNum(g[key]); ok && v >= -10 && v <= 10 {
			sum += int(v)
		}
	}
	return sum
}

// ttDamageAliases: the 2014 and 2024 Chinese translations spell some damage types differently.
var ttDamageAliases = map[string]string{"黯蚀": "暗蚀", "暗蚀": "黯蚀"}

// ttHasDamageType reports whether a resistance / immunity text mentions dtype (or its alias).
func ttHasDamageType(text, dtype string) bool {
	if strings.Contains(text, dtype) {
		return true
	}
	alt, ok := ttDamageAliases[dtype]
	return ok && strings.Contains(text, alt)
}

// damageFactor reads 抗性 / 免疫 / 易伤 from the linked sheet's props for a damage type.
// Qualified entries: 「非魔法攻击造成的钝击、穿刺和挥砍伤害」 apply only to non-magical attacks;
// 「除力场、心灵外的所有伤害」 applies to every type it doesn't list.
func (room *TTRoom) damageFactor(it map[string]interface{}, dtype string, magic bool) (float64, string) {
	dtype = strings.TrimSuffix(strings.TrimSpace(dtype), "伤害")
	sh := room.tokenSheet(it)
	if sh == nil || dtype == "" {
		return 1, ""
	}
	var props []interface{}
	switch v := sh["props"].(type) {
	case []interface{}:
		props = v
	case []map[string]interface{}:
		for _, m := range v {
			props = append(props, m)
		}
	}
	var gres []string // 随从装备槽里的抗性（火焰抗性戒指等）
	for _, g := range ttGearList(sh) {
		if s, _ := g["resist"].(string); strings.TrimSpace(s) != "" && len(s) <= 60 {
			gres = append(gres, strings.TrimSpace(s))
		}
	}
	if len(gres) > 0 {
		props = append(props, map[string]interface{}{"label": "伤害抗性", "value": strings.Join(gres, "；")})
	}
	resist, vuln, skipped := false, false, ""
	for _, x := range props {
		p, ok := x.(map[string]interface{})
		if !ok {
			continue
		}
		label, _ := p["label"].(string)
		value, _ := p["value"].(string)
		if strings.Contains(label, "状态") {
			continue
		}
		hit, qual := false, ""
		for _, part := range strings.FieldsFunc(value, func(r rune) bool { return r == '；' || r == ';' }) {
			nonmagic := strings.Contains(part, "非魔法") || strings.Contains(part, "未被魔法") || strings.Contains(part, "非魔化")
			allExcept := (strings.Contains(part, "所有") || strings.Contains(part, "全部")) && strings.Contains(part, "除")
			var match bool
			if allExcept {
				match = strings.Contains(part, "伤害") && !ttHasDamageType(part, dtype)
			} else {
				// 「…，镀银武器除外」 style qualifiers on a non-magic entry are ignored (weapon material isn't tracked)
				match = ttHasDamageType(part, dtype) && (nonmagic || !strings.Contains(part, "除"))
			}
			if !match {
				continue
			}
			if nonmagic && magic {
				skipped = label
				continue
			}
			hit = true
			if nonmagic {
				qual = "（非魔法）"
			}
		}
		if !hit {
			continue
		}
		switch {
		case strings.Contains(label, "免疫"):
			return 0, "免疫" + dtype + qual
		case strings.Contains(label, "抗性"):
			resist = true
		case strings.Contains(label, "易伤"):
			vuln = true
		}
	}
	switch {
	case resist && vuln:
		return -1, "抗性+易伤" // halve, then double
	case resist:
		return 0.5, "抗性"
	case vuln:
		return 2, "易伤"
	case skipped != "":
		return 1, "魔法攻击，无视非魔法" + skipped
	}
	return 1, ""
}

func ttScaleDmg(v int, s float64) int {
	switch s {
	case 0:
		return 0
	case 0.5:
		return v / 2
	}
	return v
}

func ttPhysicalType(t string) bool {
	t = strings.TrimSuffix(strings.TrimSpace(t), "伤害")
	return t == "钝击" || t == "穿刺" || t == "挥砍"
}

// applyHP changes a token's HP (temp HP absorbs damage first; healing is capped at max).
// Returns the HP change applied and whether the token has HP at all.
func ttApplyHP(it map[string]interface{}, delta int) (int, bool) {
	max, ok := ttNum(it["hpMax"])
	if !ok || max <= 0 {
		return 0, false
	}
	hp, ok := ttNum(it["hp"])
	if !ok {
		hp = max
	}
	temp, _ := ttNum(it["hpTemp"])
	before := hp
	if delta < 0 {
		dmg := float64(-delta)
		absorbed := temp
		if absorbed > dmg {
			absorbed = dmg
		}
		temp -= absorbed
		hp -= dmg - absorbed
		if hp < 0 {
			hp = 0
		}
	} else {
		hp += float64(delta)
		if hp > max {
			hp = max
		}
	}
	it["hp"] = hp
	if temp > 0 {
		it["hpTemp"] = temp
	} else {
		delete(it, "hpTemp")
		ttEndViperIfEmpty(it)
	}
	if delta < 0 {
		return delta, true // damage taken counts in full (concentration etc.)
	}
	return int(hp - before), true
}

// 灵蛇依赖当前临时生命。先耗尽再获得新的临时生命不会恢复灵蛇。
func ttEndViperIfEmpty(it map[string]interface{}) bool {
	if temp, _ := ttNum(it["hpTemp"]); temp > 0 || ttStatusLevel(it, "viper") == 0 {
		return false
	}
	ttRemoveStatus(it, "viper")
	return true
}

func ttViperLevel(it map[string]interface{}) int {
	if temp, _ := ttNum(it["hpTemp"]); temp > 0 {
		for _, st := range ttStatusMaps(it) {
			if lv, ok := ttNum(st["slotLevel"]); st["id"] == "viper" && ok && lv >= 3 && lv <= 9 {
				return int(lv)
			}
		}
	}
	return 0
}

func (room *TTRoom) applyAction(u ttUser, gm bool, req *ttOpRequest) (int, string) {
	a := req.Act
	if a == nil || len(a.Targets) > 40 {
		return http.StatusBadRequest, "无效的行动"
	}
	sc := room.activeScene()
	if a.ViperBite != 0 {
		if a.Kind != "attack" || !a.Spell || len(a.Targets) != 1 || a.Caster == "" || ttViperLevel(sc.Items[a.Caster]) != a.ViperBite {
			return http.StatusBadRequest, "毒牙撕咬需要有效的剧毒灵蛇和一个目标，请重新选择行动"
		}
		a.SlotLevel = 0
	}
	res := &TTActionResult{Name: ttCleanName(a.Name, 40, "行动"), Kind: a.Kind, DamageType: ttCleanName(a.DamageType, 8, ""), Save: a.Save, DC: a.DC, Half: a.Half, KeepDmg: a.KeepDmg, CondHP: a.CondHP,
		Mastery: ttCleanName(a.Mastery, 8, ""), Spell: a.Spell, Ongoing: a.ViperBite != 0, Melee: a.Kind == "attack" && a.Melee, School: ttCleanName(a.School, 4, ""), Zone: a.Zone}
	if a.Zone {
		a.Concentration = false // 区域重新结算不重新开始专注
	}
	if a.Spell && a.SlotLevel >= 1 && a.SlotLevel <= 9 {
		res.SlotLevel = a.SlotLevel
	}
	if a.Kind == "save" {
		res.Prismatic = a.Prismatic
		if len(a.WoundedDice) == 4 && a.WoundedDice[0] >= '1' && a.WoundedDice[0] <= '4' && a.WoundedDice[1:] == "d12" && a.Damage == a.WoundedDice[:1]+"d8" {
			res.WoundedDice = a.WoundedDice
		}
	}
	if a.Kind == "attack" || a.Kind == "save" {
		res.DmgExpr, res.DmgParts, res.StatusDef = a.Damage, a.Parts, a.Status
	}
	if _, ok := ttAbilityCN[a.Save]; a.Kind == "save" && !ok && a.Save != "strdex" { // strdex：力量或敏捷，目标选高的（擒抱 / 推撞）
		return http.StatusBadRequest, "请选择豁免属性"
	}
	if a.Kind == "attack" && strings.TrimSpace(a.Attack) == "" {
		a.Attack = "+0"
	}
	if a.Caster != "" {
		c := sc.Items[a.Caster]
		if c == nil || c["kind"] != "token" {
			a.Caster = ""
		} else if owner, _ := c["owner"].(string); !gm && (owner == "" || owner != u.name) {
			return http.StatusForbidden, "只能用自己控制的棋子行动"
		} else if !ttConcealed(c) && !ttInitHidden(c) {
			res.Caster = ttCleanName(ttItemLabel(c), 40, "")
			res.CasterID = a.Caster
		}
	}
	if a.OnceDice != "" {
		if _, err := RollTabletopDice(a.OnceDice); err != nil || len(a.OnceDice) > 20 {
			a.OnceDice = ""
		}
	}
	onceUsed, savageUsed := false, false
	combat, _ := sc.Props["combat"].(map[string]interface{})
	savageCaster := sc.Items[a.Caster]
	savageKey := ttCombatTurnKey(combat)
	if savageCaster != nil && combat != nil && savageCaster["savageTurn"] == savageKey {
		a.Savage = false
	}
	if a.Empower < 0 || a.Empower > 6 || !a.Spell {
		a.Empower = 0
	}
	a.Pierce = ttCleanName(strings.TrimSuffix(strings.TrimSpace(a.Pierce), "伤害"), 8, "")
	if a.Each && a.Kind == "auto" && a.Damage != "" { // 每个目标单独掷：先校验表达式
		if _, err := RollTabletopDice(a.Damage); err != nil {
			return http.StatusBadRequest, err.Error()
		}
	}
	if a.Kind == "attack" && a.Damage != "" { // a crit doubles the dice: make sure that still rolls
		if _, err := RollTabletopDice(ttDoubleDice(a.Damage)); err != nil {
			return http.StatusBadRequest, err.Error()
		}
	}
	bonus, _ := ttNum(a.Attack)
	var parts []TTDamagePart
	if a.Kind == "attack" || a.Kind == "save" || a.Kind == "auto" {
		for _, p := range a.Parts {
			d := strings.ReplaceAll(strings.TrimSpace(p.Dice), " ", "")
			if d == "" || len(parts) >= 4 {
				continue
			}
			test := d
			if a.Kind == "attack" {
				test = ttDoubleDice(d)
			}
			if _, err := RollTabletopDice(test); err != nil {
				return http.StatusBadRequest, "附加伤害：" + err.Error()
			}
			parts = append(parts, TTDamagePart{Dice: d, Type: ttCleanName(strings.TrimSuffix(strings.TrimSpace(p.Type), "伤害"), 8, "")})
		}
	}
	magic := a.Magic || a.Spell
	res.Magic = magic
	each := a.Each && a.Kind == "auto" // 魔法飞弹：每发飞镖单独掷
	var sharedParts []*TTDiceResult
	if a.Kind == "save" || (a.Kind == "auto" && !each) {
		for _, p := range parts {
			r, err := RollTabletopDice(p.Dice)
			if err != nil {
				return http.StatusBadRequest, err.Error()
			}
			sharedParts = append(sharedParts, r)
			res.Parts = append(res.Parts, TTPartRoll{Type: p.Type, Roll: r})
		}
	}

	// one shared roll for area / save / healing effects
	var shared *TTDiceResult
	if a.Damage != "" && res.WoundedDice == "" && a.Kind != "attack" && a.Kind != "effect" && !each {
		r, err := RollTabletopDice(a.Damage)
		if err != nil {
			return http.StatusBadRequest, err.Error()
		}
		shared = r
		res.Roll = r
		if a.Empower > 0 && a.Kind != "heal" && a.Kind != "temp" {
			if n := ttEmpower(r, a.Empower); n > 0 {
				a.Empower -= n
				a.empowered += n
				res.Note = strings.TrimSpace(res.Note + " 强效法术：重掷了 " + strconv.Itoa(n) + " 颗伤害骰")
			}
		}
	}
	var status map[string]interface{}
	if a.Status != nil {
		if id, _ := a.Status["id"].(string); ttIDRe.MatchString(id) {
			name, _ := a.Status["name"].(string)
			status = map[string]interface{}{"id": id, "name": ttCleanName(name, 12, "状态")}
			for _, k := range []string{"color", "icon"} {
				if s, _ := a.Status[k].(string); s != "" && len(s) <= 16 {
					status[k] = s
				}
			}
			if r, ok := ttNum(a.Status["rounds"]); ok && r > 0 {
				status["rounds"] = r
			}
			ttCopyStatusExtras(status, a.Status)
			if id == "viper" {
				if a.Caster == "" || len(a.Targets) != 1 || a.Targets[0].ID != a.Caster || a.Kind != "temp" || shared == nil || shared.Total < 1 {
					return http.StatusBadRequest, "剧毒灵蛇只能对自己施放并获得临时生命"
				}
				lv := a.SlotLevel
				if lv == 0 { // 不扣位施放时仍保留选定环阶
					selected, _ := ttNum(a.Status["slotLevel"])
					lv = int(selected)
				}
				if lv < 3 || lv > 9 {
					return http.StatusBadRequest, "剧毒灵蛇需要 3 至 9 环"
				}
				status["slotLevel"] = float64(lv)
			}
			// 「直到施放者的下一回合结束 / 开始」：记下施放者和施加时的回合（战斗中才有意义）
			if ex, ok := a.Status["exp"].(map[string]interface{}); ok && a.Caster != "" {
				if c, _ := sc.Props["combat"].(map[string]interface{}); c != nil {
					when := "end"
					if ex["when"] == "start" {
						when = "start"
					}
					status["exp"] = map[string]interface{}{"id": a.Caster, "when": when, "k": ttCombatTurnKey(c)}
					delete(status, "rounds")
				}
			}
		}
	}
	// 同时施加的其他状态（催眠图纹：魅惑 + 失能；塔莎狂笑术：失能 + 倒地；驱散亡灵：受驱散 + 恐慌 + 失能）。
	// 每个状态单独显示、单独生效；带 grp（同一组），第一个能施加上的带 lead 和豁免 / 受伤结束这些设置——
	// 移除它（豁免成功、受伤结束、手动移除）时整组一起移除（ttRemoveStatusNamed）。
	// dep = 后面的状态依附于第一个（催眠图纹：「魅惑期间」失能），第一个被免疫时整组都不施加。
	var also []map[string]interface{}
	alsoDep := false
	if status != nil {
		list, _ := a.Status["also"].([]interface{})
		for _, x := range list {
			m, _ := x.(map[string]interface{})
			id, _ := m["id"].(string)
			if !ttIDRe.MatchString(id) || id == status["id"] || len(also) >= 3 {
				continue
			}
			name, _ := m["name"].(string)
			st := map[string]interface{}{"id": id, "name": ttCleanName(name, 12, "状态")}
			for _, k := range []string{"color", "icon"} {
				if s, _ := m[k].(string); s != "" && len(s) <= 16 {
					st[k] = s
				}
			}
			for _, k := range []string{"rounds", "exp"} { // 和第一个状态同时结束
				if v, ok := status[k]; ok {
					st[k] = v
				}
			}
			also = append(also, st)
		}
		alsoDep = ttBool(a.Status["dep"])
		if len(also) > 0 {
			status["grp"] = ttCleanName(a.Name, 16, "法术")
		}
	}

	mageSlayer := false // 巫师杀手：被它伤害的专注者，专注豁免劣势
	if a.Caster != "" {
		if c := sc.Items[a.Caster]; c != nil {
			mageSlayer = room.setting("hintFeat", true) && ttSheetHas(room.tokenSheet(c), "巫师杀手", "法师杀手", "mageslayer") // 专长开关
		}
	}
	hidden := req.Hidden
	var changed []map[string]interface{}
	var undo []ttUndoRec
	seen := map[string]bool{}
	snapped := map[string]bool{} // 已经记过撤销快照的棋子
	snap := func(it map[string]interface{}) {
		if id, _ := it["id"].(string); id != "" && !snapped[id] {
			snapped[id] = true
			undo = append(undo, ttSnapHP(sc, it))
		}
	}
	var dmgHints [][3]string // 受伤后可以优势重新豁免的状态（目标 id, 状态名）：记录写完后再发提示
	seenHint := map[string]bool{}
	concBefore := map[string]bool{} // 目标在这次行动前是否在专注（结束后要把它的专注法术状态一起清掉）
	e := newLogEntry("action", u.name)
	concTag := "" // 施加的状态属于谁的专注
	if a.Concentration && a.Caster != "" {
		concTag = a.Caster
		res.ConcCast = e.ID
	} else if c := sc.Items[a.ConcBy]; a.ConcBy != "" && c != nil && ttStatusIDs(c)["concentration"] {
		concTag = a.ConcBy
		res.ConcCast = ttActiveCast(c)
	}
	if a.Concentration && a.Caster != "" { // 开始新的专注：上一道专注法术结束，它施加的状态一起移除
		changed = append(changed, room.endConc(sc, a.Caster, snap)...)
	}
	baseStatus, baseAlso := status, also
	for _, t := range a.Targets {
		it := sc.Items[t.ID]
		status, also := baseStatus, baseAlso
		again := seen[t.ID] && (a.Kind == "attack" || a.Kind == "auto") && len(a.Targets) <= 20 // 光束 / 射线 / 飞弹：同一个目标可以被打多次
		if it == nil || it["kind"] != "token" || (seen[t.ID] && !again) || (!gm && ttHiddenFrom(it, u.name)) {
			continue
		}
		if !seen[t.ID] { // 撤销快照只记第一次之前的状态
			snap(it)
			concBefore[t.ID] = ttStatusIDs(it)["concentration"]
		}
		seen[t.ID] = true
		if ttBool(it["hidden"]) {
			hidden = true
		}
		hpBefore, hasHP := ttNum(it["hp"])
		if !hasHP { // no hp yet = full health
			hpBefore, _ = ttNum(it["hpMax"])
		}
		crit := false
		h := &TTActionHit{ID: t.ID, Name: ttCleanName(ttItemLabel(it), 40, "目标")}
		bonusParts := ttTargetBonus(t.Bonus)
		ptypes := make([]string, 0, len(parts)+len(bonusParts)) // damage types of the extra amounts, in order
		for _, p := range parts {
			ptypes = append(ptypes, p.Type)
		}
		res.Targets = append(res.Targets, h)
		if room.isDeadToken(it) && !(a.Kind == "heal" && ttReviveRe.MatchString(a.Name)) { // 死亡的角色不参与判定（复活类法术除外）
			h.Note = "已经死亡，不参与判定"
			continue
		}
		if ttBool(it["hidden"]) { // GM 隐藏的棋子不参与任何判定
			h.Note = "隐藏中，不参与判定"
			continue
		}
		conds := ttStatusIDs(it)
		tr := room.traitsOf(it)
		addNote := func(s string) {
			if s != "" {
				h.Note = strings.TrimSpace(h.Note + " " + s)
			}
		}
		addNote(ttCleanName(t.Note, 80, ""))
		if a.Kind == "attack" && conds["gbolt"] { // 光导箭：这次攻击用掉「光导」（优势由客户端按状态给出）
			ttRemoveStatus(it, "gbolt")
			changed = append(changed, it)
			addNote("光导：攻击优势（已用掉）")
		}
		landed := false // the effect applies (hit / failed save / always)
		dmg := 0
		var extra []int // amounts of the extra damage parts (same order as parts)
		statusID := ""
		if status != nil {
			statusID, _ = status["id"].(string)
		}

		switch a.Kind {
		case "attack":
			expr := "1d20"
			switch t.Mode {
			case "adv":
				expr = "2d20kh1"
			case "dis":
				expr = "2d20kl1"
			}
			if bonus != 0 {
				expr += ttSigned(int(bonus))
			}
			if t.Extra == "+1d4" || t.Extra == "-1d4" {
				expr += t.Extra
			}
			if t.Adj != 0 && t.Adj >= -20 && t.Adj <= 20 {
				expr += ttSigned(t.Adj)
			}
			r, err := RollTabletopDice(expr)
			if err != nil {
				return http.StatusBadRequest, err.Error()
			}
			h.Attack = r
			nat := ttNaturalD20(r)
			ac, hasAC := room.tokenBaseAC(it)
			if hasAC && tr.ac != 0 {
				ac += float64(tr.ac)
				addNote("AC " + ttJoinNotes(tr.acSrc))
			}
			if hasAC && ac > 0 { // 加速 / 缓慢术 / 护盾术 / 虔诚护盾 / 树肤术 / 法师护甲…（statusAC）
				var acNotes []string
				ac, acNotes = room.statusAC(it, ac)
				for _, n := range acNotes {
					addNote(n)
				}
			}
			cover := 0
			if t.Cover == 2 || t.Cover == 5 {
				cover = t.Cover
			}
			h.Cover = cover
			if cover == 2 {
				addNote("半身掩护 AC +2")
			} else if cover == 5 {
				addNote("四分之三掩护 AC +5")
			}
			if hasAC && ac > 0 {
				h.AC = int(ac) + cover
			}
			switch {
			case nat == 20:
				h.Hit = "crit"
			case nat == 1:
				h.Hit = "fumble"
			case t.CritOn >= 18 && t.CritOn < 20 && nat >= t.CritOn:
				h.Hit = "crit"
			case !hasAC || ac <= 0:
				h.Hit = "hit"
				h.Note = "目标没有 AC，按命中处理"
			case float64(r.Total) >= ac+float64(cover):
				h.Hit = "hit"
			default:
				h.Hit = "miss"
			}
			if h.Hit == "hit" && t.AutoCrit {
				h.Hit = "crit"
			}
			landed = h.Hit == "hit" || h.Hit == "crit"
			crit = h.Hit == "crit"
			if !landed && a.MissHalf && a.Damage != "" { // 闪电箭矢：未命中也受一半伤害
				if d, err := RollTabletopDice(a.Damage); err == nil {
					if n := ttEmpower(d, a.Empower); n > 0 {
						a.Empower -= n
						a.empowered += n
						addNote("强效法术：重掷 " + strconv.Itoa(n) + " 颗")
					}
					h.Damage = d
					dmg = d.Total / 2
					addNote("未命中：受一半伤害")
				}
			}
			if landed && a.Damage != "" {
				expr := a.Damage
				if a.OnceDice != "" && !onceUsed {
					expr += "+" + a.OnceDice
					onceUsed = true
				}
				if h.Hit == "crit" {
					expr = ttDoubleDice(expr)
				}
				d, err := RollTabletopDice(expr)
				if err != nil {
					return http.StatusBadRequest, err.Error()
				}
				if a.Savage && !savageUsed { // 凶蛮打手：每回合一次，武器伤害掷两次取高
					savageUsed = true
					if savageCaster != nil && combat != nil {
						savageCaster["savageTurn"] = savageKey
					}
					if d2, err := RollTabletopDice(expr); err == nil {
						addNote("凶蛮打手：伤害 " + strconv.Itoa(d.Total) + " / " + strconv.Itoa(d2.Total) + "，取高")
						if d2.Total > d.Total {
							d = d2
						}
					}
				}
				if a.Empower > 0 {
					if n := ttEmpower(d, a.Empower); n > 0 {
						a.Empower -= n
						a.empowered += n
						addNote("强效法术：重掷 " + strconv.Itoa(n) + " 颗")
					}
				}
				h.Damage = d
				dmg = d.Total
			}
			if landed {
				for _, p := range parts {
					expr := p.Dice
					if crit {
						expr = ttDoubleDice(expr)
					}
					d, err := RollTabletopDice(expr)
					if err != nil {
						return http.StatusBadRequest, err.Error()
					}
					h.Parts = append(h.Parts, d)
					extra = append(extra, d.Total)
				}
				for _, p := range bonusParts { // 这个目标专属的加伤（咒剑诅咒、脆弱诅咒）
					expr := p.Dice
					if crit {
						expr = ttDoubleDice(expr)
					}
					d, err := RollTabletopDice(expr)
					if err != nil {
						continue
					}
					h.Parts = append(h.Parts, d)
					extra = append(extra, d.Total)
					ptypes = append(ptypes, p.Type)
				}
			}

		case "save":
			ab := a.Save
			if ab == "strdex" { // 擒抱 / 推撞：目标自己选力量或敏捷豁免 → 用加值高的那个
				ab = "str"
				if room.saveBonus(it, "dex") > room.saveBonus(it, "str") {
					ab = "dex"
				}
			}
			// 麻痹 / 震慑 / 昏迷 / 石化：力量、敏捷豁免自动失败——玩家自己掷也改变不了
			autoFail := (ab == "str" || ab == "dex") && (conds["paralyzed"] || conds["stunned"] || conds["unconscious"] || conds["petrified"])
			if !autoFail && t.Forced == "" && ttBool(it["manualSave"]) { // 这个角色自己掷豁免：先不结算，记录里提示
				h.Saved = "pending"
				h.Cover, h.SMode = t.Cover, t.Mode // 补掷时照样算掩护 / 升阶的劣势
				addNote("等玩家自己掷豁免")
				continue
			}
			if a.Save == "strdex" {
				addNote("选择" + ttAbilityCN[ab] + "豁免")
			}
			sb := room.saveBonus(it, ab)
			if ab == "dex" && (t.Cover == 2 || t.Cover == 5) {
				sb += t.Cover
				addNote(map[int]string{2: "半身掩护", 5: "四分之三掩护"}[t.Cover] + " 敏捷豁免 +" + strconv.Itoa(t.Cover))
			}
			if ab == "dex" && conds["slowspell"] { // 缓慢术：敏捷豁免 −2
				sb -= 2
				addNote("缓慢术 敏捷豁免 −2")
			}
			if autoFail {
				h.Saved = "auto"
			} else if t.Forced == "yes" || t.Forced == "no" { // 玩家用自己的骰子掷的结果
				h.Saved = t.Forced
				addNote(map[bool]string{true: "玩家自己掷：成功", false: "玩家自己掷：失败"}[t.Forced == "yes"])
			} else {
				// advantage / disadvantage from the target's conditions and traits (they cancel out)
				more, bonusNotes, advSrc := tr.saveMods(ab, a.Spell, magic, a.School, statusID, conds)
				sb += more
				if conds["lucky"] { // 幸运：用掉一个幸运点换来的优势
					advSrc = append(advSrc, "幸运")
					ttRemoveStatus(it, "lucky")
					changed = append(changed, it)
				}
				adv := ab == "dex" && (conds["hasted"] || conds["dodging"]) || len(advSrc) > 0
				dis := ab == "dex" && conds["restrained"]
				if t.Mode == "dis" { // 升阶法术：这个目标的豁免具有劣势
					dis = true
					addNote("升阶法术：豁免劣势")
				}
				if len(bonusNotes) > 0 {
					addNote("豁免 " + ttJoinNotes(bonusNotes))
				}
				if len(advSrc) > 0 {
					addNote("优势：" + ttJoinNotes(advSrc))
				}
				expr := "1d20"
				if adv && !dis {
					expr = "2d20kh1"
				} else if dis && !adv {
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
				if err != nil {
					return http.StatusBadRequest, err.Error()
				}
				h.Save = r
				if r.Total >= a.DC {
					h.Saved = "yes"
				} else {
					h.Saved = "no"
				}
			}
			landed = h.Saved != "yes"
			if h.Saved == "no" && tr.legendary && room.setting("hintLegend", true) {
				addNote("可用传奇抗性改为成功（GM 撤销后手动结算）")
			}
			// Evasion: a Dex save for half damage → no damage on a success, half on a failure
			evasion := tr.evasion != "" && ab == "dex" && a.Half && !a.KeepDmg && !ttIncapacitated(conds)
			hasDmg := res.Prismatic || res.WoundedDice != "" || shared != nil || len(sharedParts) > 0
			scale := 1.0 // applies to every damage part
			switch {
			case evasion && !landed:
				scale = 0
				if hasDmg {
					addNote(tr.evasion + "：成功不受伤害")
				}
			case evasion:
				scale = 0.5
				if hasDmg {
					addNote(tr.evasion + "：失败只受一半")
				}
			case a.KeepDmg: // 豁免只防状态，伤害照常
				scale = 1
			case !landed && a.Half:
				scale = 0.5
			case !landed:
				scale = 0
			}
			if shared != nil {
				dmg = ttScaleDmg(shared.Total, scale)
			}
			if res.WoundedDice != "" {
				expr := a.Damage
				if mx, _ := ttNum(it["hpMax"]); hpBefore < mx {
					expr = res.WoundedDice
					addNote("目标已受伤")
				}
				d, _ := RollTabletopDice(expr)
				if n := ttEmpower(d, a.Empower); n > 0 {
					a.Empower -= n
					a.empowered += n
					addNote("强效法术：重掷 " + strconv.Itoa(n) + " 颗")
				}
				h.Damage = d
				dmg = ttScaleDmg(d.Total, scale)
			}
			for _, r := range sharedParts {
				extra = append(extra, ttScaleDmg(r.Total, scale))
			}

			if res.Prismatic {
				for _, ray := range ttSprayRays() {
					addNote("虹光 " + strconv.Itoa(ray))
					if ray <= 5 {
						typ := []string{"", "火焰", "强酸", "闪电", "毒素", "寒冷"}[ray]
						d, _ := RollTabletopDice("12d6")
						h.Parts = append(h.Parts, d)
						extra = append(extra, ttScaleDmg(d.Total, scale))
						ptypes = append(ptypes, typ)
						addNote(typ)
						continue
					}
					if !landed {
						continue
					}
					st := map[string]interface{}{"id": "restrained", "name": "束缚"}
					if ray == 7 {
						st = map[string]interface{}{"id": "blinded", "name": "目盲"}
					}
					if status == nil {
						status = st
					} else {
						also = append(also, st)
					}
				}
			}
		case "auto":
			landed = true
			if shared != nil {
				dmg = shared.Total
			}
			for _, r := range sharedParts {
				extra = append(extra, r.Total)
			}
			if each { // 每个目标单独掷（表达式开头已校验过）
				if a.Damage != "" {
					expr := a.Damage
					if a.OnceDice != "" && !onceUsed {
						expr += "+" + a.OnceDice
						onceUsed = true
					}
					if r, err := RollTabletopDice(expr); err == nil {
						if n := ttEmpower(r, a.Empower); n > 0 {
							a.Empower -= n
							a.empowered += n
							addNote("强效法术：重掷 " + strconv.Itoa(n) + " 颗")
						}
						h.Damage = r
						dmg = r.Total
					}
				}
				for _, p := range parts {
					if r, err := RollTabletopDice(p.Dice); err == nil {
						h.Parts = append(h.Parts, r)
						extra = append(extra, r.Total)
					}
				}
			}

		case "heal", "temp", "effect":
			landed = true

		default:
			return http.StatusBadRequest, "未知的行动类型"
		}

		// damage → resistances (each part by its own type) → HP
		if dmg > 0 || len(extra) > 0 {
			types := []string{a.DamageType}
			amts := []int{dmg}
			for i, v := range extra {
				ty := ""
				if i < len(ptypes) {
					ty = ptypes[i]
				}
				types = append(types, ty)
				amts = append(amts, v)
			}
			total, noted, drUsed := 0, map[string]bool{}, 0
			for i, amt := range amts {
				if amt <= 0 {
					continue
				}
				if ttPhysicalType(types[i]) {
					h.Phys = true
				}
				if a.Kind == "attack" { // 专长模块的减伤（重甲大师）：只对攻击命中，每次攻击合计一次，在抗性之前减
					var drNote string
					if amt, drUsed, drNote = tr.damageReduce(amt, types[i], drUsed); drNote != "" {
						addNote(drNote)
					}
				}
				f, note := room.damageFactor(it, types[i], magic)
				f, note = tr.damageMod(f, note, types[i], magic)
				if a.Pierce != "" && (f == 0.5 || f == -1) && ttHasDamageType(strings.TrimSuffix(types[i], "伤害"), a.Pierce) { // 元素掌控：无视这种伤害的抗性
					if f == 0.5 {
						f = 1
					} else {
						f = 2
					}
					note = "无视" + a.Pierce + "抗性（元素掌控 / 毒师 / 无敌攻势）"
				}
				if f == -1 {
					amt = (amt / 2) * 2
				} else if f != 1 {
					amt = int(float64(amt) * f)
				}
				if note != "" {
					if ty := strings.TrimSuffix(types[i], "伤害"); len(amts) > 1 && ty != "" && !strings.Contains(note, ty) {
						if strings.HasPrefix(note, "抗性") || strings.HasPrefix(note, "易伤") {
							note = ty + note // 「挥砍抗性」
						} else {
							note = ty + "：" + note // 「挥砍：魔法攻击，无视非魔法抗性」
						}
					}
					if !noted[note] {
						noted[note] = true
						addNote(note)
					}
				}
				if amt > 0 { // 按类型记下实际造成的伤害（吸收元素按这个减半）
					if h.Types == nil {
						h.Types = map[string]int{}
					}
					ty := strings.TrimSuffix(strings.TrimSpace(types[i]), "伤害")
					if ty == "" {
						ty = "无类型"
					}
					h.Types[ty] += amt
				}
				total += amt
			}
			dmg = total
		}
		if dmg > 0 {
			tempBefore, _ := ttNum(it["hpTemp"])
			if applied, ok := ttApplyHP(it, -dmg); ok {
				h.Amount = applied
				changed = append(changed, it)
				real := dmg - int(tempBefore) // 临时生命先吸收：即死 / 0 HP 受伤只看穿过临时生命的部分
				if real < 0 {
					real = 0
				}
				if hpBefore <= 0 && real > 0 {
					if note := ttDamageAtZero(it, real, crit, room.isPC(it)); note != "" {
						h.Note = strings.TrimSpace(h.Note + " " + note)
					}
				} else if note := room.dropToZero(it, hpBefore, real); note != "" {
					h.Note = strings.TrimSpace(h.Note + " " + note)
				}
			} else {
				h.Amount = -dmg
				h.Note = strings.TrimSpace(h.Note + " 没有血量，未扣除")
			}
			if dmg > 0 && conds["concentration"] && ttStatusIDs(it)["concentration"] { // 倒地 / 失能已经中断的不再提示
				dc := dmg / 2
				if dc < 10 {
					dc = 10
				}
				if dc > 30 {
					dc = 30
				}
				h.ConcCast = ttActiveCast(it)
				h.Note = strings.TrimSpace(h.Note + " 需专注豁免 DC " + strconv.Itoa(dc))
				if mageSlayer {
					h.Note += "（巫师杀手：劣势）"
				}
			}
			ended, saves := ttStatusOnDamage(it) // 催眠图纹 / 驱散亡灵：受伤即结束；塔莎狂笑术：受伤时优势重新豁免
			if len(ended) > 0 {
				addNote("受到伤害，「" + strings.Join(ended, "」「") + "」结束")
				changed = append(changed, it)
			}
			for _, name := range saves {
				if !seenHint[t.ID+":"+name] {
					seenHint[t.ID+":"+name] = true
					dmgHints = append(dmgHints, [3]string{t.ID, name, ""})
				}
			}
		}
		switch {
		case a.Kind == "heal" && shared != nil:
			heal := shared.Total
			if conds["hope"] { // 希望信标：受到治疗时取骰子最大值
				if mx, ok := ttCocDiceMax(a.Damage); ok && mx > heal {
					heal = mx
					addNote("希望信标：治疗取最大值")
				}
			}
			if heal < 0 {
				heal = 0
			}
			if conds["dead"] {
				h.Note = "已经死亡，治疗无效"
			} else if applied, ok := ttApplyHP(it, heal); ok {
				h.Amount = applied
				changed = append(changed, it)
				if hp, _ := ttNum(it["hp"]); hp > 0 { // back on their feet: death saves reset
					delete(it, "ds")
					ttRemoveStatus(it, "stable", "unconscious")
				}
			}
		case a.Kind == "temp" && shared != nil:
			cur, _ := ttNum(it["hpTemp"])
			if float64(shared.Total) > cur {
				it["hpTemp"] = float64(shared.Total)
				h.Amount = shared.Total
				changed = append(changed, it)
			} else {
				h.Note = "已有更多临时生命，不叠加"
			}
		}
		if a.Kind == "save" && a.CondHP > 0 && (h.Saved == "yes" || h.Saved == "no" || h.Saved == "auto") { // 放逐斩：生命值还高于门槛就不用豁免
			if hp, ok := ttNum(it["hp"]); ok && hp > float64(a.CondHP) {
				landed = false
				h.Save, h.Saved = nil, ""
				addNote("生命值高于 " + strconv.Itoa(a.CondHP) + "，不用豁免")
			}
		}
		if landed && status != nil {
			grp, _ := status["grp"].(string)
			var lead map[string]interface{}
			incapNoted := false
			for i, base := range append([]map[string]interface{}{status}, also...) {
				bid, _ := base["id"].(string)
				bname, _ := base["name"].(string)
				if tr.condImmune[bid] != "" {
					addNote("免疫" + bname + ttSrcTag(tr.condImmune[bid]))
					if i == 0 && alsoDep { // 依附于第一个状态的也都不施加
						break
					}
					continue
				}
				st := make(map[string]interface{}, len(status)+3)
				if lead == nil { // 这一组的第一个：带上豁免 / 持续伤害 / 受伤结束这些设置
					for k, v := range status {
						st[k] = v
					}
				}
				for k, v := range base {
					st[k] = v
				}
				if grp != "" {
					st["grp"] = grp
					if lead == nil {
						st["lead"] = true
					} else {
						delete(st, "lead")
					}
				}
				if bid == "exhaustion" { // 力竭按级叠加（2024：每级 d20 −2，6 级死亡）
					add := 1
					if v, ok := ttNum(st["lv"]); ok && v >= 1 {
						add = int(v)
					}
					lv := ttStatusLevel(it, "exhaustion") + add
					if lv > 6 {
						lv = 6
					}
					st["lv"] = float64(lv)
					addNote("力竭 " + strconv.Itoa(lv) + " 级")
					if lv >= 6 {
						ttAddStatus(it, ttDeadStatus)
						addNote("力竭 6 级：死亡")
					}
				}
				if concTag != "" { // 专注法术施加的状态：专注结束时一起移除（endConc）
					st["conc"] = concTag
				}
				ttAddStatus(it, st)
				if ttIncapIDs[bid] && ttStatusIDs(it)["concentration"] { // 失能（震慑 / 麻痹 / 石化 / 昏迷也算）即中断专注
					ttRemoveStatus(it, "concentration")
					if !incapNoted {
						addNote("陷入失能，专注中断")
						incapNoted = true
					}
				}
				if lead == nil {
					lead = st
					h.Status = bname
				}
			}
			if lead != nil {
				changed = append(changed, it)
			}
		}
	}
	for id, was := range concBefore { // 这次行动打断了谁的专注（倒地 / 失能）：它的专注法术状态一起结束
		if it := sc.Items[id]; was && it != nil && !ttStatusIDs(it)["concentration"] {
			changed = append(changed, room.endConc(sc, id, snap)...)
		}
	}

	// concentration on the caster
	if a.Concentration && a.Caster != "" {
		if c := sc.Items[a.Caster]; c != nil && c["kind"] == "token" {
			snap(c)
			ttAddStatus(c, map[string]interface{}{"id": "concentration", "name": "专注", "color": "#4682b4", "icon": "🧠", "spell": a.Name, "castId": e.ID})
			changed = append(changed, c)
			if ttConcealed(c) {
				hidden = true // a hidden caster isn't revealed by the log
			} else {
				res.Note = strings.TrimSpace(res.Note + " " + ttItemLabel(c) + " 开始专注")
			}
		}
	}

	if len(changed) > 0 {
		uniq := map[string]bool{}
		var list []map[string]interface{}
		for _, it := range changed {
			if id, _ := it["id"].(string); !uniq[id] {
				uniq[id] = true
				list = append(list, it)
			}
		}
		room.broadcastItems(list)
	}
	if a.Spell && a.Detail != "" {
		res.Note = strings.TrimSpace(res.Note + " " + ttCleanName(a.Detail, 160, ""))
	}
	e.Label = res.Name
	e.Act = res
	e.Hidden = hidden
	e.Ref = a.Ref
	e.Scene = sc.ID
	room.addLog(e)
	if len(changed) > 0 {
		room.rememberUndo(e.ID, undo)
	}
	for _, x := range dmgHints {
		if it := sc.Items[x[0]]; it != nil {
			room.damageSaveHint(it, x[1])
		}
	}
	return 0, ""
}

// ttStatusOnDamage: the creature just took damage. Statuses marked dmgEnd end (with their group); the names of
// statuses marked dmgSave (再豁免一次，具有优势) are returned so the caller can offer the save.
func ttStatusOnDamage(it map[string]interface{}) (ended, saves []string) {
	for _, st := range ttStatusMaps(it) {
		name, _ := st["name"].(string)
		if name == "" {
			continue
		}
		if ttBool(st["dmgEnd"]) {
			label := name
			if g, _ := st["grp"].(string); g != "" && ttBool(st["lead"]) {
				label = g
			}
			ttRemoveStatusNamed(it, name)
			ended = append(ended, label)
		} else if ttBool(st["dmgSave"]) {
			if sv, _ := st["save"].(map[string]interface{}); sv != nil {
				saves = append(saves, name)
			}
		}
	}
	return
}

// damageSaveHint: 塔莎狂笑术这类「每次受到伤害都可以再豁免（优势）」——给 GM / 控制者一个豁免按钮。
func (room *TTRoom) damageSaveHint(it map[string]interface{}, name string) {
	st := ttStatusByName(it, name)
	sv, _ := st["save"].(map[string]interface{})
	if sv == nil {
		return
	}
	id, _ := it["id"].(string)
	room.hint(it, ttItemLabel(it)+" 受到伤害：「"+name+"」"+ttSaveText(sv)+"（受伤触发，优势）", "ssavea:"+id+":"+name)
}

// ===== GM: undo a resolved action =====

// ttUndoRec: one token's HP / temp HP / conditions / death saves before an action changed them.
type ttUndoRec struct {
	scene *TTScene
	id    string
	vals  map[string]interface{} // nil value = the key was absent
}

var ttUndoKeys = []string{"hp", "hpTemp", "status", "ds"}

func ttSnapHP(sc *TTScene, it map[string]interface{}) ttUndoRec {
	r := ttUndoRec{scene: sc, id: it["id"].(string), vals: map[string]interface{}{}}
	for _, k := range ttUndoKeys {
		v, ok := it[k]
		if !ok {
			r.vals[k] = nil
			continue
		}
		var cp interface{} // deep copy (status lists / ds maps are mutated in place later)
		if b, err := json.Marshal(v); err == nil && json.Unmarshal(b, &cp) == nil {
			r.vals[k] = cp
		}
	}
	return r
}

func (room *TTRoom) rememberUndo(id string, recs []ttUndoRec) {
	if room.actUndo == nil {
		room.actUndo = map[string][]ttUndoRec{}
	}
	room.actUndo[id] = recs
	room.actUndoOrder = append(room.actUndoOrder, id)
	if len(room.actUndoOrder) > 30 {
		delete(room.actUndo, room.actUndoOrder[0])
		room.actUndoOrder = room.actUndoOrder[1:]
	}
}

func (room *TTRoom) undoAction(u ttUser, logID string) (int, string) {
	name, ok := room.revertAction(logID)
	if !ok {
		return http.StatusBadRequest, "这次结算已经撤销过，或者太久远（只保留最近 30 次）"
	}
	e := newLogEntry("sys", u.name)
	e.Text = "撤销了「" + name + "」的结算（生命值、状态已恢复）"
	room.addLog(e)
	return 0, ""
}

// revertAction restores the tokens an action touched to their state before it (GM undo, 法术反制).
func (room *TTRoom) revertAction(logID string) (string, bool) {
	recs, ok := room.actUndo[logID]
	if !ok {
		return "", false
	}
	delete(room.actUndo, logID)
	name := "行动"
	for _, e := range room.Log {
		if e.ID == logID && e.Act != nil {
			name = e.Act.Name
		}
	}
	active := room.activeScene()
	var changed []map[string]interface{}
	for _, r := range recs {
		it := r.scene.Items[r.id]
		if it == nil {
			continue
		}
		for k, v := range r.vals {
			if v == nil {
				delete(it, k)
			} else {
				it[k] = v
			}
		}
		if r.scene == active {
			changed = append(changed, it)
		}
	}
	if len(changed) > 0 {
		room.broadcastItems(changed)
	}
	return name, true
}

// dropToZero: a creature knocked from above 0 to 0 HP. Player characters fall unconscious
// (or die outright when the leftover damage reaches their HP maximum); GM creatures die.
// Concentration ends either way.
func (room *TTRoom) dropToZero(it map[string]interface{}, hpBefore float64, dmg int) string {
	hp, _ := ttNum(it["hp"])
	if hp > 0 || hpBefore <= 0 {
		return ""
	}
	ttRemoveStatus(it, "concentration")
	if !room.isPC(it) { // 非玩家角色没有死亡豁免：直接死亡
		ttAddStatus(it, ttDeadStatus)
		return "倒下了"
	}
	max, _ := ttNum(it["hpMax"])
	if max > 0 && float64(dmg)-hpBefore >= max {
		ttAddStatus(it, ttDeadStatus)
		return "溢出伤害不低于生命上限：当场死亡"
	}
	ttAddStatus(it, ttUnconsciousStatus)
	return "倒地昏迷，需要死亡豁免"
}

// endConc: casterID 的专注结束——它的专注法术施加在任何棋子上的状态（status.conc == casterID，见 applyAction）一起移除。
// snap 在改动每个棋子之前调用（撤销快照），可为 nil；返回改动过的棋子。
func (room *TTRoom) endConc(sc *TTScene, casterID string, snap func(map[string]interface{})) []map[string]interface{} {
	if sc == nil || casterID == "" {
		return nil
	}
	var out []map[string]interface{}
	for _, it := range sc.Items {
		if it["kind"] != "token" {
			continue
		}
		list := ttStatusList(it)
		keep := make([]interface{}, 0, len(list))
		for _, x := range list {
			if m, ok := x.(map[string]interface{}); ok && m["conc"] == casterID {
				continue
			}
			keep = append(keep, x)
		}
		if len(keep) == len(list) {
			continue
		}
		if snap != nil {
			snap(it)
		}
		if len(keep) == 0 {
			delete(it, "status")
		} else {
			it["status"] = keep
		}
		out = append(out, it)
	}
	return out
}

// 带「失能」的状态：施加时中断专注（2024 规则；docs/战斗规则.md）
var ttIncapIDs = map[string]bool{"incapacitated": true, "paralyzed": true, "petrified": true, "stunned": true, "unconscious": true}

var ttUnconsciousStatus = map[string]interface{}{"id": "unconscious", "name": "昏迷", "color": "#5d4037", "icon": "😵"}

// ttStatusLevel: level of a stacking condition (exhaustion), 0 when absent.
func ttStatusLevel(it map[string]interface{}, id string) int {
	for _, x := range ttStatusList(it) {
		if m, ok := x.(map[string]interface{}); ok && m["id"] == id {
			if lv, ok := ttNum(m["lv"]); ok && lv >= 1 {
				return int(lv)
			}
			return 1
		}
	}
	return 0
}

// ttCopyStatusExtras keeps the validated extras of a status sent with an action: repeated save
// (save {ab, dc, when}), ongoing damage (dot {dice, type, when}) and a grapple's escape DC / grappler (dc, by).
func ttCopyStatusExtras(dst, src map[string]interface{}) {
	if sv, ok := src["save"].(map[string]interface{}); ok {
		ab, _ := sv["ab"].(string)
		dc, _ := ttNum(sv["dc"])
		if _, known := ttAbilityCN[ab]; known && dc > 0 && dc <= 40 {
			when := "end"
			if sv["when"] == "start" {
				when = "start"
			}
			dst["save"] = map[string]interface{}{"ab": ab, "dc": dc, "when": when}
			if ttBool(sv["weird"]) {
				dst["save"].(map[string]interface{})["weird"] = true
			}
		}
	}
	if dot, ok := src["dot"].(map[string]interface{}); ok {
		dice, _ := dot["dice"].(string)
		typ, _ := dot["type"].(string)
		if _, err := RollTabletopDice(dice); err == nil && len(dice) <= 20 {
			when := "start"
			if dot["when"] == "end" {
				when = "end"
			}
			dst["dot"] = map[string]interface{}{"dice": dice, "type": ttCleanName(typ, 8, ""), "when": when}
			if ttBool(dot["once"]) {
				dst["dot"].(map[string]interface{})["once"] = true
			}
		}
	}
	if dc, ok := ttNum(src["dc"]); ok && dc > 0 && dc <= 40 {
		dst["dc"] = dc
	}
	if wb, ok := src["wb"].(map[string]interface{}); ok { // 武器攻击加成（神恩、魔化武器、元素武器、十字军披风…）：客户端结算武器攻击时读
		out := map[string]interface{}{}
		if d, _ := wb["dice"].(string); d != "" && len(d) <= 20 {
			if _, err := RollTabletopDice(d); err == nil {
				out["dice"] = d
				out["type"] = ttCleanName(func() string { s, _ := wb["type"].(string); return s }(), 8, "")
			}
		}
		for _, k := range []string{"hit", "flat", "aura"} {
			if v, ok := ttNum(wb[k]); ok && v >= -10 && v <= 60 && v != 0 {
				out[k] = v
			}
		}
		for _, k := range []string{"once", "adv", "magic", "unarmed"} {
			if ttBool(wb[k]) {
				out[k] = true
			}
		}
		if len(out) > 0 {
			dst["wb"] = out
		}
	}
	if mv, ok := src["mv"].(map[string]interface{}); ok { // 轰雷剑：主动移动 5 尺以上时受到的伤害
		dice, _ := mv["dice"].(string)
		typ, _ := mv["type"].(string)
		if _, err := RollTabletopDice(dice); err == nil && len(dice) <= 20 {
			dst["mv"] = map[string]interface{}{"dice": dice, "type": ttCleanName(typ, 8, "")}
		}
	}
	if by, _ := src["by"].(string); ttIDRe.MatchString(by) {
		dst["by"] = by
	}
	// AC 类增益：ac = 加值（护盾术 +5、虔诚护盾 +2、守护之链 +1），acMin = AC 至少为（树肤术 17），
	// acDex = AC 至少为 这个数 + 目标的敏捷调整值（法师护甲 13）；sv = 所有豁免加值（守护之链 +1）
	if v, ok := ttNum(src["ac"]); ok && v != 0 && v >= -10 && v <= 10 {
		dst["ac"] = v
	}
	for _, k := range []string{"acMin", "acDex"} {
		if v, ok := ttNum(src[k]); ok && v >= 1 && v <= 30 {
			dst[k] = v
		}
	}
	if v, ok := ttNum(src["sv"]); ok && v != 0 && v >= -5 && v <= 5 {
		dst["sv"] = v
	}
	if list, ok := src["resist"].([]interface{}); ok { // 临时抗性（守护之链：全部）
		var out []interface{}
		for _, x := range list {
			if d, _ := x.(string); d != "" && len(out) < 14 {
				out = append(out, ttCleanName(strings.TrimSuffix(d, "伤害"), 8, ""))
			}
		}
		if len(out) > 0 {
			dst["resist"] = out
		}
	}
	// spd0 = 速度为 0（催眠图纹）；dmgEnd = 受到任何伤害就结束（催眠图纹、驱散亡灵、睡眠术、击昏）；
	// dmgSave = 受到伤害时可以再豁免一次且具有优势（塔莎狂笑术）
	for _, k := range []string{"spd0", "dmgEnd", "dmgSave"} {
		if ttBool(src[k]) {
			dst[k] = true
		}
	}
	if list, ok := src["adv"].([]interface{}); ok { // 守望者的意志：这些属性的豁免具有优势
		var abs []interface{}
		for _, x := range list {
			if ab, _ := x.(string); ttAbilityCN[ab] != "" && len(abs) < 6 {
				abs = append(abs, ab)
			}
		}
		if len(abs) > 0 {
			dst["adv"] = abs
		}
	}
}

// ttTargetBonus validates a target's own extra damage parts (at most 4, rollable, doubled on a crit).
func ttTargetBonus(list []TTDamagePart) []TTDamagePart {
	var out []TTDamagePart
	for _, p := range list {
		d := strings.ReplaceAll(strings.TrimSpace(p.Dice), " ", "")
		if d == "" || len(d) > 20 || len(out) >= 4 {
			continue
		}
		if _, err := RollTabletopDice(ttDoubleDice(d)); err != nil {
			continue
		}
		out = append(out, TTDamagePart{Dice: d, Type: ttCleanName(strings.TrimSuffix(strings.TrimSpace(p.Type), "伤害"), 8, "")})
	}
	return out
}

func ttActiveCast(c map[string]interface{}) string {
	for _, st := range ttStatusMaps(c) {
		if st["id"] == "concentration" {
			return ttStr(st["castId"])
		}
	}
	return ""
}

// Roll per target. An 8 yields two independent rays with further 8s rerolled.
func ttSprayRays() []int {
	d, _ := RollTabletopDice("1d8")
	if d.Total < 8 {
		return []int{d.Total}
	}
	a, _ := RollTabletopDice("1d7")
	b, _ := RollTabletopDice("1d7")
	return []int{a.Total, b.Total}
}
