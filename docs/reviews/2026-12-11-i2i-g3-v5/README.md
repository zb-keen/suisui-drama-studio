# G3 图生图 v5 轮证据索引

问题单：`docs/reviews/2026-12-11-i2i-g3-v5-problem-brief.md`

## 当前五镜（用户已驳回，驳回点见问题单 F10）

| 文件 | 内容 |
|---|---|
| `cur-frame1.png` | 镜1（已批原图，本轮未动） |
| `cur-frame2.png` | 镜2 v5 母版（净化参考 + 镜1 锚定，第三抽定版） |
| `cur-frame3.png` | 镜3（由镜2 母版同机位派生，第二抽定版） |
| `cur-frame4.png` | 镜4（由镜3 同机位派生） |
| `cur-frame5.png` | 镜5（由镜4 同机位派生，他坐回近端扶手椅） |
| `cur-composite.jpg` | 五镜长图（呈用户版） |

## 失败稿（入账，不删）

| 文件 | 失败原因 |
|---|---|
| `fail-master1-standing.png` | 母版第一抽：带镜1参考，他又站着（镜1 站姿先验压过提示词） |
| `fail-master2-sidechairs.png` | 母版第二抽：撤镜1、只喂翻正空景——座位表演对了，但家具变成空景图的浅木餐椅、横排摆法 |
| `fail-frame3-twocups.png` | 镜3 首抽：桌面杯子 1 只变 2 只，违反状态账本被驳回 |
| `fail-frame5-wrongseat.png` | 镜5 首抽：在镜1原图上编辑——他又坐进林晚的远端座位（该路线第二次同错） |

## 纠偏后参考图

| 文件 | 内容 |
|---|---|
| `ref-linwan-clean.jpg` | 林晚定妆净化版（pro 编辑：纯灰背景、去包带、去杯子） |
| `ref-chenkai-clean.jpg` | 陈恺定妆净化版（pro 编辑：纯灰背景） |
| `ref-cafe-flipped.jpg` | 咖啡馆空景水平翻正版（本轮仅母版第二抽用过，之后停用） |

## 脚本

`scripts/` 内 7 个：`purify_refs.py`（净化 + 翻正）、`gen_v5_master.py` / `gen_v5_master2.py` / `gen_v5_master3.py`（母版三抽）、`gen_v5_frames34.py`（镜3/4 派生）、`gen_v5_frame5.py` / `gen_v5_frame5b.py`（镜5 两抽）。脚本均从工坊本地 DB 读 Key，源码无凭据。
