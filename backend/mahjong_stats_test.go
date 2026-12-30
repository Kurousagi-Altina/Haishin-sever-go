package main

import "testing"

func TestMahjongStatsSkipsZeroGamePlayers(t *testing.T) {
	players := []MahjongPlayer{{ID: 1, Nickname: "甲"}, {ID: 2, Nickname: "乙"}, {ID: 3, Nickname: "丙", Guest: true}}
	games := []MahjongGame{{Scores: []MahjongGameScore{
		{PlayerID: 1, Seat: 0, Score: 40000, Rank: 1, PT: 60},
		{PlayerID: 2, Seat: 1, Score: 10000, Rank: 4, PT: -60},
	}}}
	stats := mahjongStats(players, games)
	if len(stats) != 2 {
		t.Fatalf("expected only players with games, got %d: %+v", len(stats), stats)
	}
	if stats[0].PlayerID != 1 || stats[0].Games != 1 || stats[0].TotalPT != 60 || stats[0].TopRate != 100 {
		t.Fatalf("unexpected leader stats: %+v", stats[0])
	}
	if stats[1].PlayerID != 2 || stats[1].TotalPT != -60 || stats[1].Top2Rate != 0 {
		t.Fatalf("unexpected runner-up stats: %+v", stats[1])
	}
	for _, st := range stats {
		if st.PlayerID == 3 || st.Games == 0 {
			t.Fatalf("zero-game player leaked into stats: %+v", st)
		}
	}
	if empty := mahjongStats(players, nil); len(empty) != 0 {
		t.Fatalf("expected no stats without games, got %+v", empty)
	}
}
