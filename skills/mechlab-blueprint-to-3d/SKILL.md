---
name: mechlab-blueprint-to-3d
description: >
  Convert 2D SolidWorks/AutoCAD engineering drawings (three-view blueprints, section views,
  JPG/PNG/PDF/DXF) into parametric multi-part 3D assemblies (model.glb + mechlab.manifest.json +
  .mechlab.zip) for MechLab. Zero external API keys and zero Blender required — uses the active
  multimodal Agent's native vision plus a pure-Node parametric CAD solid builder.
---

# MechLab 工程三视图转 3D 粒子装配包技能 (`mechlab-blueprint-to-3d`)

当用户上传或指定一张 **SolidWorks / AutoCAD /《机械制图》平面工程图**（主视图、俯视图、左视图、全剖/半剖视图、装配图或零件图，格式为 `JPG / PNG / PDF / DXF`）并希望在 **MechLab** 中变成可手势拆解、CT 剖切、带机械原理解析的 3D 粒子装配体时，执行本技能。

> **核心优势**：
> - **零额外 API Key**：直接复用当前多模态 Agent（Antigravity / Claude Code / Codex / Cursor）自身的视觉读图能力。
> - **免装 Blender / FreeCAD**：内置纯 Node.js 参数化实体建模器（`scripts/blueprint_to_glb.mjs`），直接将 mm 级工程尺寸生成高精度多部件 `.glb`、编号拆解预览图和 `.mechlab.zip` 装配包。

---

## 完整工作流（必须严格按 5 步执行）

### Step 1：多视图读图与尺寸提取（先看图、再建表）
1. 使用你的视觉工具读取用户提供的工程图（若是 `.pdf`，先转为高分辨率 PNG 或逐页读取；若是 `.dxf`，直接读取文本中的 `LINE / CIRCLE / ARC / DIMENSION / MTEXT` 实体）。
2. 系统化提取以下工程信息：
   - **标题栏（右下角）**：零件/装配体名称、图号、材料（如 `45 钢`、`40Cr`、`HT200`）、比例（如 `1:2`）、热处理/表面粗糙度。
   - **基准轴线与三视图对应关系**：明确主轴方向（建议统一沿 `Z` 轴或 `X` 轴，保持所有零件同轴对齐）。
   - **逐部件几何特征与精确尺寸（单位 `mm`）**：
     - 阶梯轴各段直径与长度（如 `Φ28×45`、`Φ36×52`、`Φ42×18`）
     - 法兰盘外径、内孔、厚度、螺栓孔分度圆与孔数（如 `Φ110`、`6×Φ9 均布 PCD Φ88`）
     - 齿轮模数 `m`、齿数 `z`、齿宽 `b`、分度圆 `d = m·z`、内孔与键槽
     - 滚动轴承型号/尺寸（如 `6206：Φ30×Φ62×16`）
     - 箱体/底座/肋板长宽高与孔位
   - **无法看清或图纸未标全的隐含尺寸**：按机械设计常规比例合理推算，并在确认表中显式标注 `（估算）`。

### Step 2：向用户输出「尺寸确认表」（关键防错步骤）
在生成 3D 文件前，**先用简洁的 Markdown 表格**向用户列出识别出的：
- 装配体名称、材料、零件清单
- 每个零件的核心几何参数（直径、长度、模数/齿数、孔距等）以及任何标记为 `（估算）` 的尺寸
- 如果图纸非常清晰且用户要求“直接生成”，可在输出摘要的同时直接跑完 Step 3–5 并在结尾附上该尺寸核对表方便微调。

### Step 3：编写声明式参数化图纸描述文件 `blueprint.spec.json`
根据 [references/blueprint-spec.md](references/blueprint-spec.md) 规范，在输出目录编写 `blueprint.spec.json`：
- **严格使用图纸真实 `mm` 尺寸**（脚本会自动把整机居中并等比缩放到 MechLab 标准的 `[-1.54, +1.54]` 空间，绝不会破坏任何零件之间的比例与配合关系！）。
- 每个独立机械零件作为一个 `parts[]` 条目，内部可由多个 `primitives[]` 组合（例如：阶梯轴 = 多段 `cylinder` + `key` 键；带轮毂齿轮 = `spur_gear` + `hollow_cylinder` 轮毂；带肋法兰端盖 = `hollow_cylinder` + `box` 加强筋）。
- 同步写全 MechLab 所需的机械专业字段：`name`、`enName`、`shortTag`、`accentColor`、`explodeOffset`、`principle`、`formula`、`specs`、`courses`、`motion`。
- 可直接参考完整范例：[examples/flanged-shaft-blueprint.json](examples/flanged-shaft-blueprint.json)。

### Step 4：执行纯 Node 参数化建包 CLI
运行以下命令（支持同时生成 `model.glb`、`mechlab.manifest.json`、`parts-preview.png` 以及一键打包 `.mechlab.zip`）：

```bash
node skills/mechlab-blueprint-to-3d/scripts/blueprint_to_glb.mjs \
  --spec <path/to/blueprint.spec.json> \
  --out <output-dir> \
  --pack <output-dir>/<model-name>.mechlab.zip
```

### Step 5：视觉自检 `parts-preview.png` 并交付
1. **必须**用图片读取工具查看脚本生成的 `<output-dir>/parts-preview.png`（左侧为装配态，右侧为带 `#1..#N` 编号的爆炸拆解态）。
2. 对照原始二维三视图检查：
   - 同轴零件是否对齐、无明显错位或干涉？
   - 法兰厚度、轴段长径比、齿轮齿数与模数比例是否符合图纸观感？
   - 爆炸图方向（`explodeOffset`）是否沿真实装配/拆卸轴线散开、互不重叠？
3. 如发现比例偏差，微调 `blueprint.spec.json` 后重跑 Step 4，直到满意为止。
4. 向用户交付 `.mechlab.zip` 路径，并提示：**直接将该 `.mechlab.zip` 拖进 MechLab 网页即可加载 20 万 GPU 粒子、实时 X/Y/Z CT 剖切与手势拆解讲解**。
