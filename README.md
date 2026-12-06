# MechLab · 机械专业 3D 手势粒子实验室

> **全程不碰鼠标键盘，纯手势隔空操控 20 万粒子的机械专业可视化实验**  
> 纯前端 **WebGL2 Transform Feedback**（20 万粒子 60 FPS GPU 物理）+ **本地离线 MediaPipe 21 关键点手势引擎** + 三大真实运动学机械模型 + 分层爆炸图与《机械原理》微卡片。

![License](https://img.shields.io/badge/license-MIT-58d5ff)
![WebGL2](https://img.shields.io/badge/WebGL2-Transform%20Feedback%20200K-ffc848)
![MediaPipe](https://img.shields.io/badge/MediaPipe-21%20Keypoints%20Offline-38ebd6)
![TypeScript](https://img.shields.io/badge/TypeScript-Vite-c285ff)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-在线体验-ff6e40)](https://zxy041013.github.io/mech-particle-lab/)

👉 **在线体验地址（GitHub Pages）**：https://zxy041013.github.io/mech-particle-lab/

---

## 视觉预览

| 行星齿轮减速器（反手 0.22× 慢速剖析） | 四缸往复式内燃机（1-3-4-2 爆炸视图） | 六轴工业机械臂（双手分合操控） |
| :---: | :---: | :---: |
| ![行星齿轮减速器](docs/preview-gearbox.jpg) | ![四缸往复式内燃机](docs/preview-engine.jpg) | ![六轴工业机械臂](docs/preview-robot.jpg) |

> 仓库内自带完整 30 秒 1080p 演示成品视频：[output/mechlab-douyin-16x9.mp4](output/mechlab-douyin-16x9.mp4)

---

## 核心特性

- **真 WebGL2 Transform Feedback 20 万粒子引擎**：双缓冲 Ping-Pong GPU 粒子物理、16 组部件刚体/运动学矩阵实时联动、切模宇宙涡旋重组、聚焦高亮（非聚焦部件保持全息蓝图轮廓），支持 `?quality=record30` / `?particles=140000` 或滑块实时无损调密。
- **三大机械专业程序化 3D 模型（带真实机构运动学）**：
  1. **行星齿轮减速器**：上下剖分箱体、太阳轮（$Z=24$）、3 组 120° 均布行星轮（零滑移公转 + 反向自转 $\omega_p = -2\omega_c$）、内齿圈（$Z=72$）、行星架（$i=4.0$）、深沟球轴承。
  2. **四缸往复式内燃机**：顶置 1:2 配气凸轮轴、气缸盖燃烧室、1-3-4-2 点火序四缸活塞与三道活塞环、工字截面连杆（精确曲柄滑块运动学）、平面四拐曲轴与平衡重、剖面缸体、惯性飞轮。
  3. **六轴工业机械臂**：铸造底座、J1 腰部回转、J2 肩部谐波减速关节、大臂、J3/J4 肘部驱动、小臂与 J5/J6 球形手腕、伺服平行夹爪（完整 6-DOF D-H 串联正运动学）。
- **离线 MediaPipe 21 关键点手势识别 + 防误触调参面板**：
  - 已将 WASM 与 `hand_landmarker.task` 全部预置在 `public/mediapipe/`，国内环境无需外网即可秒开。
  - **防慢速张手误触响指算法**：同时校验「拇指–中指预捏合 → 瞬时释放脉冲 → 中指向掌心内扣位移 → 其余手指未同步张开」，并在左侧面板提供 3 通道实时仪表与 8 项阈值滑块。
  - **反手翻转识别**：基于手掌刚体三角形（`0-5-17`）归一化二维叉积与左右手标签判断掌心/手背朝向。
- **部件机械原理微卡片 & 录屏友好工具**：
  - 点击任意动态引线标注或进入反手讲解，右侧展示部件力学/运动学公式、工艺参数与关联机械专业核心课程。
  - 内置「真人 30s 抖音提词跟拍录屏器」、「30s 全息虚拟手势演播」与 WebAudio 合成机械交互音效。

---

## 手势与快捷键对照

| 手势动作 | 触发效果 | 键盘 / 鼠标兜底 |
| :--- | :--- | :--- |
| **握拳** | 聚合装配，恢复全速精密联动 | `F` / 点击「握拳 · 聚合」 |
| **张开手** | 分层拆解爆炸视图，镜头自动拉远 | `O` / 点击「张开 · 拆解」 |
| **反手翻转** | 进入 `0.22×` 慢速讲解与部件原理卡 | `B` / 点击「反手 · 讲解」 |
| **打响指** | 20 万粒子涡旋重组，切换下一模型 | `N` / `1` `2` `3` / 底部切换栏 |
| **双手分合** | 自由缩放与空间姿态旋转 | 鼠标左键拖拽旋转 + 滚轮缩放 |
| **录屏辅助** | 开关摄像头 / 纯净模式 / 自动演播 / 音效 | `C` / `H` / `Space` / `M` |

---

## 快速开始

环境要求：Node.js 18+（建议 20/22+），支持 WebGL2 的现代浏览器（Chrome / Edge / Safari）。

```bash
# 1. 克隆仓库
git clone https://github.com/zxy041013/mech-particle-lab.git
cd mech-particle-lab

# 2. 安装依赖
npm install

# 3. 启动本地开发服务（默认 http://127.0.0.1:5173/）
npm run dev
```

### 构建生产版本 & 重新导出 1080p 演示视频

```bash
# 打包静态站点到 dist/
npm run build

# 逐帧渲染导出 30 秒 1920x1080 带同步机械音效的 MP4（需先启动 npm run dev）
npm run render:douyin
```

---

## 项目目录结构

```text
mech-particle-lab/
├── index.html                           # 页面主结构与 HUD 容器
├── public/mediapipe/                    # 本地离线 MediaPipe WASM 与手部关键点模型
├── docs/                                # README 预览图
├── output/mechlab-douyin-16x9.mp4       # 30 秒 1080p 演示成品视频
├── scripts/render-douyin-mp4.mjs        # 自动化 Chrome + FFmpeg 1080p 视频渲染脚本
├── .github/workflows/deploy.yml         # GitHub Pages 自动构建部署工作流
└── src/
    ├── main.ts                          # 主循环、交互状态机与键鼠/手势调度
    ├── styles.css                       # 暗黑磨砂玻璃 HUD 与提词条样式
    ├── types.ts                         # 类型定义与默认防误触阈值
    ├── math/mat4.ts                     # 4x4 矩阵与 3D->2D 投影工具
    ├── engine/ParticleEngine.ts         # WebGL2 Transform Feedback 20 万粒子引擎
    ├── models/
    │   ├── primitives.ts                # CAD 粒子采样基元（齿轮/轴承/剖分箱体等）
    │   ├── planetaryGearbox.ts          # 行星齿轮减速器（几何 + 运动学 + 原理数据）
    │   ├── inline4Engine.ts             # 四缸往复式内燃机
    │   └── robotArm6Axis.ts             # 六轴工业机械臂
    ├── vision/
    │   ├── GestureEngine.ts             # MediaPipe 21 关键点与防误触手势状态机
    │   └── VirtualHandChoreographer.ts  # 30 秒全息虚拟手部运动学编排器
    ├── ui/OverlayRenderer.ts            # 2D 发光骨架、响指冲击波与防重叠引线标注
    ├── recorder/DouyinDirectorRecorder.ts # 网页内置 30s 真人提词跟拍录屏器
    └── audio/SoundFX.ts                 # WebAudio 合成机械交互音效
```

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，欢迎机械工程师生、开发者 Fork、二创或用于专业宣传与教学演示。
