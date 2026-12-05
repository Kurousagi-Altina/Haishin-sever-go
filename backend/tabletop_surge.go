package main

import (
	"regexp"
	"strconv"
	"strings"
)

// 狂野魔法浪涌表（d100）：内置的是按 2024 玩家手册整理的效果摘要（已对照不全书核对条目、骰子和名词）；GM 在随机表里建一张名字含「狂野魔法浪涌」的表就改用那张。
// 括号里的 [[骰子]] 掷到这一条时自动掷，记录里写成「1d8 → 5」。
const ttSurgeDefault = `01-04 接下来 1 分钟，你每个回合开始时都在本表上再掷一次（再掷到这一条时忽略）。
05-08 你 60 尺内随机一处空位出现一个对你友善的生物（[[1d4]]：1 二元魔冢 / 2 呋噜 / 3 单元魔冢 / 4 独角兽），由 GM 操控，1 分钟后消失。
09-12 接下来 1 分钟，你每个回合开始时恢复 5 点生命值。
13-16 接下来 1 分钟内你施放的下一道需要豁免的法术，目标的豁免具有劣势。
17-20 你受到一项怪异效果（[[1d8]]），没另外说明就持续 1 分钟：1 只有你和 5 尺内的生物听得见的空灵音乐环绕着你 / 2 体型增大一级 / 3 长出一把羽毛胡子，打喷嚏时羽毛四散、胡子消失 / 4 说话只能大喊 / 5 你 10 尺内飞舞着幻象蝴蝶 / 6 额头长出一只眼睛，感知（察觉）检定具有优势 / 7 说话时嘴里冒出粉色泡泡 / 8 皮肤变成亮蓝色，持续 24 小时或被移除诅咒解除。
21-24 接下来 1 分钟，你所有施法时间为一个动作的法术改为附赠动作。
25-28 你被转移到星光位面，直到你下个回合结束；之后回到原来的位置（被占就到最近的空位）。
29-32 接下来 1 分钟内你施放的下一道造成伤害的法术，伤害骰不掷，每颗都取最大值。
33-36 接下来 1 分钟，你对所有伤害具有抗性。
37-40 你变成一盆盆栽，直到你下个回合开始：失能，对所有伤害易伤；生命值降到 0 时花盆碎裂、变回原形。
41-44 接下来 1 分钟，你每个回合可以用附赠动作传送至多 20 尺。
45-48 你和你 30 尺内至多三个你选择的生物隐形 1 分钟；某个生物攻击、造成伤害或施法后，它的隐形立即结束。
49-52 接下来 1 分钟，一面幽灵护盾在你身边漂浮：AC +2，免疫魔法飞弹。
53-56 你在这个回合可以多执行一个动作。
57-60 你随机施放一道法术（[[1d10]]），需要专注的这次不需要专注、持续完整时间：1 困惑术 / 2 火球术 / 3 云雾术 / 4 飞行术（60 尺内随机一个生物）/ 5 油腻术 / 6 浮空术（自己）/ 7 魔法飞弹（以 5 环施放）/ 8 镜影术 / 9 变形术（自己，豁免失败就变成山羊）/ 10 识破隐形。
61-64 接下来 1 分钟，你触碰的、没有被别人穿戴或携带的易燃非魔法物品会着火：受到 1d4 火焰伤害并持续燃烧。
65-68 如果你在接下来 1 小时内死亡，你立即像受到转生术一样复活。
69-72 你陷入恐慌，直到你下个回合结束；恐惧的来源由 GM 决定。
73-76 你传送至多 60 尺，到一处你看得见的空位。
77-80 你 60 尺内随机一个生物中毒 [[1d4]] 小时。
81-84 接下来 1 分钟，你发出 30 尺半径的明亮光照；在你 5 尺内结束回合的生物目盲，直到它的下个回合结束。
85-88 你 30 尺内你看得见的至多三个你选择的生物各受到 1d10 暗蚀伤害，你恢复等同于这些暗蚀伤害总和的生命值。
89-92 你 30 尺内你看得见的至多三个你选择的生物各受到 4d10 闪电伤害。
93-96 你和你 30 尺内的所有生物对穿刺伤害易伤 1 分钟。
97-100 好运（[[1d6]]）：1 你恢复 2d10 生命值 / 2 你 300 尺内一名你选择的盟友恢复 2d10 生命值 / 3 你恢复一个已消耗的最低环法术位 / 4 你 300 尺内一名你选择的盟友恢复一个已消耗的最低环法术位 / 5 你恢复所有已消耗的术法点 / 6 17–20 那一条的所有怪异效果同时作用于你。`

var ttSurgeNameRe = regexp.MustCompile(`(?i)狂野魔法浪涌|wild\s*magic\s*surge`)

// surgeRows: 浪涌表的条目（GM 的同名随机表优先），custom = 用的是 GM 的表
func (room *TTRoom) surgeRows() (string, bool) {
	for _, tb := range room.Tables {
		if ttSurgeNameRe.MatchString(tb.Name) && len(ttTableRows(tb.Rows)) > 0 {
			return tb.Rows, true
		}
	}
	return ttSurgeDefault, false
}

func (room *TTRoom) surgeMsg() map[string]interface{} {
	rows, custom := room.surgeRows()
	return map[string]interface{}{"rows": rows, "custom": custom}
}

// broadcastSurge: 浪涌表所有人都能看（随机表只发给 GM）
func (room *TTRoom) broadcastSurge() {
	m := room.surgeMsg()
	m["type"] = "surge"
	msg := ttMsg(m)
	for sub := range room.subs {
		room.send(sub, msg)
	}
}

// rollSurge: 在浪涌表上掷 d100，效果写进记录（所有人可见，棋子对玩家隐藏时只有 GM 看得到）
func (room *TTRoom) rollSurge(u ttUser, label, why string, hidden bool) (int, string) {
	rowsText, _ := room.surgeRows()
	rows := ttTableRows(rowsText)
	top := 0
	for _, r := range rows {
		if r.hi > top {
			top = r.hi
		}
	}
	if top <= 0 {
		top = 100
	}
	res, err := RollTabletopDice("1d" + strconv.Itoa(top))
	if err != nil {
		return 400, err.Error()
	}
	text := "（没有对应的条目）"
	for _, r := range rows {
		if res.Total >= r.lo && res.Total <= r.hi {
			text = r.text
			break
		}
	}
	text = ttTableInlineRe.ReplaceAllStringFunc(text, func(s string) string {
		expr := ttTableInlineRe.FindStringSubmatch(s)[1]
		if r, err := RollTabletopDice(expr); err == nil {
			return expr + " → " + strconv.Itoa(r.Total)
		}
		return s
	})
	e := newLogEntry("roll", u.name)
	name := "🌀 狂野魔法浪涌表·" + label
	if why = strings.TrimSpace(why); why != "" {
		name += "（" + why + "）"
	}
	e.Label = ttCleanName(name, 60, "🌀 狂野魔法浪涌表")
	e.Roll = res
	e.Text = text
	e.Hidden = hidden
	room.addLog(e)
	return 0, ""
}
