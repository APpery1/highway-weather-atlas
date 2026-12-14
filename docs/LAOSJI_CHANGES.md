# 劳斯鸡套装、双管尾焰与第一人称风挡

挑战模式单局最高分达到 **5,000,000 分**时，游戏立即保存纪录并显示「成就达成 · 劳斯鸡」。驾驶中的装备保持不变。玩家可在涂装工坊选择「装备套装」，再点「卸下套装」恢复先前选择的车漆和头盔。

[查看原尺寸对照图](./laosji-comparison.webp) · [开发交接与挑战车流](./HANDOFF_LAOSJI.md)

![左列为改前，右列为改后。依次展示巡航短焰、高速箭头、过载网点和两档车速下的第一人称视野。](./laosji-comparison.webp)

## 本次接续修改

| 文件 | 实际改动 |
| --- | --- |
| `src/entities/laosji.js` | `jetPrint()` 用 Canvas2D 路径绘制三行透明图案。`paintJets()` 把每行图案沿管口局部轴展开，按镜头投影确定横向宽度。双管共用一张图和一份分段几何，左右脉冲错相。已有星点、闪电和 `BAM!` 喷漆拖尾也响应油门与过载。 |
| `src/entities/pelicanBike.js` | 将刚性排气管与管口的局部变换一次性复制到 `fxBody` 下的两个挂点。经典和劳斯鸡共用挂点，随压弯和世界原点回正同步。切换套装时互斥显示经典鬼火、加力焰和街头笔触。仅第一人称使用新的风挡变换。 |
| `docs/LAOSJI_CHANGES.md`、`docs/laosji-comparison.webp` | 保存本次变更、浏览器验收结果及同机位截图裁切，游戏运行时不加载对照图。 |

**保留交接时已有的实现。** `src/config/achievements.js` 和 `src/main.js` 以 `highway-atlas-challenge-best-v1` 中的挑战 BEST 为解锁依据。`src/config/customization.js` 保存搭配和 `outfitId`。`index.html`、`src/ui/hud.js` 和 `src/ui/styles.css` 提供工坊、通知与结算展示。鸡冠、短喙、耳机、彩色尾羽、机车饰件和 5M 贴花沿用 `createStreetKit()`。

### 驾驶反馈

- 巡航时，管口短焰由品红外沿、青色错位底印、黄色笔触与亮色内芯组成。按下油门后，即使车速仍低，短焰也会展开成闪电箭头。收油后逐步回落，高速时保留箭头。刹车让尾焰收短并停喷星点。
- 普通过载和极限过载使用带网点的爆花轮廓。点火脉冲会撑开笔触，极限过载进一步提高内芯亮度。装备时隐藏经典的压缩气壳、火焰旋涡、余烬和冲击环，避免遮盖图案。继续使用原有路面灼痕、轮胎火花和速度反馈。
- 低机位对焰长和近端深度设限。第一人称隐藏新尾焰和拖尾。半透明效果在独立的单颜色 FX Pass 中通过 `softVisibility()` 读取场景深度，保留主 MRT 的 RT1。套装首次装备时创建资源，卸下时复用，销毁时由套装释放图集、整车遍历释放几何及材质。

### 风挡和视野

`glassScale.y` 从 `1.44` 调到 `1.22`，让两侧固定点保持在车体局部 `y = 0.8346 m`。玻璃和 `fpWindshieldFrame` 的基座弧线都使用 `glassScale` 与 `glassOffset`。顶边中心降低约 6.4 cm。相对于接续任务开始时的版本，调低风挡时保留了相机位置、视场角、仪表位置和第三人称玻璃变换。

在 1280×720、晴天、第一人称预设 3 下，取原始 PNG 的中心列 `x = 640`，从上向下测量首次进入紫色玻璃的像素行。抗锯齿可能造成约 1 像素偏差。

| 劳斯鸡驾驶场景 | 改前上沿 | 改后上沿 | 中央新增无遮挡路面 |
| --- | ---: | ---: | ---: |
| 90 km/h 巡航 | y = 351 | y = 392 | 约 41 px |
| 430 km/h 极限过载 | y = 363 | y = 393 | 约 30 px |

## 实测结果

- `src` 下 18 个 JS 文件逐一通过 `node --check`。`npm run build` 成功。Vite 提示压缩前的 `engine` 分块在最小化后为 503.37 kB，高于 500 kB 的告警线。
- 本地 Edge 运行 Vite preview，`node .codex-tasks/qa-laosji.mjs` 检查桌面和两种移动尺寸的工坊、追尾、侧后、高速、过载、第一人称和碰撞共 9 个场景。控制台错误、页面异常、WebGL 错误和外部资源请求均为 0。所有场景的 `samplePixels().hasNaN` 均为 `false`。
- 补拍 90 km/h 加油和刹车、205 km/h 普通过载、430 km/h 极限过载、低机位、压弯、雨夜、经典车漆及经典加力焰。确认管口衔接、经典效果恢复和第一人称切回。镜头与套装都预热后，在同一场景来回切换 6 轮，渲染器报告的几何与纹理计数保持在 318 和 26。
- Playwright 驱动 Edge 检查 1280×720、844×390 和 390×844。竖屏点「仍以竖屏继续」后，油门、追尾、侧后和第一人称均能工作。横竖屏为浏览器设备模拟。
- 独立浏览器存档中，休闲模式擦肩不增加挑战 BEST。挑战模式从零计分，55 次擦肩得到 4,952,310 分，巡航累计到 47,689 分时仍锁定。下一步巡航多得 1 分，BEST 当场写入 `5000000`，显示成就提示，装备仍为 `classic`。碰撞结算显示奖励，刷新后解锁保留。手动装备并刷新仍为 `laosji`，卸下并刷新恢复「霓虹夜刃 · 霓虹猫耳」。

## 复现越线检查

使用独立浏览器配置打开本机 `/?debug=1`，等待标题界面加载。以下操作会写入该测试配置的真实挑战纪录。脚本通过现有调试接口安排车流、车速、过载层数与固定步进，调用游戏内的巡航和擦肩计分逻辑。测试用速度和步数取决于当前计分公式。

```js
{
  const d = window.__HIGHWAY_DEBUG__;
  if (d.getState().bestScore !== 0) throw Error('请使用空白测试存档');
  d.startGame(true);
  d.setMode('challenge');
  d.resetRun();
  d.pause(false);
  d.setOverdriveStacks(13);
  if (!d.triggerOverload()) throw Error('未触发过载');
  d.pause(true);
  for (let i = 0; i < 55; i++) {
    if (i % 4 === 0) d.teleport(0);
    d.setSimulatedSpeed(i === 54 ? 843.99 : 1200);
    d.spawnTrafficTest(0, 2, 0);
    d.step(1 / 60);
  }
  d.setSimulatedSpeed(280.60522380645);
  d.step(1 / 60);
  d.setOutfit('laosji');
  d.step(0);
  const below = d.getState();
  console.assert(below.score === 4999999 && !below.laosjiUnlocked && below.outfitId === 'classic');
  console.assert(document.querySelector('#toggleOutfit').disabled);
  d.setSimulatedSpeed(84.1817049655);
  d.step(1 / 60);
  const at = d.getState();
  console.assert(at.score === 5000000 && at.earnedThisRun && at.laosjiUnlocked && at.outfitId === 'classic');
  console.assert(localStorage.getItem('highway-atlas-challenge-best-v1') === '5000000');
  console.assert(!document.querySelector('#rewardToast').hidden);
}
```

## 范围与风险

- 以上为固定步进回归，未测真人从普通速度达到 500 万分的耗时。移动端尚未在真机上长时间测试帧率和热量。
- 在 390×844 的侧后镜头下，车尾靠近屏幕左边缘，加速时尾焰末端可能被裁切。保留了该镜头原有的构图。
- `.codex-tasks/` 受 Git 忽略，本机 QA 脚本和原始截图不会随 Git 传递。本文及同目录对照图可独立查看。
