---
name: mechlab-part-splitter
description: Split a whole or merged 3D mechanical model (STL, OBJ, GLB, glTF, PLY, 3MF, STEP, STP, IGES) into clean, independently named sub-parts for MechLab 200k-particle exploded views, using a local zero-API-key multi-tier CLI splitter and visual preview verification. Use when the user has a single/unsplit 3D model and wants to separate its parts before authoring part functions and motion.
---

# MechLab 机械模型智能拆件 Skill (`mechlab-part-splitter`)

把一个「整体/未拆件的 3D 机械模型」在本地拆分成多个独立命名部件，产出可直接交给 `mechlab-part-author`（填写功能与运动）或直接拖入 MechLab 网页展示的多部件 `.glb` + 初稿清单 + 编号预览图。

**全程本地运行，不需要云端 API Key，也不强制安装 Blender。**

## 支持的输入格式
- 网格格式：`STL`（二进制/ASCII）、`OBJ`、`GLB`、`glTF`（需与 `.bin` 同目录）、`PLY`、`3MF`
- 机械 CAD 参数格式：`STEP` / `STP`、`IGES` / `IGS`（自动调用仓库本地 `occt-import-js` WASM）

## 标准执行流程

### 第 1 步：运行本地多级拆件脚本
在 `mech-particle-lab` 仓库根目录运行：

```bash
node skills/mechlab-part-splitter/scripts/split_model.mjs "<输入模型路径>" \
  --out "<输出工作目录，如 ./work/my-model>" \
  --mode auto \
  --parts 6
```

拆件流水线会自动按优先级处理：
1. **原生层级/实体优先**：STEP/IGES 实体、多网格 GLB/glTF、多组 OBJ、3MF 对象直接保留原生零件；
2. **拓扑连通分量拆壳**：对 SolidWorks 等软件导出的“单文件多壳体” STL/OBJ，自动按空间焊接 Union-Find 拆成独立真实零件，并把极小碎屑自动归并到相邻主部件；
3. **焊死单壳体几何切分**：若确认拓扑完全连死（如 AI 生成或布尔合并模型），`--mode auto` 会自动启用**锐边法向区域聚类（`sharp`）**拆成指定数量的主结构区；若结构呈轴向串联（如轴系/发动机/涡轮），可显式指定 `--mode axial --axis x --parts 6`。

### 第 2 步：多模态看图复核拆件质量
脚本会在输出目录生成 3 个核心文件：
- `model.glb`：规范化并按部件独立命名的二进制多网格 GLB
- `mechlab.manifest.draft.json`：含每部件 `meshName`、包围盒中心、自动放射爆炸向量与配色的初稿清单
- `parts-preview.png`：左半「装配等轴测」+ 右半「爆炸等轴测」+ 顶部颜色编号图例

**你必须用读图工具查看 `parts-preview.png`** 并阅读 `split-report.json`，检查：
- 是否有明显属于同一零件的区域被拆碎？
- 是否有壳体/上下半部粘连在一起，需要沿平面剖开？
- 部件数量是否适中（建议 `3 ~ 12` 个核心部件，展示最清晰）？

### 第 3 步：向用户展示预览并支持自然语言二次微调
向用户简洁汇报拆件结果（部件数量、拆件策略、各编号对应的几何位置与比例），如果用户提出调整，直接用脚本参数复跑即可：

```bash
# 合并被拆碎的部件（1-based 编号，支持多组逗号分隔）
node skills/mechlab-part-splitter/scripts/split_model.mjs "<输入模型>" \
  --out "<输出目录>" --merge 2+5,3+6

# 将指定部件沿坐标轴平面剖成两半（格式：<部件号>:<x|y|z>:<归一化截距，如 0.0>）
node skills/mechlab-part-splitter/scripts/split_model.mjs "<输入模型>" \
  --out "<输出目录>" --cut 1:y:0.0

# 焊死模型改用轴向分段或调整锐边折角阈值（默认 38 度）
node skills/mechlab-part-splitter/scripts/split_model.mjs "<输入模型>" \
  --out "<输出目录>" --mode sharp --angle 32 --parts 8

node skills/mechlab-part-splitter/scripts/split_model.mjs "<输入模型>" \
  --out "<输出目录>" --mode axial --axis x --parts 5
```

### 第 4 步：交接给 Skill 2（功能与运动配置）
确认拆件效果满意后：
- 若用户只想立即看裸拆解效果：直接把 `<输出目录>/model.glb` 拖进 MechLab 网页即可；
- 若用户需要填写**中文零件名、机械原理公式、课程标签与旋转/往复运动**：直接衔接调用 **`mechlab-part-author`** Skill，传入 `<输出目录>/model.glb`、`<输出目录>/mechlab.manifest.draft.json` 与 `<输出目录>/parts-preview.png`。
