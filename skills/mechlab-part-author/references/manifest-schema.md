# MechLab Manifest Schema (`schemaVersion: 1`)

`mechlab.manifest.json` 是 MechLab 网页端与两个 Agent Skill 之间的统一数据契约，与 `model.glb` 一起打包为 `.mechlab.zip`。

## 完整示例

```json
{
  "schemaVersion": 1,
  "id": "spur-gear-pump",
  "name": "外啮合齿轮泵",
  "category": "液压传动 · 容积泵",
  "pipeline": "泵体端盖 → 主动齿轮 → 从动齿轮 → 吸压油腔",
  "modelFile": "model.glb",
  "defaultYaw": -0.45,
  "defaultPitch": 0.24,
  "defaultZoom": 6.2,
  "parts": [
    {
      "meshName": "PumpHousing_Upper",
      "name": "泵体前盖与密封槽",
      "enName": "Front Pump Cover",
      "shortTag": "前盖 · 轴向密封",
      "accentColor": "#58d5ff",
      "explodeOffset": [0, 0.95, 0],
      "principle": "封闭齿轮端面并构成高压容积腔，端面间隙需严格控制以降低容积泄漏。",
      "formula": "Q_t = 2 · π · m² · z · B · n   (齿轮泵理论排量)",
      "specs": [
        { "label": "材料工艺", "value": "HT250 铸铁精密磨削端面" },
        { "label": "端面间隙", "value": "0.03 ~ 0.05 mm" }
      ],
      "courses": ["液压与气压传动", "机械设计", "流体力学"],
      "motion": { "type": "static" }
    },
    {
      "meshName": "DriveGear",
      "name": "主动渐开线齿轮 (Z=12)",
      "enName": "Driving Gear",
      "shortTag": "主动齿轮 Z=12",
      "accentColor": "#ffc848",
      "explodeOffset": [-0.9, 0, 0],
      "principle": "由原动机直接驱动旋转，轮齿脱开侧容积增大吸油，啮合侧挤压排油。",
      "formula": "p_out ≤ 21 MPa   |   ω₁ = -ω₂",
      "specs": [
        { "label": "热处理", "value": "20CrMnTi 渗碳淬火 HRC60" },
        { "label": "旋向", "value": "绕 Z 轴正向连续旋转" }
      ],
      "courses": ["机械原理", "液压与气压传动"],
      "motion": { "type": "spin", "axis": "z", "speed": 2.4, "direction": 1 }
    }
  ]
}
```

## 声明式运动 `motion` 参数速查

| `type` | 适用机械零件 | 常用参数 |
| :--- | :--- | :--- |
| `static` | 箱体、底座、支架、端盖 | 无需额外参数 |
| `spin` | 齿轮、叶轮、风扇、飞轮、主轴、轴承 | `axis`: `x\|y\|z`；`speed`: 角速度 rad/s（建议 `1.2~3.5`）；`direction`: `1` 或 `-1`（啮合副反号！） |
| `reciprocate` | 活塞、滑块、气缸杆、冲头 | `axis`: `x\|y\|z`；`speed`: 频率 rad/s；`amplitude`: 归一化行程（建议 `0.12~0.35`）；`phase`: 相位弧度 |
| `oscillate` | 摇杆、摆臂、夹爪指、节气门阀片 | `axis`: `x\|y\|z`；`speed`: 频率 rad/s；`amplitude`: 摆角弧度（建议 `0.25~0.75`）；`phase`: 相位弧度 |

> **坐标系提示**：`split_model.mjs` 输出的 `model.glb` 已自动归一化到以 `(0,0,0)` 为中心、最大跨度约 `3.08` 单位；每个部件的自转/摆动都会自动以**该部件自身质心为枢轴**，即使在爆炸拆解状态下依然原地平稳转动。
