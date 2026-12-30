package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

var errMahjongExists = errors.New("mahjong name already exists")

type MahjongUser struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	MainUserID   int64  `json:"main_user_id,omitempty"`
	MainUsername string `json:"main_username,omitempty"`
	MainRole     string `json:"-"`
	SuperAdmin   bool   `json:"super_admin"`
	CreatedAt    string `json:"created_at"`
}

type MahjongPlayer struct {
	ID           int64  `json:"id"`
	TableID      int64  `json:"table_id"`
	UserID       int64  `json:"user_id,omitempty"`
	Nickname     string `json:"nickname"`
	Role         string `json:"role"`
	Guest        bool   `json:"guest"`
	Bound        bool   `json:"bound"`
	MainUsername string `json:"main_username,omitempty"`
	CreatedAt    string `json:"created_at"`
}

type MahjongPlayerCandidate struct {
	ID           int64  `json:"id,omitempty"`
	UserID       int64  `json:"user_id,omitempty"`
	Nickname     string `json:"nickname"`
	Guest        bool   `json:"guest"`
	InCommunity  bool   `json:"in_community"`
	Bound        bool   `json:"bound"`
	MainUsername string `json:"main_username,omitempty"`
}

type MahjongAdmin struct {
	UserID    int64  `json:"user_id"`
	Username  string `json:"username"`
	Role      string `json:"role"` // creator / admin
	CreatedAt string `json:"created_at,omitempty"`
}

type MahjongGameScore struct {
	PlayerID int64   `json:"player_id"`
	Nickname string  `json:"nickname,omitempty"`
	Seat     int     `json:"seat"`
	Score    int     `json:"score"`
	Rank     int     `json:"rank"`
	PT       float64 `json:"pt"`
	Busted   bool    `json:"busted"`
}

type MahjongGame struct {
	ID         int64              `json:"id"`
	TableID    int64              `json:"table_id"`
	GameType   string             `json:"game_type"`
	PlayedAt   string             `json:"played_at"`
	Photo      string             `json:"photo,omitempty"`
	Note       string             `json:"note"`
	CreatedBy  int64              `json:"created_by"`
	Creator    string             `json:"creator,omitempty"`
	UpdatedBy  int64              `json:"updated_by"`
	Updater    string             `json:"updater,omitempty"`
	Revision   int                `json:"revision"`
	CreatedAt  string             `json:"created_at"`
	UpdatedAt  string             `json:"updated_at"`
	Rule       MahjongRule        `json:"rule"`
	ReviewedBy int64              `json:"reviewed_by,omitempty"`
	Reviewer   string             `json:"reviewer,omitempty"`
	ReviewedAt string             `json:"reviewed_at,omitempty"`
	Scores     []MahjongGameScore `json:"scores"`
}

type MahjongPlayerStats struct {
	PlayerID     int64   `json:"player_id"`
	Nickname     string  `json:"nickname"`
	Guest        bool    `json:"guest"`
	Games        int     `json:"games"`
	TotalPT      float64 `json:"total_pt"`
	AveragePT    float64 `json:"average_pt"`
	AverageRank  float64 `json:"average_rank"`
	AverageScore float64 `json:"average_score"`
	Ranks        [4]int  `json:"ranks"`
	TopRate      float64 `json:"top_rate"`
	Top2Rate     float64 `json:"top2_rate"`
}

type MahjongClaim struct {
	ID               int64  `json:"id"`
	TableID          int64  `json:"table_id"`
	PlayerID         int64  `json:"player_id"`
	Nickname         string `json:"nickname,omitempty"`
	OriginalNickname string `json:"original_nickname,omitempty"`
	UserID           int64  `json:"user_id"`
	Username         string `json:"username,omitempty"`
	Status           string `json:"status"`
	CreatedAt        string `json:"created_at"`
}

type MahjongTable struct {
	ID            int64                `json:"id"`
	Name          string               `json:"name"`
	Visibility    string               `json:"visibility"`
	InviteCode    string               `json:"invite_code,omitempty"`
	OwnerID       int64                `json:"owner_id"`
	CreatedAt     string               `json:"created_at"`
	Players       []MahjongPlayer      `json:"players"`
	Admins        []MahjongAdmin       `json:"admins"`
	Games         []MahjongGame        `json:"games"`
	Stats         []MahjongPlayerStats `json:"stats"`
	MyRole        string               `json:"my_role,omitempty"`
	MyPlayerID    int64                `json:"my_player_id,omitempty"`
	CanSubmit     bool                 `json:"can_submit"`
	CanManage     bool                 `json:"can_manage"`
	PendingClaims []MahjongClaim       `json:"pending_claims,omitempty"` // 管理员看到的是最近认领记录（含 approved）
	MyClaims      []MahjongClaim       `json:"my_claims,omitempty"`
	Rule          MahjongRule          `json:"rule"`
	GameType      string               `json:"game_type_filter,omitempty"`
}

type MahjongRevision struct {
	ID        int64           `json:"id"`
	GameID    int64           `json:"game_id"`
	Revision  int             `json:"revision"`
	Action    string          `json:"action"`
	Actor     string          `json:"actor"`
	Payload   json.RawMessage `json:"payload"`
	CreatedAt string          `json:"created_at"`
}

func (s *MahjongService) migrate() error {
	schema := `
	CREATE TABLE IF NOT EXISTS mahjong_users (
		id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE,
		password_hash TEXT NOT NULL, main_user_id INTEGER UNIQUE,
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')));
	CREATE TABLE IF NOT EXISTS mahjong_tables (
		id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, invite_code TEXT NOT NULL UNIQUE,
		owner_id INTEGER NOT NULL, created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')));
	CREATE TABLE IF NOT EXISTS mahjong_players (
		id INTEGER PRIMARY KEY AUTOINCREMENT, table_id INTEGER NOT NULL, user_id INTEGER,
		nickname TEXT NOT NULL, nickname_key TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
		guest INTEGER NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')),
		UNIQUE(table_id, nickname_key));
	CREATE UNIQUE INDEX IF NOT EXISTS idx_mahjong_players_user ON mahjong_players(table_id, user_id) WHERE user_id IS NOT NULL;
	CREATE INDEX IF NOT EXISTS idx_mahjong_players_table ON mahjong_players(table_id, id);
	CREATE TABLE IF NOT EXISTS mahjong_games (
		id INTEGER PRIMARY KEY AUTOINCREMENT, table_id INTEGER NOT NULL, game_type TEXT NOT NULL DEFAULT 'east',
		played_at TEXT NOT NULL, photo TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
		created_by INTEGER NOT NULL, updated_by INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')),
		updated_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')), deleted_at DATETIME);
	CREATE INDEX IF NOT EXISTS idx_mahjong_games_table ON mahjong_games(table_id, id DESC);
	CREATE TABLE IF NOT EXISTS mahjong_game_scores (
		game_id INTEGER NOT NULL, seat INTEGER NOT NULL, player_id INTEGER NOT NULL,
		score INTEGER NOT NULL, rank INTEGER NOT NULL, pt REAL NOT NULL,
		PRIMARY KEY(game_id, seat), UNIQUE(game_id, player_id));
	CREATE INDEX IF NOT EXISTS idx_mahjong_scores_player ON mahjong_game_scores(player_id, game_id);
	CREATE TABLE IF NOT EXISTS mahjong_game_revisions (
		id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, revision INTEGER NOT NULL,
		action TEXT NOT NULL, actor_id INTEGER NOT NULL, payload TEXT NOT NULL,
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')));
	CREATE INDEX IF NOT EXISTS idx_mahjong_revisions_game ON mahjong_game_revisions(game_id, id DESC);
	CREATE TABLE IF NOT EXISTS mahjong_claims (
		id INTEGER PRIMARY KEY AUTOINCREMENT, table_id INTEGER NOT NULL, player_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'approved',
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')), resolved_at DATETIME);
	CREATE TABLE IF NOT EXISTS mahjong_photos (
		id TEXT PRIMARY KEY, uploader_id INTEGER NOT NULL, filename TEXT NOT NULL,
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')));
	CREATE TABLE IF NOT EXISTS mahjong_admins (
		table_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
		created_at DATETIME NOT NULL DEFAULT (datetime('now', 'localtime')),
		PRIMARY KEY(table_id, user_id));
	`
	if _, err := s.db.conn.Exec(schema); err != nil {
		return err
	}
	for _, col := range []struct{ table, name, definition string }{
		{"mahjong_tables", "visibility", "TEXT NOT NULL DEFAULT 'public'"},
		{"mahjong_tables", "rules_json", "TEXT NOT NULL DEFAULT ''"},
		{"mahjong_games", "rules_json", "TEXT NOT NULL DEFAULT ''"},
		{"mahjong_games", "reviewed_by", "INTEGER"},
		{"mahjong_games", "reviewed_at", "DATETIME"},
		{"mahjong_game_scores", "busted", "INTEGER NOT NULL DEFAULT 0"},
		{"mahjong_claims", "snapshot", "TEXT NOT NULL DEFAULT ''"},
		{"mahjong_claims", "reviewed_by", "INTEGER"},
		{"mahjong_claims", "reviewed_at", "DATETIME"},
	} {
		if err := s.ensureColumn(col.table, col.name, col.definition); err != nil {
			return err
		}
	}
	_, err := s.db.conn.Exec("CREATE INDEX IF NOT EXISTS idx_mahjong_admins_user ON mahjong_admins(user_id, table_id)")
	return err
}

func (s *MahjongService) ensureColumn(table, name, definition string) error {
	rows, err := s.db.conn.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return err
	}
	found := false
	for rows.Next() {
		var cid int
		var colName, colType string
		var notNull, pk int
		var defaultValue interface{}
		if err := rows.Scan(&cid, &colName, &colType, &notNull, &defaultValue, &pk); err != nil {
			rows.Close()
			return err
		}
		if colName == name {
			found = true
		}
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if found {
		return nil
	}
	_, err = s.db.conn.Exec("ALTER TABLE " + table + " ADD COLUMN " + name + " " + definition)
	return err
}

func mahjongRandomID(bytes int) (string, error) {
	buf := make([]byte, bytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func (s *MahjongService) createUser(username, passwordHash string) (int64, error) {
	res, err := s.db.conn.Exec("INSERT INTO mahjong_users(username, username_key, password_hash) VALUES(?, ?, ?)", username, mahjongNameKey(username), passwordHash)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint") {
			return 0, errMahjongExists
		}
		return 0, err
	}
	return res.LastInsertId()
}

func (s *MahjongService) userByID(id int64) (*MahjongUser, string, error) {
	var u MahjongUser
	var mainID sql.NullInt64
	var mainName, mainRole sql.NullString
	var hash string
	err := s.db.conn.QueryRow(`SELECT u.id, u.username, u.password_hash, u.main_user_id, u.created_at,
		m.username, m.role FROM mahjong_users u LEFT JOIN users m ON m.id=u.main_user_id WHERE u.id=?`, id).
		Scan(&u.ID, &u.Username, &hash, &mainID, &u.CreatedAt, &mainName, &mainRole)
	if err != nil {
		return nil, "", err
	}
	if mainID.Valid {
		u.MainUserID = mainID.Int64
	}
	u.MainUsername, u.MainRole = mainName.String, mainRole.String
	u.SuperAdmin = u.MainRole == "admin"
	return &u, hash, nil
}

func (s *MahjongService) userByName(username string) (*MahjongUser, string, error) {
	var id int64
	if err := s.db.conn.QueryRow("SELECT id FROM mahjong_users WHERE username_key=?", mahjongNameKey(username)).Scan(&id); err != nil {
		return nil, "", err
	}
	return s.userByID(id)
}

func (s *MahjongService) createTable(owner *MahjongUser, name, visibility string, rule MahjongRule) (int64, string, error) {
	invite, err := mahjongRandomID(8)
	if err != nil {
		return 0, "", err
	}
	tx, err := s.db.conn.Begin()
	if err != nil {
		return 0, "", err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO mahjong_tables(name, invite_code, owner_id, visibility, rules_json)
		VALUES(?, ?, ?, ?, ?)`, name, invite, owner.ID, visibility, rule.JSON())
	if err != nil {
		return 0, "", err
	}
	tableID, _ := res.LastInsertId()
	if _, err := tx.Exec(`INSERT INTO mahjong_players(table_id, user_id, nickname, nickname_key, role, guest)
		VALUES(?, ?, ?, ?, 'member', 0)`, tableID, owner.ID, owner.Username, mahjongNameKey(owner.Username)); err != nil {
		return 0, "", err
	}
	return tableID, invite, tx.Commit()
}

func (s *MahjongService) playerForUser(tableID, userID int64) (*MahjongPlayer, error) {
	var p MahjongPlayer
	var uid sql.NullInt64
	var guest int
	err := s.db.conn.QueryRow(`SELECT id, table_id, user_id, nickname, role, guest, created_at
		FROM mahjong_players WHERE table_id=? AND user_id=?`, tableID, userID).
		Scan(&p.ID, &p.TableID, &uid, &p.Nickname, &p.Role, &guest, &p.CreatedAt)
	if err != nil {
		return nil, err
	}
	if uid.Valid {
		p.UserID = uid.Int64
	}
	p.Guest = guest != 0
	return &p, nil
}

func (s *MahjongService) tableOwner(tableID int64) (int64, error) {
	var id int64
	err := s.db.conn.QueryRow("SELECT owner_id FROM mahjong_tables WHERE id=?", tableID).Scan(&id)
	return id, err
}

func (s *MahjongService) isCommunityAdmin(tableID, userID int64, superAdmin bool) bool {
	if superAdmin {
		var exists int
		return s.db.conn.QueryRow("SELECT COUNT(*) FROM mahjong_tables WHERE id=?", tableID).Scan(&exists) == nil && exists > 0
	}
	owner, err := s.tableOwner(tableID)
	if err == nil && owner == userID {
		return true
	}
	var count int
	_ = s.db.conn.QueryRow("SELECT COUNT(*) FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, userID).Scan(&count)
	return count > 0
}

func (s *MahjongService) isTableOwner(tableID, userID int64) bool {
	owner, err := s.tableOwner(tableID)
	return err == nil && owner == userID
}

func (s *MahjongService) listTables(userID int64) ([]map[string]interface{}, error) {
	rows, err := s.db.conn.Query(`SELECT t.id, t.name, t.owner_id, t.visibility, t.created_at,
		(SELECT COUNT(*) FROM mahjong_games g WHERE g.table_id=t.id AND g.deleted_at IS NULL),
		(SELECT COUNT(*) FROM mahjong_players x WHERE x.table_id=t.id),
		CASE WHEN t.owner_id=? THEN 'creator' WHEN EXISTS(SELECT 1 FROM mahjong_admins a WHERE a.table_id=t.id AND a.user_id=?) THEN 'admin' ELSE 'participant' END
		FROM mahjong_tables t WHERE t.owner_id=?
		OR EXISTS(SELECT 1 FROM mahjong_admins a WHERE a.table_id=t.id AND a.user_id=?)
		OR EXISTS(SELECT 1 FROM mahjong_players p WHERE p.table_id=t.id AND p.user_id=?)
		OR EXISTS(SELECT 1 FROM mahjong_games g WHERE g.table_id=t.id AND g.created_by=?)
		ORDER BY t.created_at DESC`, userID, userID, userID, userID, userID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]map[string]interface{}, 0)
	for rows.Next() {
		var id, ownerID, games, players int64
		var name, visibility, createdAt, role string
		if err := rows.Scan(&id, &name, &ownerID, &visibility, &createdAt, &games, &players, &role); err != nil {
			return nil, err
		}
		out = append(out, map[string]interface{}{"id": id, "name": name, "owner_id": ownerID, "visibility": visibility,
			"created_at": createdAt, "role": role, "game_count": games, "player_count": players})
	}
	return out, rows.Err()
}

func (s *MahjongService) listCommunities(query string, viewer *MahjongUser) ([]map[string]interface{}, error) {
	rows, err := s.db.conn.Query(`SELECT t.id, t.name, t.visibility, t.created_at, u.username,
		(SELECT COUNT(*) FROM mahjong_games g WHERE g.table_id=t.id AND g.deleted_at IS NULL),
		(SELECT COUNT(*) FROM mahjong_players p WHERE p.table_id=t.id)
		FROM mahjong_tables t JOIN mahjong_users u ON u.id=t.owner_id ORDER BY t.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	q := mahjongNameKey(query)
	out := make([]map[string]interface{}, 0)
	for rows.Next() {
		var id, games, players int64
		var name, visibility, createdAt, creator string
		if err := rows.Scan(&id, &name, &visibility, &createdAt, &creator, &games, &players); err != nil {
			return nil, err
		}
		if q != "" && !strings.Contains(mahjongNameKey(name), q) && !strings.Contains(mahjongNameKey(creator), q) {
			continue
		}
		if viewer == nil || !viewer.SuperAdmin {
			if visibility != "public" && q == "" {
				continue
			}
		}
		out = append(out, map[string]interface{}{"id": id, "name": name, "visibility": visibility,
			"created_at": createdAt, "creator": creator, "game_count": games, "player_count": players})
		if len(out) >= 60 {
			break
		}
	}
	return out, rows.Err()
}

func (s *MahjongService) joinTable(tableID int64, invite string, user *MahjongUser) (*MahjongPlayer, int64, error) {
	var code string
	if err := s.db.conn.QueryRow("SELECT invite_code FROM mahjong_tables WHERE id=?", tableID).Scan(&code); err != nil {
		return nil, 0, err
	}
	if code != invite {
		return nil, 0, errors.New("邀请码不正确")
	}
	if p, err := s.playerForUser(tableID, user.ID); err == nil {
		return p, 0, nil
	}
	var guestID int64
	err := s.db.conn.QueryRow("SELECT id FROM mahjong_players WHERE table_id=? AND nickname_key=?", tableID, mahjongNameKey(user.Username)).Scan(&guestID)
	if err == nil {
		return nil, guestID, errors.New("社群已有同名玩家，可直接认领该游客成绩")
	}
	if err != sql.ErrNoRows {
		return nil, 0, err
	}
	if _, err := s.db.conn.Exec(`INSERT INTO mahjong_players(table_id, user_id, nickname, nickname_key, role, guest)
		VALUES(?, ?, ?, ?, 'member', 0)`, tableID, user.ID, user.Username, mahjongNameKey(user.Username)); err != nil {
		return nil, 0, err
	}
	p, err := s.playerForUser(tableID, user.ID)
	return p, 0, err
}

func (s *MahjongService) addGuest(tableID int64, nickname string) (int64, error) {
	var global int
	if err := s.db.conn.QueryRow("SELECT COUNT(*) FROM mahjong_users WHERE username_key=?", mahjongNameKey(nickname)).Scan(&global); err != nil || global > 0 {
		return 0, errors.New("该昵称属于注册账号，请通过昵称搜索选择，不能新建同名游客")
	}
	res, err := s.db.conn.Exec(`INSERT INTO mahjong_players(table_id, nickname, nickname_key, role, guest)
		VALUES(?, ?, ?, 'guest', 1)`, tableID, nickname, mahjongNameKey(nickname))
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint") {
			return 0, errors.New("该社群已有同名玩家")
		}
		return 0, err
	}
	return res.LastInsertId()
}

func (s *MahjongService) addRegisteredPlayer(tableID, registeredUserID int64) (int64, error) {
	u, _, err := s.userByID(registeredUserID)
	if err != nil {
		return 0, errors.New("注册账号不存在")
	}
	if p, err := s.playerForUser(tableID, u.ID); err == nil {
		return p.ID, nil
	}
	var conflictID int64
	var guest int
	err = s.db.conn.QueryRow("SELECT id, guest FROM mahjong_players WHERE table_id=? AND nickname_key=?", tableID, mahjongNameKey(u.Username)).Scan(&conflictID, &guest)
	if err == nil {
		if guest != 0 {
			return 0, errors.New("社群已有同名游客，请先由本人认领")
		}
		return conflictID, nil
	}
	res, err := s.db.conn.Exec(`INSERT INTO mahjong_players(table_id, user_id, nickname, nickname_key, role, guest)
		VALUES(?, ?, ?, ?, 'member', 0)`, tableID, u.ID, u.Username, mahjongNameKey(u.Username))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *MahjongService) loadTable(tableID int64, viewer *MahjongUser, gameType string) (*MahjongTable, error) {
	var t MahjongTable
	var rawRule string
	if err := s.db.conn.QueryRow("SELECT id, name, owner_id, visibility, rules_json, created_at FROM mahjong_tables WHERE id=?", tableID).
		Scan(&t.ID, &t.Name, &t.OwnerID, &t.Visibility, &rawRule, &t.CreatedAt); err != nil {
		return nil, err
	}
	rule, err := ParseMahjongRule(rawRule)
	if err != nil {
		rule = DefaultMahjongRule()
	}
	t.Rule = rule
	players, err := s.tablePlayers(tableID)
	if err != nil {
		return nil, err
	}
	t.Players = players
	t.Admins, err = s.tableAdmins(tableID)
	if err != nil {
		return nil, err
	}
	games, err := s.tableGames(tableID, false, gameType)
	if err != nil {
		return nil, err
	}
	t.Stats = mahjongStats(players, games)
	if len(games) > 100 {
		t.Games = games[:100]
	} else {
		t.Games = games
	}
	if viewer != nil {
		t.CanSubmit = true
		if p, err := s.playerForUser(tableID, viewer.ID); err == nil {
			t.MyPlayerID = p.ID
		}
		if viewer.SuperAdmin {
			t.MyRole = "super"
		} else if viewer.ID == t.OwnerID {
			t.MyRole = "creator"
		} else {
			for _, a := range t.Admins {
				if a.UserID == viewer.ID && a.Role == "admin" {
					t.MyRole = "admin"
				}
			}
		}
		t.CanManage = t.MyRole == "super" || t.MyRole == "creator" || t.MyRole == "admin"
		t.MyClaims, _ = s.listClaims(tableID, viewer.ID, false)
		if t.CanManage {
			t.PendingClaims, _ = s.listClaims(tableID, 0, true)
		}
	}
	return &t, nil
}

func (s *MahjongService) tableAdmins(tableID int64) ([]MahjongAdmin, error) {
	rows, err := s.db.conn.Query(`SELECT u.id, u.username, u.created_at FROM mahjong_tables t
		JOIN mahjong_users u ON u.id=t.owner_id WHERE t.id=?`, tableID)
	if err != nil {
		return nil, err
	}
	out := make([]MahjongAdmin, 0)
	if rows.Next() {
		var a MahjongAdmin
		if err := rows.Scan(&a.UserID, &a.Username, &a.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		a.Role = "creator"
		out = append(out, a)
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	adminRows, err := s.db.conn.Query(`SELECT a.user_id, u.username, a.created_at FROM mahjong_admins a
		JOIN mahjong_users u ON u.id=a.user_id WHERE a.table_id=? ORDER BY a.created_at, u.id`, tableID)
	if err != nil {
		return nil, err
	}
	defer adminRows.Close()
	for adminRows.Next() {
		var a MahjongAdmin
		if err := adminRows.Scan(&a.UserID, &a.Username, &a.CreatedAt); err != nil {
			return nil, err
		}
		a.Role = "admin"
		out = append(out, a)
	}
	return out, adminRows.Err()
}

func (s *MahjongService) updateCommunity(actor *MahjongUser, tableID int64, name, visibility string, rule MahjongRule) error {
	if !s.isCommunityAdmin(tableID, actor.ID, actor.SuperAdmin) {
		return errors.New("只有创建者或管理员可以修改社群")
	}
	if visibility != "public" && visibility != "searchable" {
		return errors.New("可见性只支持公开或搜索可见")
	}
	if err := rule.Validate(); err != nil {
		return err
	}
	_, err := s.db.conn.Exec("UPDATE mahjong_tables SET name=?, visibility=?, rules_json=? WHERE id=?", name, visibility, rule.JSON(), tableID)
	return err
}

func (s *MahjongService) changeAdmin(actor *MahjongUser, tableID int64, username string, add bool) error {
	ownerID, err := s.tableOwner(tableID)
	if err != nil {
		return errors.New("社群不存在")
	}
	if actor.ID != ownerID && !actor.SuperAdmin {
		return errors.New("只有创建者可以添加或移除管理员")
	}
	target, _, err := s.userByName(username)
	if err != nil {
		return errors.New("找不到该注册昵称")
	}
	if target.ID == ownerID {
		return errors.New("创建者无需再设为管理员")
	}
	if add {
		_, err = s.db.conn.Exec("INSERT OR IGNORE INTO mahjong_admins(table_id, user_id) VALUES(?, ?)", tableID, target.ID)
	} else {
		_, err = s.db.conn.Exec("DELETE FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, target.ID)
	}
	return err
}

func (s *MahjongService) tablePlayers(tableID int64) ([]MahjongPlayer, error) {
	rows, err := s.db.conn.Query(`SELECT p.id, p.table_id, p.user_id, p.nickname, p.role, p.guest, p.created_at,
		u.main_user_id, m.username FROM mahjong_players p LEFT JOIN mahjong_users u ON u.id=p.user_id
		LEFT JOIN users m ON m.id=u.main_user_id WHERE p.table_id=? ORDER BY p.id`, tableID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	players := make([]MahjongPlayer, 0)
	for rows.Next() {
		var p MahjongPlayer
		var uid, mainID sql.NullInt64
		var mainName sql.NullString
		var guest int
		if err := rows.Scan(&p.ID, &p.TableID, &uid, &p.Nickname, &p.Role, &guest, &p.CreatedAt, &mainID, &mainName); err != nil {
			return nil, err
		}
		if uid.Valid {
			p.UserID = uid.Int64
		}
		p.Guest, p.Bound = guest != 0, mainID.Valid
		p.MainUsername = mainName.String
		players = append(players, p)
	}
	return players, rows.Err()
}

func (s *MahjongService) searchPlayers(tableID int64, query string) ([]MahjongPlayerCandidate, error) {
	players, err := s.tablePlayers(tableID)
	if err != nil {
		return nil, err
	}
	q := mahjongNameKey(query)
	out := make([]MahjongPlayerCandidate, 0)
	keys := make(map[string]bool)
	for _, p := range players {
		key := mahjongNameKey(p.Nickname)
		keys[key] = true
		if q == "" || strings.Contains(key, q) {
			out = append(out, MahjongPlayerCandidate{ID: p.ID, UserID: p.UserID, Nickname: p.Nickname,
				Guest: p.Guest, InCommunity: true, Bound: p.Bound, MainUsername: p.MainUsername})
		}
	}
	if q == "" {
		return out, nil
	}
	rows, err := s.db.conn.Query(`SELECT u.id, u.username, u.main_user_id, m.username FROM mahjong_users u
		LEFT JOIN users m ON m.id=u.main_user_id ORDER BY u.id DESC LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var userID int64
		var username string
		var mid sql.NullInt64
		var mainName sql.NullString
		if err := rows.Scan(&userID, &username, &mid, &mainName); err != nil {
			return nil, err
		}
		key := mahjongNameKey(username)
		if keys[key] || !strings.Contains(key, q) {
			continue
		}
		out = append(out, MahjongPlayerCandidate{UserID: userID, Nickname: username, InCommunity: false,
			Bound: mid.Valid, MainUsername: mainName.String})
		keys[key] = true
		if len(out) >= 50 {
			break
		}
	}
	return out, rows.Err()
}

func (s *MahjongService) tableGames(tableID int64, includeDeleted bool, gameType string) ([]MahjongGame, error) {
	query := `SELECT g.id, g.table_id, g.game_type, g.played_at, g.photo, g.note, g.created_by, u.username,
		g.updated_by, up.username, g.revision, g.created_at, g.updated_at, g.rules_json,
		g.reviewed_by, ru.username, g.reviewed_at FROM mahjong_games g
		LEFT JOIN mahjong_users u ON u.id=g.created_by LEFT JOIN mahjong_users up ON up.id=g.updated_by
		LEFT JOIN mahjong_users ru ON ru.id=g.reviewed_by WHERE g.table_id=?`
	args := []interface{}{tableID}
	if !includeDeleted {
		query += " AND g.deleted_at IS NULL"
	}
	if gameType != "" {
		query += " AND g.game_type=?"
		args = append(args, gameType)
	}
	query += " ORDER BY g.played_at DESC, g.id DESC"
	rows, err := s.db.conn.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	games := make([]MahjongGame, 0)
	for rows.Next() {
		var g MahjongGame
		var creator, updater, reviewer sql.NullString
		var rawRule string
		var reviewedBy sql.NullInt64
		var reviewedAt sql.NullString
		if err := rows.Scan(&g.ID, &g.TableID, &g.GameType, &g.PlayedAt, &g.Photo, &g.Note, &g.CreatedBy, &creator,
			&g.UpdatedBy, &updater, &g.Revision, &g.CreatedAt, &g.UpdatedAt, &rawRule, &reviewedBy, &reviewer, &reviewedAt); err != nil {
			return nil, err
		}
		g.Creator, g.Updater, g.Reviewer = creator.String, updater.String, reviewer.String
		g.ReviewedBy, g.ReviewedAt = reviewedBy.Int64, reviewedAt.String
		g.Rule, _ = ParseMahjongRule(rawRule)
		g.Scores = make([]MahjongGameScore, 0, 4)
		games = append(games, g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	byID := make(map[int64]*MahjongGame, len(games))
	for i := range games {
		byID[games[i].ID] = &games[i]
	}
	scoreRows, err := s.db.conn.Query(`SELECT s.game_id, s.player_id, p.nickname, s.seat, s.score, s.rank, s.pt, s.busted
		FROM mahjong_game_scores s JOIN mahjong_games g ON g.id=s.game_id JOIN mahjong_players p ON p.id=s.player_id
		WHERE g.table_id=? ORDER BY s.game_id, s.seat`, tableID)
	if err != nil {
		return nil, err
	}
	defer scoreRows.Close()
	for scoreRows.Next() {
		var gameID int64
		var sc MahjongGameScore
		var busted int
		if err := scoreRows.Scan(&gameID, &sc.PlayerID, &sc.Nickname, &sc.Seat, &sc.Score, &sc.Rank, &sc.PT, &busted); err != nil {
			return nil, err
		}
		sc.Busted = busted != 0
		if g := byID[gameID]; g != nil {
			g.Scores = append(g.Scores, sc)
		}
	}
	return games, scoreRows.Err()
}

func mahjongStats(players []MahjongPlayer, games []MahjongGame) []MahjongPlayerStats {
	byID := make(map[int64]*MahjongPlayerStats, len(players))
	out := make([]MahjongPlayerStats, 0, len(players))
	for _, p := range players {
		out = append(out, MahjongPlayerStats{PlayerID: p.ID, Nickname: p.Nickname, Guest: p.Guest})
	}
	for i := range out {
		byID[out[i].PlayerID] = &out[i]
	}
	for _, g := range games {
		for _, sc := range g.Scores {
			st := byID[sc.PlayerID]
			if st == nil {
				continue
			}
			st.Games++
			st.TotalPT += sc.PT
			st.AverageRank += float64(sc.Rank)
			st.AverageScore += float64(sc.Score)
			if sc.Rank >= 1 && sc.Rank <= 4 {
				st.Ranks[sc.Rank-1]++
			}
		}
	}
	// 只保留至少有一局有效对局的牌友；0 局的账号（对局未提交成功或已被删除）不占排行榜位置。
	ranked := out
	out = make([]MahjongPlayerStats, 0, len(ranked))
	for i := range ranked {
		st := ranked[i]
		if st.Games == 0 {
			continue
		}
		n := float64(st.Games)
		st.AveragePT, st.AverageRank, st.AverageScore = st.TotalPT/n, st.AverageRank/n, st.AverageScore/n
		st.TopRate = float64(st.Ranks[0]) * 100 / n
		st.Top2Rate = float64(st.Ranks[0]+st.Ranks[1]) * 100 / n
		st.TotalPT = mathRound(st.TotalPT, 1e9)
		out = append(out, st)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if mathAbs(out[i].TotalPT-out[j].TotalPT) > 1e-8 {
			return out[i].TotalPT > out[j].TotalPT
		}
		if out[i].Games != out[j].Games {
			return out[i].Games > out[j].Games
		}
		return out[i].AverageRank < out[j].AverageRank
	})
	return out
}

func mathRound(v, precision float64) float64 {
	if v < 0 {
		return -float64(int64(-v*precision+0.5)) / precision
	}
	return float64(int64(v*precision+0.5)) / precision
}
func mathAbs(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

func (s *MahjongService) resolveGamePlayers(tx *sql.Tx, tableID int64, inputs []MahjongScoreInput) ([]MahjongScoreInput, error) {
	out := make([]MahjongScoreInput, len(inputs))
	copy(out, inputs)
	for i := range out {
		in := &out[i]
		if in.PlayerID > 0 {
			var count int
			if err := tx.QueryRow("SELECT COUNT(*) FROM mahjong_players WHERE id=? AND table_id=?", in.PlayerID, tableID).Scan(&count); err != nil || count == 0 {
				return nil, errors.New("所选牌友不在该社群中")
			}
			continue
		}
		if in.UserID > 0 {
			var username, key string
			if err := tx.QueryRow("SELECT username, username_key FROM mahjong_users WHERE id=?", in.UserID).Scan(&username, &key); err != nil {
				return nil, errors.New("所选注册牌友不存在")
			}
			var id, guest int64
			err := tx.QueryRow("SELECT id, guest FROM mahjong_players WHERE table_id=? AND (user_id=? OR nickname_key=?)", tableID, in.UserID, key).Scan(&id, &guest)
			if err == nil {
				if guest != 0 {
					return nil, fmt.Errorf("「%s」仍是游客，需本人先认领", username)
				}
				in.PlayerID = id
				continue
			}
			res, err := tx.Exec(`INSERT INTO mahjong_players(table_id, user_id, nickname, nickname_key, role, guest)
				VALUES(?, ?, ?, ?, 'member', 0)`, tableID, in.UserID, username, key)
			if err != nil {
				return nil, err
			}
			in.PlayerID, _ = res.LastInsertId()
			continue
		}
		name := strings.TrimSpace(in.NewGuest)
		if err := mahjongValidName(name, 1, 24, "游客昵称"); err != nil {
			return nil, errors.New("每家都需选择注册牌友，或填写新的游客昵称")
		}
		key := mahjongNameKey(name)
		var id, guest int64
		err := tx.QueryRow("SELECT id, guest FROM mahjong_players WHERE table_id=? AND nickname_key=?", tableID, key).Scan(&id, &guest)
		if err == nil {
			in.PlayerID = id
			continue
		}
		var global int
		if err := tx.QueryRow("SELECT COUNT(*) FROM mahjong_users WHERE username_key=?", key).Scan(&global); err != nil || global > 0 {
			return nil, fmt.Errorf("「%s」是注册昵称，请从搜索结果中选择", name)
		}
		res, err := tx.Exec(`INSERT INTO mahjong_players(table_id, nickname, nickname_key, role, guest)
			VALUES(?, ?, ?, 'guest', 1)`, tableID, name, key)
		if err != nil {
			return nil, err
		}
		in.PlayerID, _ = res.LastInsertId()
	}
	return out, nil
}

func (s *MahjongService) saveGame(user *MahjongUser, gameID, tableID int64, gameType, playedAt, photo, note string,
	inputs []MahjongScoreInput) (int64, error) {
	tx, err := s.db.conn.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var ownerID int64
	var rawRule string
	if err := tx.QueryRow("SELECT owner_id, rules_json FROM mahjong_tables WHERE id=?", tableID).Scan(&ownerID, &rawRule); err != nil {
		return 0, errors.New("社群不存在")
	}
	revision := 1
	var createdBy int64
	if gameID != 0 {
		var deleted sql.NullString
		if err := tx.QueryRow("SELECT created_by, revision, deleted_at, rules_json FROM mahjong_games WHERE id=? AND table_id=?", gameID, tableID).
			Scan(&createdBy, &revision, &deleted, &rawRule); err != nil || deleted.Valid {
			return 0, errors.New("对局不存在或已删除")
		}
		admin := user.SuperAdmin || user.ID == ownerID
		if !admin {
			var count int
			_ = tx.QueryRow("SELECT COUNT(*) FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, user.ID).Scan(&count)
			admin = count > 0
		}
		if !admin && user.ID != createdBy {
			return 0, errors.New("只有录入者或社群管理员可以修改对局")
		}
		revision++
	}
	rule, err := ParseMahjongRule(rawRule)
	if err != nil {
		return 0, errors.New("规则快照损坏，无法保存")
	}
	if !rule.Allows(gameType) {
		return 0, errors.New("该社群规则不允许此对局类型")
	}
	resolved, err := s.resolveGamePlayers(tx, tableID, inputs)
	if err != nil {
		return 0, err
	}
	scores, err := CalculateMahjongScoresWithRule(resolved, rule)
	if err != nil {
		return 0, err
	}
	if photo != "" {
		var count int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM mahjong_photos WHERE id=? AND
			(uploader_id=? OR id=(SELECT photo FROM mahjong_games WHERE id=?))`, photo, user.ID, gameID).Scan(&count); err != nil || count == 0 {
			return 0, errors.New("终局照片不存在或当前账号无权使用")
		}
	}
	if gameID == 0 {
		res, err := tx.Exec(`INSERT INTO mahjong_games(table_id, game_type, played_at, photo, note, created_by, updated_by, rules_json)
			VALUES(?, ?, ?, ?, ?, ?, ?, ?)`, tableID, gameType, playedAt, photo, note, user.ID, user.ID, rule.JSON())
		if err != nil {
			return 0, err
		}
		gameID, _ = res.LastInsertId()
	} else {
		if _, err := tx.Exec(`UPDATE mahjong_games SET game_type=?, played_at=?, photo=?, note=?, updated_by=?, revision=?, reviewed_by=NULL,
			reviewed_at=NULL, updated_at=datetime('now', 'localtime') WHERE id=?`, gameType, playedAt, photo, note, user.ID, revision, gameID); err != nil {
			return 0, err
		}
		if _, err := tx.Exec("DELETE FROM mahjong_game_scores WHERE game_id=?", gameID); err != nil {
			return 0, err
		}
	}
	for _, sc := range scores {
		if _, err := tx.Exec(`INSERT INTO mahjong_game_scores(game_id, seat, player_id, score, rank, pt, busted)
			VALUES(?, ?, ?, ?, ?, ?, ?)`, gameID, sc.Seat, sc.PlayerID, sc.Score, sc.Rank, sc.PT, sc.Busted); err != nil {
			return 0, err
		}
	}
	payload, _ := json.Marshal(map[string]interface{}{"id": gameID, "table_id": tableID, "game_type": gameType,
		"played_at": playedAt, "photo": photo, "note": note, "scores": scores, "rule": rule, "updated_by": user.ID})
	action := "create"
	if revision > 1 {
		action = "edit"
	}
	if _, err := tx.Exec(`INSERT INTO mahjong_game_revisions(game_id, revision, action, actor_id, payload)
		VALUES(?, ?, ?, ?, ?)`, gameID, revision, action, user.ID, string(payload)); err != nil {
		return 0, err
	}
	return gameID, tx.Commit()
}

func (s *MahjongService) deleteGame(user *MahjongUser, gameID int64) error {
	tx, err := s.db.conn.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var tableID, createdBy, ownerID int64
	var revision int
	var deleted sql.NullString
	if err := tx.QueryRow(`SELECT g.table_id, g.created_by, t.owner_id, g.revision, g.deleted_at FROM mahjong_games g
		JOIN mahjong_tables t ON t.id=g.table_id WHERE g.id=?`, gameID).Scan(&tableID, &createdBy, &ownerID, &revision, &deleted); err != nil || deleted.Valid {
		return errors.New("对局不存在或已删除")
	}
	admin := user.SuperAdmin || user.ID == ownerID
	if !admin {
		var count int
		_ = tx.QueryRow("SELECT COUNT(*) FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, user.ID).Scan(&count)
		admin = count > 0
	}
	if !admin && user.ID != createdBy {
		return errors.New("只有录入者或社群管理员可以删除对局")
	}
	var payload string
	if err := tx.QueryRow("SELECT payload FROM mahjong_game_revisions WHERE game_id=? ORDER BY revision DESC LIMIT 1", gameID).Scan(&payload); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE mahjong_games SET deleted_at=datetime('now', 'localtime'), updated_by=?, updated_at=datetime('now', 'localtime'),
		revision=revision+1 WHERE id=?`, user.ID, gameID); err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO mahjong_game_revisions(game_id, revision, action, actor_id, payload)
		VALUES(?, ?, 'delete', ?, ?)`, gameID, revision+1, user.ID, payload)
	return tx.Commit()
}

// deleteGuest removes a guest identity from a community. A guest that already
// appears in active games can only be removed together with those games: the
// games are soft-deleted (and recorded in their revision history) so no other
// player keeps a result against a vanished identity. The returned count is the
// number of active games that involve the guest, or were deleted when
// clearGames is true.
func (s *MahjongService) deleteGuest(actor *MahjongUser, tableID, playerID int64, clearGames bool) (int, error) {
	tx, err := s.db.conn.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var ownerID int64
	if err := tx.QueryRow("SELECT owner_id FROM mahjong_tables WHERE id=?", tableID).Scan(&ownerID); err != nil {
		return 0, errors.New("社群不存在")
	}
	admin := actor.SuperAdmin || actor.ID == ownerID
	if !admin {
		var count int
		_ = tx.QueryRow("SELECT COUNT(*) FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, actor.ID).Scan(&count)
		admin = count > 0
	}
	if !admin {
		return 0, errors.New("只有社群管理员可以清除游客")
	}
	var guest int
	if err := tx.QueryRow("SELECT guest FROM mahjong_players WHERE id=? AND table_id=?", playerID, tableID).Scan(&guest); err != nil {
		return 0, errors.New("游客身份不存在")
	}
	if guest == 0 {
		return 0, errors.New("只能清除游客身份，注册账号不能删除")
	}
	rows, err := tx.Query(`SELECT g.id, g.revision, r.payload FROM mahjong_games g
		JOIN mahjong_game_scores s ON s.game_id=g.id
		LEFT JOIN mahjong_game_revisions r ON r.game_id=g.id
			AND r.revision=(SELECT MAX(revision) FROM mahjong_game_revisions WHERE game_id=g.id)
		WHERE s.player_id=? AND g.deleted_at IS NULL ORDER BY g.id`, playerID)
	if err != nil {
		return 0, err
	}
	type guestGame struct {
		id       int64
		revision int
		payload  sql.NullString
	}
	var games []guestGame
	for rows.Next() {
		var g guestGame
		if err := rows.Scan(&g.id, &g.revision, &g.payload); err != nil {
			rows.Close()
			return 0, err
		}
		games = append(games, g)
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}
	if len(games) > 0 && !clearGames {
		return len(games), fmt.Errorf("该游客还有 %d 局对局记录，清除游客需同时清除这些对局", len(games))
	}
	for _, g := range games {
		payload := g.payload.String
		if !g.payload.Valid {
			payload = "{}"
		}
		if _, err := tx.Exec(`UPDATE mahjong_games SET deleted_at=datetime('now', 'localtime'), updated_by=?,
			updated_at=datetime('now', 'localtime'), revision=revision+1 WHERE id=?`, actor.ID, g.id); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`INSERT INTO mahjong_game_revisions(game_id, revision, action, actor_id, payload)
			VALUES(?, ?, 'delete', ?, ?)`, g.id, g.revision+1, actor.ID, payload); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec("DELETE FROM mahjong_claims WHERE player_id=?", playerID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec("DELETE FROM mahjong_players WHERE id=? AND table_id=?", playerID, tableID); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(games), nil
}

func (s *MahjongService) reviewGame(user *MahjongUser, gameID int64, reviewed bool) error {
	var tableID int64
	if err := s.db.conn.QueryRow("SELECT table_id FROM mahjong_games WHERE id=? AND deleted_at IS NULL", gameID).Scan(&tableID); err != nil {
		return errors.New("对局不存在")
	}
	if !s.isCommunityAdmin(tableID, user.ID, user.SuperAdmin) {
		return errors.New("只有社群管理员可以核查对局")
	}
	var err error
	if reviewed {
		_, err = s.db.conn.Exec("UPDATE mahjong_games SET reviewed_by=?, reviewed_at=datetime('now', 'localtime') WHERE id=?", user.ID, gameID)
	} else {
		_, err = s.db.conn.Exec("UPDATE mahjong_games SET reviewed_by=NULL, reviewed_at=NULL WHERE id=?", gameID)
	}
	return err
}

func (s *MahjongService) gameHistory(gameID int64) ([]MahjongRevision, error) {
	rows, err := s.db.conn.Query(`SELECT r.id, r.game_id, r.revision, r.action, u.username, r.payload, r.created_at
		FROM mahjong_game_revisions r LEFT JOIN mahjong_users u ON u.id=r.actor_id WHERE r.game_id=? ORDER BY r.revision DESC`, gameID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MahjongRevision, 0)
	for rows.Next() {
		var r MahjongRevision
		var actor sql.NullString
		var payload string
		if err := rows.Scan(&r.ID, &r.GameID, &r.Revision, &r.Action, &actor, &payload, &r.CreatedAt); err != nil {
			return nil, err
		}
		r.Actor, r.Payload = actor.String, json.RawMessage(payload)
		out = append(out, r)
	}
	return out, rows.Err()
}

type mahjongPlayerSnapshot struct {
	ID          int64  `json:"id"`
	UserID      int64  `json:"user_id,omitempty"`
	Nickname    string `json:"nickname"`
	NicknameKey string `json:"nickname_key"`
	Role        string `json:"role"`
	Guest       bool   `json:"guest"`
}
type mahjongClaimSnapshot struct {
	Guest        mahjongPlayerSnapshot  `json:"guest"`
	Existing     *mahjongPlayerSnapshot `json:"existing,omitempty"`
	GuestGameIDs []int64                `json:"guest_game_ids"`
}

func snapshotPlayer(row *sql.Row) (mahjongPlayerSnapshot, error) {
	var p mahjongPlayerSnapshot
	var uid sql.NullInt64
	var guest int
	err := row.Scan(&p.ID, &uid, &p.Nickname, &p.NicknameKey, &p.Role, &guest)
	if uid.Valid {
		p.UserID = uid.Int64
	}
	p.Guest = guest != 0
	return p, err
}

func (s *MahjongService) requestClaim(tableID, playerID, userID int64) (int64, error) {
	tx, err := s.db.conn.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	guest, err := snapshotPlayer(tx.QueryRow(`SELECT id, user_id, nickname, nickname_key, role, guest FROM mahjong_players WHERE id=? AND table_id=?`, playerID, tableID))
	if err != nil || !guest.Guest {
		return 0, errors.New("只能认领尚未关联账号的游客牌友")
	}
	var username string
	if err := tx.QueryRow("SELECT username FROM mahjong_users WHERE id=?", userID).Scan(&username); err != nil {
		return 0, err
	}
	rows, err := tx.Query("SELECT game_id FROM mahjong_game_scores WHERE player_id=?", playerID)
	if err != nil {
		return 0, err
	}
	gameIDs := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		gameIDs = append(gameIDs, id)
	}
	if err := rows.Close(); err != nil {
		return 0, err
	}
	snap := mahjongClaimSnapshot{Guest: guest, GuestGameIDs: gameIDs}
	existing, existingErr := snapshotPlayer(tx.QueryRow(`SELECT id, user_id, nickname, nickname_key, role, guest FROM mahjong_players WHERE table_id=? AND user_id=?`, tableID, userID))
	if existingErr == nil && existing.ID != guest.ID {
		snap.Existing = &existing
		var conflicts int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM mahjong_game_scores a JOIN mahjong_game_scores b ON a.game_id=b.game_id
			WHERE a.player_id=? AND b.player_id=?`, guest.ID, existing.ID).Scan(&conflicts); err != nil || conflicts > 0 {
			return 0, errors.New("游客和账号已同时出现在同一局，请先由管理员修正重复数据")
		}
		if _, err := tx.Exec("UPDATE mahjong_game_scores SET player_id=? WHERE player_id=?", guest.ID, existing.ID); err != nil {
			return 0, err
		}
		if _, err := tx.Exec("DELETE FROM mahjong_players WHERE id=?", existing.ID); err != nil {
			return 0, err
		}
	} else if existingErr != nil && existingErr != sql.ErrNoRows {
		return 0, existingErr
	}
	if _, err := tx.Exec(`UPDATE mahjong_players SET user_id=?, nickname=?, nickname_key=?, guest=0, role='member' WHERE id=?`,
		userID, username, mahjongNameKey(username), guest.ID); err != nil {
		return 0, err
	}
	rawSnap, _ := json.Marshal(snap)
	res, err := tx.Exec(`INSERT INTO mahjong_claims(table_id, player_id, user_id, status, resolved_at, snapshot)
		VALUES(?, ?, ?, 'approved', datetime('now', 'localtime'), ?)`, tableID, playerID, userID, string(rawSnap))
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	return id, tx.Commit()
}

func (s *MahjongService) listClaims(tableID, userID int64, forAdmin bool) ([]MahjongClaim, error) {
	query := `SELECT c.id, c.table_id, c.player_id, p.nickname, c.user_id, u.username, c.status, c.created_at, c.snapshot
		FROM mahjong_claims c JOIN mahjong_players p ON p.id=c.player_id JOIN mahjong_users u ON u.id=c.user_id WHERE c.table_id=?`
	args := []interface{}{tableID}
	if !forAdmin {
		query += " AND c.user_id=?"
		args = append(args, userID)
	}
	query += " ORDER BY c.id DESC LIMIT 30"
	rows, err := s.db.conn.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MahjongClaim, 0)
	for rows.Next() {
		var c MahjongClaim
		var rawSnap string
		if err := rows.Scan(&c.ID, &c.TableID, &c.PlayerID, &c.Nickname, &c.UserID, &c.Username, &c.Status, &c.CreatedAt, &rawSnap); err != nil {
			return nil, err
		}
		var snap mahjongClaimSnapshot
		if json.Unmarshal([]byte(rawSnap), &snap) == nil {
			c.OriginalNickname = snap.Guest.Nickname
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *MahjongService) revokeClaim(actor *MahjongUser, claimID int64) error {
	tx, err := s.db.conn.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var tableID, playerID, userID, ownerID int64
	var rawSnap string
	if err := tx.QueryRow(`SELECT c.table_id, c.player_id, c.user_id, c.snapshot, t.owner_id FROM mahjong_claims c
		JOIN mahjong_tables t ON t.id=c.table_id WHERE c.id=? AND c.status='approved'`, claimID).
		Scan(&tableID, &playerID, &userID, &rawSnap, &ownerID); err != nil {
		return errors.New("认领记录不存在或已撤销")
	}
	admin := actor.SuperAdmin || actor.ID == ownerID
	if !admin {
		var count int
		_ = tx.QueryRow("SELECT COUNT(*) FROM mahjong_admins WHERE table_id=? AND user_id=?", tableID, actor.ID).Scan(&count)
		admin = count > 0
	}
	if !admin {
		return errors.New("只有社群管理员可以撤销认领")
	}
	var snap mahjongClaimSnapshot
	if err := json.Unmarshal([]byte(rawSnap), &snap); err != nil || snap.Guest.ID != playerID {
		return errors.New("认领快照损坏，无法自动撤销")
	}
	var currentUser int64
	if err := tx.QueryRow("SELECT user_id FROM mahjong_players WHERE id=?", playerID).Scan(&currentUser); err != nil || currentUser != userID {
		return errors.New("玩家归属已变化，无法撤销这条旧认领")
	}
	if _, err := tx.Exec(`UPDATE mahjong_players SET user_id=NULL, nickname=?, nickname_key=?, role=?, guest=1 WHERE id=?`,
		snap.Guest.Nickname, snap.Guest.NicknameKey, snap.Guest.Role, playerID); err != nil {
		return err
	}
	originalGames := make(map[int64]bool, len(snap.GuestGameIDs))
	for _, id := range snap.GuestGameIDs {
		originalGames[id] = true
	}
	rows, err := tx.Query("SELECT game_id FROM mahjong_game_scores WHERE player_id=?", playerID)
	if err != nil {
		return err
	}
	moveGames := make([]int64, 0)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		if !originalGames[id] {
			moveGames = append(moveGames, id)
		}
	}
	if err := rows.Close(); err != nil {
		return err
	}
	var registeredID int64
	if snap.Existing != nil {
		registeredID = snap.Existing.ID
		var uid interface{}
		if snap.Existing.UserID != 0 {
			uid = snap.Existing.UserID
		}
		if _, err := tx.Exec(`INSERT INTO mahjong_players(id, table_id, user_id, nickname, nickname_key, role, guest)
			VALUES(?, ?, ?, ?, ?, ?, ?)`, snap.Existing.ID, tableID, uid, snap.Existing.Nickname, snap.Existing.NicknameKey, snap.Existing.Role, snap.Existing.Guest); err != nil {
			return err
		}
	} else if len(moveGames) > 0 {
		var username string
		if err := tx.QueryRow("SELECT username FROM mahjong_users WHERE id=?", userID).Scan(&username); err != nil {
			return err
		}
		res, err := tx.Exec(`INSERT INTO mahjong_players(table_id, user_id, nickname, nickname_key, role, guest)
			VALUES(?, ?, ?, ?, 'member', 0)`, tableID, userID, username, mahjongNameKey(username))
		if err != nil {
			return err
		}
		registeredID, _ = res.LastInsertId()
	}
	if registeredID > 0 {
		for _, gameID := range moveGames {
			if _, err := tx.Exec("UPDATE mahjong_game_scores SET player_id=? WHERE game_id=? AND player_id=?", registeredID, gameID, playerID); err != nil {
				return err
			}
		}
	}
	_, err = tx.Exec(`UPDATE mahjong_claims SET status='revoked', reviewed_by=?, reviewed_at=datetime('now', 'localtime') WHERE id=?`, actor.ID, claimID)
	return tx.Commit()
}

func (s *MahjongService) personalStats(userID int64) (map[string]interface{}, error) {
	players, err := s.db.conn.Query("SELECT id FROM mahjong_players WHERE user_id=?", userID)
	if err != nil {
		return nil, err
	}
	ids := make([]int64, 0)
	for players.Next() {
		var id int64
		if err := players.Scan(&id); err != nil {
			players.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	players.Close()
	if len(ids) == 0 {
		return map[string]interface{}{"games": 0, "total_pt": 0, "average_rank": 0, "tables": 0}, nil
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]interface{}, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	var games, tables int
	var totalPT, avgRank float64
	err = s.db.conn.QueryRow(fmt.Sprintf(`SELECT COUNT(*), COALESCE(SUM(s.pt), 0), COALESCE(AVG(s.rank), 0), COUNT(DISTINCT g.table_id)
		FROM mahjong_game_scores s JOIN mahjong_games g ON g.id=s.game_id WHERE g.deleted_at IS NULL AND s.player_id IN (%s)`, placeholders), args...).
		Scan(&games, &totalPT, &avgRank, &tables)
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{"games": games, "total_pt": totalPT, "average_rank": avgRank, "tables": tables}, nil
}

func mahjongNowLocal() string { return time.Now().Format("2006-01-02T15:04:05") }
