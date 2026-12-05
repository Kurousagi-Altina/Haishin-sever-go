package main

// 把 5etools 镜像（5e.kiwee.top）里跑团要用的东西一次全部下载到服务器的 DnD 文件夹（dnd/5etools/）：
// 怪物数据（每本书的 bestiary / fluff 文件、书名表）、所有怪物的棋子头像、立绘。已经有的跳过，
// 可以随时停止、下次接着下。只有管理员能启动。
//
//   GET  /api/tabletop/5e/mirror                   → 进度 + 各子文件夹大小（管理员）
//   POST /api/tabletop/5e/mirror {"action":"start"} / {"action":"stop"}

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type dndMirrorJob struct {
	mu       sync.Mutex
	Running  bool      `json:"running"`
	Phase    string    `json:"phase"`
	Done     int       `json:"done"`
	Total    int       `json:"total"`
	Got      int       `json:"got"`  // 这次新下载的
	Have     int       `json:"have"` // 本来就有的
	Fail     int       `json:"fail"`
	Tokens   int       `json:"tokens"` // 头像总数
	Arts     int       `json:"arts"`   // 立绘总数
	Bytes    int64     `json:"bytes"`
	Started  time.Time `json:"started"`
	Finished time.Time `json:"finished"`
	Err      string    `json:"err,omitempty"`
	Failed   []string  `json:"failed,omitempty"` // 前 30 个失败的路径
	stop     bool

	sizeAt time.Time
	sizes  map[string]interface{}
}

var dndMirror = &dndMirrorJob{}

func (t *Tabletop) HandleDndMirror(w http.ResponseWriter, r *http.Request) {
	info := getTokenInfo(r)
	if info.Role != "admin" {
		writeJSON(w, http.StatusForbidden, map[string]interface{}{"error": "只有管理员可以管理服务器资源"})
		return
	}
	t.kiweeInit()
	if r.Method == http.MethodPost {
		var req struct {
			Action string `json:"action"`
		}
		json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&req)
		dndMirror.mu.Lock()
		switch req.Action {
		case "start":
			if !dndMirror.Running {
				j := dndMirror // 逐个字段清零（整个结构体覆盖会把正锁着的 mu 也换掉）
				j.Running, j.Phase, j.Started, j.Finished = true, "准备", time.Now(), time.Time{}
				j.Done, j.Total, j.Got, j.Have, j.Fail, j.Bytes, j.Err, j.Failed, j.stop = 0, 0, 0, 0, 0, 0, "", nil, false
				j.Tokens, j.Arts = 0, 0
				go dndMirrorRun()
			}
		case "stop":
			dndMirror.stop = true
		}
		dndMirror.mu.Unlock()
	}
	dndMirror.mu.Lock()
	st := map[string]interface{}{
		"running": dndMirror.Running, "phase": dndMirror.Phase, "done": dndMirror.Done, "total": dndMirror.Total,
		"got": dndMirror.Got, "have": dndMirror.Have, "fail": dndMirror.Fail, "tokens": dndMirror.Tokens, "arts": dndMirror.Arts, "bytes": dndMirror.Bytes, "err": dndMirror.Err,
		"failed": dndMirror.Failed, "started": dndMirror.Started, "finished": dndMirror.Finished,
	}
	if dndMirror.sizes == nil || time.Since(dndMirror.sizeAt) > 20*time.Second {
		sz := map[string]interface{}{}
		for _, sub := range []string{"rules", "5etools", "bqs"} {
			b, n := dndDirSize(filepath.Join(dndDir, sub))
			sz[sub] = map[string]interface{}{"bytes": b, "files": n}
		}
		dndMirror.sizes, dndMirror.sizeAt = sz, time.Now()
	}
	st["sizes"] = dndMirror.sizes
	st["dir"] = dndDir
	if total, free, err := getDiskSpace(dndDir); err == nil {
		st["disk"] = map[string]interface{}{"total": total, "free": free}
	}
	dndMirror.mu.Unlock()
	writeJSON(w, http.StatusOK, st)
}

func dndMirrorSet(f func(j *dndMirrorJob)) bool {
	dndMirror.mu.Lock()
	defer dndMirror.mu.Unlock()
	f(dndMirror)
	return dndMirror.stop
}

func dndMirrorRun() {
	defer func() {
		if p := recover(); p != nil {
			log.Printf("[DND] 资源下载出错：%v", p)
			dndMirrorSet(func(j *dndMirrorJob) { j.Err = "下载过程出错，已停止" })
		}
		dndMirrorSet(func(j *dndMirrorJob) {
			j.Running, j.Finished, j.sizeAt = false, time.Now(), time.Time{}
			if j.stop {
				j.Phase = "已停止"
			} else if j.Err == "" {
				j.Phase = "完成"
			}
		})
		dndMirrorSet(func(j *dndMirrorJob) {
			log.Printf("[DND] 资源下载结束：新下载 %d，已有 %d，失败 %d", j.Got, j.Have, j.Fail)
		})
	}()

	// 1. 怪物数据：书目（强制更新一次）、书名表、每本书的 bestiary / fluff
	dndMirrorSet(func(j *dndMirrorJob) { j.Phase = "怪物数据" })
	idx, err := kiweeDataAt("data/bestiary/", "index.json", time.Hour)
	var files map[string]string
	if err == nil {
		err = json.Unmarshal(idx, &files)
	}
	if err != nil {
		dndMirrorSet(func(j *dndMirrorJob) { j.Err = "读不到怪物书目：" + err.Error() })
		return
	}
	var fluff map[string]string
	if fi, err := kiweeDataAt("data/bestiary/", "fluff-index.json", kiweeTTL); err == nil {
		json.Unmarshal(fi, &fluff)
	}
	type dataFile struct{ dir, name string }
	var data []dataFile
	data = append(data, dataFile{"data/", "books.json"}, dataFile{"data/", "adventures.json"})
	var srcs []string
	for src := range files {
		if kiweeSourceRe.MatchString(src) {
			srcs = append(srcs, src)
		}
	}
	sort.Strings(srcs)
	for _, src := range srcs {
		data = append(data, dataFile{"data/bestiary/", files[src]})
		f := fluff[src]
		if f == "" {
			f = "fluff-bestiary-" + strings.ToLower(src) + ".json"
		}
		data = append(data, dataFile{"data/bestiary/", f})
	}
	dndMirrorSet(func(j *dndMirrorJob) { j.Done, j.Total = 0, len(data) })
	for _, d := range data {
		_, had, _ := dndRead(dnd5etPath(d.dir+d.name), kiweeTTL)
		raw, err := kiweeDataAt(d.dir, d.name, kiweeTTL)
		if dndMirrorSet(func(j *dndMirrorJob) {
			j.Done++
			switch {
			case err != nil:
				if !strings.HasPrefix(d.name, "fluff-") { // 有的书没有 fluff 文件，不算失败
					j.Fail++
					j.addFailed(d.dir + d.name)
				}
			case had:
				j.Have++
			default:
				j.Got++
				j.Bytes += int64(len(raw))
			}
		}) {
			return
		}
	}
	if err := kiweeEnsure(); err != nil {
		dndMirrorSet(func(j *dndMirrorJob) { j.Err = "怪物索引加载失败：" + err.Error() })
		return
	}

	// 2. 图片：头像 + 立绘（跳过的 2014 旧书不下）
	dndMirrorSet(func(j *dndMirrorJob) { j.Phase = "整理图片清单" })
	seen := map[string]bool{}
	var tokens, arts []string // 先下头像（小，最常用），再下立绘（大）：中途停了头像也是全的
	add := func(list *[]string, rel string) {
		if rel != "" && !seen[rel] && dndSafeRel(rel) {
			seen[rel] = true
			*list = append(*list, rel)
		}
	}
	for _, src := range srcs {
		if kiweeSkip[src] {
			continue
		}
		if raw, err := kiweeDataAt("data/bestiary/", files[src], kiweeTTL); err == nil {
			var doc struct {
				Monster []map[string]interface{} `json:"monster"`
			}
			if json.Unmarshal(raw, &doc) == nil {
				for _, m := range doc.Monster {
					ms, _ := m["source"].(string)
					if ms == "" {
						ms = src
					}
					if kiweeSkip[ms] {
						continue
					}
					e := kiweeEntry(m, ms)
					if !e.Token {
						continue
					}
					tn, ts := e.En, ms
					if tk, ok := m["token"].(map[string]interface{}); ok {
						if s, _ := tk["name"].(string); s != "" {
							tn = s
						}
						if s, _ := tk["source"].(string); kiweeSourceRe.MatchString(s) {
							ts = s
						}
					}
					add(&tokens, kiweeImagePath("bestiary/tokens/"+ts+"/"+kiweeTokenName(tn)+".webp"))
				}
			}
		}
		f := fluff[src]
		if f == "" {
			f = "fluff-bestiary-" + strings.ToLower(src) + ".json"
		}
		if raw, err := kiweeDataAt("data/bestiary/", f, kiweeTTL); err == nil {
			var doc struct {
				Fluff []map[string]interface{} `json:"monsterFluff"`
			}
			if json.Unmarshal(raw, &doc) == nil {
				for _, fl := range doc.Fluff {
					if p := kiweeImgPaths(fl["images"]); len(p) > 0 {
						add(&arts, kiweeImagePath(p[0]))
						continue
					}
					if _, ok := fl["_copy"]; ok {
						en, _ := fl["ENG_name"].(string)
						name, _ := fl["name"].(string)
						if p := kiweeArtPath(src, en, name); p != "" {
							add(&arts, kiweeImagePath(p))
						}
					}
				}
			}
		}
		if dndMirrorSet(func(j *dndMirrorJob) {}) {
			return
		}
	}

	imgs := append(tokens, arts...)
	nTok := len(tokens)
	dndMirrorSet(func(j *dndMirrorJob) {
		j.Phase = "头像"
		j.Done, j.Total, j.Tokens, j.Arts = 0, len(imgs), nTok, len(arts)
	})
	jobs := make(chan string)
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for rel := range jobs {
				_, _, had := dndRead(dnd5etPath(rel), 0)
				var n int
				var err error
				if !had {
					var b []byte
					b, err = kiweeImg(rel)
					n = len(b)
					time.Sleep(50 * time.Millisecond) // 别把对方站点压太狠
				}
				dndMirrorSet(func(j *dndMirrorJob) {
					j.Done++
					switch {
					case had:
						j.Have++
					case err != nil:
						j.Fail++
						j.addFailed(rel)
					default:
						j.Got++
						j.Bytes += int64(n)
					}
				})
			}
		}()
	}
	for i, rel := range imgs {
		if dndMirrorSet(func(j *dndMirrorJob) {
			if i == nTok {
				j.Phase = "立绘"
			}
		}) {
			break
		}
		jobs <- rel
	}
	close(jobs)
	wg.Wait()
}

func (j *dndMirrorJob) addFailed(p string) {
	if len(j.Failed) < 30 {
		j.Failed = append(j.Failed, p)
	}
}
