# 📜 《列王与尘土》项目技术与运维交接文档（v2.6.0）

> [!CAUTION]
> **新开对话前的环境隔离必读提醒**：  
> 在 Antigravity 云端远程环境（Remote Environment）中，**每个独立对话运行在各自隔离的虚拟机（VM）中**——直接新建空白对话时，新 VM 里默认**没有**当前 VM `/home/antigravity/realm` 目录下的源码文件（线上已部署的 Cloud Run 服务与 Firestore 数据库则不受影响，永久保留在你的 Google Cloud 账号下）。  
> **跨对话保留源码的两种做法**：
> 1. **推送至 GitHub（最推荐）**：在本对话连接 GitHub 插件后将 `/home/antigravity/realm` 推送到你的仓库，新对话关联该仓库即可自动克隆。
> 2. **放入 Project（项目）挂载源码包**：已为你打包好纯净源码压缩包 `/home/antigravity/realm-v2.6-source.tar.gz`（约 200 KB，不含 `node_modules`），将本对话移入 Project 并挂载该压缩包，新对话即可直接解压继续开发。

---

## 一、生产环境与云资源元数据

| 配置项 | 当前线上值 | 说明 |
| --- | --- | --- |
| **项目名称 / 版本** | `realm-kings-and-dust` / **`2.6.0`** | 写实中世纪低魔奇幻多人在线文字冒险 |
| **公开访问地址** | https://realm-192661226952.us-east1.run.app | HTTP + WebSocket (`/ws`) 同端口托管 |
| **GCP Project ID** | `fleet-structure-qtpdm` | Google Cloud **Starter Tier**（免费沙箱层） |
| **Cloud Run 服务与区域** | 服务名 `realm` · 区域 `us-east1` | 当前运行版本：`realm-00009-kfs`（Node.js 22） |
| **Firestore 数据库** | 命名库 **`realm-db`**（Enterprise Free-Tier） | 配置文件：`firebase-applet-config.json` |
| **Firebase Web App ID** | `1:192661226952:web:a3d9bcdf1a2384de646cfd` | 仅启用 Google Sign-In，`firestore.rules` 全拒绝客户端直连 |
| **AI 环境变量** | `GEMINI_API_KEY`（已配置于 Cloud Run 服务环境变量） | 默认主模型 `gemini-flash-lite-latest`，回退 `gemini-flash-latest` |

> [!WARNING]
> **待办安全事项**：当前线上 `GEMINI_API_KEY` 曾在早期聊天记录中明文出现。建议前往 Google AI Studio 轮换生成新 Key，随后使用下方第四节的 `--update-env-vars` 命令无缝替换。

---

## 二、代码架构地图（共 8,598 行）

采用 **服务端权威模拟 + Mixin 模块化架构**（无前端构建步骤，原生 ES Module + Canvas 2D + Web Audio）：

```mermaid
flowchart TD
  S["server.js (Express + ws + 1s 主循环 + 离线追赶)"] --> W["World (src/sim.js 宏观世界模拟)"]
  S --> G["Game (src/game.js 玩家与指令调度)"]
  S --> ST["Store (src/store.js: FirestoreStore / LocalStore)"]
  S --> N["Narrator (src/narrator.js: 程序化文本 + Gemini LLM)"]
  W --- WG["src/worldgen.js (64×44 地图/河流/聚落/路网生成)"]
  W --- TR["src/terrain.js (v2.6 动态地形变迁 + 枯萎蔓延主线)"]
  W --- D["src/data.js (生物群系/商品/种族/出身/7槽装备/怪物)"]
  G --- CB["src/combat.js (D20 三回合战斗/克制/逃跑/谈判)"]
  G --- ML["src/military.js (参军随军/守城/军功晋升)"]
  G --- LN["src/lineage.js (衰老/疾病/永久死亡/子嗣继承)"]
  G --- SC["src/society.js (房产库房/田庄铺面收租/市民骑士男爵封邑)"]
  G --- GD["src/guilds.js (结社佣兵团/共享迷雾/玩家托管契约/留言板)"]
  G --- AC["src/activities.js (制作锻造/秘药饮酒/赌骰/祈祷施舍/比武/打劫通缉)"]
  G --- DV["src/delve.js (v2.5 多层古墓探险/异端盘问/骨卜/吟游歌谣)"]
  G --- FT["src/fortune.js (v2.6 四大罕世奇遇: 藏宝图/遗物/命运契书/古魂附体)"]
```

### 核心文件职责速查
- **入口与存储**：[server.js](file:///home/antigravity/realm/server.js)（HTTP/WS、最多 60 游戏日离线补算、定期存档）、[store.js](file:///home/antigravity/realm/src/store.js)（生产用 `FirestoreStore`，本地开发用 `.localdata` `LocalStore`）、[firestore.rules](file:///home/antigravity/realm/firestore.rules)（服务端 Admin SDK 独占读写，客户端全拒）。
- **世界层（`World.prototype`）**：[worldgen.js](file:///home/antigravity/realm/src/worldgen.js)（`WORLDGEN_VERSION = 3`，`64×44 = 2816` 格）、[sim.js](file:///home/antigravity/realm/src/sim.js)（`STATE_VERSION = 2`，`1 现实秒 = 2 游戏分`，经济、人口、战争、盗匪、怪物、商队、传闻、委托）、[terrain.js](file:///home/antigravity/realm/src/terrain.js)（战火焦土 `X`、山火、春汛洪水、盛世垦荒、【枯萎蔓延】主线 `B`）、[data.js](file:///home/antigravity/realm/src/data.js)、[names.js](file:///home/antigravity/realm/src/names.js)、[rng.js](file:///home/antigravity/realm/src/rng.js)。
- **玩家层（`Game.prototype`）**：[game.js](file:///home/antigravity/realm/src/game.js)（角色状态、行军、市场商店、`Game.VERBS` 最长中文前缀匹配）、[combat.js](file:///home/antigravity/realm/src/combat.js)、[delve.js](file:///home/antigravity/realm/src/delve.js)、[fortune.js](file:///home/antigravity/realm/src/fortune.js)、[lineage.js](file:///home/antigravity/realm/src/lineage.js)、[society.js](file:///home/antigravity/realm/src/society.js)、[guilds.js](file:///home/antigravity/realm/src/guilds.js)、[military.js](file:///home/antigravity/realm/src/military.js)、[activities.js](file:///home/antigravity/realm/src/activities.js)、[narrator.js](file:///home/antigravity/realm/src/narrator.js)。
- **前端（`public/`）**：[index.html](file:///home/antigravity/realm/public/index.html)、[style.css](file:///home/antigravity/realm/public/style.css)、[app.js](file:///home/antigravity/realm/public/app.js)（离屏地形渲染、`terrV` 动态重绘、防重叠地名标注、Web Audio 合成器、本地 `?dev=<id>` 免登录调试支持）。

---

## 三、核心设计约束与防坑不变量（接手必读）

1. **已定调的产品边界（切勿违背）**：
   - **不做**玩家带兵打仗 / 自建王国、**不做** NPC 随从与结婚系统、**不做**全服唯一装备（四阶古墓珍品与奇遇遗物均为商店不售、可重复获取）。
   - 保持写实中世纪低魔基调与古朴中文文案；**前端 UI 与地图严禁使用任何紫色（purple/violet）色相**。
   - 奇遇必须保持低触发率与 4 游戏日角色冷却（`p.fortuneCd`），不可泛滥。
2. **存档兼容不变量**：
   - 修改世界或角色字段时，**不要轻易递增** `STATE_VERSION` 或 `WORLDGEN_VERSION`（递增会导致线上世界重新生成重置！）。新增字段一律在 `World` 构造函数 / `terrainInit()` 及 `lineage.js` 的 `ensureLife(p)` 中做向后兼容兜底初始化。
3. **动态地形同步契约（`src/terrain.js`）**：
   - `World.load(state)` 每次启动都会用 `seed` 重新生成原始 `geo.biome` 字符串。`terrainInit()` 会保留原始 `geo.biome0`（供 `staticMap()` 返回固定 2816 字符），将 `geo.biome` 转为可变数组并重放 `st.terrain`，同时增减 `s.region.b` 统计以真实影响城镇农林产出。
   - `terrain.js` 使用独立 `rngT`，避免扰乱主模拟随机数序列；绝不覆盖定居点/遗迹（`tileSet[i] >= 0`）、水域（`D/S/L`）与雪峰（`N`）。
4. **属性增益差分契约（`src/fortune.js`）**：
   - 第七槽 `equip.relic` 与古魂 `p.soul` 的四维技能加成统一由 `applyBuffs(p)` 通过 `p.buffApplied` 差分写入 `p.skills`，反复调用零漂移。
   - `gainXp` 以扣除 `p.buffApplied` 后的真实基础等级计算升级经验阈值；`lineage.js` 的 `die()` 在选取家学继承技能前**必须先调用 `clearBuffs(p)`**。
5. **临时敌人与反作弊契约**：
   - 古墓战斗与挖宝守卫生成的临时怪物必须带 `tmp: true`，只传给 `this.fight(p, 'monster', foe)`，**绝不可写入 `w.st.monsters`**。
   - `tmapsSummary(p)` 下发前端时**只允许暴露模糊圆心 `cx, cy`**，绝不可下发真实藏宝坐标 `x, y`。

---

## 四、测试、运维与 Cloud Run 部署 SOP

### 1. 本地开发与语法校验
```bash
cd /home/antigravity/realm
node --check server.js src/*.js public/app.js
# 本地启动（使用 .localdata 本地存储，浏览器访问 http://localhost:8080/?dev=tester 免 Google 登录调试）
node server.js
```
> **注意**：在远程开发机中停止本地服务时，使用 `lsof -ti :8080 | xargs -r kill -9`，**切勿执行 `pkill -f "node server.js"`**（会误杀当前 Subshell 导致异常退出）。

### 2. Cloud Run 生产部署命令（Starter Tier 严格规范）
Starter Tier **严禁**使用 `Dockerfile`、`gcloud builds submit`、`gcloud services enable` 或 `--max-instances`；部署必须原样携带以下参数（不会覆盖已有的 `GEMINI_API_KEY`）：
```bash
cd /home/antigravity/realm
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy realm \
  --project=fleet-structure-qtpdm \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region=us-east1 --allow-unauthenticated \
  --labels=managed-by=antigravity --max=1 --no-cpu-boost --timeout=3600 --quiet
```

### 3. 轮换更新线上 Gemini API Key 与巡检命令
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

## 五、国内云服务器（阿里云「云工开物」+ `7yoi.com`）独立迁移清单

若后续在阿里云服务器部署**国内免代理直连独立服**，仅需做以下 4 点轻量改造（核心玩法代码 `src/*.js` 100% 免改通用）：
1. **存储层**：直接复用现成的 [`LocalStore`](file:///home/antigravity/realm/src/store.js)（不设 `K_SERVICE` 和 `USE_FIRESTORE` 即自动落盘至 `.localdata/`），并将 `server.js` 中 `HOST` 设为 `'0.0.0.0'`。
2. **登录层**：将 `public/app.js` 的 Firebase Google 弹窗登录与 `store.js` 的 `verifyToken` 替换为本地 `账号 + SHA-256/scrypt 密码哈希` 注册登录（存入 `.localdata/accounts.json`）。
3. **静态资源**：删除 `public/index.html` 中 `fonts.googleapis.com` 的两行 `<link>`（`style.css` 已内置 `'Source Han Serif SC', 'Songti SC', 'STSong', 'SimSun', serif` 本地中文字体回退栈，国内秒开不卡加载）。
4. **AI 接口（若为内地机房）**：将 `src/narrator.js` 的 `llm()` 请求地址改为阿里云百炼（通义千问）或 DeepSeek 的 OpenAI 兼容接口（或用 Cloudflare Worker 反代 Gemini）。

---

## 六、新对话一键接手提示词（复制即用）

当你开新对话并挂载好 GitHub 仓库或 `realm-v2.6-source.tar.gz` 后，直接把下面这段话发给新对话即可无缝续航：

```text
请接手《列王与尘土》（v2.6.0）项目。
1. 先阅读项目根目录下的 HANDOFF.md 了解完整架构、线上 Cloud Run（project: fleet-structure-qtpdm, region: us-east1, service: realm, Starter Tier）部署规范及防坑不变量。
2. 请始终用简洁的中文回复，提及文件和函数时附上 file:// 链接。
3. 本次我的新需求是：【在这里写你的新需求】
```
