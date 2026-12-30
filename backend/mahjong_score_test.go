package main

import (
	"math"
	"testing"
)

func TestCalculateMahjongScores(t *testing.T) {
	got, err := CalculateMahjongScores([]MahjongScoreInput{
		{PlayerID: 1, Seat: 0, Score: 35800},
		{PlayerID: 2, Seat: 1, Score: 24100},
		{PlayerID: 3, Seat: 2, Score: 29600},
		{PlayerID: 4, Seat: 3, Score: 10500},
	})
	if err != nil {
		t.Fatal(err)
	}
	wantPT := []float64{55.8, -15.9, 9.6, -49.5}
	wantRank := []int{1, 3, 2, 4}
	for i := range got {
		if got[i].Rank != wantRank[i] || math.Abs(got[i].PT-wantPT[i]) > 1e-8 {
			t.Errorf("score %d: got rank=%d pt=%v, want rank=%d pt=%v", i, got[i].Rank, got[i].PT, wantRank[i], wantPT[i])
		}
	}
}

func TestCalculateMahjongScoresSameScoreUsesSeatOrder(t *testing.T) {
	got, err := CalculateMahjongScores([]MahjongScoreInput{
		{PlayerID: 4, Seat: 3, Score: 20000},
		{PlayerID: 2, Seat: 1, Score: 30000},
		{PlayerID: 1, Seat: 0, Score: 30000},
		{PlayerID: 3, Seat: 2, Score: 20000},
	})
	if err != nil {
		t.Fatal(err)
	}
	wantRank := []int{4, 2, 1, 3}
	wantPT := []float64{-40, 10, 50, -20}
	for i := range got {
		if got[i].Rank != wantRank[i] || math.Abs(got[i].PT-wantPT[i]) > 1e-8 {
			t.Errorf("seat %d: got rank=%d pt=%v, want rank=%d pt=%v", got[i].Seat, got[i].Rank, got[i].PT, wantRank[i], wantPT[i])
		}
	}
}

func TestCalculateMahjongScoresCustomRoundingAndTobi(t *testing.T) {
	rule := DefaultMahjongRule()
	rule.Rounding = "up"
	rule.RoundingUnit = 1000
	rule.Tobi = true
	got, err := CalculateMahjongScoresWithRule([]MahjongScoreInput{
		{PlayerID: 1, Seat: 0, Score: 35800},
		{PlayerID: 2, Seat: 1, Score: 24100},
		{PlayerID: 3, Seat: 2, Score: 29600},
		{PlayerID: 4, Seat: 3, Score: -500},
	}, rule)
	if err == nil {
		t.Fatal("invalid score total should fail")
	}

	got, err = CalculateMahjongScoresWithRule([]MahjongScoreInput{
		{PlayerID: 1, Seat: 0, Score: 45800},
		{PlayerID: 2, Seat: 1, Score: 24100},
		{PlayerID: 3, Seat: 2, Score: 29600},
		{PlayerID: 4, Seat: 3, Score: 500},
	}, rule)
	if err != nil {
		t.Fatal(err)
	}
	want := []float64{66, -15, 10, -59}
	for i := range got {
		if math.Abs(got[i].PT-want[i]) > 1e-8 {
			t.Errorf("score %d: got %v, want %v", i, got[i].PT, want[i])
		}
	}

	got, err = CalculateMahjongScoresWithRule([]MahjongScoreInput{
		{PlayerID: 1, Seat: 0, Score: 61000},
		{PlayerID: 2, Seat: 1, Score: 20000},
		{PlayerID: 3, Seat: 2, Score: 20000},
		{PlayerID: 4, Seat: 3, Score: -1000},
	}, rule)
	if err != nil {
		t.Fatal(err)
	}
	if !got[3].Busted || got[0].Busted {
		t.Fatal("tobi must only record negative-score players")
	}
	// -1000 -> difference -31000 -> ceil(-31) = -31 PT, then -30 uma = -61.
	if got[3].PT != -61 {
		t.Fatalf("tobi must not add a penalty: got %v", got[3].PT)
	}
}

func TestMahjongRuleValidation(t *testing.T) {
	r := DefaultMahjongRule()
	r.AllowHanchan = false
	r.DefaultGameType = "hanchan"
	if err := r.Validate(); err == nil {
		t.Fatal("default game type outside allowed types was accepted")
	}
	r = DefaultMahjongRule()
	r.Rounding = "nearest"
	r.RoundingUnit = 17
	if err := r.Validate(); err == nil {
		t.Fatal("invalid rounding unit was accepted")
	}
}

func TestCalculateMahjongScoresRejectsInvalidInput(t *testing.T) {
	cases := [][]MahjongScoreInput{
		{{PlayerID: 1, Seat: 0, Score: 25000}},
		{
			{PlayerID: 1, Seat: 0, Score: 25000}, {PlayerID: 1, Seat: 1, Score: 25000},
			{PlayerID: 2, Seat: 2, Score: 25000}, {PlayerID: 3, Seat: 3, Score: 25000},
		},
		{
			{PlayerID: 1, Seat: 0, Score: 25000}, {PlayerID: 2, Seat: 1, Score: 25000},
			{PlayerID: 3, Seat: 2, Score: 25000}, {PlayerID: 4, Seat: 3, Score: 25010},
		},
		{
			{PlayerID: 1, Seat: 0, Score: 26000}, {PlayerID: 2, Seat: 1, Score: 25000},
			{PlayerID: 3, Seat: 2, Score: 25000}, {PlayerID: 4, Seat: 3, Score: 25000},
		},
	}
	for i, tc := range cases {
		if _, err := CalculateMahjongScores(tc); err == nil {
			t.Errorf("case %d: expected an error", i)
		}
	}
}
