package main

import (
	"encoding/json"
	"log"
	"os"
	"strconv"
	"time"
)

type Config struct {
	ServerAddr         string `json:"server_addr"`
	ZLMBaseURL         string `json:"zlm_base_url"`
	ZLMSecret          string `json:"zlm_secret"`
	AdminPassword      string `json:"admin_password"`
	DBPath             string `json:"db_path"`
	StaticDir          string `json:"static_dir"`
	TokenExpiry        string `json:"token_expiry"` // stored as string for JSON friendliness
	DownloadDir        string `json:"download_dir"`
	GameDir            string `json:"game_dir"`
	VideoDir           string `json:"video_dir"`
	CloudUploadMinRole string `json:"cloud_upload_min_role"` // "admin", "user", or "door"
	TabletopDir        string `json:"tabletop_dir"`
	MahjongDir         string `json:"mahjong_dir"`    // 独立麻将积分站：终局照片等数据
	RulesDir           string `json:"rules_dir"`      // 旧的规则库位置（data/5e）：dnd/rules 不存在时启动会把它搬过去
	DndDir             string `json:"dnd_dir"`        // DnD 资源文件夹：rules/ 规则库、5etools/ 怪物数据与头像、bqs/ 不全书页面（dnd_store.go）
	NotifySendKey      string `json:"notify_sendkey"` // Server酱 Turbo 的 SendKey，留空则关闭注册通知
}

func (c *Config) TokenExpiryDuration() time.Duration {
	d, err := time.ParseDuration(c.TokenExpiry)
	if err != nil {
		// try as seconds (e.g. "259200")
		if secs, e2 := strconv.ParseInt(c.TokenExpiry, 10, 64); e2 == nil {
			return time.Duration(secs) * time.Second
		}
		return 72 * time.Hour
	}
	return d
}

func LoadConfig() *Config {
	cfg := &Config{
		ServerAddr:         ":80",
		ZLMBaseURL:         "http://47.96.99.181:8080",
		ZLMSecret:          "035c73f7-bb6b-4889-a715-d9eb2d1925cc",
		AdminPassword:      "114514",
		DBPath:             "./data.db",
		StaticDir:          "../www",
		TokenExpiry:        "72h",
		DownloadDir:        "../userdata/download",
		GameDir:            "../game",
		VideoDir:           "../userdata/videos",
		CloudUploadMinRole: "user",
		TabletopDir:        "../userdata/tabletop",
		MahjongDir:         "../userdata/mahjong",
		RulesDir:           "../data/5e",
		DndDir:             "../dnd",
	}

	// 1. Load from config.json, or create it on first run
	if f, err := os.Open("config.json"); err == nil {
		defer f.Close()
		if err := json.NewDecoder(f).Decode(cfg); err != nil {
			log.Printf("[CONFIG] failed to parse config.json: %v, using defaults", err)
		} else {
			log.Printf("[CONFIG] loaded config.json")
		}
	} else {
		// config.json not found — create one with defaults
		if f, err := os.Create("config.json"); err == nil {
			enc := json.NewEncoder(f)
			enc.SetIndent("", "  ")
			enc.Encode(cfg)
			f.Close()
			log.Printf("[CONFIG] created config.json with defaults")
		} else {
			log.Printf("[CONFIG] could not create config.json: %v", err)
		}
	}

	// 2. Environment variables override config file values
	if v := os.Getenv("SERVER_ADDR"); v != "" {
		cfg.ServerAddr = v
	}
	if v := os.Getenv("ZLM_BASE_URL"); v != "" {
		cfg.ZLMBaseURL = v
	}
	if v := os.Getenv("ZLM_SECRET"); v != "" {
		cfg.ZLMSecret = v
	}
	if v := os.Getenv("ADMIN_PASSWORD"); v != "" {
		cfg.AdminPassword = v
	}
	if v := os.Getenv("DB_PATH"); v != "" {
		cfg.DBPath = v
	}
	if v := os.Getenv("STATIC_DIR"); v != "" {
		cfg.StaticDir = v
	}
	if v := os.Getenv("TOKEN_EXPIRY"); v != "" {
		cfg.TokenExpiry = v
	}
	if v := os.Getenv("DOWNLOAD_DIR"); v != "" {
		cfg.DownloadDir = v
	}
	if v := os.Getenv("GAME_DIR"); v != "" {
		cfg.GameDir = v
	}
	if v := os.Getenv("VIDEO_DIR"); v != "" {
		cfg.VideoDir = v
	}
	if v := os.Getenv("CLOUD_UPLOAD_MIN_ROLE"); v != "" {
		cfg.CloudUploadMinRole = v
	}
	if v := os.Getenv("TABLETOP_DIR"); v != "" {
		cfg.TabletopDir = v
	}
	if v := os.Getenv("MAHJONG_DIR"); v != "" {
		cfg.MahjongDir = v
	}
	if v := os.Getenv("RULES_DIR"); v != "" {
		cfg.RulesDir = v
	}
	if v := os.Getenv("DND_DIR"); v != "" {
		cfg.DndDir = v
	}
	if cfg.DndDir == "" {
		cfg.DndDir = "../dnd"
	}
	if v := os.Getenv("NOTIFY_SENDKEY"); v != "" {
		cfg.NotifySendKey = v
	}

	return cfg
}
