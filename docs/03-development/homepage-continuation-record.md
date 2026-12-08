# 土豆神教连续首页

2026-12-08 · 地面问答之后的完整剧情 · 审查版

[中文免登录预览](https://potato-church-character-review-hwtods7fn-super-f41d.vercel.app/zh?preview=prologue) · [English preview](https://potato-church-character-review-hwtods7fn-super-f41d.vercel.app/en?preview=prologue) · [24 秒桌面浏览器录屏](evidence/continuation/scroll-1280.mp4)

土豆之神递出一张纸。你写上任意一样东西，就能翻面、存图，或把它带去发表。薯条仔接过同一张纸，拿你写的东西和小不点聊两句。往下滚，泥泥失足入锅，小不点长到第十阶。镜头从大家身边退回太空，星球长出一颗留给你的芽。[此前确认的油画开场](orbit-interaction-record.md)

## 浏览器画面

| 画面 | 桌面 1280 px | 390 px 触屏模拟 |
| --- | --- | --- |
| 第一幕 · 原画星球 | [截图](evidence/continuation/orbit-1280.jpg) | [截图](evidence/continuation/orbit-390.jpg) |
| 第二幕 · 神回答问题 | [截图](evidence/continuation/question-1280.jpg) | [截图](evidence/continuation/question-390.jpg) |
| 第三幕 · 空白纸飞出 | [截图](evidence/continuation/throw-1280.jpg) | [截图](evidence/continuation/throw-390.jpg) |
| 第三幕 · 在纸上写歪理 | [截图](evidence/continuation/card-1280.jpg) | [截图](evidence/continuation/card-390.jpg) |
| 薯条仔接话 | [截图](evidence/continuation/reply-1280.jpg) | [截图](evidence/continuation/reply-390.jpg) |
| 泥泥跌向锅里 | [截图](evidence/continuation/tumble-1280.jpg) | [截图](evidence/continuation/tumble-390.jpg) |
| 掀盖看到土豆团子 | [截图](evidence/continuation/kitchen-1280.jpg) | [截图](evidence/continuation/kitchen-390.jpg) |
| 小不点长到「真理块茎」 | [截图](evidence/continuation/growth-1280.jpg) | [截图](evidence/continuation/growth-390.jpg) |
| 第四幕 · 靠拢让出一个位置 | [截图](evidence/continuation/gather-1280.jpg) | [截图](evidence/continuation/gather-390.jpg) |
| 第四幕 · 返航后的新芽 | [截图](evidence/continuation/return-1280.jpg) | [截图](evidence/continuation/return-390.jpg) |

## 实看结果

地面上的纸卡、锅和角色共用一座舞台。滚动时纸先从神的手边旋出来，在镜头前停住，再缩回薯条仔身旁。写字时三个角色先后有反应。到锅和小不点时，镜头分别移近，收尾时穿过云层退回刚才的星球。无 WebGL 或减弱动效时，按同一个剧情顺序显示静态画面，键盘可以问答、写字、翻面、存图、接话、掀锅和逐阶查看成长。

泥泥是我最不满意的角色。它的脸在跌落时一闪而过，动作主要靠整张画层翻过去，少了在锅沿失去平衡和砸下去的重量。纸从神的手边飞出已经对准落点，手指松开纸的动作仍靠手势与纸的起点重合。下一轮优先给泥泥补「踩空、碰锅沿、陷进去」三张姿势，拉开锅盖受力的时机，再看要不要细化递纸的手指。

十阶沿用现有称号，角色以生长、抽芽逐阶变化。访客可以在页面内完成体验，结尾按登录状态进入登录或创作。最后的一颗芽是这次游玩的画面反馈。390 px 已做触屏模拟，真机帧率按当前安排暂缓。

## 构建和核验

从审查分支获取代码并运行 `npm ci && npm run dev`，打开 `/zh?preview=prologue`。本轮网页改动集中在预览首页和共用的做卡、成长逻辑。实现提交为 `f309bdd16656f3f97e9784f76007094d2a3ef26a`。[codex/experience-prototype](https://github.com/super1888/potato-church/tree/codex/experience-prototype)

| 命令 | 结果 |
| --- | --- |
| `npm run build` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 151 项通过 |
| `npm run test:browser` | 52 项通过 |

| 冷加载 | 中文初始压缩 JS | 英文初始压缩 JS | Three.js 分块 | 场景分块 |
| --- | ---: | ---: | ---: | ---: |
| 本地生产构建 | 123,561 B | 123,391 B | 137,309 B | 5,107 B |
| Vercel Preview | 125,548 B | 125,359 B | 141,836 B | 5,263 B |

首路由上限为 150,000 B，由冷加载的外链脚本压缩体积和内联脚本 gzip 估算得出。Chrome 实测先绘制油画首帧，再发起场景分块请求。新画层为 WebP，纸卡导出为 1080 × 1350 PNG。[本地冷加载数据](evidence/continuation/local-route-js.json)

独立审查项目的 Preview 已就绪，Vercel API 的源提交与实现一致。清空 Cookie 的三个新会话分别打开中文、英文和 390 px 触屏模拟，均为 HTTP 200、零重定向，走完了点芽、问答、翻卡、存图、接话、掀锅、成长、结尾和页脚。[部署详情](https://vercel.com/super-f41d/potato-church-character-review/4J6HH6SJDiT24XYsoLgKKMHmAH16) · [线上走查与冷加载数据](evidence/continuation/preview-check.json)
