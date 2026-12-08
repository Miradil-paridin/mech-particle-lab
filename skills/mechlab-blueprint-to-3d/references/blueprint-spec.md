# `blueprint.spec.json` 参数化工程图描述规范

所有几何尺寸均推荐使用工程图纸上的真实毫米值（`mm`），脚本会自动计算整机包围盒并将其无损等比归一化至 MechLab 标准展示空间 `[-1.54, +1.54]`。

## 顶层结构

```json
{
  "schemaVersion": 1,
  "id": "flanged-shaft-gearbox",
  "name": "法兰输出轴齿轮组件",
  "category": "机械设计 · 轴系装配",
  "pipeline": "输入阶梯轴 → 平键联接 → 直齿圆柱齿轮 → 深沟球轴承 → 透盖法兰",
  "unit": "mm",
  "defaultYaw": -0.58,
  "defaultPitch": 0.30,
  "defaultZoom": 5.8,
  "parts": [ ... ]
}
```

## 部件条目 `parts[]`

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `meshName` | `string` | 是 | 英文/下划线唯一网格名（同时写入 GLB 与 `mechlab.manifest.json`） |
| `name` | `string` | 是 | 中文零件名（含关键规格，如 `直齿圆柱齿轮 (m=3, Z=24)`） |
| `enName` | `string` | 推荐 | 标准机械英文术语 |
| `shortTag` | `string` | 推荐 | 悬浮引线短标签（≤ 8 字） |
| `accentColor` | `string` | 推荐 | 十六进制高对比全息色（如 `#58d5ff`、`#ff9f43`、`#47f0c8`、`#c084fc`） |
| `explodeOffset` | `[x, y, z]` | 推荐 | 爆炸图位移向量（MechLab 归一化坐标系，建议幅值 `0.4 ~ 1.4`，沿真实拆装方向） |
| `principle` | `string` | 推荐 | 2–3 句机械结构与工作原理专业讲解 |
| `formula` | `string` | 推荐 | 核心运动学/强度/配合公式 |
| `specs` | `{label, value}[]` | 推荐 | 从图纸与标题栏提取的 2–4 项关键参数（材料、公差配合、模数、硬度等） |
| `courses` | `string[]` | 推荐 | 关联机械专业课程（如 `机械制图`、`机械设计`、`互换性与测量技术`） |
| `motion` | `object` | 可选 | `{ "type": "static" \| "spin" \| "reciprocate" \| "oscillate", "axis": "x"\|"y"\|"z", "speed": 1.4, "direction": 1 }` |
| `primitives` | `Primitive[]` | 是 | 构成该零件的 1 个或多个参数化实体基元 |

## 支持的参数化实体基元 `primitives[]`

所有基元均支持通用变换参数：
- `position`: `[x, y, z]`（默认 `[0, 0, 0]`，基元几何中心坐标，单位 `mm`）
- `rotationDeg`: `[rx, ry, rz]`（默认 `[0, 0, 0]`，欧拉角旋转，单位度）
- `axis`: `'x' | 'y' | 'z'`（回转体默认沿 `'z'` 轴；设为 `'x'` 或 `'y'` 自动对齐该轴）

### 1. `cylinder`（实心轴段 / 销轴 / 凸台）
```json
{ "kind": "cylinder", "diameter": 36, "length": 54, "chamfer": 2, "axis": "z", "position": [0, 0, 0] }
```

### 2. `hollow_cylinder`（别名：`flange` / `sleeve` / `bushing` / `tube`）
支持可选 `boltCircle` 自动在端面生成均布螺栓孔凸缘或六角螺栓头：
```json
{
  "kind": "hollow_cylinder",
  "outerDiameter": 116,
  "innerDiameter": 44,
  "length": 16,
  "axis": "z",
  "position": [0, 0, 56],
  "boltCircle": { "count": 6, "pcd": 92, "holeDiameter": 9, "addBolts": true }
}
```

### 3. `box`（别名：`plate` / `rib` / `key` / `block`）
```json
{ "kind": "box", "width": 10, "height": 8, "depth": 36, "position": [0, 19, 0] }
```

### 4. `cone`（别名：`frustum`，锥轴 / 倒角过渡段 / 锥齿轮毛坯）
```json
{ "kind": "cone", "bottomDiameter": 44, "topDiameter": 32, "length": 14, "axis": "z", "position": [0, 0, -35] }
```

### 5. `spur_gear`（渐开线轮廓直齿圆柱齿轮）
```json
{
  "kind": "spur_gear",
  "teeth": 24,
  "module": 3.0,
  "faceWidth": 28,
  "boreDiameter": 36,
  "hubDiameter": 54,
  "hubLength": 36,
  "axis": "z",
  "position": [0, 0, 0]
}
```

### 6. `ring_gear`（内齿圈）
```json
{
  "kind": "ring_gear",
  "outerDiameter": 124,
  "teeth": 32,
  "module": 3.0,
  "faceWidth": 26,
  "axis": "z",
  "position": [0, 0, 0]
}
```

### 7. `bearing`（深沟球轴承：外圈 + 内圈 + 滚珠阵列）
```json
{
  "kind": "bearing",
  "outerDiameter": 72,
  "innerDiameter": 35,
  "width": 17,
  "ballCount": 10,
  "axis": "z",
  "position": [0, 0, 36]
}
```

### 8. `torus`（O 形密封圈 / 挡圈 / 环槽）
```json
{
  "kind": "torus",
  "meanDiameter": 46,
  "wireDiameter": 4,
  "axis": "z",
  "position": [0, 0, 52]
}
```

### 9. `sphere` / `hollow_sphere`（球形阀腔 / 球头 / 铸造空腔）
```json
{
  "kind": "hollow_sphere",
  "outerDiameter": 64,
  "innerDiameter": 50,
  "latSegments": 22,
  "lonSegments": 36,
  "position": [0, 0, 0]
}
```
