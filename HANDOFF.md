# 📜 《列王与尘土》项目技术与运维交接文档（v2.6.0 · 本地升级整合版）

> [!NOTE]
> **本地改版与线上版本说明**：当前工作区已整合 7 项玩法与体验升级（时间流速与生存优化、即时赶路与护送结算、联机组队与 4 项团队委托、多人轮流主攻与 3D D20 独立战斗页、伙伴 AI 助手与 4 家 BYOK、铁杉铜金大字美学、双端 E2E 验收）。线上 Cloud Run 现有运行版本 `realm-00009-kfs` 仍为升级前的历史快照，**尚未自动部署本次本地改动**；发布前须先完整通过 `npm test` 与 `node tools/ui-smoke.mjs`。

> [!CAUTION]
> **新开对话前的环境隔离必读提醒**：  
> 在 Antigravity 云端远程环境（Remote Environment）中，**每个独立对话运行在各自隔离的虚拟机（VM）中**——直接新建空白对话时，新 VM 里默认**没有**当前 VM `/home/antigravity/realm` 目录下的源码文件（线上已部署的 Cloud Run 服务与 Firestore 数据库则不受影响，永久保留在你的 Google Cloud 账号下）。  
> **跨对话保留源码的两种做法**：
> 1. **推送至 GitHub（最推荐）**：在本对话连接 GitHub 插件后将源码推送到你的仓库，新对话关联该仓库即可自动克隆。
> 2. **放入 Project（项目）挂载源码包**：打包纯净源码压缩包（不含 `node_modules` 与 `.localdata`），将本对话移入 Project 并挂载该压缩包，新对话即可直接解压继续开发。

---

## 一、生产环境与云资源元数据

| 配置项 | 当前线上值 | 说明 |
| --- | --- | --- |
| **项目名称 / 版本** | `realm-kings-and-dust` / **`2.6.0`** | 写实中世纪低魔奇幻多人在线文字冒险 |
| **公开访问地址** | https://realm-192661226952.us-east1.run.app | HTTP + WebSocket (`/ws`) 同端口托管 |
| **GCP Project ID** | `fleet-structure-qtpdm` | Google Cloud **Starter Tier**（免费沙箱层） |
| **Cloud Run 服务与区域** | 服务名 `realm` · 区域 `us-east1` | 历史运行版本：`realm-00009-kfs`（Node.js 22） |
| **Firestore 数据库** | 命名库 **`realm-db`**（Enterprise Free-Tier） | 配置文件：`firebase-applet-config.json` |
| **Firebase Web App ID** | `1:192661226952:web:a3d9bcdf1a2384de646cfd` | 仅启用 Google Sign-In，`firestore.rules` 全拒绝客户端直连 |
| **AI 环境变量** | `GEMINI_API_KEY`（已配置于 Cloud Run 服务环境变量） | 默认主模型 `gemini-flash-lite-latest`，回退 `gemini-flash-latest` |

> [!WARNING]
> **待办安全事项**：线上历史 `GEMINI_API_KEY` 曾在早期聊天记录中明文出现。建议前往 Google AI Studio 轮换生成新 Key，随后使用下方第六节的 `--update-env-vars` 命令无缝替换；文档与代码仓库内严禁写入任何真实密钥或凭据。

---

## 二、代码架构地图（约 16,912 行）

采用 **服务端权威模拟 + Mixin 模块化架构**（无前端构建步骤，原生 ES Module + Canvas 2D + Web Audio）：

```mermaid
flowchart TD
  S["server.js (Express + ws + 1s 主循环 + 离线追赶 + 单 socket 身份隔离)"] --> W["World (src/sim.js 宏观世界模拟)"]
  S --> G["Game (src/game.js 玩家与指令调度)"]
  S --> CM["Companion (src/companion.js 伙伴私密问答与 BYOK 代理)"]
  S --> ST["Store (src/store.js: FirestoreStore / LocalStore)"]
  S --> N["Narrator (src/narrator.js: 程序化文本 + Gemini LLM)"]
  W --- WG["src/worldgen.js (64×44 地图/河流/聚落/路网生成)"]
  W --- TR["src/terrain.js (动态地形变迁 + 枯萎蔓延主线)"]
  W --- D["src/data.js (生物群系/商品/种族/出身/7槽装备/怪物/时间常量)"]
  G --- TV["src/travel.js (估程预览/即时赶路/护送即时结算 escortNow)"]
  G --- PT["src/party.js + src/party-jobs.js (联机组队/会合/队聊/4项团队委托)"]
  G --- CB["src/combat.js (轮流主攻 D20 战斗同步 + {t:'battle'}/{t:'roll'})"]
  G --- ML["src/military.js (参军随军/守城/军功晋升)"]
  G --- LN["src/lineage.js (衰老/疾病/永久死亡/子嗣继承/保护期)"]
  G --- SC["src/society.js (房产库房/田庄铺面收租/市民骑士男爵封邑)"]
  G --- GD["src/guilds.js (结社佣兵团/共享迷雾/玩家托管契约/留言板)"]
  G --- AC["src/activities.js (制作锻造/秘药饮酒/赌骰/祈祷施舍/比武/打劫通缉)"]
  G --- DV["src/delve.js (多层古墓探险/异端盘问/骨卜/吟游歌谣)"]
  G --- FT["src/fortune.js (四大罕世奇遇: 藏宝图/遗物/命运契书/古魂附体)"]
```

### 核心文件职责速查

- **入口与存储**：
  - `server.js`：HTTP/WS 入口、最多 60 游戏日离线追赶、定期存档、`hello.localAuth` 能力声明、单 socket 单身份校验（冲突关闭 `1008`）、`companion.cancel(ws)` 生命周期钩子与 companion 异常脱敏。
  - `src/store.js`：生产用 `FirestoreStore`（`K_SERVICE` 或 `USE_FIRESTORE`），本地开发用 `.localdata` `LocalStore`（仅本地支持 `dev:<uid>` 令牌）。
  - `firestore.rules`：服务端 Admin SDK 独占读写，客户端全拒。
- **世界层（`World.prototype`）**：
  - `src/worldgen.js`（`WORLDGEN_VERSION = 3`，`64×44 = 2816` 格）、`src/sim.js`（`STATE_VERSION = 2`，经济、人口、战争、盗匪、怪物、商队、传闻、委托，兜底初始化 `world.st.parties`）、`src/terrain.js`（战火焦土 `X`、山火、春汛洪水、盛世垦荒、【枯萎蔓延】主线 `B`）、`src/data.js`（**`REAL_MS_PER_GAME_MIN = 2000`**，即 `1 现实秒 = 0.5 游戏分`、`1 游戏日 = 48 现实分钟`）、`src/names.js`、`src/rng.js`。
- **玩家层（`Game.prototype` 与协助模块）**：
  - `src/game.js`：角色状态、`sendState`、`Game.VERBS` 最长中文前缀匹配、遭遇触发、`catalog` / `route` 指令、护送与市场/店铺处理。
  - `src/travel.js`（**新增**）：路线规划 `plan`、私密副本估程 `estimate`（准确模拟吃口粮减重与疲劳拖速）、即时赶路 `travelNow`（沿路即时扣体况/点亮迷雾/遇敌暂停续行，绝不推进共享世界时钟）、护送商队即时结算 `escortNow`（含 `c._resolving`、`p._escortSettling`、`c._settled` 防重入与防重复领赏锁）。
  - `src/party.js`（**新增**）：持久化队伍（`world.st.parties`）、内存索引 `this.teams`、2 分钟临时邀请/入队申请（`INVITE_LIFE = 120000`）、同地自动跟随与异地 `会合`、队聊、离队/解散、断线重连保留与 `restoreParty` 成员身份一致性校验。
  - `src/party-jobs.js`（**新增**）：4 项限定人数与出身职业的团队委托（`1.暮色巡防` / `2.林地伏击` / `3.救济车队` / `4.勘查麦田`）、服务端实时校验 `partyRequirement`、`team.job = null` 先消费再发奖、`p.partyPaid[job.id] = w.day` 每日每人防重复领奖。
  - `src/combat.js`（**升级**）：同步结算 3 回合起（多人队扩至 `Math.max(3, party.length)` 回合）的轮流主攻 D20 战斗；跳倒地队友顺延下一存活者；同 tick 同步处理倒地/抢劫/撤退与 `detachParty`；向所有参战队员下发完全一致的结构化 `{ t: 'battle' }` 与非阻塞 `{ t: 'roll' }` 消息。
  - `src/companion.js`（**新增**）：伙伴服务端服务（`createCompanionService`），支持 `byok` / `default` / `local` 三级模式；`buildVisibleContext` 严格镜像玩家自身可见状态（宝图仅暴露模糊圆心 `cx, cy`）；4 家官方固定端点白名单与 4 套伙伴人设；单连接并发=1、限流、超时中止与响应体 64 KB 上限。
  - `src/lineage.js`（**升级**）：衰老、病痛、永久死亡与继承；新手免死保护调至 `PROTECT_DAYS = 30`、继承人 `HEIR_PROTECT_DAYS = 7`；下调 `DEATH_P` 致死率；`updateSick` 放缓掉血并设 15% 生命保底；阵亡时调用 `detachParty` 并清理遗留状态。
  - 其余既有模块：`src/military.js`、`src/society.js`、`src/guilds.js`、`src/activities.js`、`src/delve.js`、`src/fortune.js`、`src/narrator.js`。
- **前端（`public/`）**：
  - `public/index.html`、`public/style.css`、`public/app.js`：铁杉深绿黑（`#101b1d`）+ 铜金（`#e1bb76`）零紫色大字美学（基准 `17px`）、情境选项按钮、`#sheet` 市场/店铺交互弹窗、地图选点估程卡、队伍与委托面板（2 秒状态推送保护队聊输入焦点）、本地多槽位 `localAuth` 下拉与 `?dev=<id>` 直进、360px 手机窄屏适配、Web Audio 合成器。
  - `public/battle.js`、`public/battle.css`、`public/battle-valley.svg`（**新增**）：独立 3D 二十面体 D20 战斗页（物理对立面之和=21，Canvas 2D 透视投影与弹跳，按服务端 `nat` 确定性落面）、纯状态机 `createBattleController`、1x/2x 倍速、跳过/重播、逐回合回看定格、非阻塞 `{ t: 'roll' }` 检定浮条（含平局 `tie`）。
  - `public/onboarding.js` 在首次可玩状态显示三步新手引导，支持跳过、直接开始、从指南重看或调用 `companion.openSettings()` 打开可选密钥设置。引导本身不接收或校验密钥。
  - `public/companion.js` 和 `public/companion.css` 负责伙伴面板、点击互动、切换形象、改名与个人 API 设置。默认代号为 Gpt、Deepseek、Gemini、Claude。改名不影响服务商，恢复默认只清除当前伙伴昵称。`reset()` 在切身份、被踢或换继承人时清空对话与密钥。
  - `joined` 时为引导和伙伴设置同一身份标识（本地槽位 `local:<slot>` 或 Firebase 账号 `firebase:<uid>`）。浏览器分别用 `realm.onboarding.v1:<ownerId>` 和 `realm.companion.name.<ownerId>.<petId>` 记录引导状态与昵称，均不跨设备同步。不要在这些记录里写入密钥或聊天内容。
  - `public/pet-sprite.js` 读取 `public/art/companions/manifest.json`，用 Canvas 播放本地透明 WebP 精灵图。四个目录分别对应 Gemini 猫娘、OpenAI 白发龙娘、DeepSeek 鲸尾女仆和 Claude 小人，各有待机、思考、庆祝、警戒四种动作。顶栏和面板共用播放器。系统开启减少动态效果时显示首帧，精灵图加载失败时面板回退到 `public/art/pet-*.svg`。
  - 动画素材来自 [hunmer/aboutme-pets](https://github.com/hunmer/aboutme-pets#来源与许可)，仅限非商业用途。发布时保留[素材署名与许可说明](public/art/companions/CREDITS.md)，衍生素材遵循相应的共享要求。另有用户提供的三张 GPT 龙娘表情，位于 `public/art/companions/expressions/`。
- **测试与验收（`test/`、`tools/`）**：
  - `test/travel.test.js`、`test/party-combat.test.js`、`test/battle.test.js`、`test/companion.test.js`、`test/integration.test.js`。
  - `tools/ui-smoke.mjs`（桌面 1440×900 + 手机 390×844 / 360×780 双端真实浏览器 E2E 验收）。

---

## 三、核心 WebSocket 消息协议（新增与变更）

WS 路径 `/ws`，单帧 `maxPayload = 16 KB`，心跳间隔 25s。原有 `auth` / `create` / `heir` / `cmd` / `state` / `fog` / `world` / `msg` 保持向后兼容，新增及扩展消息如下：

| 消息类型 `t` | 方向 | 关键字段 | 说明 |
| --- | --- | --- | --- |
| `hello` | S → C | `localAuth: boolean`, `map`, `overview`, `pol` | 连接握手。`localAuth: true`（`store.kind === 'local'`）时前端显示「本地存档」槽位下拉框；生产 `false` 时加载 Firebase Google 登录。 |
| `route` | S → C | `sx, sy, x, y, sid, dest, path, steps, hunger, fatigue, rations, danger, visited, teleportCost, canAffordTeleport, teleportBlock, error?` | 由指令 `估程 <目标>` 触发，地图显示步行消耗与已到访地点的传送报价。 |
| `state.p` | S → C | `visited, portalCosts, teleportBlock, friendsInfo` | 角色保存到访地点 ID，服务端按当前位置算价并在执行时校验。双向好友关系保存在世界的 `friends` 中，申请仅在内存保留 3 分钟。 |
| `catalog` | S → C | `kind: 'market' \| 'shop'`, `sid`, `rows[]` | 由指令 `市场` / `商店` 触发，前端打开 `#sheet` 交互弹窗，支持一键买 1/买 5/卖 1/全卖/购买装备。 |
| `battle` | S → C | `kind`, `enemy: {name, power}`, `allies[]`, `power`, `odds`, `tags[]`, `rounds[]`, `win`, `slain`, `score`, `aftermath[]` | 战斗同步结算后向所有参战队员下发完全一致的战报，驱动 `public/battle.js` 3D D20 动画播放与逐轮回看；每轮含 `actor`（主攻手）、`player`/`enemy` 骰点、`margin`/`score` 与 `allies` 血量快照。 |
| `roll` | S → C | `label`, `nat`, `bonus`, `total`, `dc`, `ok`, `tie?`, `lucky?` | 非战斗 D20 检定（逃跑、谈判、酒馆赌骰等），前端以非阻塞浮条展示，不打断已打开的战斗舞台。 |
| `companion` | C ↔ S | C→S: `action: 'status' \| 'ask' \| 'test'`, `reqId`, `question?`, `petName?`, `petStyle?`, `provider?`, `model?`, `apiKey?`<br>S→C: `kind: 'status' \| 'reply' \| 'test' \| 'error'`, `reqId`, `mode?` (`byok`/`default`/`local`), `text?`, `fallback?`, `fallbackReason?`, `notice?`, `mood?`, `providers?` | 伙伴私密问答与 BYOK 连通测试；严格仅回传请求方当前合法入场 socket，绝不广播他人。 |

---

## 四、核心设计约束、存档兼容与安全防线（接手必读）

### 1. 已定调的产品边界（切勿违背）
- **不做**玩家带兵打仗 / 自建王国、**不做** NPC 随从与结婚系统、**不做**全服唯一装备（四阶古墓珍品与奇遇遗物均为商店不售、可重复获取）。
- 保持写实中世纪低魔基调与古朴中文文案。游戏界面和地图沿用铁杉深绿与铜金配色，不使用紫色。随行角色保留原画配色，包括猫娘的紫发与龙娘的紫眸。
- 奇遇必须保持低触发率与 4 游戏日角色冷却（`p.fortuneCd`），不可泛滥。

### 2. 存档向后兼容不变量
- **绝不轻易递增** `STATE_VERSION`（当前 `2`）或 `WORLDGEN_VERSION`（当前 `3`），否则线上世界会重新生成重置。
- **世界层兜底**：`World` 构造函数自动补齐 `world.st.parties = {}`（与 `notes/guilds/claims/fiefs/bounties/slain` 一致），老世界存档无缝加载。
- **角色层兜底**：`lineage.js` 的 `ensureLife(p)` 自动补齐 `p.partyPaid = {}` 及既有新字段；`party.js` 的 `restoreParty(p)` 校验在线角色与 `world.st.parties` 成员快照（比对 `dead` / `name` / `bg`），防止死亡、继承人或旧世界迁入角色错占原队伍席位。
- **行程与护送旧档迁移**：`travel.js` 兼容旧存档里可能残留的 `route.acc`（已消耗半步时间）、未完成的 `p.escort` 与 `muster` 忙碌状态，玩家上线/主循环触发时自动即时平滑结算，不卡死、不双发奖励。

### 3. 动态地形、属性增益与临时敌人契约
- **动态地形同步（`src/terrain.js`）**：`World.load(state)` 保留原始 `geo.biome0`，将 `geo.biome` 转为可变数组并重放 `st.terrain`，同步调整 `s.region.b`；独立使用 `rngT`；绝不覆盖定居点/遗迹（`tileSet[i] >= 0`）、水域（`D/S/L`）与雪峰（`N`）。
- **属性增益差分（`src/fortune.js`）**：第七槽 `equip.relic` 与古魂 `p.soul` 统一通过 `applyBuffs(p)` 与 `p.buffApplied` 差分写入 `p.skills`；`gainXp` 扣除 `p.buffApplied` 计算基础等级；`lineage.js` 的 `die()` 在选家学前**必须先调用 `clearBuffs(p)`**。
- **临时敌人与反作弊**：古墓战斗、挖宝守卫与团队委托生成的临时敌人必须带 `tmp: true`，绝不可写入 `w.st.monsters`；`tmapsSummary(p)` 下发前端与传入 `companion` 上下文时**只允许暴露模糊圆心 `cx, cy`**，绝不暴露真实 `x, y`。

### 4. 安全与隐私约束（新增核心防线）
- **单 socket 单身份（WS `1008`）**：`server.js` 严禁在同一 WebSocket 上二次绑定身份；若 socket 已处于 `_authBusy` / `_uid` / `_inGame` 再次收到 `auth`，立即调用 `companion.cancel(ws)` 并执行 `ws.close(1008, 'Reconnect to sign in')`。前端切换身份时主动关闭旧连接并重连新 socket。
- **伙伴与 BYOK 安全红线**：
  - 选择服务商或启用个人密钥会匹配对应伙伴，手动选形象只改变 `petStyle` 和角色设定。跨服务商切换必须清空上家的密钥与输入框，后续请求不得将旧密钥发往新服务商。
  - **端点与模型白名单**：仅允许 4 家官方固定 HTTPS 端点（`generativelanguage.googleapis.com`、`api.openai.com`、`api.deepseek.com`、`api.anthropic.com`）及 `PROVIDERS` 中显式列出的模型，禁止用户传入自定义 Base URL，且 `fetch` 固定 `redirect: 'error'` 杜绝 SSRF。
  - **密钥传递规范**：密钥仅放入请求头（`x-goog-api-key` / `Authorization: Bearer` / `x-api-key`），绝不拼接进 URL 查询参数；拒绝含空白或控制字符的密钥防 Header 注入。
  - **资源与并发限额**：单 WS 连接并发上限 = **1**（新请求立即 `abort()` 中止旧请求），滑动窗口限流每 **10 秒最多 4 次**；问题上限 400 字、回复上限 1200 字、超时 18 秒、上游响应体流式读取上限 **64 KB**（`MAX_UPSTREAM_BYTES = 64 * 1024`）。
  - **零落盘与零日志**：前端个人密钥仅存于 `createCompanion` 闭包内存，绝不写入 `localStorage`、`sessionStorage`、Cookie、URL 或游戏存档；服务端不保存密钥，不读取非 2xx 上游错误体（按 HTTP 状态码统一脱敏），且 `server.js` 对 `m?.t === 'companion'` 异常禁止打印日志。
  - **会话绑定与渲染防 XSS**：每次请求绑定不可变快照 `{ uid, name, gen, epoch }`，断线、被顶号、切换身份、死亡继承或调用 `cancel(ws)` 后迟到回复一律丢弃；`public/companion.js` 与 `public/battle.js` 全部内容严格使用 `textContent` 渲染，杜绝 XSS。

---

## 五、本地开发、自动化测试与双端验收

### 1. 语法校验与启动
```bash
# 全量 JS 语法检查
node --check server.js src/*.js public/app.js public/battle.js public/companion.js

# 本地启动（默认使用 .localdata 本地存储，首页可直接选本地存档或用 ?dev=p1 / ?dev=p2 双开）
node server.js
```
> **注意**：在 Linux 远程开发机中停止本地服务时，使用 `lsof -ti :8080 | xargs -r kill -9`，**切勿执行 `pkill -f "node server.js"`**（会误杀当前 Subshell 导致异常退出）。在 Windows PowerShell 中请按精确 PID 终止对应的 `node` 进程。

### 2. 单元与 WebSocket 集成测试（`npm test`）
```bash
npm test
# 或：node --test
```
主要测试文件如下。
- `test/travel.test.js`：4 倍慢速时间、保护期与温和生存曲线、估程与即时赶路、遇敌暂停续行、护送 `escortNow` 幂等防重入与共享时钟隔离。
- `test/party-combat.test.js`：单人/多人轮流主攻、`{ t: 'battle' }` 全队一致、倒地顺延、战死同步 `detachParty` 与 `{ t: 'roll' }`（含平局 `tie`）。
- `test/battle.test.js`：D20 几何对立面之和=21、遭遇去重与古墓不冲突、3/4/5 回合回放与跳过一致性、RAF 逐帧落面与 `reset()` 清理。
- `test/companion.test.js` 验证 4 家 BYOK 官方端点、请求头、重定向限制、上游报错脱敏、双玩家并发隔离、取消与继承人变更、单连接并发限制、64 KB 上限，以及服务商与伙伴联动、跨服务商清空密钥、前后端心情一致性和本地动画素材完整性。
- `test/integration.test.js`：本地 HTTP/WS 全链路、老存档无损加载、WS `1008` 单 socket 身份隔离、组队全生命周期、4 项团队委托全流程与防重复领奖、伙伴 WS 隔离与踢线清理。

### 3. 双端真实浏览器 E2E 验收（`tools/ui-smoke.mjs`）
```bash
node tools/ui-smoke.mjs
```
- 自动在 `os.tmpdir()` 复制隔离工作区并启动独立本地服（`store=local, ai=off`），绝不污染工作区 `.localdata/`。
- 使用本机 Chrome / Edge，拦截浏览器非本地请求，验证 1440×900 桌面端与 390×844 / 360×780 手机视口。覆盖创角、引导跳过与重看、无密钥开局、直达可选设置、四个伙伴代号、改名与恢复默认、换号隔离、刷新后昵称保留。BYOK 只用模拟密钥，不发起真实服务商请求。
- 同时验证静态资源、大字排版、窄屏无横向溢出、市场与店铺、估程和即时赶路、异地组队与会合、队聊输入保持、双人暮色巡防 3D D20 同步与防重复领奖。结束时输出 JSON 报告和截图路径。

---

## 六、Cloud Run 生产部署 SOP（Starter Tier 严格规范）

Starter Tier **严禁**使用 `Dockerfile`、`gcloud builds submit`、`gcloud services enable` 或 `--max-instances`；部署必须原样携带以下参数（不会覆盖已有的 `GEMINI_API_KEY`）：
```bash
cd /home/antigravity/realm
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy realm \
  --project=fleet-structure-qtpdm \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region=us-east1 --allow-unauthenticated \
  --labels=managed-by=antigravity --max=1 --no-cpu-boost --timeout=3600 --quiet
```

### 轮换更新线上 Gemini API Key 与巡检命令
```bash
# 仅更新 Key（务必用 --update-env-vars，切勿用 --set-env-vars）
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud run services update realm \
  --project=fleet-structure-qtpdm --region=us-east1 \
  --update-env-vars="GEMINI_API_KEY=你的新密钥" --quiet

# 检查服务健康状态与运行日志
gcloud run services describe realm --project=fleet-structure-qtpdm --region=us-east1 --format="yaml(status.conditions,status.latestReadyRevisionName)" --quiet
gcloud run services logs read realm --project=fleet-structure-qtpdm --region=us-east1 --limit=30 --quiet
```

---

## 七、国内云服务器（阿里云「云工开物」+ `7yoi.com`）独立迁移清单

若后续在阿里云服务器部署**国内免代理直连独立服**，仅需做以下 4 点轻量改造（核心玩法代码 `src/*.js` 100% 免改通用）：
1. **存储层**：直接复用现成的 `LocalStore`（`src/store.js`，不设 `K_SERVICE` 和 `USE_FIRESTORE` 即自动落盘至 `.localdata/`），并将 `server.js` 中 `HOST` 设为 `'0.0.0.0'`。
2. **登录层**：将 `public/app.js` 的 Firebase Google 弹窗登录与 `store.js` 的 `verifyToken` 替换为本地 `账号 + SHA-256/scrypt 密码哈希` 注册登录（存入 `.localdata/accounts.json`）。
3. `public/index.html` 不依赖外部 Google Fonts，`style.css` 内置本地中文字体回退栈。图标与伙伴动画均使用本地资源，部署时需包含 `public/art/companions/` 下的清单、署名和 WebP 文件。
4. **AI 接口（若为内地机房）**：服务端默认叙事可将 `src/narrator.js` 的 `llm()` 请求地址改为阿里云百炼（通义千问）或 DeepSeek 的 OpenAI 兼容接口（或用 Cloudflare Worker 反代 Gemini）；伙伴 BYOK 已原生直连 DeepSeek 官方接口。

---

## 八、新对话一键接手提示词（复制即用）

当你开新对话并挂载好 GitHub 仓库或纯净源码包后，直接把下面这段话发给新对话即可无缝续航：

```text
请接手《列王与尘土》（v2.6.0）项目。
1. 先阅读项目根目录下的 HANDOFF.md 了解完整架构、WS 协议、存档兼容、BYOK 安全防线、测试/E2E 入口及线上 Cloud Run（project: fleet-structure-qtpdm, region: us-east1, service: realm, Starter Tier）部署规范。
2. 请始终用简洁的中文回复，提及文件和函数时附上 file:// 链接。
3. 本次我的新需求是：【在这里写你的新需求】
```
