package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	mahjongStartScore  = 25000
	mahjongReturnScore = 30000
	mahjongOka         = 20.0
)

// MahjongRule 是社群创建者/管理员可修改的完场计分规则。
// 每局保存一份快照，社群后来改规则不会回写历史成绩。
type MahjongRule struct {
	StartScore      int        `json:"start_score"`
	ReturnScore     int        `json:"return_score"`
	Uma             [4]float64 `json:"uma"`
	Oka             float64    `json:"oka"`
	AllowEast       bool       `json:"allow_east"`
	AllowHanchan    bool       `json:"allow_hanchan"`
	DefaultGameType string     `json:"default_game_type"`
	Tobi            bool       `json:"tobi"`          // 只记录负分者为击飞，不额外加减 PT
	Rounding        string     `json:"rounding"`      // none / up / down / nearest
	RoundingUnit    int        `json:"rounding_unit"` // 通常 1000；none 时忽略
}

func DefaultMahjongRule() MahjongRule {
	return MahjongRule{
		StartScore: mahjongStartScore, ReturnScore: mahjongReturnScore,
		Uma: [4]float64{30, 10, -10, -30}, Oka: mahjongOka,
		AllowEast: true, AllowHanchan: true, DefaultGameType: "east",
		Tobi: false, Rounding: "none", RoundingUnit: 1000,
	}
}

func (r MahjongRule) Normalize() MahjongRule {
	if r.Rounding == "" {
		r.Rounding = "none"
	}
	if r.RoundingUnit == 0 {
		r.RoundingUnit = 1000
	}
	if r.DefaultGameType == "" {
		r.DefaultGameType = "east"
	}
	return r
}

func (r MahjongRule) Validate() error {
	r = r.Normalize()
	if r.StartScore < 1000 || r.StartScore > 200000 || r.StartScore%100 != 0 ||
		r.ReturnScore < 1000 || r.ReturnScore > 200000 || r.ReturnScore%100 != 0 {
		return errors.New("起始点和返点必须是 100 的整数倍，且在合理范围内")
	}
	for _, v := range append(append([]float64{}, r.Uma[:]...), r.Oka) {
		if math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > 10000 {
			return errors.New("马点和头名赏必须是有限且合理的数字")
		}
	}
	if !r.AllowEast && !r.AllowHanchan {
		return errors.New("至少允许东风战或东南战其中一种")
	}
	if (r.DefaultGameType == "east" && !r.AllowEast) || (r.DefaultGameType == "hanchan" && !r.AllowHanchan) ||
		(r.DefaultGameType != "east" && r.DefaultGameType != "hanchan") {
		return errors.New("默认对局类型不在允许范围内")
	}
	switch r.Rounding {
	case "", "none", "up", "down", "nearest":
	default:
		return errors.New("切上取整方式不支持")
	}
	if r.RoundingUnit != 100 && r.RoundingUnit != 1000 && r.RoundingUnit != 10000 {
		return errors.New("取整单位只支持 100、1000 或 10000 点")
	}
	return nil
}

func (r MahjongRule) Allows(gameType string) bool {
	return (gameType == "east" && r.AllowEast) || (gameType == "hanchan" && r.AllowHanchan)
}

func (r MahjongRule) TotalStartScore() int { return r.StartScore * 4 }

func (r MahjongRule) JSON() string {
	data, _ := json.Marshal(r.Normalize())
	return string(data)
}

func ParseMahjongRule(raw string) (MahjongRule, error) {
	if strings.TrimSpace(raw) == "" {
		return DefaultMahjongRule(), nil
	}
	var r MahjongRule
	if err := json.Unmarshal([]byte(raw), &r); err != nil {
		return DefaultMahjongRule(), err
	}
	r = r.Normalize()
	return r, r.Validate()
}

// MahjongScoreInput 是一家的终局点数。Seat 固定为 0=东、1=南、2=西、3=北。
// PlayerID 已存在于社群名册；UserID 用于按全站昵称搜到但尚未入册的注册牌友；
// NewGuest 允许录分时直接建立新游客，服务端会拒绝与全站注册昵称冲突的游客。
type MahjongScoreInput struct {
	PlayerID int64  `json:"player_id"`
	UserID   int64  `json:"user_id,omitempty"`
	NewGuest string `json:"new_guest,omitempty"`
	Seat     int    `json:"seat"`
	Score    int    `json:"score"`
}

type MahjongScoredInput struct {
	PlayerID int64   `json:"player_id"`
	Seat     int     `json:"seat"`
	Score    int     `json:"score"`
	Rank     int     `json:"rank"`
	PT       float64 `json:"pt"`
	Busted   bool    `json:"busted"`
}

// CalculateMahjongScores 保留默认 MLeague 入口供既有调用和单元测试使用。
func CalculateMahjongScores(inputs []MahjongScoreInput) ([]MahjongScoredInput, error) {
	return CalculateMahjongScoresWithRule(inputs, DefaultMahjongRule())
}

// CalculateMahjongScoresWithRule 按点数降序排列；同分按东、南、西、北座次决定上位，
// 不平分顺位马点或头名赏。切上/取整只影响点数差换算，不改变原始完场名次。
func CalculateMahjongScoresWithRule(inputs []MahjongScoreInput, rule MahjongRule) ([]MahjongScoredInput, error) {
	rule = rule.Normalize()
	if err := rule.Validate(); err != nil {
		return nil, err
	}
	if len(inputs) != 4 {
		return nil, errors.New("四人麻将必须填写四家点数")
	}
	seenPlayers := make(map[int64]bool, 4)
	seenSeats := make(map[int]bool, 4)
	total := 0
	out := make([]MahjongScoredInput, 4)
	for i, in := range inputs {
		if in.PlayerID <= 0 {
			return nil, errors.New("每家都必须选择牌友")
		}
		if seenPlayers[in.PlayerID] {
			return nil, errors.New("同一名牌友不能占据两个座位")
		}
		if in.Seat < 0 || in.Seat > 3 || seenSeats[in.Seat] {
			return nil, errors.New("东南西北四个座位必须各填写一次")
		}
		if in.Score < -1000000 || in.Score > 1000000 || in.Score%100 != 0 {
			return nil, errors.New("点数必须是 100 的整数倍，且在合理范围内")
		}
		seenPlayers[in.PlayerID] = true
		seenSeats[in.Seat] = true
		total += in.Score
		out[i] = MahjongScoredInput{PlayerID: in.PlayerID, Seat: in.Seat, Score: in.Score, Busted: rule.Tobi && in.Score < 0}
	}
	if total != rule.TotalStartScore() {
		return nil, fmt.Errorf("四家点数合计必须为 %d", rule.TotalStartScore())
	}

	order := []int{0, 1, 2, 3}
	sort.SliceStable(order, func(i, j int) bool {
		a, b := out[order[i]], out[order[j]]
		if a.Score != b.Score {
			return a.Score > b.Score
		}
		return a.Seat < b.Seat
	})
	for position, idx := range order {
		rank := position + 1
		raw := mahjongRoundedRawPT(out[idx].Score, rule)
		bonus := rule.Uma[position]
		if rank == 1 {
			bonus += rule.Oka
		}
		out[idx].Rank = rank
		out[idx].PT = math.Round((raw+bonus)*1e9) / 1e9
	}
	return out, nil
}

func mahjongRoundedRawPT(score int, rule MahjongRule) float64 {
	difference := score - rule.ReturnScore
	if rule.Rounding == "" || rule.Rounding == "none" {
		return float64(difference) / 1000
	}
	units := float64(difference) / float64(rule.RoundingUnit)
	switch rule.Rounding {
	case "up":
		units = math.Ceil(units)
	case "down":
		units = math.Floor(units)
	case "nearest":
		units = math.Round(units)
	}
	return units * float64(rule.RoundingUnit) / 1000
}

func mahjongPTRounded(pt float64) float64 {
	return math.Round(pt*10) / 10
}
