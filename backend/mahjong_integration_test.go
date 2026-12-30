package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

type mahjongTestClient struct {
	t       *testing.T
	mux     http.Handler
	tokens  map[string]string
	userIDs map[string]int64
}

func newMahjongTestClient(t *testing.T) (*MahjongService, *mahjongTestClient) {
	t.Helper()
	dir := t.TempDir()
	db, err := NewDB(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	svc, err := NewMahjong(&Config{MahjongDir: dir}, db)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	svc.RegisterRoutes(mux)
	return svc, &mahjongTestClient{t: t, mux: mux, tokens: make(map[string]string), userIDs: make(map[string]int64)}
}

func (c *mahjongTestClient) call(method, path, tokenName string, body interface{}) (int, map[string]interface{}) {
	c.t.Helper()
	var reader *bytes.Reader
	if body == nil {
		reader = bytes.NewReader(nil)
	} else {
		data, err := json.Marshal(body)
		if err != nil {
			c.t.Fatal(err)
		}
		reader = bytes.NewReader(data)
	}
	req := httptest.NewRequest(method, "/api/mahjong/"+path, reader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if tokenName != "" {
		req.Header.Set("Authorization", "Bearer "+c.tokens[tokenName])
	}
	res := httptest.NewRecorder()
	c.mux.ServeHTTP(res, req)
	var decoded map[string]interface{}
	if err := json.Unmarshal(res.Body.Bytes(), &decoded); err != nil {
		c.t.Fatalf("%s %s: status=%d invalid JSON %q: %v", method, path, res.Code, res.Body.String(), err)
	}
	return res.Code, decoded
}

func (c *mahjongTestClient) must(method, path, tokenName string, body interface{}) map[string]interface{} {
	c.t.Helper()
	status, data := c.call(method, path, tokenName, body)
	if status < 200 || status >= 300 {
		c.t.Fatalf("%s %s: status=%d response=%v", method, path, status, data)
	}
	return data
}

func (c *mahjongTestClient) register(name string) {
	c.t.Helper()
	data := c.must(http.MethodPost, "register", "", map[string]interface{}{"username": name, "password": "secret1"})
	c.tokens[name] = data["token"].(string)
	c.userIDs[name] = testJSONNumber(c.t, data["user_id"])
}

func testJSONNumber(t *testing.T, value interface{}) int64 {
	t.Helper()
	switch n := value.(type) {
	case float64:
		return int64(n)
	case json.Number:
		v, _ := n.Int64()
		return v
	default:
		t.Fatalf("not a number: %T %v", value, value)
		return 0
	}
}

func communityPlayers(t *testing.T, table map[string]interface{}) (map[string]int64, map[string]map[string]interface{}) {
	t.Helper()
	ids := make(map[string]int64)
	rows := make(map[string]map[string]interface{})
	for _, raw := range table["players"].([]interface{}) {
		p := raw.(map[string]interface{})
		ids[p["nickname"].(string)] = testJSONNumber(t, p["id"])
		rows[p["nickname"].(string)] = p
	}
	return ids, rows
}

func TestMahjongPhotoUploadOCR(t *testing.T) {
	photo, err := os.ReadFile("../testdata/mahjong/scoreboard.jpeg")
	if err != nil {
		t.Skip("sample scoreboard photo not present")
	}
	_, c := newMahjongTestClient(t)
	c.register("Photographer")
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("expected_sum", "100000"); err != nil {
		t.Fatal(err)
	}
	part, err := writer.CreateFormFile("photo", "scoreboard.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(photo); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/mahjong/photo", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+c.tokens["Photographer"])
	res := httptest.NewRecorder()
	c.mux.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("upload status=%d body=%s", res.Code, res.Body.String())
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(res.Body.Bytes(), &decoded); err != nil {
		t.Fatal(err)
	}
	if decoded["recognition_error"] != nil {
		t.Fatalf("upload OCR failed: %v", decoded["recognition_error"])
	}
	scores := decoded["scores"].([]interface{})
	want := []float64{35800, 24100, 29600, 10500}
	if len(scores) != 4 {
		t.Fatalf("got %d scores: %v", len(scores), scores)
	}
	for i, raw := range scores {
		if got := raw.(map[string]interface{})["value"].(float64); got != want[i] {
			t.Errorf("score %d = %.0f, want %.0f", i, got, want[i])
		}
	}
	photoID := decoded["photo"].(string)
	photoReq := httptest.NewRequest(http.MethodGet, "/api/mahjong/photo?id="+photoID, nil)
	photoRes := httptest.NewRecorder()
	c.mux.ServeHTTP(photoRes, photoReq)
	if photoRes.Code != http.StatusOK || photoRes.Header().Get("Content-Type") != "image/jpeg" {
		t.Errorf("saved photo: status=%d type=%q", photoRes.Code, photoRes.Header().Get("Content-Type"))
	}
}

func TestMahjongCommunityEndToEnd(t *testing.T) {
	svc, c := newMahjongTestClient(t)
	for _, name := range []string{"Owner", "Manager", "Member", "Claimer", "Super"} {
		c.register(name)
	}
	if status, _ := c.call(http.MethodPost, "register", "", map[string]interface{}{"username": " owner ", "password": "secret1"}); status != http.StatusConflict {
		t.Fatalf("case-insensitive duplicate registration: got %d", status)
	}
	if status, _ := c.call(http.MethodGet, "me", "", nil); status != http.StatusUnauthorized {
		t.Fatal("mahjong me must require bearer auth")
	}

	// 创建者必须先绑定一个主站普通账号。
	if status, _ := c.call(http.MethodPost, "community", "Owner", map[string]interface{}{"name": "未绑定社群"}); status != http.StatusForbidden {
		t.Fatal("unbound user created a community")
	}
	mainID, err := svc.db.CreateUser("mainowner", "mainpass")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.db.ApproveUser(mainID); err != nil {
		t.Fatal(err)
	}
	c.must(http.MethodPost, "bind", "Owner", map[string]interface{}{"username": "mainowner", "password": "mainpass"})
	created := c.must(http.MethodPost, "community", "Owner", map[string]interface{}{"name": "周六联赛", "visibility": "searchable"})
	communityID := testJSONNumber(t, created["id"])

	// 搜索可见：不出现在空目录，但可按名称搜索；主站 admin 可看到全部。
	listed := c.must(http.MethodGet, "communities", "", nil)["communities"].([]interface{})
	if len(listed) != 0 {
		t.Fatal("searchable community appeared in public directory")
	}
	searched := c.must(http.MethodGet, "communities?q=周六", "", nil)["communities"].([]interface{})
	if len(searched) != 1 {
		t.Fatal("searchable community could not be found by search")
	}
	c.must(http.MethodPost, "bind", "Super", map[string]interface{}{"username": "admin", "password": "krusgaltn"})
	superMe := c.must(http.MethodGet, "me", "Super", nil)
	if superMe["user"].(map[string]interface{})["super_admin"] != true {
		t.Fatal("bound main admin is not super admin")
	}
	superList := c.must(http.MethodGet, "communities", "Super", nil)["communities"].([]interface{})
	if len(superList) != 1 {
		t.Fatal("super admin cannot list searchable communities")
	}

	// 只有创建者（或超级管理员）能任免管理员，普通管理员可管理和核查。
	c.must(http.MethodPost, "admin", "Owner", map[string]interface{}{"table_id": communityID, "username": "Manager", "add": true})
	if status, _ := c.call(http.MethodPost, "admin", "Manager", map[string]interface{}{"table_id": communityID, "username": "Member", "add": true}); status != http.StatusForbidden {
		t.Fatal("ordinary admin appointed another admin")
	}
	tableData := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	ids, _ := communityPlayers(t, tableData)
	gameBody := map[string]interface{}{
		"table_id": communityID, "game_type": "east", "played_at": "2026-12-28T22:22", "note": "成员直接提交",
		"scores": []map[string]interface{}{
			{"player_id": ids["Owner"], "seat": 0, "score": 35800},
			{"user_id": c.userIDs["Member"], "seat": 1, "score": 24100},
			{"new_guest": "游客甲", "seat": 2, "score": 29600},
			{"new_guest": "游客乙", "seat": 3, "score": 10500},
		},
	}
	// Member 没加入社群，也能提交；注册牌友和游客会自动进入该社群名册。
	saved := c.must(http.MethodPost, "game", "Member", gameBody)
	gameID := testJSONNumber(t, saved["id"])
	publicTable := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	ids, _ = communityPlayers(t, publicTable)
	if ids["Member"] == 0 || ids["游客甲"] == 0 || ids["游客乙"] == 0 {
		t.Fatalf("players not auto-added: %v", ids)
	}
	g := publicTable["games"].([]interface{})[0].(map[string]interface{})
	scores := g["scores"].([]interface{})
	if math.Abs(scores[0].(map[string]interface{})["pt"].(float64)-55.8) > 1e-8 {
		t.Fatalf("wrong PT: %v", scores)
	}
	if publicTable["can_manage"] != false || publicTable["can_submit"] != false {
		t.Fatal("public response leaked management permissions")
	}

	if status, _ := c.call(http.MethodPost, "game/review", "Member", map[string]interface{}{"id": gameID, "reviewed": true}); status != http.StatusForbidden {
		t.Fatal("ordinary submitter reviewed their own game")
	}
	c.must(http.MethodPost, "game/review", "Manager", map[string]interface{}{"id": gameID, "reviewed": true})
	c.must(http.MethodPost, "game/review", "Super", map[string]interface{}{"id": gameID, "reviewed": true})

	// 管理员修改未来规则，历史局仍保留原快照。
	newRule := DefaultMahjongRule()
	newRule.Oka = 25
	newRule.Tobi = true
	newRule.Rounding = "up"
	newRule.RoundingUnit = 1000
	c.must(http.MethodPost, "community/settings", "Manager", map[string]interface{}{
		"table_id": communityID, "name": "周六联赛", "visibility": "searchable", "rule": newRule,
	})
	customBody := map[string]interface{}{
		"table_id": communityID, "game_type": "hanchan", "played_at": "2026-12-29T20:00",
		"scores": []map[string]interface{}{
			{"player_id": ids["Owner"], "seat": 0, "score": 61000},
			{"player_id": ids["Member"], "seat": 1, "score": 20000},
			{"player_id": ids["游客甲"], "seat": 2, "score": 20000},
			{"player_id": ids["游客乙"], "seat": 3, "score": -1000},
		},
	}
	customGame := c.must(http.MethodPost, "game", "Member", customBody)
	customGameID := testJSONNumber(t, customGame["id"])
	filtered := c.must(http.MethodGet, fmt.Sprintf("community?id=%d&type=hanchan", communityID), "", nil)["table"].(map[string]interface{})
	custom := filtered["games"].([]interface{})[0].(map[string]interface{})
	if custom["rule"].(map[string]interface{})["oka"].(float64) != 25 {
		t.Fatal("new game did not snapshot custom rules")
	}
	customScores := custom["scores"].([]interface{})
	if customScores[3].(map[string]interface{})["busted"] != true {
		t.Fatal("negative score not marked as tobi")
	}
	allGames := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})["games"].([]interface{})
	for _, raw := range allGames {
		game := raw.(map[string]interface{})
		if testJSONNumber(t, game["id"]) == gameID && game["rule"].(map[string]interface{})["oka"].(float64) != 20 {
			t.Fatal("editing community rules retroactively changed an old game")
		}
	}

	// 认领立即生效；之后新增的成绩在撤销时仍留给注册账号，原游客历史恢复给游客。
	// Claimer 已有一个独立社群身份：认领会合并，撤销必须恢复两行及其各自成绩。
	c.must(http.MethodPost, "player", "Member", map[string]interface{}{"table_id": communityID, "user_id": c.userIDs["Claimer"]})
	claim := c.must(http.MethodPost, "claim", "Claimer", map[string]interface{}{"table_id": communityID, "player_id": ids["游客甲"]})
	claimID := testJSONNumber(t, claim["claim_id"])
	afterClaim := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	claimedIDs, claimedRows := communityPlayers(t, afterClaim)
	if claimedRows["Claimer"]["guest"] != false {
		t.Fatal("claim did not take effect immediately")
	}
	adminView := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "Manager", nil)["table"].(map[string]interface{})
	claimRows := adminView["pending_claims"].([]interface{})
	if len(claimRows) == 0 {
		t.Fatal("manager cannot see approved claim")
	}
	latestClaim := claimRows[0].(map[string]interface{})
	if latestClaim["nickname"] != "Claimer" || latestClaim["original_nickname"] != "游客甲" {
		t.Fatalf("claim history lost original guest nickname: %v", latestClaim)
	}
	postClaimBody := map[string]interface{}{
		"table_id": communityID, "game_type": "east", "played_at": "2026-12-29T21:00",
		"scores": []map[string]interface{}{
			{"player_id": claimedIDs["Claimer"], "seat": 0, "score": 40000},
			{"player_id": claimedIDs["Owner"], "seat": 1, "score": 20000},
			{"player_id": claimedIDs["Member"], "seat": 2, "score": 20000},
			{"player_id": claimedIDs["游客乙"], "seat": 3, "score": 20000},
		},
	}
	postClaim := c.must(http.MethodPost, "game", "Member", postClaimBody)
	postClaimID := testJSONNumber(t, postClaim["id"])
	c.must(http.MethodPost, "claim/revoke", "Manager", map[string]interface{}{"id": claimID})
	afterRevoke := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	revokedIDs, revokedRows := communityPlayers(t, afterRevoke)
	if revokedRows["游客甲"]["guest"] != true || revokedIDs["Claimer"] == 0 {
		t.Fatalf("claim revoke did not restore both identities: %v", revokedRows)
	}
	for _, raw := range afterRevoke["games"].([]interface{}) {
		game := raw.(map[string]interface{})
		id := testJSONNumber(t, game["id"])
		for _, rawScore := range game["scores"].([]interface{}) {
			score := rawScore.(map[string]interface{})
			pid := testJSONNumber(t, score["player_id"])
			if id == gameID && score["seat"].(float64) == 2 && pid != revokedIDs["游客甲"] {
				t.Fatal("original guest game was not restored to guest")
			}
			if id == postClaimID && score["seat"].(float64) == 0 && pid != revokedIDs["Claimer"] {
				t.Fatal("post-claim game was not retained by registered user")
			}
		}
	}

	// 管理员可修订和删除；超级管理员始终有同等管理权。
	gameBody["id"] = gameID
	gameBody["note"] = "管理员修订"
	// 原请求使用自动建档字段，编辑时也允许服务端按名册解析。
	c.must(http.MethodPost, "game", "Manager", gameBody)
	c.must(http.MethodPost, "game/review", "Super", map[string]interface{}{"id": customGameID, "reviewed": true})
	c.must(http.MethodDelete, fmt.Sprintf("game?id=%d", customGameID), "Manager", nil)
	history := c.must(http.MethodGet, fmt.Sprintf("game/history?id=%d", gameID), "", nil)["history"].([]interface{})
	if len(history) != 2 {
		t.Fatalf("expected create+edit history, got %d", len(history))
	}

	// 主站 token 与麻将站 token 仍完全隔离。
	mainTM := NewTokenManager(1000)
	c.tokens["Main"] = mainTM.GenerateUser(mainID, "mainowner", "user")
	if status, _ := c.call(http.MethodGet, "me", "Main", nil); status != http.StatusUnauthorized {
		t.Fatal("main token accepted by mahjong auth")
	}
}

func TestMahjongClearGuest(t *testing.T) {
	svc, c := newMahjongTestClient(t)
	for _, name := range []string{"Owner", "Manager", "Member"} {
		c.register(name)
	}
	mainID, err := svc.db.CreateUser("mainowner", "mainpass")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.db.ApproveUser(mainID); err != nil {
		t.Fatal(err)
	}
	c.must(http.MethodPost, "bind", "Owner", map[string]interface{}{"username": "mainowner", "password": "mainpass"})
	created := c.must(http.MethodPost, "community", "Owner", map[string]interface{}{"name": "游客清理测试"})
	communityID := testJSONNumber(t, created["id"])
	c.must(http.MethodPost, "admin", "Owner", map[string]interface{}{"table_id": communityID, "username": "Manager", "add": true})

	g1 := testJSONNumber(t, c.must(http.MethodPost, "player", "Manager", map[string]interface{}{"table_id": communityID, "nickname": "游客甲"})["player_id"])
	g2 := testJSONNumber(t, c.must(http.MethodPost, "player", "Manager", map[string]interface{}{"table_id": communityID, "nickname": "游客乙"})["player_id"])
	tableData := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	ids, _ := communityPlayers(t, tableData)
	gameBody := map[string]interface{}{
		"table_id": communityID, "game_type": "east", "played_at": "2026-12-30T21:00",
		"scores": []map[string]interface{}{
			{"player_id": ids["Owner"], "seat": 0, "score": 35800},
			{"user_id": c.userIDs["Member"], "seat": 1, "score": 24100},
			{"player_id": g1, "seat": 2, "score": 29600},
			{"player_id": g2, "seat": 3, "score": 10500},
		},
	}
	gameID := testJSONNumber(t, c.must(http.MethodPost, "game", "Member", gameBody)["id"])

	// 普通成员不能清除游客。
	if status, _ := c.call(http.MethodPost, "player/delete", "Member", map[string]interface{}{"table_id": communityID, "player_id": g1, "clear_games": true}); status != http.StatusForbidden {
		t.Fatalf("ordinary member cleared guest: status=%d", status)
	}
	// 游客还有对局时，不确认清除对局会被拒绝并返回对局数。
	status, data := c.call(http.MethodPost, "player/delete", "Manager", map[string]interface{}{"table_id": communityID, "player_id": g1})
	if status != http.StatusConflict || testJSONNumber(t, data["games"]) != 1 {
		t.Fatalf("guest with games was not protected: status=%d data=%v", status, data)
	}
	stillThere := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	if ids, _ := communityPlayers(t, stillThere); ids["游客甲"] == 0 {
		t.Fatal("guest disappeared after rejected delete")
	}
	// 管理员确认后连同对局一起清除。
	res := c.must(http.MethodPost, "player/delete", "Manager", map[string]interface{}{"table_id": communityID, "player_id": g1, "clear_games": true})
	if testJSONNumber(t, res["deleted_games"]) != 1 {
		t.Fatalf("deleted_games = %v, want 1", res["deleted_games"])
	}
	after := c.must(http.MethodGet, fmt.Sprintf("community?id=%d", communityID), "", nil)["table"].(map[string]interface{})
	afterIDs, _ := communityPlayers(t, after)
	if afterIDs["游客甲"] != 0 {
		t.Fatal("guest identity still present after delete")
	}
	if len(after["games"].([]interface{})) != 0 {
		t.Fatal("game involving cleared guest still listed")
	}
	// 没有对局的游客直接清除。
	res = c.must(http.MethodPost, "player/delete", "Owner", map[string]interface{}{"table_id": communityID, "player_id": g2, "clear_games": true})
	if testJSONNumber(t, res["deleted_games"]) != 0 {
		t.Fatalf("guest without games deleted_games = %v, want 0", res["deleted_games"])
	}
	// 注册账号不能被当作游客清除。
	if status, _ := c.call(http.MethodPost, "player/delete", "Owner", map[string]interface{}{"table_id": communityID, "player_id": ids["Member"]}); status != http.StatusConflict {
		t.Fatalf("registered player delete status=%d, want 409", status)
	}
	// 被连带删除的对局留下修订记录。
	history := c.must(http.MethodGet, fmt.Sprintf("game/history?id=%d", gameID), "", nil)["history"].([]interface{})
	sawDelete := false
	for _, raw := range history {
		if raw.(map[string]interface{})["action"] == "delete" {
			sawDelete = true
		}
	}
	if !sawDelete {
		t.Fatalf("cleared guest game has no delete revision: %v", history)
	}
}
