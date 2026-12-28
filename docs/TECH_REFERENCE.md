# 高架环游：技术参考

[运行与打包](../README.md) · [玩法规则](../PLAN.md) · [工程守则](../AGENTS.md)

3D 版使用 Three.js、Vite、ES Modules、WebGL2 / GLSL ES 3.00 和 WebAudio。依赖及命令见 [package.json](../package.json)。模型、纹理和驾驶音效由项目代码生成，车载音乐使用本地音频，文档图片只供对照。

## 从哪里改

| 任务 | 入口与职责 |
| --- | --- |
| 主循环与驾驶 | [main.js](../src/main.js) 管理固定步进、相机、拍立得模式、车道、避让、超载、流派调校、计分及结算；[drivingMechanics.js](../src/gameplay/drivingMechanics.js) 管理尾流弹弓、六天气物理与自动气象环游；[roadEvents.js](../src/gameplay/roadEvents.js) 管理外侧养护区、跳台飞跃与特种擦肩；[pelicanExpress.js](../src/gameplay/pelicanExpress.js) 管理鹈鹕急送限时送达；[ghostReplay.js](../src/gameplay/ghostReplay.js) 管理 4Hz 确定性高分影子录制（车流种子 + 气象时间轴 + 轨迹，挑战/急送各留前三）与主动挑战回放；[multiplayerExpress.js](../src/gameplay/multiplayerExpress.js) 管理八人急送大奖赛（2×4 发车格、3-2-1-GO、AI 对手/100ms 远端插值、观战与金额优先排名） |
| 车辆与路况实体 | [pelicanBike.js](../src/entities/pelicanBike.js) 与 [laosji.js](../src/entities/laosji.js) 构建主角机车、3D 尾焰与自定义尾牌；[traffic.js](../src/entities/traffic.js) 管理车池与特种车；[roadwork.js](../src/entities/roadwork.js)、[checkpointGantry.js](../src/entities/checkpointGantry.js)、[ghostRider.js](../src/entities/ghostRider.js)、[rivalPool.js](../src/entities/rivalPool.js) 分别渲染养护区、急送龙门、单人全息残影与 8 人半透明对手池 + 头顶 ID 铭牌；[explosion.js](../src/entities/explosion.js) 处理碰撞表现 |
| 多人联机服务 | [p2pSignaling.js](../src/net/p2pSignaling.js) 提供零依赖纯 JS MQTT 3.1.1 over WebSocket + `BroadcastChannel` 双通道临时信令；[p2pRoom.js](../src/net/p2pRoom.js) 实现浏览器原生 WebRTC DataChannel 星型 8 人 P2P（含 Vanilla-ICE 打包与对称 5G 自动云中继兜底）、自动 5 位房间码与 `?p2p=` 邀请链接；[roomClient.js](../src/net/roomClient.js) 与零依赖 [roomServer.mjs](../server/roomServer.mjs)（`npm run server`）提供可选自建 WebSocket 中转服 |
| 界面与输入 | [index.html](../index.html) 提供页面结构；[hud.js](../src/ui/hud.js) 管理菜单、3 分页游戏指南、工坊分页、拍立得控制栏、键帽与输入；[swipeSteer.js](../src/ui/swipeSteer.js) 识别滑动；[keybinds.js](../src/config/keybinds.js) 管理改键；[badges.js](../src/config/badges.js) 管理 12 项成就与尾牌/尾焰解锁。先加载 [界面基础样式](../src/ui/styles.css)，再加载 [安全提示与菜单样式](../src/styles.css) |
| 天气与声音 | [weather.js](../src/config/weather.js) 插值天气参数；[skyWeather.js](../src/world/skyWeather.js) 生成天空、闪电和降水；[soundEngine.js](../src/audio/soundEngine.js) 合成引擎、环境、反馈音并混合车载音乐；[beatDetector.js](../src/audio/beatDetector.js) 实时检测低频节拍与副歌能量 |
| 经典版与容器 | [classic-2d.html](../public/classic-2d.html) 是独立页面，保留原游戏代码。暂停、全屏与跳转适配放在 `<!-- Highway Atlas: standalone pause menu -->` 标记之后。两页通过 [container.js](../src/platform/container.js) 适配 Toy 沉浸模式和安全区 |

## 模拟、车流与路线

模拟按 **60 Hz** 固定步长推进，渲染插值。`distanceS` 是沿路绝对里程，`runDistanceS` 是本局里程。安全提示期间挂起模拟，标题巡航推进路线；开始游戏只重设本局里程起点。按住变道时以后按的方向为准，连续切道不能覆盖尚待判定的极限避让。

车流内部速度 `v` 用 m/s，传入 `traffic.step()` 的玩家速度用 km/h。挑战模式有两道独立检查：`blocksRow()` 按车身中心里程限制任意连续 36 米内最多 2 辆、占用最多 2 道，打灯或变道时起止道均计入；`wouldWall()` 另查四道封堵。调整生成、预占或追近逻辑时都要验证这两项。减速后允许短暂超出常规补车上限。

[trackMath.js](../src/world/trackMath.js) 用 `sampleTrack()` 和 `sampleLane()` 统一位置与朝向。四条车道各宽 3.6 米，主线每块 40 米。主题以路线坐标对 1600 米取正模，负里程也适用；道路几何每 3840 米平移重复，两者每 19200 米重新对齐。

| 路段 | 周期内区间（米，左闭右开） | `getShelterAmount()` 渐变（米） |
| --- | --- | --- |
| 云江斜拉桥 | `[240, 400)` | 无 |
| 海湾隧道 | `[640, 840)` | 634–648 进入，832–846 离开，峰值 1 |
| 双层螺旋立交 | `[1080, 1240)` | 1074–1088 进入，1232–1246 离开，峰值 0.45 |
| 弧形声屏障 | `[1400, 1520)` | 无 |

其余 960 米是开放高架，占 60%。从桥尾算起，四段开放路依次长 240、240、160、320 米，最后一段跨周期。车灯、降水、湿路反射和混响共用遮蔽量，不能只按主题边界开关。

[viaduct.js](../src/world/viaduct.js) 循环复用主线区块，长跨道路独立流送。[cityscape.js](../src/world/cityscape.js) 用区块和地块种子生成街区，不消耗车流随机序列。水平位置距局部原点超过 2000 米时，同步移动主场景和特效，保持沿路里程连续。

## 渲染与模型

[材质工厂](../src/graphics/mrtMaterials.js) 和 [后处理](../src/graphics/postPipeline.js) 共用以下数据。主场景采用双附件 MRT，阴影与半透明特效分开渲染。

| 目标 | 写入内容与用途 |
| --- | --- |
| RT0 · `RGBA16F` | 线性 HDR 颜色，保留高亮供 Bloom 提取。缺少浮点颜色附件扩展时，现有实现回退到 `RGBA8`，用 `rt0Type` 确认实际格式 |
| RT1 · `RGBA8` | R：部件 ID，天空与远景为 0；G：湿润反射权重；B：画意滤波豁免标记，也参与速度线可见度计算；A：主角锐利保护，1 表示完全保护。当前没有 Kuwahara 滤波开关 |
| 深度 · `DEPTH_COMPONENT24` | `UnsignedIntType`，用于还原深度、判断描边遮挡、湿路反射和特效遮挡 |

### V2.6 光影与合成顺序

1. 双级联 CSM 将近、远两张阴影图放在同一张 2048×1024 深度图集（Atlas）中。主场景结合流动云影和最多 12 盏动态局部光写入 MRT。楼窗以视线与室内盒的五个面求交，生成有视差的 3D 内透，不为每间房间创建几何体。
2. 高档用半分辨率 GTAO 和 4 步短距接触阴影生成遮蔽，经横、竖两次深度双边滤波。体积丁达尔光束在宽高各 1/4 的目标上向太阳投影采样深度，利用楼体、桥塔和拉索遮挡形成明暗条纹。晨雾在桥面下方与远景聚集，保留中近景剪影。
3. `stylize` 结合部件 ID 和深度绘制暖暗墨线。湿路 SSR 步进命中后做二分精化，按射线传播距离与 `1 - 湿润度` 控制 5 点纵向采样间距。轮边接触处保持锐利，远处倒影逐渐拉长；雷暴雨水波扰动也随距离增强。
4. 尾焰、雨雪、光晕等在独立 `fxScene` 中读取场景深度，叠加到单颜色目标，避免污染 RT1。Bloom 提取前过滤 NaN / Inf 并限幅，再逐级降采样和上采样。
5. `composite` 合成光束、速度线、径向模糊与色散。光束在近处行车道衰减并限幅。ACES 色调映射前乘曝光倍率，最后执行 FXAA。瞳孔亮度在 60 Hz 模拟中跟踪天气和隧道遮蔽，暗适应时间常数 0.75 秒、明适应 0.65 秒。开局、瞬移和即时切天气将曝光复位到 1；暂停重绘不推进适应。
6. 启动阶段在安全提示解锁前调用 `pipeline.warmUp(scene, fx, camera)`，利用 WebGL2 `compileAsync` 并行预编译主 MRT、FX、阴影与全部后处理着色器，消除首帧开跑卡顿。

### 画面品质

| 项目 | 高 `high` | 标准 `standard` |
| --- | --- | --- |
| 光束步数 / SSR 步数 / 二分次数 | 16 / 28 / 4 | 10 / 16 / 2 |
| GTAO 与接触阴影 | 计算及两次滤波 | 跳过三个 Pass，绑定 1×1 白纹理 |
| 远级联常规刷新间隔 | 2 帧 | 4 帧 |
| 粒子池有效上限 / 像素比上限 | 100% / 1.5 | 60% / 1.25 |

「系统设置 → 画面品质」将选择保存在本地 `highway-atlas-quality-v1`，不参与云同步。没有合法存档时，无悬停的粗指针设备或宽度 ≤ 900 px 的窗口默认标准，其余默认高。`?debug=1` 总以高档启动，不读写该键。

Windows ANGLE 下，动态分支或循环内对单层渲染目标使用 `textureLod(..., 0.0)`。建筑窗格用 `fwidth()` 抑制远景闪烁。[纹理生成](../src/graphics/textures.js) 复用路面、路牌和街头图集。热循环复用向量、矩阵和颜色对象；区块或管线释放时对不再复用的几何、材质、纹理和渲染目标调用 `.dispose()`。

[骑手与机车](../src/entities/pelicanBike.js) 和 [劳斯鸡套装](../src/entities/laosji.js) 共用双管挂点，切装时复用资源并互斥显示尾焰。第一人称隐藏遮挡视线的部件和拖尾，玻璃与边框共用 `glassScale` 和 `glassOffset`。参见[尾焰与风挡对照图](./laosji-comparison.webp)。

## FM 97.4 车载音乐

`main.js` 静态导入 `src/assets/audio/internationale.mp3`（唯一内置曲《国际歌 - 唐朝 [侵删，仅供欣赏]》），把 Vite 生成的 URL 传给 [radioPlayer.js](../src/audio/radioPlayer.js)。单个 `HTMLAudioElement` 流式播放，媒体源经 `radioDuckGain → radioVolGain → radioAnalyser → radioMasterGain → compressor`，不经过驾驶音效总线或低通。撞车压低音乐后淡回；64 点 FFT 复用 32 字节频谱缓冲。弹窗暂停模拟并单独放行音乐，普通暂停、静音和后台均暂停媒体。

选择或拖入本地音频后逐首检查元数据，首个有效文件自动播放。IndexedDB `highway-atlas-radio-db-v1` 的 `tracks` 存储 Blob、文件名、标题与添加时间；`localStorage` 的 `highway-atlas-radio-prefs-v1` 保存音量和循环模式。写入失败提示并保留会话播放，不上传音频。删除与销毁时释放对象 URL。`?debug=1` 的播放器只使用内存，`getRadioState()` 可检查歌单和播放状态。

## 存档与同步

- [achievements.js](../src/config/achievements.js)：BEST 是解锁的唯一依据。`update()` 刷新最高分，达标立即触发保存；挑战撞车冻结分数时只调用一次 `finish()`。`mergeRuns()` 先按分数、再按时间降序排列，按局 ID 去重，保留前三。独立版键为 `highway-atlas-challenge-best-v1` 和 `highway-atlas-challenge-runs-v1`。
- [customization.js](../src/config/customization.js)：`highway-atlas-custom-v1` 保存基础车漆、头盔、套装及修改时间；`highway-atlas-garage-v3` 独立保存流派调校、3D 尾焰主题与 6 位自定义尾牌。换绑另存于 `highway-atlas-keybinds-v1`，主键冲突时互换，`Esc` 和数字 `1`–`6` 保留。
- [badges.js](../src/config/badges.js)、[pelicanExpress.js](../src/gameplay/pelicanExpress.js) 与 [ghostReplay.js](../src/gameplay/ghostReplay.js)：分别在 `highway-atlas-badges-v1`、`highway-atlas-express-best-v1`、`highway-atlas-shadow-runs-v2` 中保存 12 项成就、急送最佳成绩与挑战/急送各前三局可挑战影子档案（含车流种子与气象时间轴）；`?debug=1` 下全部只读不落盘。
- [toy.js](../src/platform/toy.js) 与 [inputSafety.js](../src/platform/inputSafety.js)：SDK 可用时使用私有云键 `highway_v1`。写前重读，最高分取大值，前三按局合并，搭配取较新的 `changedAt`。存档格式异常或账号存档槽变化时停止同步；临时失败有限次退避重试。所有自定义文本输入（定制尾牌、车手代号、联机房间码/地址）均经 `toy.checkInputSafety({ text, scene })` 做 fail-closed 安全检测，且 Toy 环境下车手代号默认锁定为预设安全代号池。不要用独立版成绩填充 Toy 存档。

## 测试与调试

在项目根目录运行，分别覆盖 V3 玩法与核心回归测试：

```sh
node --test tests/p2p.test.mjs tests/multiplayer.test.mjs tests/v35.test.mjs tests/express.test.mjs tests/ghost.test.mjs tests/roadEvents.test.mjs tests/traffic.test.mjs tests/mechanics.test.mjs tests/beat.test.mjs tests/route.test.mjs tests/swipe.test.mjs tests/toy.test.mjs tests/radio.test.mjs
npm run build
```

在本机 `localhost` 或 `127.0.0.1` 的开发或预览地址追加 `?debug=1`。调试模式不保存成绩、工坊搭配，也不读写云存档。页面就绪后，可在控制台检查雨夜隧道：

```js
const d = window.__HIGHWAY_DEBUG__;
d.startGame(true);
d.pause(true);
d.setWeather('night', true);
d.setCameraPreset(3);
d.teleport(700);
d.step(1 / 60);
console.log(d.getState(), d.samplePixels());
d.setQuality('standard');
console.log(d.getState().qualityTier, d.getState().exposure);
d.setQuality('high');
```

- 检查 `sectionTheme`、`shelter`、`seamMaxError` 和 `recenterCount`。`trafficSnapshot` 中 `relS > 0` 才是前车；`activeTraffic` 还包括尚未回收的后车。`step()` 在暂停时也能推进模拟。
- 切换四个机位和六种天气，检查 `mrtActive`、`webglErrors`、`consoleErrors`、`pageErrors` 和 `samplePixels().hasNaN`。错误计数应为 0，`hasNaN` 应为 `false`。预热后反复切装，关注几何和纹理计数是否持续增长。
- 持久化复测使用关闭调试的独立浏览器配置，保持协议、主机和端口相同。检查达标后不自动换装、刷新后解锁保留、卸下套装恢复原搭配，以及挑战重开不重复计入前五。

## 本地演示

在项目根目录运行 `node autopilot/launch-demo.mjs`。默认先手动确认安全提示，选择挑战模式并开跑。托管只在挑战模式生效。按 `G` 开关托管、`O` 开关自动超载、`H` 显示或隐藏状态浮窗。

[启动脚本](../autopilot/launch-demo.mjs)支持 `--auto-start` 自动开跑，录屏时可再加 `--stealth --overload` 隐藏浮窗并开启自动超载。已有开发服务时，用 `--url http://localhost:5173` 指定实际地址。Windows 上可用 Edge 运行压测：`node autopilot/verify-autopilot.mjs`。这些脚本只用于本地调试，不进入生产构建。
