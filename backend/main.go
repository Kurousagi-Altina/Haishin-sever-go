package main

import (
	"log"
	"net/http"
	"os"
	"strings"
)

func main() {
	cfg := LoadConfig()

	db, err := NewDB(cfg.DBPath)
	if err != nil {
		log.Fatalf("Failed to open database: %v", err)
	}
	defer db.Close()
	log.Printf("[DB] SQLite connected: %s", cfg.DBPath)

	zlm := NewZLMClient(cfg.ZLMBaseURL, cfg.ZLMSecret)
	tm := NewTokenManager(cfg.TokenExpiryDuration())

	handler := NewHandler(cfg, db, zlm, tm)

	// Ensure download directory exists
	if err := os.MkdirAll(cfg.DownloadDir, 0755); err != nil {
		log.Fatalf("Failed to create download directory %s: %v", cfg.DownloadDir, err)
	}

	// Remove stale .part files left by interrupted uploads
	cleanupPartialUploads(cfg.DownloadDir)

	// Ensure video directory exists
	if err := os.MkdirAll(cfg.VideoDir, 0755); err != nil {
		log.Fatalf("Failed to create video directory %s: %v", cfg.VideoDir, err)
	}

	tabletop, err := NewTabletop(cfg.TabletopDir, db, tm)
	if err != nil {
		log.Fatalf("Failed to init tabletop directory %s: %v", cfg.TabletopDir, err)
	}
	tabletop.LoadRules(dndInit(cfg.DndDir, cfg.RulesDir, cfg.TabletopDir)) // DnD 资源文件夹（dnd_store.go），规则库在 dnd/rules

	mahjong, err := NewMahjong(cfg, db)
	if err != nil {
		log.Fatalf("Failed to init mahjong directory %s: %v", cfg.MahjongDir, err)
	}

	mux := http.NewServeMux()

	// Public routes
	mux.HandleFunc("/api/verify", handler.HandleVerify)
	mux.HandleFunc("/api/register", handler.HandleRegister)
	mux.HandleFunc("/api/login", handler.HandleLogin)
	mahjong.RegisterRoutes(mux)

	// Protected routes (any valid token)
	protected := http.NewServeMux()
	protected.HandleFunc("/api/me", handler.HandleMe)
	protected.HandleFunc("/api/change-password", handler.HandleChangePassword)
	protected.HandleFunc("/api/streams", handler.HandleStreams)
	protected.HandleFunc("/api/stream-url", handler.HandleStreamURL)
	protected.HandleFunc("/api/cloud/list", handler.HandleCloudList)
	protected.HandleFunc("/api/cloud/upload", handler.HandleCloudUpload)
	protected.HandleFunc("/api/cloud/mkdir", handler.HandleCloudMkdir)
	protected.HandleFunc("/api/cloud/delete", handler.HandleCloudDelete)
	protected.HandleFunc("/api/cloud/move", handler.HandleCloudMove)
	protected.HandleFunc("/api/cloud/space", handler.HandleCloudSpace)
	protected.HandleFunc("/api/vod/list", handler.HandleVodList)
	protected.HandleFunc("/api/vod/play", handler.HandleVodPlay)
	protected.HandleFunc("/api/tabletop/rooms", tabletop.HandleRooms)
	protected.HandleFunc("/api/tabletop/op", tabletop.HandleOp)
	protected.HandleFunc("/api/tabletop/upload", tabletop.HandleUpload)
	protected.HandleFunc("/api/tabletop/thumb", tabletop.HandleThumb)
	protected.HandleFunc("/api/tabletop/import", tabletop.HandleImport)
	protected.HandleFunc("/api/tabletop/charsheet", tabletop.HandleCharSheet)
	protected.HandleFunc("/api/tabletop/carry", tabletop.HandleCarry)
	protected.HandleFunc("/api/tabletop/5e/search", tabletop.Handle5eSearch)
	protected.HandleFunc("/api/tabletop/5e/page", tabletop.Handle5ePage)
	protected.HandleFunc("/api/tabletop/5e/bestiary", tabletop.HandleBestiary)
	protected.HandleFunc("/api/tabletop/5e/deploy", tabletop.HandleDeploy)
	protected.HandleFunc("/api/tabletop/5e/rules", tabletop.HandleRules)
	protected.HandleFunc("/api/tabletop/5e/mirror", tabletop.HandleDndMirror) // DnD 资源文件夹：一次下载全部（管理员，dnd_mirror.go）
	protected.HandleFunc("/api/dice/roll", handler.HandleDiceRoll)
	protected.HandleFunc("/api/dice/rolls", handler.HandleDiceRolls)
	protected.HandleFunc("/api/dice/clear", handler.HandleDiceClear)
	protected.HandleFunc("/api/dice/rooms", handler.HandleDiceRooms)
	protected.HandleFunc("/api/dice/presets", handler.HandleDicePresets)

	mux.Handle("/api/me", AuthMiddleware(tm)(protected))
	mux.Handle("/api/change-password", AuthMiddleware(tm)(protected))
	mux.Handle("/api/streams", AuthMiddleware(tm)(protected))
	mux.Handle("/api/stream-url", AuthMiddleware(tm)(protected))
	mux.Handle("/api/cloud/list", AuthMiddleware(tm)(protected))
	mux.HandleFunc("/api/cloud/download", handler.HandleCloudDownload)
	mux.Handle("/api/cloud/upload", AuthMiddleware(tm)(protected))
	mux.Handle("/api/cloud/mkdir", AuthMiddleware(tm)(protected))
	mux.Handle("/api/cloud/delete", AuthMiddleware(tm)(protected))
	mux.Handle("/api/cloud/move", AuthMiddleware(tm)(protected))
	mux.Handle("/api/cloud/space", AuthMiddleware(tm)(protected))
	mux.Handle("/api/vod/list", AuthMiddleware(tm)(protected))
	mux.Handle("/api/vod/play", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/rooms", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/op", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/upload", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/thumb", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/import", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/charsheet", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/carry", AuthMiddleware(tm)(protected))
	mux.Handle("/api/tabletop/5e/", AuthMiddleware(tm)(protected))
	// SSE / export / images can't set headers — they validate ?token= themselves
	mux.HandleFunc("/api/tabletop/events", tabletop.HandleEvents)
	mux.HandleFunc("/api/tabletop/export", tabletop.HandleExport)
	mux.HandleFunc("/tabletop-assets/", tabletop.HandleAsset)
	mux.Handle("/api/dice/", AuthMiddleware(tm)(protected))

	// Admin routes (admin token required)
	admin := http.NewServeMux()
	admin.HandleFunc("/api/admin/stats", handler.HandleAdminStats)
	admin.HandleFunc("/api/admin/visitors", handler.HandleAdminVisitors)
	admin.HandleFunc("/api/admin/auth-attempts", handler.HandleAdminAuthAttempts)
	admin.HandleFunc("/api/admin/stream-views", handler.HandleAdminStreamViews)
	admin.HandleFunc("/api/admin/users", handler.HandleAdminUsers)
	admin.HandleFunc("/api/admin/pending-users", handler.HandleAdminPendingUsers)
	admin.HandleFunc("/api/admin/approve-user", handler.HandleAdminApproveUser)
	admin.HandleFunc("/api/admin/reject-user", handler.HandleAdminRejectUser)
	admin.HandleFunc("/api/admin/users/", handler.HandleAdminDeleteUser)
	admin.HandleFunc("/api/admin/change-password", handler.HandleAdminChangePassword)
	admin.HandleFunc("/api/admin/reset-password", handler.HandleAdminResetPassword)

	// admin = AuthMiddleware + AdminMiddleware
	adminStack := AuthMiddleware(tm)(AdminMiddleware(admin))
	mux.Handle("/api/admin/", adminStack)

	// Game (WASM) — COOP/COEP headers scoped to this sub-route only
	// Games are organized as subdirectories under GameDir (e.g. game/doom/, game/quake/).
	// Access via /game/<name>/ — adding a new game just means creating its subdirectory.
	gameFS := http.FileServer(http.Dir(cfg.GameDir))
	mux.Handle("/game/", http.StripPrefix("/game/", gameHeaders(gameFS)))

	// Static video files (direct MP4 serving)
	videoFS := http.FileServer(http.Dir(cfg.VideoDir))
	mux.Handle("/videos/", http.StripPrefix("/videos/", videoFS))

	// Static files (frontend)
	fs := http.FileServer(http.Dir(cfg.StaticDir))
	ttStaticDir = cfg.StaticDir
	// 页面（.html / 目录）不让浏览器缓存：部署后打开就是新版本；JS / CSS 靠 ?v= 换版本
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p := r.URL.Path; strings.HasSuffix(p, ".html") || strings.HasSuffix(p, "/") {
			w.Header().Set("Cache-Control", "no-cache")
		}
		fs.ServeHTTP(w, r)
	}))

	// Apply global middleware
	var app http.Handler = mux
	app = enableCORS(app)
	app = loggingMiddleware(app)

	log.Printf("[SERVER] starting on %s", cfg.ServerAddr)
	log.Printf("[SERVER] ZLM upstream: %s", cfg.ZLMBaseURL)
	if err := http.ListenAndServe(cfg.ServerAddr, app); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}
