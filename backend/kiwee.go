package main

// Monster quick-deploy: search the Chinese 5etools mirror used by the Owlbear bestiary
// extension (5e.kiwee.top) and turn a monster into a sheet + token image + portrait.
//
//   GET  /api/tabletop/5e/bestiary?q=地精      → matching monsters (any logged-in user)
//   POST /api/tabletop/5e/deploy?room=ID       {"key":"XMM::Goblin Warrior"} (GM only)
//        → {sheet, token, art}: the converted sheet (no id) and asset ids already stored
//          and registered in the room; the client creates the sheet and places the token.
//
// Data files and images are kept in the DnD folder's 5etools/ mirror (dnd_store.go; same paths as
// the site, data refreshed when used after 30 days, kept when the site is unreachable). The 2025
// Monster Manual (XMM) loads first; the other books load in the background. Rules are
// 2024-only, so the 2014 core books and the monster books MPMM replaced are skipped, and
// a monster reprinted in several books is listed once (best-ranked source).

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	kiweeBase    = "https://5e.kiwee.top/"
	kiweeMaxFile = 30 << 20
	kiweeMaxImg  = 10 << 20
	kiweeTTL     = 30 * 24 * time.Hour
)

// 2014 core books and the monster books superseded by MPMM / XMM
var kiweeSkip = map[string]bool{"MM": true, "PHB": true, "DMG": true, "VGM": true, "MTF": true}

// lower = preferred when the same monster appears in several books
var kiweeRank = map[string]int{"XMM": 0, "XPHB": 1, "XDMG": 1, "MPMM": 2, "BGG": 2, "FTD": 2, "BMT": 2}

var (
	kiweeSourceRe = regexp.MustCompile(`^[A-Za-z0-9-]{1,24}$`)
	kiweeFileRe   = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,80}\.json$`)
)

var kiweeClient = &http.Client{
	Timeout: 60 * time.Second,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || req.URL.Scheme != "https" || req.URL.Hostname() != "5e.kiwee.top" {
			return errors.New("redirect not allowed")
		}
		return nil
	},
}

type kiweeMon struct {
	Key    string `json:"key"`
	Name   string `json:"name"`
	En     string `json:"en"`
	Source string `json:"source"`
	CR     string `json:"cr"`
	Type   string `json:"type"`
	Size   string `json:"size"`
	Token  bool   `json:"token"`
	Art    bool   `json:"art"`
	Ref    bool   `json:"ref,omitempty"` // 整本导入：冒险里用到、收在别的书里的怪
	Old    bool   `json:"old,omitempty"` // 只有 2014 旧版
	rank   int
}

type kiweeStore struct {
	dir string

	mu       sync.Mutex
	files    map[string]string // source → data file name (books that are indexed / searchable)
	allFiles map[string]string // every book, incl. the skipped 2014 ones — only used as the base of another book's _copy
	list     []kiweeMon
	loaded   map[string]bool
	loading  bool
	started  bool
	fileLock sync.Mutex
	loadMu   sync.Mutex // one book at a time (the background loader and 整本导入 may ask for the same book)
}

var kiwee = &kiweeStore{}

func (t *Tabletop) kiweeInit() {
	kiwee.mu.Lock()
	if kiwee.dir == "" {
		if dndDir == "" { // 没走 dndInit（不该发生）：放在 tabletop 目录旁边
			dndInit(filepath.Join(filepath.Dir(t.roomsDir), "dnd"), "", filepath.Dir(t.roomsDir))
		}
		kiwee.dir = dnd5etPath("")
	}
	kiwee.mu.Unlock()
}

// kiweeGet downloads a data file / image from the mirror (fixed host, sanitised path).
func kiweeGet(path string, limit int64) ([]byte, error) {
	resp, err := kiweeClient.Get(kiweeBase + path)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("file too large")
	}
	return data, nil
}

// kiweeData returns a cached data file (data/bestiary/<name>), downloading it when missing or stale.
func kiweeData(name string) ([]byte, error) { return kiweeDataFrom("data/bestiary/", name, name) }

// kiweeDataFrom is kiweeData for any data directory: the copy in dnd/5etools/<dir><name>, downloaded
// when missing, refreshed when older than kiweeTTL (the old copy stays when the site can't be reached).
// cacheName is ignored (it was the flat file name of the old <tabletop_dir>/kiwee/ cache).
func kiweeDataFrom(dir, name, cacheName string) ([]byte, error) {
	return kiweeDataAt(dir, name, kiweeTTL)
}

func kiweeDataAt(dir, name string, maxAge time.Duration) ([]byte, error) {
	if !kiweeFileRe.MatchString(name) {
		return nil, errors.New("bad file name")
	}
	kiwee.fileLock.Lock()
	defer kiwee.fileLock.Unlock()
	path := dnd5etPath(dir + name)
	old, fresh, have := dndRead(path, maxAge)
	if have && fresh {
		return old, nil
	}
	data, err := kiweeGet(dir+name, kiweeMaxFile)
	if err == nil && !json.Valid(data) {
		err = errors.New("invalid JSON")
	}
	if err != nil {
		if have { // offline: keep using the stale copy
			return old, nil
		}
		return nil, err
	}
	dndWrite(path, data)
	return data, nil
}

// kiweeImg returns an image from the mirror (rel = "img/…", unescaped), downloading and keeping it
// when missing. Missing images (404) are remembered for a day so token fallbacks don't hammer the site.
var kiweeMiss = struct {
	sync.Mutex
	m map[string]time.Time
}{m: map[string]time.Time{}}

func kiweeImg(rel string) ([]byte, error) {
	if !strings.HasPrefix(rel, "img/") || !dndSafeRel(rel) {
		return nil, errors.New("bad image path")
	}
	path := dnd5etPath(rel)
	if data, _, ok := dndRead(path, 0); ok && len(data) > 0 {
		return data, nil
	}
	kiweeMiss.Lock()
	t, missed := kiweeMiss.m[rel]
	kiweeMiss.Unlock()
	if missed && time.Since(t) < 24*time.Hour {
		return nil, errors.New("HTTP 404")
	}
	parts := strings.Split(rel, "/")
	for i, s := range parts {
		parts[i] = url.PathEscape(s)
	}
	data, err := kiweeGet(strings.Join(parts, "/"), kiweeMaxImg)
	if err != nil {
		if strings.Contains(err.Error(), "HTTP 404") {
			kiweeMiss.Lock()
			if len(kiweeMiss.m) > 20000 {
				kiweeMiss.m = map[string]time.Time{}
			}
			kiweeMiss.m[rel] = time.Now()
			kiweeMiss.Unlock()
		}
		return nil, err
	}
	dndWrite(path, data)
	return data, nil
}

func kiweeStr(v interface{}) string {
	switch x := v.(type) {
	case string:
		return x
	case map[string]interface{}:
		if s, ok := x["cr"].(string); ok {
			return s
		}
		if s, ok := x["type"].(string); ok {
			return s
		}
	}
	return ""
}

func kiweeEntry(m map[string]interface{}, source string) kiweeMon {
	en, _ := m["ENG_name"].(string)
	name, _ := m["name"].(string)
	if en == "" {
		en = name
	}
	if name == "" {
		name = en
	}
	size := ""
	if arr, ok := m["size"].([]interface{}); ok && len(arr) > 0 {
		if s, ok := arr[0].(string); ok {
			size = fiveSize[s]
		}
	}
	typ := kiweeStr(m["type"])
	if zh := fiveType[typ]; zh != "" {
		typ = zh
	}
	tok, _ := m["hasToken"].(bool)
	if _, ok := m["token"].(map[string]interface{}); ok {
		tok = true
	}
	art, _ := m["hasFluffImages"].(bool)
	rank, ok := kiweeRank[source]
	if !ok {
		rank = 5
	}
	return kiweeMon{Key: source + "::" + en, Name: name, En: en, Source: source, CR: kiweeStr(m["cr"]), Type: typ, Size: size, Token: tok, Art: art, rank: rank}
}

// kiweeLoadSource indexes one book's monsters.
func kiweeLoadSource(source string) error {
	kiwee.loadMu.Lock()
	defer kiwee.loadMu.Unlock()
	kiwee.mu.Lock()
	file, done := kiwee.files[source], kiwee.loaded[source]
	kiwee.mu.Unlock()
	if done || file == "" {
		return nil
	}
	data, err := kiweeData(file)
	if err != nil {
		return err
	}
	var doc struct {
		Monster []map[string]interface{} `json:"monster"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return err
	}
	var add []kiweeMon
	for _, m := range doc.Monster {
		src, _ := m["source"].(string)
		if src == "" {
			src = source
		}
		if kiweeSkip[src] {
			continue
		}
		e := kiweeEntry(m, src)
		if e.En != "" {
			add = append(add, e)
		}
	}
	kiwee.mu.Lock()
	kiwee.list = append(kiwee.list, add...)
	kiwee.loaded[source] = true
	kiwee.mu.Unlock()
	return nil
}

// kiweeEnsure loads the index file and XMM synchronously, the rest in the background.
func kiweeEnsure() error {
	kiwee.mu.Lock()
	if kiwee.started {
		kiwee.mu.Unlock()
		return nil
	}
	kiwee.mu.Unlock()
	data, err := kiweeData("index.json")
	if err != nil {
		return err
	}
	var files map[string]string
	if err := json.Unmarshal(data, &files); err != nil {
		return err
	}
	kiwee.mu.Lock()
	if kiwee.started {
		kiwee.mu.Unlock()
		return nil
	}
	kiwee.started = true
	kiwee.files = map[string]string{}
	kiwee.allFiles = map[string]string{}
	kiwee.loaded = map[string]bool{}
	var rest []string
	for src, f := range files {
		if !kiweeSourceRe.MatchString(src) {
			continue
		}
		kiwee.allFiles[src] = f
		if kiweeSkip[src] {
			continue
		}
		kiwee.files[src] = f
		if src != "XMM" {
			rest = append(rest, src)
		}
	}
	kiwee.loading = true
	kiwee.mu.Unlock()

	if err := kiweeLoadSource("XMM"); err != nil {
		log.Printf("[KIWEE] failed to load XMM: %v", err)
	}
	sort.Slice(rest, func(i, j int) bool {
		ri, rj := kiweeRank[rest[i]], kiweeRank[rest[j]]
		if _, ok := kiweeRank[rest[i]]; !ok {
			ri = 5
		}
		if _, ok := kiweeRank[rest[j]]; !ok {
			rj = 5
		}
		if ri != rj {
			return ri < rj
		}
		return rest[i] < rest[j]
	})
	go func() {
		for _, src := range rest {
			if err := kiweeLoadSource(src); err != nil {
				log.Printf("[KIWEE] failed to load %s: %v", src, err)
			}
			time.Sleep(200 * time.Millisecond)
		}
		kiwee.mu.Lock()
		kiwee.loading = false
		n := len(kiwee.list)
		kiwee.mu.Unlock()
		log.Printf("[KIWEE] bestiary index ready: %d monsters", n)
	}()
	return nil
}

// GET /api/tabletop/5e/bestiary?q=          → search (duplicates by English name collapsed)
// GET /api/tabletop/5e/bestiary?books=1      → every book with monsters: [{source, name, en, count}]
// GET /api/tabletop/5e/bestiary?source=SRC   → every monster of one book (整本导入), no collapsing
func (t *Tabletop) HandleBestiary(w http.ResponseWriter, r *http.Request) {
	t.kiweeInit()
	if r.URL.Query().Get("books") != "" {
		kiweeHandleBooks(w)
		return
	}
	if src := strings.TrimSpace(r.URL.Query().Get("source")); src != "" {
		kiweeHandleSource(w, src)
		return
	}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	if q == "" || len([]rune(q)) > 40 {
		writeJSON(w, http.StatusOK, map[string]interface{}{"results": []kiweeMon{}})
		return
	}
	if err := kiweeEnsure(); err != nil {
		log.Printf("[KIWEE] index unavailable: %v", err)
		writeJSON(w, http.StatusBadGateway, map[string]interface{}{"error": "怪物图鉴暂时无法访问"})
		return
	}
	kiwee.mu.Lock()
	all := append([]kiweeMon(nil), kiwee.list...)
	loading := kiwee.loading
	kiwee.mu.Unlock()

	best := map[string]kiweeMon{} // English name → best-ranked entry
	score := func(m kiweeMon) int {
		n, e := strings.ToLower(m.Name), strings.ToLower(m.En)
		switch {
		case n == q || e == q:
			return 0
		case strings.HasPrefix(n, q) || strings.HasPrefix(e, q):
			return 1
		case strings.Contains(n, q) || strings.Contains(e, q):
			return 2
		}
		return -1
	}
	for _, m := range all {
		if score(m) < 0 {
			continue
		}
		k := strings.ToLower(m.En)
		if cur, ok := best[k]; !ok || kiweeBetter(m, cur) {
			best[k] = m
		}
	}
	out := make([]kiweeMon, 0, len(best))
	for _, m := range best {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		si, sj := score(out[i]), score(out[j])
		if si != sj {
			return si < sj
		}
		if out[i].rank != out[j].rank {
			return out[i].rank < out[j].rank
		}
		if len([]rune(out[i].Name)) != len([]rune(out[j].Name)) {
			return len([]rune(out[i].Name)) < len([]rune(out[j].Name))
		}
		return out[i].Name < out[j].Name
	})
	if len(out) > 40 {
		out = out[:40]
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"results": out, "loading": loading})
}

// kiweeMonster returns the full 5etools object for "SOURCE::English name" (resolving a simple _copy).
func kiweeMonster(key string, depth int) (map[string]interface{}, string, error) {
	src, en, ok := strings.Cut(key, "::")
	if !ok || !kiweeSourceRe.MatchString(src) || en == "" || depth > 3 {
		return nil, "", errors.New("bad monster key")
	}
	kiwee.mu.Lock()
	file := kiwee.files[src]
	if file == "" { // 2014 版怪物图鉴（MM）等不进索引，但别的书拿它当底稿、冒险里用到它没有 2024 版的怪时要读得到
		file = kiwee.allFiles[src]
	}
	kiwee.mu.Unlock()
	if file == "" {
		return nil, "", errors.New("unknown source")
	}
	data, err := kiweeData(file)
	if err != nil {
		return nil, "", err
	}
	var doc struct {
		Monster []map[string]interface{} `json:"monster"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, "", err
	}
	for _, m := range doc.Monster {
		e, _ := m["ENG_name"].(string)
		n, _ := m["name"].(string)
		if e != en && n != en {
			continue
		}
		if cp, ok := m["_copy"].(map[string]interface{}); ok { // variant: base fields + its own overrides
			bn, _ := cp["ENG_name"].(string)
			if bn == "" {
				bn, _ = cp["name"].(string)
			}
			bs, _ := cp["source"].(string)
			if base, _, err := kiweeMonster(bs+"::"+bn, depth+1); err == nil {
				merged := map[string]interface{}{}
				for k, v := range base {
					merged[k] = v
				}
				for k, v := range m {
					if k != "_copy" {
						merged[k] = v
					}
				}
				m = merged
			}
		}
		return m, src, nil
	}
	return nil, "", errors.New("monster not found")
}

// kiweeArtPath finds the portrait image path in the book's fluff file. Fluff entries often
// borrow a group entry's images ("Kobold Warrior" → _copy "Kobolds"), sometimes prepending
// their own through _copy._mod.images.
func kiweeArtPath(src, en, name string) string {
	return kiweeArtFind(src, en, name, 0)
}

func kiweeImgPaths(v interface{}) []string {
	var out []string
	arr, _ := v.([]interface{})
	for _, x := range arr {
		im, _ := x.(map[string]interface{})
		href, _ := im["href"].(map[string]interface{})
		if p, _ := href["path"].(string); p != "" && !strings.Contains(p, "..") {
			out = append(out, p)
		}
	}
	return out
}

func kiweeArtFind(src, en, name string, depth int) string {
	if depth > 4 || !kiweeSourceRe.MatchString(src) {
		return ""
	}
	data, err := kiweeData("fluff-bestiary-" + strings.ToLower(src) + ".json")
	if err != nil {
		return ""
	}
	var doc struct {
		Fluff []map[string]interface{} `json:"monsterFluff"`
	}
	if json.Unmarshal(data, &doc) != nil {
		return ""
	}
	for _, f := range doc.Fluff {
		e, _ := f["ENG_name"].(string)
		n, _ := f["name"].(string)
		if !((en != "" && e == en) || (name != "" && n == name)) {
			continue
		}
		if p := kiweeImgPaths(f["images"]); len(p) > 0 {
			return p[0]
		}
		cp, ok := f["_copy"].(map[string]interface{})
		if !ok {
			return ""
		}
		if mod, ok := cp["_mod"].(map[string]interface{}); ok { // images added on top of the borrowed entry
			if im, ok := mod["images"].(map[string]interface{}); ok {
				if p := kiweeImgPaths(im["items"]); len(p) > 0 {
					return p[0]
				}
			}
		}
		be, _ := cp["ENG_name"].(string)
		bn, _ := cp["name"].(string)
		bs, _ := cp["source"].(string)
		if bs == "" {
			bs = src
		}
		return kiweeArtFind(bs, be, bn, depth+1)
	}
	return ""
}

// kiweeTokenName mirrors 5etools' Parser.nameToTokenName: token files drop accents (NFD + strip
// combining marks), spell Æ / æ as AE / ae and drop double quotes — so 「Rothé」 is Rothe.webp and
// 「Volothamp "Volo" Geddarm」 is Volothamp Volo Geddarm.webp.
var kiweeAccents = strings.NewReplacer(
	"À", "A", "Á", "A", "Â", "A", "Ã", "A", "Ä", "A", "Å", "A", "Ā", "A", "Ă", "A", "Ą", "A",
	"à", "a", "á", "a", "â", "a", "ã", "a", "ä", "a", "å", "a", "ā", "a", "ă", "a", "ą", "a",
	"Ç", "C", "Ć", "C", "Č", "C", "ç", "c", "ć", "c", "č", "c", "Ď", "D", "ď", "d",
	"È", "E", "É", "E", "Ê", "E", "Ë", "E", "Ē", "E", "Ė", "E", "Ę", "E", "Ě", "E",
	"è", "e", "é", "e", "ê", "e", "ë", "e", "ē", "e", "ė", "e", "ę", "e", "ě", "e",
	"Ğ", "G", "ğ", "g", "Ì", "I", "Í", "I", "Î", "I", "Ï", "I", "Ī", "I", "Į", "I", "İ", "I",
	"ì", "i", "í", "i", "î", "i", "ï", "i", "ī", "i", "į", "i",
	"Ñ", "N", "Ń", "N", "Ň", "N", "ñ", "n", "ń", "n", "ň", "n",
	"Ò", "O", "Ó", "O", "Ô", "O", "Õ", "O", "Ö", "O", "Ō", "O", "Ő", "O",
	"ò", "o", "ó", "o", "ô", "o", "õ", "o", "ö", "o", "ō", "o", "ő", "o",
	"Ř", "R", "ř", "r", "Ś", "S", "Š", "S", "Ş", "S", "ś", "s", "š", "s", "ş", "s",
	"Ť", "T", "ť", "t", "Ù", "U", "Ú", "U", "Û", "U", "Ü", "U", "Ū", "U", "Ů", "U", "Ű", "U", "Ų", "U",
	"ù", "u", "ú", "u", "û", "u", "ü", "u", "ū", "u", "ů", "u", "ű", "u", "ų", "u",
	"Ý", "Y", "Ÿ", "Y", "ý", "y", "ÿ", "y", "Ź", "Z", "Ż", "Z", "Ž", "Z", "ź", "z", "ż", "z", "ž", "z",
	"Æ", "AE", "æ", "ae", "\"", "",
)

func kiweeTokenName(name string) string { return kiweeAccents.Replace(name) }

// kiweeImagePath: an image's path in the mirror ("img/" + the data file's href path, unescaped)
func kiweeImagePath(p string) string { return "img/" + p }

// POST /api/tabletop/5e/deploy?room=ID  {"key": "XMM::Goblin Warrior"}
func (t *Tabletop) HandleDeploy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	t.kiweeInit()
	info := getTokenInfo(r)
	room := t.getRoom(r.URL.Query().Get("room"))
	if room == nil {
		writeJSON(w, http.StatusNotFound, map[string]interface{}{"error": "房间不存在"})
		return
	}
	u := t.userFrom(info, "")
	room.mu.Lock()
	gm := room.isGM(u)
	room.mu.Unlock()
	if !gm {
		writeJSON(w, http.StatusForbidden, map[string]interface{}{"error": "只有 GM 可以部署怪物"})
		return
	}
	var req struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&req); err != nil || req.Key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]interface{}{"error": "请求无效"})
		return
	}
	if err := kiweeEnsure(); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]interface{}{"error": "怪物图鉴暂时无法访问"})
		return
	}
	m, src, err := kiweeMonster(req.Key, 0)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]interface{}{"error": "没有找到这个怪物"})
		return
	}
	entry := kiweeEntry(m, src)
	sheet := convert5etoolsMonster(m, entry.Key)

	var added []TTAsset
	fetchImg := func(path, label string) string {
		data, err := kiweeImg(path)
		if err != nil {
			return ""
		}
		id, err := t.storeAsset(data)
		if err != nil {
			return ""
		}
		added = append(added, TTAsset{ID: id, Name: ttCleanName(label, 60, "怪物"), Kind: "token", By: u.name})
		return id
	}
	tokenID, artID := "", ""
	tokenAt := func(ts, tn string) string {
		return kiweeImagePath("bestiary/tokens/" + ts + "/" + kiweeTokenName(tn) + ".webp")
	}
	if entry.Token {
		tn, ts := entry.En, src
		if tk, ok := m["token"].(map[string]interface{}); ok { // token borrowed from another monster
			if s, _ := tk["name"].(string); s != "" {
				tn = s
			}
			if s, _ := tk["source"].(string); kiweeSourceRe.MatchString(s) {
				ts = s
			}
		}
		tokenID = fetchImg(tokenAt(ts, tn), entry.Name)
		if tokenID == "" {
			log.Printf("kiwee: 怪物头像下载失败 %s/%s", ts, tn)
		}
	}
	if tokenID == "" { // 这本书没有这只怪的头像：用其他书里同名怪物的
		for _, o := range kiweeSameName(entry.En, src) {
			if tokenID = fetchImg(tokenAt(o.Source, o.En), entry.Name); tokenID != "" {
				break
			}
		}
	}
	if entry.Art {
		if p := kiweeArtPath(src, entry.En, entry.Name); p != "" {
			artID = fetchImg(kiweeImagePath(p), entry.Name+"·立绘")
		}
	}
	if artID != "" {
		sheet["portrait"] = artID
	}
	if tokenID != "" {
		sheet["tokenImg"] = tokenID
	}
	if len(added) > 0 {
		room.mu.Lock()
		changed := false
		for _, a := range added {
			exists := false
			for _, b := range room.Assets {
				if b.ID == a.ID && b.Kind == a.Kind {
					exists = true
					break
				}
			}
			if !exists {
				room.Assets = append(room.Assets, a)
				changed = true
			}
		}
		if changed {
			room.broadcastMeta()
			room.touch()
		}
		room.mu.Unlock()
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"success": true, "sheet": sheet, "token": tokenID, "art": artID})
}

// kiweeBetter: which copy of a monster that appears in several books the search shows — the
// preferred book (kiweeRank), then one with a token, then the alphabetically first source, so the
// pick no longer depends on the order the books happened to load in.
func kiweeBetter(a, b kiweeMon) bool {
	if a.rank != b.rank {
		return a.rank < b.rank
	}
	if a.Token != b.Token {
		return a.Token
	}
	return a.Source < b.Source
}

// kiweeSameName lists other books' copies of a monster (same English name) that have a token,
// best first — the fallback when the chosen book has none.
func kiweeSameName(en, skipSource string) []kiweeMon {
	key := strings.ToLower(en)
	kiwee.mu.Lock()
	var out []kiweeMon
	for _, m := range kiwee.list {
		if m.Token && m.Source != skipSource && strings.ToLower(m.En) == key {
			out = append(out, m)
		}
	}
	kiwee.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return kiweeBetter(out[i], out[j]) })
	if len(out) > 3 {
		out = out[:3]
	}
	return out
}

// ===== 整本导入：书目列表、一本书的全部怪物 =====

type kiweeBook struct {
	Source string `json:"source"`
	Name   string `json:"name"`
	En     string `json:"en,omitempty"`
	Count  int    `json:"count"`
}

var kiweeBookNames struct {
	mu sync.Mutex
	m  map[string][2]string // source → {中文名, English}
}

// kiweeBookTitles reads the book / adventure titles (data/books.json, data/adventures.json) once.
func kiweeBookTitles() map[string][2]string {
	kiweeBookNames.mu.Lock()
	defer kiweeBookNames.mu.Unlock()
	if kiweeBookNames.m != nil {
		return kiweeBookNames.m
	}
	m := map[string][2]string{}
	for _, f := range []struct{ file, key string }{{"books.json", "book"}, {"adventures.json", "adventure"}} {
		data, err := kiweeDataFrom("data/", f.file, "_"+f.file)
		if err != nil {
			log.Printf("[KIWEE] failed to load %s: %v", f.file, err)
			continue
		}
		var doc map[string][]map[string]interface{}
		if json.Unmarshal(data, &doc) != nil {
			continue
		}
		for _, b := range doc[f.key] {
			id, _ := b["id"].(string)
			name, _ := b["name"].(string)
			en, _ := b["ENG_name"].(string)
			if id != "" && name != "" {
				m[id] = [2]string{name, en}
			}
		}
	}
	if len(m) > 0 {
		kiweeBookNames.m = m
	}
	return m
}

func kiweeHandleBooks(w http.ResponseWriter) {
	if err := kiweeEnsure(); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]interface{}{"error": "怪物图鉴暂时无法访问"})
		return
	}
	titles := kiweeBookTitles()
	kiwee.mu.Lock()
	count := map[string]int{}
	for _, m := range kiwee.list {
		count[m.Source]++
	}
	var out []kiweeBook
	for src := range kiwee.files {
		b := kiweeBook{Source: src, Name: src, Count: count[src]}
		if t, ok := titles[src]; ok {
			b.Name, b.En = t[0], t[1]
		}
		out = append(out, b)
	}
	loading := kiwee.loading
	kiwee.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	writeJSON(w, http.StatusOK, map[string]interface{}{"books": out, "loading": loading})
}

func kiweeHandleSource(w http.ResponseWriter, src string) {
	if err := kiweeEnsure(); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]interface{}{"error": "怪物图鉴暂时无法访问"})
		return
	}
	kiwee.mu.Lock()
	_, known := kiwee.files[src]
	kiwee.mu.Unlock()
	if !known || !kiweeSourceRe.MatchString(src) {
		writeJSON(w, http.StatusNotFound, map[string]interface{}{"error": "没有这本书"})
		return
	}
	if err := kiweeLoadSource(src); err != nil { // 后台还没加载到这本：现在就加载
		writeJSON(w, http.StatusBadGateway, map[string]interface{}{"error": "这本书的怪物数据暂时无法获取"})
		return
	}
	kiwee.mu.Lock()
	var out []kiweeMon
	have := map[string]bool{}
	for _, m := range kiwee.list {
		if m.Source == src {
			out = append(out, m)
			have[strings.ToLower(m.En)] = true
		}
	}
	kiwee.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	refs := kiweeAdventureRefs(src) // 冒险正文里用到、但收在怪物图鉴等别的书里的怪（地精、狼……）
	var extra []kiweeMon
	for _, m := range refs {
		if !have[strings.ToLower(m.En)] {
			have[strings.ToLower(m.En)] = true
			extra = append(extra, m)
		}
	}
	sort.Slice(extra, func(i, j int) bool { return extra[i].Name < extra[j].Name })
	out = append(out, extra...)
	if out == nil {
		out = []kiweeMon{}
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"results": out})
}

// ===== 冒险里用到的怪：正文里的 {@creature 名字|书} =====

var kiweeRefCache = struct {
	sync.Mutex
	m map[string][]kiweeMon
}{m: map[string][]kiweeMon{}}

var kiweeCreatureRe = regexp.MustCompile(`\{@creature ([^}|]+)(?:\|([^}|]*))?`)

// kiweeAdventureRefs: 这本冒险（或书）正文里提到的所有怪物，换成能导入的条目——有 2024 版（XMM 等同英文名）的用
// 2024 版，没有的用原书（如 2014 版怪物图鉴，条目带 Old = true）。这本书自己的怪也在里面，调用方去重。
func kiweeAdventureRefs(src string) []kiweeMon {
	kiweeRefCache.Lock()
	if v, ok := kiweeRefCache.m[src]; ok {
		kiweeRefCache.Unlock()
		return v
	}
	kiweeRefCache.Unlock()
	var raw []byte
	for _, f := range []struct{ dir, name string }{{"data/adventure/", "adventure-" + strings.ToLower(src) + ".json"}, {"data/book/", "book-" + strings.ToLower(src) + ".json"}} {
		if b, err := kiweeDataAt(f.dir, f.name, kiweeTTL); err == nil {
			raw = b
			break
		}
	}
	var out []kiweeMon
	if raw != nil {
		var doc interface{}
		json.Unmarshal(raw, &doc)
		type ref struct{ name, src string }
		seen := map[ref]bool{}
		var refs []ref
		var walk func(v interface{})
		walk = func(v interface{}) {
			switch x := v.(type) {
			case string:
				for _, m := range kiweeCreatureRe.FindAllStringSubmatch(x, -1) {
					r := ref{strings.TrimSpace(m[1]), strings.TrimSpace(m[2])}
					if r.src == "" {
						r.src = "MM" // 5etools：不写出处 = 2014 版怪物图鉴
					}
					if r.name != "" && kiweeSourceRe.MatchString(r.src) && !seen[r] {
						seen[r] = true
						refs = append(refs, r)
					}
				}
			case []interface{}:
				for _, y := range x {
					walk(y)
				}
			case map[string]interface{}:
				for _, y := range x {
					walk(y)
				}
			}
		}
		walk(doc)
		got := map[string]bool{}
		books := map[string]map[string]map[string]interface{}{} // 每本书只解析一次：小写名字 / 英文名 → 怪物
		for _, r := range refs {
			if m, ok := kiweeResolveRef(r.name, r.src, books); ok && !got[m.Key] {
				got[m.Key] = true
				out = append(out, m)
			}
		}
	}
	kiwee.mu.Lock()
	loading := kiwee.loading
	kiwee.mu.Unlock()
	if !loading { // 后台还在加载别的书时不缓存（2024 版可能还没进索引）
		kiweeRefCache.Lock()
		kiweeRefCache.m[src] = out
		kiweeRefCache.Unlock()
	}
	return out
}

// kiweeResolveRef: 冒险里写的「名字|书」→ 能导入的条目（优先 2024 版）
func kiweeResolveRef(name, src string, books map[string]map[string]map[string]interface{}) (kiweeMon, bool) {
	return kiweeResolveRefAt(name, src, books, 0)
}

func kiweeResolveRefAt(name, src string, books map[string]map[string]map[string]interface{}, depth int) (kiweeMon, bool) {
	upper := strings.ToUpper(src)
	kiwee.mu.Lock()
	file := ""
	for s, f := range kiwee.allFiles { // 出处大小写不一定一致（PaBTSO / PABTSO）
		if strings.ToUpper(s) == upper {
			src, file = s, f
			break
		}
	}
	kiwee.mu.Unlock()
	if file == "" {
		return kiweeMon{}, false
	}
	idx, ok := books[src]
	if !ok {
		idx = map[string]map[string]interface{}{}
		if data, err := kiweeData(file); err == nil {
			var doc struct {
				Monster []map[string]interface{} `json:"monster"`
			}
			if json.Unmarshal(data, &doc) == nil {
				for _, m := range doc.Monster {
					for _, k := range []string{"name", "ENG_name"} {
						if v, _ := m[k].(string); v != "" {
							if _, dup := idx[strings.ToLower(v)]; !dup {
								idx[strings.ToLower(v)] = m
							}
						}
					}
				}
			}
		}
		books[src] = idx
	}
	if m := idx[strings.ToLower(name)]; m != nil {
		ms, _ := m["source"].(string)
		if ms == "" {
			ms = src
		}
		ent := kiweeEntry(m, ms)
		if kiweeSkip[ms] && depth == 0 { // 2014 旧书的怪：数据里写了 2024 重印版（reprintedAs，如 地精 → 地精战士）就用它
			if arr, ok := m["reprintedAs"].([]interface{}); ok {
				for _, x := range arr {
					ref := ""
					switch v := x.(type) {
					case string:
						ref = v
					case map[string]interface{}:
						ref, _ = v["uid"].(string)
					}
					rn, rs, _ := strings.Cut(ref, "|")
					if rn == "" || rs == "" || kiweeSkip[rs] {
						continue
					}
					if re, ok := kiweeResolveRefAt(rn, rs, books, 1); ok && !re.Old {
						return re, true
					}
				}
			}
		}
		if best, ok := kiweeNewest(ent.En); ok { // 同英文名有 2024 版就用 2024 版
			best.Ref = true
			return best, true
		}
		ent.Ref = true
		ent.Old = kiweeSkip[ms]
		return ent, true
	}
	return kiweeMon{}, false
}

// kiweeNewest: 同英文名的怪在索引里最好的版本（2024 怪物图鉴优先；索引里没有 2014 旧书）
func kiweeNewest(en string) (kiweeMon, bool) {
	key := strings.ToLower(en)
	kiwee.mu.Lock()
	defer kiwee.mu.Unlock()
	var best kiweeMon
	found := false
	for _, m := range kiwee.list {
		if strings.ToLower(m.En) == key && (!found || kiweeBetter(m, best)) {
			best, found = m, true
		}
	}
	return best, found
}
