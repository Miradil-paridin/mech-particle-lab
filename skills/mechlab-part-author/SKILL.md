---
name: mechlab-part-author
description: Interactively author Mechanical Engineering part names, principles, formulas, specs, course tags, explode vectors, and declarative kinematics (static/spin/reciprocate/oscillate) for a split 3D model, then validate and package it into a portable .mechlab.zip ready to drop into MechLab. Use after mechlab-part-splitter or whenever a user already has a multi-part GLB/3D assembly and wants rich interactive principle cards and motion in MechLab.
---

# MechLab 机械功能原理与运动配置 Skill (`mechlab-part-author`)

配合 Agent 引导用户为拆好件的 3D 机械模型编写**中文部件名称、爆炸方向、机械原理微卡片（原理/公式/参数/专业课程）与声明式运动动画**，并严格校验、一键打包成可直接拖入 MechLab 网页展示的 **`.mechlab.zip`** 便携包。

## 核心设计原则：AI 预填 80% 初稿 + 用户精准拍板
不要把一堆空白 JSON 字段直接丢给用户手填！标准流程应始终是 **「AI 先看图并结合机械专业知识草拟完整初稿 → 列出极简审核表让用户补充/修改亮点 → 校验并打包 `.mechlab.zip`」**。

## 标准执行流程

### 第 1 步：读取拆件产物并看图识别部件
1. 检查工作目录中由 `mechlab-part-splitter` 产出的：
   - `model.glb`（或用户自带的多部件 `.glb`/`.obj`/`.step`）
   - `mechlab.manifest.draft.json`（如果用户自带多部件模型没有 draft，先运行一次 `split_model.mjs <模型> --out <工作目录>` 自动生成规范化 `model.glb`、`mechlab.manifest.draft.json` 与 `parts-preview.png`）
   - `parts-preview.png`（多视角彩色编号预览图）
2. **用读图工具查看 `parts-preview.png`**，结合 `split-report.json` 中每个编号 `#1..#N` 的几何位置与尺寸比例，判断每个部件在真实机械里的角色。

### 第 2 步：自动草拟完整机械配置初稿
结合机械专业知识（查阅 [references/manifest-schema.md](references/manifest-schema.md) 确认字段规范），先为每个部件预填一份高质量初稿，包含：
- **模型级信息**：`name`（规范中文机械名）、`category`（如 `机械设计 · 齿轮传动` / `流体机械` / `工业机器人`）、`pipeline`（功能/动力传递链路）
- **部件级原理微卡片**：
  - `meshName`（⚠️ 必须与 `model.glb` 中节点名逐字一致，禁止擅自改坏！）
  - `name`（中文零件名，如 `高速太阳轮 (Z=24)`）、`enName`（规范英文术语）、`shortTag`（≤ 12 字短标签，用于 3D 引线标注）
  - `accentColor`（高对比全息配色，避免暗黑/纯白）
  - `explodeOffset`（`[x, y, z]` 爆炸位移向量：例如上盖 `[0, 1.0, 0]`、下壳 `[0, -1.0, 0]`、轴系沿轴向 `[-1.1, 0, 0]` / `[1.1, 0, 0]`）
  - `principle`（2–3 句讲透该零件在整机中的力学/运动作用）
  - `formula`（真实机械原理/材料力学/热力学公式）
  - `specs`（2 条典型工程参数：材料热处理、公差/配合/关键尺寸）
  - `courses`（2–3 门关联机械本科课程，如 `机械原理`、`机械设计`、`材料力学`、`理论力学`、`机器人学`）
- **声明式运动学 `motion`**（让导入的外部模型也能实时动起来！）：
  - 静止壳体/底座：`{ "type": "static" }`
  - 齿轮/轴/叶轮/风扇/飞轮：`{ "type": "spin", "axis": "x|y|z", "speed": 2.2, "direction": 1|-1 }`
  - 活塞/滑块/气缸推杆：`{ "type": "reciprocate", "axis": "y", "speed": 3.0, "amplitude": 0.22, "phase": 0 }`
  - 摇杆/夹爪/摆臂/阀门：`{ "type": "oscillate", "axis": "z", "speed": 2.0, "amplitude": 0.45, "phase": 0 }`

### 第 3 步：呈现简洁审改表，引导用户补充确认
把草稿整理成一张清晰表格展示给用户（不要让用户读几百行 JSON）：

| # | 零件名 | 爆炸方向 | 运动方式 | 功能要点 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | 上剖分箱体 | 向上 `+Y` | 静止 | 散热筋与轴承定位支承 |
| 2 | 主动齿轮 | 向左 `-X` | 绕 X 轴 `2.0×` 旋转 | 高速输入扭矩传递 |

询问用户是否有想补充或修改的地方（例如：某个零件真实材料/型号、指定哪个轴旋转与传动比、是否想加上自己的学校/专业课程侧重点）。用户确认后，将最终配置写入 `<工作目录>/mechlab.manifest.json`。

### 第 4 步：校验并一键打包 `.mechlab.zip`
运行仓库打包校验脚本：

```bash
node skills/mechlab-part-author/scripts/pack_mechlab.mjs \
  --model "<工作目录>/model.glb" \
  --manifest "<工作目录>/mechlab.manifest.json" \
  --out "<输出路径，如 ./output/my-assembly.mechlab.zip>"
```

脚本会自动：
1. 校验 `mechlab.manifest.json` 的所有必填字段、颜色格式、`explodeOffset` 与 `motion` 运动参数；
2. 解析 `model.glb` 内部节点树，逐一核对每个 `meshName` 是否精确匹配（防止拼写错导致标注或运动失效）；
3. 输出单文件便携包 `*.mechlab.zip`。

### 第 5 步：交付给用户导入展示
告知用户生成的 `.mechlab.zip` 文件路径，提醒用户只需**直接将该文件拖入 MechLab 网页（本地 `http://127.0.0.1:5173/` 或在线 GitHub Pages）或点击底部「`+ 导入模型`」**即可呈现 20 万粒子动画、手势拆解、机械原理微卡片，且自动保存在浏览器 IndexedDB 中，刷新不丢失！
