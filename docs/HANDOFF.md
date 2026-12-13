# AI 交接文档 — 《高架环游：鹈鹕鬼火 3D》（Highway Weather Atlas）

> 交接日期：2026-12-13  
> 项目仓库：`D:\code\高架环游`（Git `main` 分支）  
> 当前状态：**阶段性研发任务全部完成**，Slice 1 → Slice 14 均已通过生产构建与 RTX 4060 无头 Edge WebGL2 实机视觉/逻辑验收（**0 控制台报错、0 警告、0 WebGL 错误、0 外部网络请求、0 NaN**）。

---

## 1. 快速上手必读

在修改任何代码前，请先浏览以下三份项目基线文档：
1. `AGENTS.md` — 净室版权红线、WebGL2 MRT 架构契约与交付纪律（Codex/子代理通用守则）；
2. `PLAN.md` — 原始垂直切片规划与设计理念；
3. 本文档 `docs/HANDOFF.md` — **现网最新真相源（Single Source of Truth）**，涵盖后期新增的 Slice 6–14 变更（去画意、默认晴天、第一人称手套、350 KM/H 过载、一命挑战结算、3D/2D 双向切换、手机横屏优先、Slice 12 全套 3D 漫画涂鸦风 UI + 方案 A 磨砂开始界面、Slice 13 主动技能「超载 / 400+ 极限超载」，以及 Slice 14 **可视化按键换绑设置 + 丝滑按住连续变道**）。

> ⚠️ **注意**：`PLAN.md` 是立项初期规划，部分早期默认值后来应用户要求已更新（例如默认天气已改为 `sunny`、画意滤波已取消、3D 界面已升级为漫画涂鸦风并新增磨砂开屏开始界面、新增第 4 机位第一人称与 350 KM/H 过载）。**遇到冲突时一律以当前代码和本文档为准。**

---

## 2. 技术栈与核心红线

- **技术栈**：`Three.js ^0.174.0` + `Vite ^6.2.0`（ES Modules，WebGL2 / `GLSL ES 3.00`，零 TypeScript，零 UI 框架，零音频/图像外部文件）。
- **零外部素材 / 零 CDN**：所有 3D 几何体、Canvas2D 纹理（沥青法线/积水/双语龙门路牌/都市广告牌）、2048×1024 天球积云与远景烘焙、以及 WebAudio 引擎/风雨雷电/96 BPM 巡航电台**100% 由代码程序化生成**。
- **2D 模式共存**：`public/classic-2d.html` 是用户本人提供的原版 2D SVG 竞速单页（Vite 构建时直接复制到 `dist/classic-2d.html`）。**严禁改动其第 1~2280 行的原版游戏代码**；仅在文件尾部 `<!-- Highway Atlas: standalone pause menu -->` 注入了暂停钩子、同款橙白 `ESC` 暂停设置弹窗、全屏开关、手机横屏引导及 `切换到 3D` 链接。

---

## 3. 里程碑演进历史（Slice 1 → Slice 14）

| 阶段 | 核心交付 |
| :--- | :--- |
| **Slice 1** (`5de7b0e`) | Vite + Three.js 脚手架、6 天气线性光状态机、WebGL2 MRT 管线（RT0 HDR + RT1 Aux + Depth24）、5 阶段后处理与天球粒子 |
| **Slice 2** (`2a0d5d3`) | 等弧长傅里叶曲线 + Bishop 标架、15 槽流式高架（云江斜拉桥 + 弧形声屏障 + 龙门架）、10 槽流式 8 类建筑群、Floating-Origin 2000m 防抖动 |
| **Slice 3** (`902942c`) | 鹈鹕骑手 + 翡翠鬼火超跑全程序化建模（20 个独立 `celPartID` 分区、2-Bone IK 双翼、贝塞尔脖颈、守恒弧长双围巾、4 模式车灯、80/160/200 三阶特效） |
| **Slice 4** (`2ac210f`) | 4 车型立体社会车流、非保姆式 AI、「休闲 / 挑战」双模式、反四车道封死不变量、GPU 实例化 3D 爆炸与 Near-Miss 连击 |
| **Slice 5** (`ddaec70`) | 零音频文件 WebAudio 程序化声景（6 挡声浪 / 40m 伸缩缝双轮节拍 / 声屏障卷积混响 / 6 天气环境音 / 96 BPM 都市电台）+ 解耦 `hud.js` 与双指触控 |
| **Slice 6** (`becaf9e`) | 终极视觉精修：去桥下网格穿帮 + 街区裙房、下层立交延至 `±560m` 消除无头高架、`2048×1024` 3D 域扭曲 FBM 积云 + Mie 银边、Layer 3 外环楼群与 `cityAir/cityHorizon` 弥合天际线断层、晴天通透阳光、`2048×2048` 12-tap IGN 旋转 PCF 阴影、高速张力与动漫速度线 |
| **Slice 7** (`e373796`) | 14 槽高密挑战车流（同屏 12 辆）、TTC 三级避让计分、**满速准入【极限避让】**叠加过载至 `350 KM/H`（+5% 加速度 / +10 km/h × 13 层）、220→350 马赫钻石焰 + 3D 锥形音障蒸汽环 + OD 涡轮声浪 |
| **Slice 8** (`4643540`) | 第 4 机位第一人称视角、3D/2D 统一 `ESC` 暂停设置菜单与双向跳转、休闲模式同步解锁【极限避让】但不计分、350 km/h 追尾尾焰收束 |
| **Slice 9** (`cf97727`) | 第一人称立体羽毛前臂与翡翠金边骑行手套握把、默认启动改为 **3D 晴天**、永久取消画意滤波、文案统一简化为 `切换到 2D` / `切换到 3D`、全站焕新为**陶瓷白 × 活力橙** UI |
| **Slice 10** (`9491c4b`) | 跨浏览器全屏切换（`F` 键 + 气象台钮 + 3D/2D 暂停开关）、手机端横屏优先引导层（`一键全屏横屏` + `screen.orientation.lock('landscape')` + `844×390` 横屏专属布局） |
| **Slice 11** (`91ba505`) | **挑战模式一命不可复活 + 撞车即结算得分（仅 `R` 键/重开钮重玩）**、非线性高速得分曲线与三项分项结算面板、社会车辆无规律随机变道（提前 `1.75~2.85s` 闪烁高亮转向灯）与突发急减速（抢先 `0.28s` 亮高位+双刹车红灯） |
| **Slice 12–13** (`5c846d3`) | 3D 全界面重制为纯 CSS + 内联 SVG 漫画涂鸦风格 + 方案 A 磨砂开始界面 & 6 卡游戏指南；新增主动技能「超载 / 极限超载」（`Shift` 消耗 1 层过载获 `2.0s` / `+40%` 双向加减速与解除限速，`< 400 KM/H` 清爽气流推进，`>= 400 KM/H` 燃爆独立火红完全燃烧特效、顶部火焰「极限超载」与挑战得分 `×2`）；`public/classic-2d.html` 保持原样不动 |
| **Slice 14**（当前未提交） | **按键设置（可换绑 + 持久化）**：新增 `src/config/keybinds.js` 与漫画涂鸦风独立 `#keybindModal` 弹窗（开屏设置与局内暂停菜单均可进入），支持 12 项核心键位换绑、冲突自动互换、`ESC / 1–6` 保护、方向键副键智能回退（兼容本地演示脚本）、`localStorage` 持久化与全站 HUD/指南/结算键帽实时同步；**丝滑按住连续变道**：键盘与手机触控左右切道均支持「后按优先」连续按住追踪，60Hz 弹簧在 `>= 0.16s` 且距目标道 `<= 0.56` 时无缝顺接下一车道（横向速度平稳维持 `3.3–4.3 车道/秒` 零停顿、完整单弧压弯），并严密保护未结算的【极限避让】不被连切覆盖 |

---

## 4. 模块与文件地图

| 文件路径 | 核心职责与关键接口 |
| :--- | :--- |
| `index.html` | 3D 页面入口、漫画涂鸦风 `#startScreen` 开始界面与 6 卡 `#guideModal` 游戏指南、HUD（含顶部燃烧火焰 `#overloadBanner`）、移动端顶栏/触控踏板（含独立 `#touchOverload` 按钮）、`#rotatePrompt` 横屏引导、`#settlementOverlay` 挑战结算卡、`<dialog id="pauseModal">` 双态暂停/设置弹窗、`<dialog id="keybindModal">` 12 项可视化按键换绑弹窗与全站动态 `data-bind` 键帽 |
| `public/classic-2d.html` | 2D 模式单页（行 1–2280 为原版代码勿动；行 2281+ 为独立注入的橙白暂停菜单、全屏与横屏引导，**Slice 12–14 按用户要求未做视觉换装，继续保持原样**） |
| `src/main.js` | 60Hz 固定步长主循环、开屏 72 km/h 实时巡航与 `0.55s` 相机推镜转场、**丝滑按住连续变道（60Hz 前瞻无缝顺接 + 未结算极限避让优先级保护 + 音频节流）**、`OVERLOAD_SECONDS = 2` / `OVERLOAD_ACCEL_MULT = 1.4` / `OVERLOAD_INFERNO_KMH = 400` 主动技能「超载 / 极限超载」两段式状态机、`runOriginS` 连续里程、`rotateBlocked` 竖屏挂起保护、`shots[0..3]` 4 机位相机、Floating-Origin 重中心、挑战一命结算状态机、仅本地生效的 `window.__HIGHWAY_DEBUG__` 调试接口 |
| `src/config/weather.js` | 6 套天气线性光调色板（默认 `sunny`）、日落过渡弧线与暴雪延迟积雪状态机 |
| `src/config/keybinds.js` | 12 项可换绑按键配置、保留键校验（`ESC / 1–6 / 系统键`）、冲突自动互换、方向键/Shift 副键智能让位、短键帽格式化与安全 `localStorage`（`highway-atlas-keybinds-v1`）持久化 |
| `src/graphics/mrtMaterials.js` | GLSL3 MRT 材质工厂、`frameUniforms()` / `syncWeather()`、共享 `cityAir` / `cityHorizon` 大气模块、`12-tap` 旋转 PCF 阴影、`uOverdrive` / `uOverdrivePulse`、**`uOverloadThrust / uOverloadThrustPulse`（`< 400` 气流推进）与 `uOverload / uOverloadExtreme / uOverloadPulse / uOverloadBrake`（`>= 400` 完全燃烧火红着火/涡旋/灼烧带）**着色器 |
| `src/graphics/postPipeline.js` | 5 阶段管线：`stylize`（SSR + 暖暗色部件墨线；画意 Kuwahara 已永久关闭）→ `fxScene` 叠加 → 5 级 Bloom 下/上采样（含防 NaN/Inf 过滤）→ `composite`（主角保护径向模糊 + RGB 色散 + 双色/火红炽金动漫速度线 + 燃烧边缘热浪暗角 + 超频/超载点火冲击波环 + ACES 色调映射）→ `FXAA` |
| `src/graphics/textures.js` | Canvas2D + Sobel 沥青法线/积水贴图、中文双语高架龙门路牌、8 款都市广告牌 |
| `src/world/trackMath.js` | 确定性等弧长傅里叶高架曲线、`sampleTrack` / `sampleLane`、`CHUNK_LENGTH = 40`、`LANE_COUNT = 4`、`BRIDGE_PERIOD` |
| `src/world/viaduct.js` | 15 槽流式高架、云江双塔斜拉桥、弧形隔音屏、猫眼道钉、龙门架、延伸至 `±560m` 沉入地平线的下层横穿立交 |
| `src/world/cityscape.js` | 10 槽流式 8 类建筑群、近景低层裙房（`terrace`）、Layer 3 外环远景轮廓（`horizon`）、有机城市基底与云江水面 |
| `src/world/skyWeather.js` | 启动期一次性烘焙 `2048×1024` 无缝 3D 域扭曲 FBM 积云 + 多层远景图集、三区带状闪电、6 池 3D 天气粒子 |
| `src/entities/pelicanBike.js` | 鹈鹕骑手 + 翡翠鬼火超跑、第一人称 `setFirstPerson()`（隐藏头/喙/躯干及前部超载热浪壳，保留抬升车把 + 立体手套前臂 IK）、3D 锥形音障蒸汽环、**独立火红完全燃烧超载 VFX（炽红双联加力尾焰、燃烧涡旋与点火环、余烬火舌与急刹侧向泄压焰池、沥青灼烧带）**、无上限高速粒子防频闪保护 |
| `src/entities/traffic.js` | 14 槽零 GC 立体 4 车型车流、无规律变道（提前 `1.75~2.85s` 闪烁 9.8 HDR 琥珀转向灯）、偶发急刹（`0.28s` 预亮 13.2 HDR 猩红刹车灯）、数学 `wouldWall()` 防四车道封死（超 350 km/h 动态扩展生成视距与平滑防墙间距，杜绝单帧急停） |
| `src/entities/explosion.js` | GPU 实例化 3D 爆炸火球、冲击波环、弹道火花与弹跳 MRT 碎片（`CRASH_TIME = 1.9`） |
| `src/audio/soundEngine.js` | 零音频文件 WebAudio：6 挡 + OD 涡轮声浪（超 350 km/h 有界延展防削波）、**独立超载燃烧循环（熔炉轰鸣 + 加力喷流 + 急刹泄压）与 `playOverloadIgnite / playOverloadBrake`**、40m 伸缩缝双轮节拍、声屏障卷积混响、6 天气噪声床、多普勒擦肩/极限避让/爆炸音、96 BPM Lo-Fi 电台（带 `navigator.userActivation` 防警告保护） |
| `src/ui/hud.js` | DOM 绑定、开始界面/游戏指南/双态系统设置/**按键换绑弹窗录键与全站动态键帽同步**、键盘与触控「后按优先」连续按住变道追踪、仪表盘同步、挑战结算面板、`Fullscreen API` + 竖屏提示状态同步、`setPointerCapture` 双指多点触控 |
| `src/ui/styles.css` | 3D 全界面**漫画涂鸦风（暖纸白 `#FFF9ED` / 墨黑 `#141418` / 日落橙 `#FF641A` / 翡翠青 `#00E5A0` / 波普黄 `#FFD426` / 珊瑚红 `#FF3358`）**纯 CSS + 内联 SVG 响应式样式（含 `-webkit-mask-image` 兼容、方案 A 磨砂转场、桌面 `1280×720`、手机横屏 `844×390`、手机竖屏 `390×844`） |

---

## 5. 渲染与工程硬约束（后续修改务必遵守！）

1. **WebGL2 MRT 语义通道不可破坏**：
   - `RT0`（`RGBA16F`）：线性 HDR 颜色；
   - `RT1`（`RGBA8`）：`R = celPartID`，`G = 路面湿润度`，`B = 豁免标记`，`A = 1.0 表示主角 100% 锐利保护（免受径向速度模糊、色散、速度线与冲击波影响）`；
   - `DepthTexture`（`DEPTH_COMPONENT24`）：远裁剪 `uClip.y = 640`；
   - **所有半透明特效必须放入 `fxScene`（单色输出 + `fxDepth` 软深度测试）**，严禁写入主 MRT 破坏 `RT1`。
2. **Windows D3D11 ANGLE 零着色器警告铁律**：
   - 在任何非常数分支或循环内采样单层 RenderTarget 贴图（`tShadow` / `tInput` / `tAux` / `tSceneDepth` / `tBloom`）**必须使用 `textureLod(..., 0.0)`**，避免 HLSL `warning X3595`；
   - **严禁使用 GLSL `isnan()` / `isinf()`**（会触发 HLSL `warning X3577`），请改用 `all(greaterThanEqual(v, vecN(-1e6))) && all(lessThanEqual(v, vecN(1e6)))`。
3. **热循环零 GC 与显存卫生**：
   - `tick()`、`draw()`、`sound.update()`、`traffic.step()`、`pelicanBike.update()` 内严禁每帧 `new THREE.Vector3/Matrix4/Color`；
   - 任何动态创建的几何体/材质/RT 必须纳入 `.dispose()`。
4. **玩法核心不变量**：
   - **满速准入**：【极限避让】只能在 `speed >= currentMaxSpeed - 1.0` 时触发（休闲/挑战均可触发至 `350 km/h`，休闲不计分、挑战计分）；
   - **挑战一命结算**：`gameMode === 'challenge'` 撞车后设 `challengeGameOver = true`，**绝不调用 `recover()`**，必须按 `R`（或重开钮）重置；
   - **反四车道封死**：`traffic.js` 的 `wouldWall()` 与 `move()` 必须在任何车速/密度下保证 4 条车道至少留有 1 条安全通道；
   - **无残留文案**：UI 中统一使用 **`2D` / `3D`**，不使用“原版 / 重制版”；不恢复画意滤波按钮。

---

## 6. 调试接口与自动化验收指南

### `?debug=1` 调试句柄（`window.__HIGHWAY_DEBUG__`，仅限本地环境）
- 出于线上游戏隔离安全考虑，`src/main.js` 仅在本地环境（`localhost / 127.0.0.1 / [::1] / 0.0.0.0 / file:`）且带 `?debug=1` 时暴露 `window.__HIGHWAY_DEBUG__`；线上链接（如 GitHub Pages）完全不暴露该接口；
- 独立演示外挂目录 `autopilot/`（`autopilot.js / launch-demo.mjs / verify-autopilot.mjs / README.md`）仅保留在源码仓库供本地运行，绝不被 `index.html` / `src/` 引用，也绝不进入 `dist/` 生产构建与 GitHub Pages 部署产物。
- 启动 `npm run dev` 或 `npm run preview` 后访问 `http://127.0.0.1:.../ ?debug=1` 即可调用：
- 场景控制：`setWeather(key, instant)`、`setTransitionSnapshot(from, to, u)`、`setCameraPreset(0..3)`、`teleport(metres)`、`setLane(0..3, instant)`、`triggerLightning(0..2)`、`pause(bool)`；
- 玩法控制：`setMode('casual' | 'challenge')`、`setOverdriveStacks(0..13)`、`triggerOverload()`、`setSimulatedSpeed(kmh, allowOverdrive)`、`spawnTrafficTest(lane, relMeters, speedKmh, archetypeIndex)`、`resetRun()`；
- UI/音频控制：`startGame(instant)`、`setTitleOpen(bool)`、`setGuideOpen(bool)`、`setPauseMenuOpen(bool)`、`setKeybindModalOpen(bool)`、`getKeybinds()`、`setKeybind(action, code)`、`resetKeybinds()`、`setAudioMuted(bool)`、`setRadioEnabled(bool)`、`toggleFullscreen()`；
- 确定性步进与像素探针：`step(dtSeconds, count)`、`getState()`（含 `titleOpen / titleTransition / guideOpen / keybindModalOpen / steerHold / runDistanceS / rotateBlocked / overloadActive / overloadTimer / overloadExtreme / overloadChain / overloadBraking / scoreMultiplier / overloadReady` 等完整状态）、`samplePixels()`（返回 `meanLuma / stdLuma / hasNaN`）。

### 无头浏览器自动化 QA 习惯（Windows）
- 仓库 `.gitignore` 已忽略 `.codex-tasks/`，该目录保留了各阶段零依赖纯 Node CDP 脚本（`qa-slice5.mjs` ~ `qa-slice14-pm.mjs`），直接调用本机 Edge (`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`) + `vite preview` 在真实 RTX 4060 WebGL2 下截图与断言；
- Windows 上关闭子进程树必须使用 `taskkill /T /F /PID <pid>`，避免 `vite preview` 残留占用端口；
- 交付前标准命令：
  ```powershell
  Get-ChildItem -Path src -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
  npm.cmd run build
  ```

---

## 7. 后续可扩展方向建议（供下一阶段参考）

1. **本地持久化榜单与成就**：将挑战模式 `bestScore`、历史最高时速与极限避让纪录存入 `localStorage`（带安全 `try/catch`），并在结算面板展示历史 Top 5 成绩；
2. **哔哩哔哩 Toy 平台部署适配**：若后续上架 B 站 Toy 平台，可按平台规范验证相对路径静态部署（当前 `dist/index.html` 与 `dist/classic-2d.html` 已完全相对路径自包含，无需后端），或按需使用 `vite-plugin-singlefile` 打单文件包；
3. **更多赛道风貌与涂装**：在 `trackMath.js` / `viaduct.js` 增加海湾隧道或立交双层螺旋匝道，在 `pelicanBike.js` 增加多套鬼火涂装与头盔皮肤供暂停菜单切换；
4. **2D 模式玩法同步**：如后续希望把挑战一命结算或极限避让也反向移植到 2D 版，建议单独新建扩展脚本而非直接破坏 `public/classic-2d.html` 原始结构。
