# AGENTS.md — 《高架环游：鹈鹕鬼火 3D》工程实现守则（Codex CLI）

你正在参与 **《高架环游：鹈鹕鬼火 3D》** 的工程实现。在动手修改任何代码前，请先阅读 [PLAN.md](./PLAN.md) 与 [docs/TECH_REFERENCE.md](./docs/TECH_REFERENCE.md)。

## 1. 版权与净室红线（绝对不可违反）
- **零抄袭**：所有 JS、GLSL、HTML、CSS、建模算法与 WebAudio 合成代码必须完全原创独立编写；严禁复制任何外部参考项目源码、着色器片段或参数魔数。
- **零外部素材依赖**：严禁加载外部 CDN、远程字体、图片、音频或第三方 GLB/OBJ；全部纹理、3D 几何体与音效均由代码程序化生成。

## 2. 渲染架构硬性契约（WebGL2 MRT）
- 技术栈：`Three.js + Vite`（WebGL2 / `GLSL ES 3.00` / ES Modules）。
- 主场景渲染目标统一使用 WebGL2 MRT（`count: 2`）+ `DepthTexture`：
  - **RT0（HDR Color, `RGBA16F`）**：线性 HDR 颜色（保留高亮过曝能量供 Bloom 提取）。
  - **RT1（Semantic Aux, `RGBA8`）**：
    - `R` = `celPartID`（归一化 `0.0 ~ 1.0`，用于部件级暖暗色墨线边缘检测；天空/远景为 `0.0`）
    - `G` = 路面湿润度 / 反射权重（`0.0 ~ 1.0`）
    - `B` = 背景画意滤波豁免标记（`1.0` = 主角/车流/天空/特效豁免软 Kuwahara；`0.0` = 城市高楼与远景接受画意滤波）
    - `A` = 径向速度模糊保护掩码（`1.0` = 主角 100% 锐利保护；`0.0` = 允许边缘速度模糊）
  - **DepthTexture（`DEPTH_COMPONENT24` / `UnsignedIntType`）**：用于线性深度还原、描边前景遮挡判断、湿路反射与雾效。
- **Three.js GLSL3 MRT 注意事项**：
  - 使用 `RawShaderMaterial` + `glslVersion: THREE.GLSL3` 时，显式声明 `layout(location = 0) out vec4 pc_fragColor;` 与 `layout(location = 1) out vec4 gAux;`。
  - 若使用 `ShaderMaterial` + `glslVersion: THREE.GLSL3`，Three.js 已内置 `layout(location = 0) out highp vec4 pc_fragColor;`，只需额外声明 `layout(location = 1) out vec4 gAux;` 并给 `pc_fragColor` 赋值，避免重复声明编译报错。
  - 所有写入主 MRT 的不透明与半透明 Pass 必须兼容 2 个输出附件；半透明特效（尾焰/雨雪/光晕等）不得破坏底层 `gAux` 语义通道（可安排在独立的叠加 Pass 或关闭 RT1 写入 / 使用恰当混合策略）。

## 3. 美术与工程品质标准
- **赛璐璐与画意对比**：主角与车流用 2~3 色阶赛璐璐着色，阴影向冷色偏转（禁止直接乘黑）；描边用原色压暗偏暖的暖暗色墨线（禁止死黑线框）。
- **数值与显存卫生**：
  - Bloom 提取前必须过滤 `NaN / Inf`（`isnan` / `isinf` / clamp）防止全屏闪白。
  - 60Hz 固定步长模拟与渲染解耦；渲染热循环内禁止频繁分配临时 `Vector3 / Matrix4 / Color` 对象。
  - 环形缓冲回收的几何体/材质/RT 必须显式 `.dispose()`。
  - 建筑立面高频细节使用 `fwidth()` 随距离平滑衰减，杜绝远景闪烁。
- **可观测性**：支持 `?debug=1` 调试接口，便于自动化无头浏览器验收。

## 4. 交付纪律
- 严格遵守当前任务单的文件边界，不擅自跨 Slice 提前堆砌未要求的功能。
- 交付前必须自行运行任务单要求的构建/校验命令，并如实汇报变更文件、核心设计、自检结果与剩余风险。
