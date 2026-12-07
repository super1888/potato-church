# 土豆神教首页连续序幕

2026-12-07 · 太空至地面的连续镜头

[后续的立体星球与对白改版](orbit-interaction-record.md)

往下滚，镜头朝最亮的一颗芽推进，穿过云层，直到地平线落稳。地面先鼓起来，土豆之神顶着泥土出现。金色细土豆、圆土豆、红薯先后冒头，各自问一句。可以滚回去看动作倒放，或继续滚到页脚。[中文免登录预览](https://potato-church-character-review-essdt7n48-super-f41d.vercel.app/zh?preview=prologue) · [英文预览](https://potato-church-character-review-essdt7n48-super-f41d.vercel.app/en?preview=prologue)

[1280 px 滚动实录](evidence/prologue/scroll-1280.webm)录自本地生产构建，用浏览器滚轮从开场一直滚到提问，并点了一句让神回答。

| 画面 | 桌面 1280 px | 竖屏 390 px |
| --- | --- | --- |
| 土豆星球 | [截图](evidence/prologue/orbit-1280.jpg) | [截图](evidence/prologue/orbit-390.jpg) |
| 穿云 | [截图](evidence/prologue/clouds-1280.jpg) | [截图](evidence/prologue/clouds-390.jpg) |
| 神破土 | [截图](evidence/prologue/eruption-1280.jpg) | [截图](evidence/prologue/eruption-390.jpg) |
| 小土豆提问 | [截图](evidence/prologue/questions-1280.jpg) | [截图](evidence/prologue/questions-390.jpg) |

## 实看结果

同一座全屏舞台跟随原生滚动。镜头推近后，芽点附近先出现云雾，再展开到远处的地面。地表用绘制的土脊遮住上升的袍角，飞散的泥点和三个小角色分别跟着时间线运动。土豆之神沿用已确认的长袍和写实土豆脸。

开场芽点复用现有公开作品读取与详情交互，读不到公开作品时用站方示例。悬停或聚焦可见一句结论，点选后展开卡片。地面复用原有 21 条预写问答和 AI 内容标识。减弱动效或缺少 WebGL 时，太空、云层与地表按顺序静态显示，键盘也能打开卡片、提问和到达页脚。

我最不满意的是神破土时长袍的重量感偏轻。现在主要靠整层上升、土脊遮挡、碎土和停顿交代动作。下一版优先补一张半出土的姿势，让手先撑住边坡，等泥土滑下再露出脸。星球的轻转也使用油画面片，保留了原画光影，背面暂未绘制。390 px 数据来自浏览器模拟，手机真机帧率按当前安排暂缓。

## 构建和体积

审查入口通过首页参数 `?preview=prologue` 启用。拉取 [codex/experience-prototype](https://github.com/super1888/potato-church/tree/codex/experience-prototype)，运行 `npm ci && npm run dev` 后打开 `/zh?preview=prologue`。实现提交为 `87079f38747f2cd3c8d5523eab8ebcb177601b5a`。改动限于前端和浏览器测试。

| 命令 | 实测 |
| --- | --- |
| `npm run build` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 151 项通过 |
| `npm run test:browser` | 50 项通过 |

| 冷加载 | 中文初始压缩 JS | 英文初始压缩 JS | Three.js 与场景代码懒加载 |
| --- | ---: | ---: | ---: |
| 本地序幕 | 119,735 B | 119,612 B | 140,240 B |
| Vercel 序幕 | 121,505 B | 121,358 B | 144,843 B |
| 本地原首页回归 | 120,783 B | 120,550 B | 143,759 B |

首屏用油画静帧。浏览器记录确认首帧之后才请求 3D 分块。线上懒加载中 Three.js 两块共 141,836 B，场景分块为 3,007 B。初始预算维持 150,000 B，包含实际压缩外链脚本和 gzip 估算的内联脚本。[本地序幕数据](evidence/prologue/local-route-js.json) · [原首页回归](evidence/prologue/homepage-route-js.json)

## 预览核验

Vercel 目标为 Preview，状态为 Ready，API 读回的源提交与实现一致。全新浏览器无登录 Cookie 直接打开中文、英文与 390 px 触屏模拟，均返回 HTTP 200、零重定向。点芽、连续镜头、提问与到达页脚均已走查。[部署详情](https://vercel.com/super-f41d/potato-church-character-review/EkP8RGGZ6yatmrkPJr6TUz3X7Fik) · [线上走查](evidence/prologue/preview-check.json)

## 画面素材

用内置 ImageGen 生成四张底稿，再为星球、神、小土豆和土脊制作可独立移动的画层。[项目素材](../../public/art/prologue)

- 太空稿以「a single real russet potato is a world in deep outer space」为画面主体，使用旧大师油画的明暗和克制的蓝黑星云。[太空首帧](../../public/art/prologue/orbit.webp)
- 太空底板要求清掉整颗土豆，保留星点位置、色值、雾和笔触。[星空底板](../../public/art/prologue/sky.webp)
- 地表稿用上一轮油画锁定神的长袍和脸型。在同一地平线前画出破土的神、金色细土豆、圆土豆和红薯。[地表全景](../../public/art/prologue/arrival.webp)
- 地表底板清出披袍的神和三个小角色，沿原地平线补云和土，供破土及错峰冒头使用。[地表底板](../../public/art/prologue/field.webp)
