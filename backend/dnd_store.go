package main

// DnD 资源统一放在一个文件夹里（config dnd_dir，默认 ../dnd，环境变量 DND_DIR）：
//
//   dnd/
//     README.txt       目录说明（启动时自动写）
//     rules/           本地规则库（原 data/5e：按出处整理的不全书数据，/api/tabletop/5e/rules 用）
//     5etools/         5e.kiwee.top（中文 5etools）的镜像，路径和原站一样：
//       data/bestiary/   怪物数据 index.json、bestiary-*.json、fluff-bestiary-*.json
//       data/            books.json、adventures.json（书名）
//       img/bestiary/    怪物头像 tokens/<书>/<英文名>.webp、立绘
//     bqs/             DND5e 不全书（5echm.kagangtuya.top）
//       pages/           页面，路径和原站一样（topics/…htm）
//       search/          搜索结果（按关键词哈希）
//
// 用到过的资源都会存下来，之后直接读本地；原站访问不了时照样能用。管理员可以在「整本导入」里
// 「📦 服务器资源」一次把 5etools 的怪物数据、头像、立绘全部下载到服务器（dnd_mirror.go）。
// 旧位置（<tabletop_dir>/kiwee/ 缓存、data/5e 规则库）启动时自动搬进来。

import (
	"crypto/sha1"
	"encoding/hex"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var dndDir string

const dndReadme = `DnD 资源文件夹（跑团房间用到的 DnD 相关资源都在这里，服务器启动时自动整理）

rules/            本地规则库：按出处整理的不全书数据（法术、装备、魔法物品、专长……），/api/tabletop/5e/rules 读它
5etools/          5e.kiwee.top（中文 5etools）的镜像，路径和原站一样
  data/bestiary/    怪物数据：index.json、bestiary-<书>.json、fluff-bestiary-<书>.json
  data/             books.json、adventures.json（书名、冒险名）
  img/bestiary/     怪物头像 tokens/<书>/<英文名>.webp 和立绘
bqs/              DND5e 不全书（5echm.kagangtuya.top）
  pages/            看过的页面，路径和原站一样（topics/…htm）
  search/           搜索结果（按关键词哈希存）

· 用到过的资源都会存下来，之后直接读本地；原站访问不了时照样能用。
· 怪物数据超过 30 天会在用到时尝试更新，更新失败就继续用旧的。
· 管理员可以在跑团房间「整本导入」→「📦 服务器资源」把 5etools 的怪物数据、头像、立绘一次全部下载下来。
· 删掉这个文件夹里的东西不会坏，只是下次用到时要重新下载。
`

// dndInit 建好目录、把旧位置的资源搬进来，返回规则库目录。
func dndInit(dir, oldRulesDir, tabletopDir string) string {
	abs, err := filepath.Abs(dir)
	if err != nil {
		abs = dir
	}
	dndDir = abs
	for _, sub := range []string{"5etools/data/bestiary", "5etools/img", "bqs/pages", "bqs/search"} {
		os.MkdirAll(filepath.Join(dndDir, filepath.FromSlash(sub)), 0755)
	}
	rules := filepath.Join(dndDir, "rules")
	if _, err := os.Stat(rules); os.IsNotExist(err) && oldRulesDir != "" {
		if old, _ := filepath.Abs(oldRulesDir); old != "" && old != rules {
			if st, err := os.Stat(old); err == nil && st.IsDir() {
				if err := os.Rename(old, rules); err == nil {
					log.Printf("[DND] 规则库搬到 %s（原 %s）", rules, old)
				} else {
					log.Printf("[DND] 规则库搬不过去，继续用 %s：%v", old, err)
					rules = old
				}
			}
		}
	}
	dndMigrateKiwee(filepath.Join(tabletopDir, "kiwee"))
	dndWrite(filepath.Join(dndDir, "README.txt"), []byte(dndReadme))
	log.Printf("[DND] 资源文件夹 %s", dndDir)
	return rules
}

// dndMigrateKiwee: 旧的 <tabletop_dir>/kiwee/ 缓存（文件名平铺）搬进 5etools/ 镜像
func dndMigrateKiwee(old string) {
	ents, err := os.ReadDir(old)
	if err != nil {
		return
	}
	n := 0
	for _, e := range ents {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		rel := "data/bestiary/" + name
		if name == "_books.json" || name == "_adventures.json" {
			rel = "data/" + strings.TrimPrefix(name, "_")
		}
		dst := dnd5etPath(rel)
		if _, err := os.Stat(dst); err == nil {
			os.Remove(filepath.Join(old, name))
			continue
		}
		if os.Rename(filepath.Join(old, name), dst) == nil {
			n++
		}
	}
	if rest, _ := os.ReadDir(old); len(rest) == 0 {
		os.Remove(old)
	}
	if n > 0 {
		log.Printf("[DND] 旧怪物数据缓存 %d 个文件搬进 5etools/", n)
	}
}

// dnd5etPath: 5etools 镜像里的本地路径（rel 是原站路径，如 data/bestiary/index.json、img/bestiary/tokens/XMM/Goblin.webp）
func dnd5etPath(rel string) string {
	return filepath.Join(dndDir, "5etools", filepath.FromSlash(rel))
}

// dndSafeRel: 原站相对路径能不能安全地落到本地（不许 .. / 反斜杠 / 绝对路径 / 控制字符）
func dndSafeRel(rel string) bool {
	if rel == "" || len(rel) > 300 || strings.HasPrefix(rel, "/") || strings.Contains(rel, "\\") || strings.Contains(rel, ":") {
		return false
	}
	for _, seg := range strings.Split(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	for _, r := range rel {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// dndRead 读本地文件；maxAge > 0 时太旧算没有（stale = true 仍返回内容，调用方决定要不要先更新）
func dndRead(path string, maxAge time.Duration) (data []byte, fresh bool, ok bool) {
	st, err := os.Stat(path)
	if err != nil || st.IsDir() {
		return nil, false, false
	}
	data, err = os.ReadFile(path)
	if err != nil {
		return nil, false, false
	}
	return data, maxAge <= 0 || time.Since(st.ModTime()) < maxAge, true
}

// dndWrite 原子写（临时文件名各不相同，几个下载同时写也不会互相踩），顺手建目录
func dndWrite(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".part-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	_, werr := f.Write(data)
	cerr := f.Close()
	if werr != nil || cerr != nil {
		os.Remove(tmp)
		if werr != nil {
			return werr
		}
		return cerr
	}
	os.Chmod(tmp, 0644)
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

func dndHash(s string) string {
	h := sha1.Sum([]byte(s))
	return hex.EncodeToString(h[:])
}

// dndDirSize: 文件夹大小和文件数
func dndDirSize(dir string) (int64, int) {
	var size int64
	n := 0
	filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if fi, e := d.Info(); e == nil {
				size += fi.Size()
				n++
			}
		}
		return nil
	})
	return size, n
}
