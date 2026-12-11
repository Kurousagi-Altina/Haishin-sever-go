---
name: tabletop-rules-audit
description: 核查或改进跑团房间（www/js/tabletop-*.js + backend/tabletop_*.go）的 DnD 2024 自动化——法术解析、职业特性、专长、状态、房间开关。用户说「检查 / 核对 / 测试法术（特性、专长、设置）」「某个法术判定不对」「加一个职业特性 / 专长的自动化」「批量核查规则」时使用。
---

# 跑团房间规则自动化：核查与改进

完整背景、上次核查结果、遗留问题清单和优化顺序都在 `docs/自动化核查手册.md`。规则细节和每次修正的记录在 `docs/战斗规则.md`，代码结构在 `CLAUDE.md` 的 Tabletop 部分。动手前先读手册的第 3 节（核查清单）和第 5 节（容易踩的坑）。

## 硬性约定

- 规则只认 **2024 玩家手册**。规则库 `dnd/rules/01-核心规则/玩家手册2024/*.json` 只有摘要，而且摘要会写错；拿不准时查不全书原文，或者直接说依据是什么。
- 只动跑团房间，其他页面不看也不改；COC 角色卡（`system:"coc"`）属于另一条线。
- 规则要在服务器上生效：AC、豁免、抗性、状态都由服务器结算。客户端只负责预选和显示，两边要一致。
- 每改一次前端，就把 `www/tabletop.html` 里所有 `?v=` 换成新版本号（`sed -i 's/v=旧/v=新/g'`）。
- 改完同步更新 `docs/战斗规则.md`（新开一节或追加）和 `CLAUDE.md`。如果结论改变了手册内容，也更新 `docs/自动化核查手册.md`。
- 合并、部署只在用户明确说「合并并部署」之后做。

## 工作流程

### 1. 先跑机器能跑的
```bash
node scripts/tt-audit/harness.js              # 全部前端脚本能否加载（语法 / 加载错误）
node scripts/tt-audit/spells.js               # 391 个法术按疑点分组
node scripts/tt-audit/spells.js 缓慢术 火球术   # 单个法术的完整解析 + 升一环
node scripts/tt-audit/spells.js --all         # 写出 scripts/tt-audit/out/spells.tsv（不提交）
cd backend && go vet ./...                    # Go 工具链路径见用户的记忆 / 本机配置
```
要测其他纯函数时，在 Node 里 `require('./scripts/tt-audit/harness').load()`，再用 `tt.run('表达式', {变量})`。

### 2. 范围大时拆给并行的只读子任务
按手册 2.4 的五个领域拆：职业一、职业二 + 覆盖表、专长、开关 + 状态、法术特殊处理。给每个子任务的要求：
- 只读
- 结论注明依据（json 还是规则知识）
- 只报在代码里核实过的问题
- 拿不准的放进「待验证」，并写出实测方法

**子任务报回来的每一条，修之前都要自己到代码里确认。**

### 3. 修
常见的改法和位置：

| 要改的 | 位置 |
|---|---|
| 法术数据不对 | `SPELL_FIX`（tabletop-action.js 顶部，在 finishAction 开头执行；要去掉升环用 `a.noUpcast`） |
| 范围内「由你选择」 | `AREA_PICK`（`'pick'` = 至多 N 名，`'choose'` = 任意数量） |
| 只在施放时圈目标、效果跟着生物走 | `NO_ZONE` |
| 施放即挂状态 | `SPELL_BUFFS` |
| 标记类（命中加伤） | `MARK_SPELLS` + class2.js 的 `x2TargetMods` |
| 武器戏法 / 斩击 / 武器增益 | tabletop-wspell.js |
| 新状态 | tabletop-status.js 的 `STATUS_DEFS`。要服务器生效的写 `adv` / `resist`；带失能的加进 `INCAP_STATUS`（客户端）和 `ttIncapIDs`（tabletop_action.go） |
| 职业按钮 | tabletop-class.js / tabletop-class2.js。扣次数用 `cxSpend` / `cxSpendN`，然后**同步**打开行动框（取消时 `a._refunds` 会自动退回）；每回合一次用 `econ.<key> = turnKey()`，「到你下回合开始」用 `fcbMarkUntilTurn` |
| 反应 / 翻转结果 | tabletop_traits.go 的 `reactAction`。成功后要设 `hitFlip` / `saveFlip`，结果会写回原记录，防止重复翻转 |
| 专长 | tabletop-feats.js 的 `registerFeat`（钩子见文件头）。别名加到 feats-magic.js 末尾的别名表 |
| 开关 | 客户端 `clsOn('hcX')` / `hintOn(k)`，服务器 `room.setting(k, true)`；新键加进 `ttSettingKeys` + `AUTO_GROUPS`；AUTO_SWITCH 只列真的自动化了的名字（正则要锚定） |

### 4. 浏览器实测（手册 2.3）
- 本地编译服务器，打开 `http://127.0.0.1:8099/tabletop.html?room=…`，用本地测试账号登录（不在线上输入凭据，也不在聊天里重复密码）。
- 用 `op({...})` 直接发行动构造情景；用 `openActionDialog` → `startActionTargeting` → `confirmActionTargeting` 走完整前端流程。
- 看三样东西：`scene.items[id].status`、`logEntries` 最后一条的 `act.targets[].note`，以及控制台错误。
- 测完把测试改动还原。

### 5. 收尾
- `go vet`、`harness.js` 都通过，`?v=` 已经改过。
- 文档已经同步。
- 提交信息的末尾加上 Co-Authored-By，开 PR。
- 告诉用户哪些测过、哪些没测、哪些问题还留着（写进手册 4.2）。
