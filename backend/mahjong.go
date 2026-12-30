package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
)

type MahjongService struct {
	db  *DB
	tm  *TokenManager
	dir string
}

func NewMahjong(cfg *Config, db *DB) (*MahjongService, error) {
	s := &MahjongService{
		db:  db,
		tm:  NewTokenManager(30 * 24 * time.Hour),
		dir: cfg.MahjongDir,
	}
	if s.dir == "" {
		s.dir = "../userdata/mahjong"
	}
	if err := os.MkdirAll(filepath.Join(s.dir, "photos"), 0755); err != nil {
		return nil, err
	}
	if err := s.migrate(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *MahjongService) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/api/mahjong/", s.HandleAPI)
}

func (s *MahjongService) HandleAPI(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/mahjong/"), "/")
	switch path {
	case "register":
		s.handleRegister(w, r)
	case "login":
		s.handleLogin(w, r)
	case "me":
		s.withUser(w, r, http.MethodGet, func(user *MahjongUser) { s.handleMe(w, user) })
	case "bind":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleBind(w, r, user) })
	case "tables":
		s.withUser(w, r, http.MethodGet, func(user *MahjongUser) { s.handleTables(w, user) })
	case "communities":
		s.handleCommunities(w, r)
	case "table", "community":
		if r.Method == http.MethodGet {
			s.handleTable(w, r)
		} else {
			s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleCreateTable(w, r, user) })
		}
	case "community/settings":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleCommunitySettings(w, r, user) })
	case "admin":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleAdminChange(w, r, user) })
	case "table/join":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleJoinTable(w, r, user) })
	case "player":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleAddGuest(w, r, user) })
	case "player/delete":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleDeleteGuest(w, r, user) })
	case "players":
		s.withUser(w, r, http.MethodGet, func(user *MahjongUser) { s.handlePlayerSearch(w, r) })
	case "claim":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleClaim(w, r, user) })
	case "claim/revoke":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleRevokeClaim(w, r, user) })
	case "game/review":
		s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleGameReview(w, r, user) })
	case "game":
		switch r.Method {
		case http.MethodPost:
			s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleSaveGame(w, r, user) })
		case http.MethodDelete:
			s.withUser(w, r, http.MethodDelete, func(user *MahjongUser) { s.handleDeleteGame(w, r, user) })
		default:
			mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		}
	case "game/history":
		s.handleGameHistory(w, r)
	case "photo":
		if r.Method == http.MethodGet {
			s.handlePhoto(w, r)
		} else {
			s.withUser(w, r, http.MethodPost, func(user *MahjongUser) { s.handleUploadPhoto(w, r, user) })
		}
	default:
		mahjongError(w, http.StatusNotFound, "接口不存在")
	}
}

func (s *MahjongService) withUser(w http.ResponseWriter, r *http.Request, method string, fn func(*MahjongUser)) {
	if r.Method != method {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	user, ok := s.authorize(w, r)
	if !ok {
		return
	}
	fn(user)
}

func (s *MahjongService) authorize(w http.ResponseWriter, r *http.Request) (*MahjongUser, bool) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || token == "" {
		mahjongError(w, http.StatusUnauthorized, "请先登录麻将积分站")
		return nil, false
	}
	info, valid := s.tm.Validate(token)
	if !valid || info.Role != "mahjong" || info.UserID == 0 {
		mahjongError(w, http.StatusUnauthorized, "登录已过期，请重新登录")
		return nil, false
	}
	user, _, err := s.userByID(info.UserID)
	if err != nil {
		mahjongError(w, http.StatusUnauthorized, "账号不存在或已失效")
		return nil, false
	}
	return user, true
}

func (s *MahjongService) optionalUser(r *http.Request) *MahjongUser {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return nil
	}
	info, valid := s.tm.Validate(token)
	if !valid || info.Role != "mahjong" {
		return nil
	}
	user, _, err := s.userByID(info.UserID)
	if err != nil {
		return nil
	}
	return user
}

func (s *MahjongService) handleRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if err := mahjongValidName(req.Username, 2, 24, "昵称"); err != nil {
		mahjongError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(req.Password) < 6 || len(req.Password) > 72 {
		mahjongError(w, http.StatusBadRequest, "密码需为 6–72 字节")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "注册失败")
		return
	}
	id, err := s.createUser(req.Username, string(hash))
	if errors.Is(err, errMahjongExists) {
		mahjongError(w, http.StatusConflict, "昵称已存在，请换一个；昵称不区分大小写且全站唯一")
		return
	}
	if err != nil {
		log.Printf("[MAHJONG] register: %v", err)
		mahjongError(w, http.StatusInternalServerError, "注册失败，请稍后重试")
		return
	}
	token := s.tm.GenerateUser(id, req.Username, "mahjong")
	log.Printf("[MAHJONG] registered user %s (%d) from %s", req.Username, id, getClientIP(r))
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "token": token, "user_id": id, "username": req.Username})
}

func (s *MahjongService) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	user, hash, err := s.userByName(strings.TrimSpace(req.Username))
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)) != nil {
		mahjongError(w, http.StatusUnauthorized, "昵称或密码错误")
		return
	}
	token := s.tm.GenerateUser(user.ID, user.Username, "mahjong")
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "token": token, "user_id": user.ID, "username": user.Username})
}

func (s *MahjongService) handleMe(w http.ResponseWriter, user *MahjongUser) {
	stats, err := s.personalStats(user.ID)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "读取个人统计失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"user": user, "stats": stats})
}

func (s *MahjongService) handleBind(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	if user.MainUserID != 0 {
		mahjongError(w, http.StatusConflict, "当前麻将站账号已绑定主站账号")
		return
	}
	mainUser, err := s.db.VerifyUserPassword(strings.TrimSpace(req.Username), req.Password)
	if err != nil {
		// 绑定密码错误不是麻将站会话失效，不能用 401 把用户踢出登录。
		mahjongError(w, http.StatusForbidden, "主站昵称或密码错误，或主站账号尚未通过审核")
		return
	}
	mainID := mainUser["id"].(int64)
	var existing int
	if err := s.db.conn.QueryRow("SELECT COUNT(*) FROM mahjong_users WHERE main_user_id=?", mainID).Scan(&existing); err != nil || existing > 0 {
		mahjongError(w, http.StatusConflict, "该主站账号已绑定其他麻将站账号")
		return
	}
	res, err := s.db.conn.Exec("UPDATE mahjong_users SET main_user_id=? WHERE id=? AND main_user_id IS NULL", mainID, user.ID)
	if err != nil {
		mahjongError(w, http.StatusConflict, "绑定失败：主站账号可能已被绑定")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		mahjongError(w, http.StatusConflict, "当前账号已经绑定")
		return
	}
	updated, _, _ := s.userByID(user.ID)
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "user": updated})
}

func (s *MahjongService) handleTables(w http.ResponseWriter, user *MahjongUser) {
	var tables []map[string]interface{}
	var err error
	if user.SuperAdmin {
		tables, err = s.listCommunities("", user)
		for _, t := range tables {
			t["role"] = "super"
		}
	} else {
		tables, err = s.listTables(user.ID)
	}
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "读取社群失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"tables": tables})
}

func (s *MahjongService) handleCommunities(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	communities, err := s.listCommunities(r.URL.Query().Get("q"), s.optionalUser(r))
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "搜索社群失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"communities": communities})
}

func (s *MahjongService) handleCreateTable(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	if user.MainUserID == 0 {
		mahjongError(w, http.StatusForbidden, "创建社群前需要先绑定主站账号")
		return
	}
	var req struct {
		Name       string       `json:"name"`
		Visibility string       `json:"visibility"`
		Rule       *MahjongRule `json:"rule"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if err := mahjongValidName(req.Name, 2, 40, "社群名称"); err != nil {
		mahjongError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Visibility == "" {
		req.Visibility = "public"
	}
	if req.Visibility != "public" && req.Visibility != "searchable" {
		mahjongError(w, http.StatusBadRequest, "可见性只支持公开或搜索可见")
		return
	}
	rule := DefaultMahjongRule()
	if req.Rule != nil {
		rule = req.Rule.Normalize()
	}
	if err := rule.Validate(); err != nil {
		mahjongError(w, http.StatusBadRequest, err.Error())
		return
	}
	id, _, err := s.createTable(user, req.Name, req.Visibility, rule)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "创建社群失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
}

func (s *MahjongService) handleTable(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if id <= 0 {
		mahjongError(w, http.StatusBadRequest, "缺少牌桌 ID")
		return
	}
	var viewer *MahjongUser
	if user := s.optionalUser(r); user != nil {
		viewer = user
	}
	gameType := r.URL.Query().Get("type")
	if gameType != "" && gameType != "east" && gameType != "hanchan" {
		mahjongError(w, http.StatusBadRequest, "对局类型筛选不正确")
		return
	}
	table, err := s.loadTable(id, viewer, gameType)
	if err == sql.ErrNoRows {
		mahjongError(w, http.StatusNotFound, "牌桌不存在")
		return
	}
	if err != nil {
		log.Printf("[MAHJONG] load table %d: %v", id, err)
		mahjongError(w, http.StatusInternalServerError, "读取牌桌失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"table": table})
}

func (s *MahjongService) handleJoinTable(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID    int64  `json:"table_id"`
		InviteCode string `json:"invite_code"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	player, guestID, err := s.joinTable(req.TableID, strings.TrimSpace(req.InviteCode), user)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]interface{}{"error": err.Error(), "guest_player_id": guestID})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "player": player})
}

func (s *MahjongService) handleAddGuest(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID  int64  `json:"table_id"`
		Nickname string `json:"nickname"`
		UserID   int64  `json:"user_id"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	var id int64
	var err error
	if req.UserID > 0 {
		id, err = s.addRegisteredPlayer(req.TableID, req.UserID)
	} else {
		req.Nickname = strings.TrimSpace(req.Nickname)
		if validErr := mahjongValidName(req.Nickname, 1, 24, "游客昵称"); validErr != nil {
			mahjongError(w, http.StatusBadRequest, validErr.Error())
			return
		}
		id, err = s.addGuest(req.TableID, req.Nickname)
	}
	if err != nil {
		mahjongError(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "player_id": id})
}

func (s *MahjongService) handleDeleteGuest(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID    int64 `json:"table_id"`
		PlayerID   int64 `json:"player_id"`
		ClearGames bool  `json:"clear_games"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	deleted, err := s.deleteGuest(user, req.TableID, req.PlayerID, req.ClearGames)
	if err != nil {
		status := http.StatusConflict
		if strings.Contains(err.Error(), "只有社群管理员") {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]interface{}{"error": err.Error(), "games": deleted})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "deleted_games": deleted})
}

func (s *MahjongService) handlePlayerSearch(w http.ResponseWriter, r *http.Request) {
	tableID, _ := strconv.ParseInt(r.URL.Query().Get("table_id"), 10, 64)
	players, err := s.searchPlayers(tableID, r.URL.Query().Get("q"))
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "搜索失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"players": players})
}

func (s *MahjongService) handleClaim(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID  int64 `json:"table_id"`
		PlayerID int64 `json:"player_id"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	id, err := s.requestClaim(req.TableID, req.PlayerID, user.ID)
	if err != nil {
		mahjongError(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "claim_id": id, "message": "认领已生效；社群管理员可事后核查或撤销"})
}

func (s *MahjongService) handleRevokeClaim(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		ID int64 `json:"id"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	if err := s.revokeClaim(user, req.ID); err != nil {
		mahjongError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

func (s *MahjongService) handleCommunitySettings(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID    int64       `json:"table_id"`
		Name       string      `json:"name"`
		Visibility string      `json:"visibility"`
		Rule       MahjongRule `json:"rule"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if err := mahjongValidName(req.Name, 2, 40, "社群名称"); err != nil {
		mahjongError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.updateCommunity(user, req.TableID, req.Name, req.Visibility, req.Rule.Normalize()); err != nil {
		mahjongError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

func (s *MahjongService) handleAdminChange(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		TableID  int64  `json:"table_id"`
		Username string `json:"username"`
		Add      bool   `json:"add"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	if err := s.changeAdmin(user, req.TableID, strings.TrimSpace(req.Username), req.Add); err != nil {
		mahjongError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

func (s *MahjongService) handleGameReview(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		ID       int64 `json:"id"`
		Reviewed bool  `json:"reviewed"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	if err := s.reviewGame(user, req.ID, req.Reviewed); err != nil {
		mahjongError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

func (s *MahjongService) handleSaveGame(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	var req struct {
		ID       int64               `json:"id"`
		TableID  int64               `json:"table_id"`
		GameType string              `json:"game_type"`
		PlayedAt string              `json:"played_at"`
		Photo    string              `json:"photo"`
		Note     string              `json:"note"`
		Scores   []MahjongScoreInput `json:"scores"`
	}
	if !mahjongDecode(w, r, &req) {
		return
	}
	req.PlayedAt = strings.TrimSpace(req.PlayedAt)
	if req.PlayedAt == "" {
		req.PlayedAt = mahjongNowLocal()
	} else if !mahjongValidPlayedAt(req.PlayedAt) {
		mahjongError(w, http.StatusBadRequest, "对局时间格式不正确")
		return
	}
	if utf8.RuneCountInString(req.Note) > 1000 {
		mahjongError(w, http.StatusBadRequest, "备注不能超过 1000 字")
		return
	}
	id, err := s.saveGame(user, req.ID, req.TableID, req.GameType, req.PlayedAt, strings.TrimSpace(req.Photo), strings.TrimSpace(req.Note), req.Scores)
	if err != nil {
		mahjongError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
}

func (s *MahjongService) handleDeleteGame(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if err := s.deleteGame(user, id); err != nil {
		mahjongError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true})
}

func (s *MahjongService) handleGameHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		mahjongError(w, http.StatusMethodNotAllowed, "请求方法不支持")
		return
	}
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	history, err := s.gameHistory(id)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "读取修订记录失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"history": history})
}

func (s *MahjongService) handleUploadPhoto(w http.ResponseWriter, r *http.Request, user *MahjongUser) {
	r.Body = http.MaxBytesReader(w, r.Body, 18<<20)
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		mahjongError(w, http.StatusBadRequest, "照片过大或上传格式不正确（最大 16 MiB）")
		return
	}
	file, _, err := r.FormFile("photo")
	if err != nil {
		mahjongError(w, http.StatusBadRequest, "请选择终局计分屏照片")
		return
	}
	defer file.Close()
	cfg, format, err := image.DecodeConfig(file)
	if err != nil || (format != "jpeg" && format != "png" && format != "gif") {
		mahjongError(w, http.StatusBadRequest, "只支持 JPEG、PNG 或 GIF 照片")
		return
	}
	if cfg.Width < 200 || cfg.Height < 120 || cfg.Width > 7000 || cfg.Height > 7000 || int64(cfg.Width)*int64(cfg.Height) > 30000000 {
		mahjongError(w, http.StatusBadRequest, "照片尺寸不合理（最多 3000 万像素）")
		return
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		mahjongError(w, http.StatusBadRequest, "无法读取照片")
		return
	}
	img, _, err := image.Decode(file)
	if err != nil {
		mahjongError(w, http.StatusBadRequest, "照片解码失败")
		return
	}
	expectedSum := 100000
	if raw := strings.TrimSpace(r.FormValue("expected_sum")); raw != "" {
		expectedSum, err = strconv.Atoi(raw)
		if err != nil || expectedSum < 4000 || expectedSum > 800000 || expectedSum%400 != 0 {
			mahjongError(w, http.StatusBadRequest, "本局点数合计校验值不正确")
			return
		}
	}
	id, err := mahjongRandomID(16)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "保存照片失败")
		return
	}
	filename := id + ".jpg"
	path := filepath.Join(s.dir, "photos", filename)
	out, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		mahjongError(w, http.StatusInternalServerError, "保存照片失败")
		return
	}
	encodeErr := jpeg.Encode(out, img, &jpeg.Options{Quality: 90})
	closeErr := out.Close()
	if encodeErr != nil || closeErr != nil {
		_ = os.Remove(path)
		mahjongError(w, http.StatusInternalServerError, "保存照片失败")
		return
	}
	if _, err := s.db.conn.Exec("INSERT INTO mahjong_photos(id, uploader_id, filename) VALUES(?, ?, ?)", id, user.ID, filename); err != nil {
		_ = os.Remove(path)
		mahjongError(w, http.StatusInternalServerError, "保存照片失败")
		return
	}
	scores, ocrErr := RecognizeMahjongScoresWithSum(img, expectedSum)
	resp := map[string]interface{}{
		"success": true, "photo": id, "photo_url": "/api/mahjong/photo?id=" + id,
		"scores": scores,
	}
	if ocrErr != nil {
		log.Printf("[MAHJONG] OCR photo=%s user=%d expected_sum=%d: %v", id, user.ID, expectedSum, ocrErr)
		resp["recognition_error"] = mahjongOCRErrorMessage(ocrErr)
		resp["scores"] = []MahjongOCRScore{}
	}
	writeJSON(w, http.StatusOK, resp)
}

func mahjongOCRErrorMessage(err error) string {
	if err == nil {
		return ""
	}
	text := err.Error()
	switch {
	case strings.Contains(text, "cannot locate the LCD"):
		return "没有找到完整的雀友计分屏。请让冷色屏幕完整入镜、靠近拍摄并减少反光"
	case strings.Contains(text, "image too small"):
		return "照片分辨率太低，请靠近计分屏重新拍摄"
	case strings.Contains(text, "boundary"), strings.Contains(text, "skew"), strings.Contains(text, "quadrilateral"), strings.Contains(text, "corners"):
		return "计分屏边缘不完整或拍摄角度过大。请保持横屏、正对屏幕并拍全四边"
	case strings.Contains(text, "contrast"), strings.Contains(text, "no separable ink"):
		return "数码管与背景的对比度不足。请避开反光和阴影后重新拍摄"
	case strings.Contains(text, "cannot find the score row"), strings.Contains(text, "empty score row"), strings.Contains(text, "no digit grid"):
		return "计分屏上的四家点数没有完整识别出来。请让屏幕四边完整入镜、正对拍摄并减少反光"
	case strings.Contains(text, "scores sum"):
		return "识别结果未通过四家点数合计校验。请重新拍摄，或改用手动录分"
	case strings.Contains(text, "low confidence"), strings.Contains(text, "implausible"), strings.Contains(text, "invalid seven-segment"):
		return "部分数字不够清晰。请靠近并正对计分屏重拍，确认识别数字完整无遮挡"
	default:
		return "当前照片不符合识别条件。请使用雀友 TREYO 横屏计分屏，屏幕完整、清晰且无明显反光"
	}
}

func (s *MahjongService) handlePhoto(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if len(id) != 32 {
		mahjongError(w, http.StatusNotFound, "照片不存在")
		return
	}
	var filename string
	if err := s.db.conn.QueryRow("SELECT filename FROM mahjong_photos WHERE id=?", id).Scan(&filename); err != nil {
		mahjongError(w, http.StatusNotFound, "照片不存在")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, filepath.Join(s.dir, "photos", filename))
}

func mahjongDecode(w http.ResponseWriter, r *http.Request, dst interface{}) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		mahjongError(w, http.StatusBadRequest, "请求内容格式不正确")
		return false
	}
	return true
}

func mahjongValidPlayedAt(value string) bool {
	for _, layout := range []string{"2006-01-02T15:04", "2006-01-02T15:04:05", time.RFC3339} {
		if _, err := time.Parse(layout, value); err == nil {
			return true
		}
	}
	return false
}

func mahjongNameKey(name string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(name)), " "))
}

func mahjongValidName(name string, min, max int, label string) error {
	n := utf8.RuneCountInString(name)
	if n < min || n > max {
		return fmt.Errorf("%s需为 %d–%d 个字符", label, min, max)
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return fmt.Errorf("%s不能包含控制字符", label)
		}
	}
	return nil
}

func mahjongError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]interface{}{"error": message})
}
