# 土豆星球、芽点与对白改版

2026-12-07 · 首页序幕交互复审

## 截图补验

用截图里的「月球是一颗土豆」直接进入展开态。实时和静态场景都用绿芽作为点击目标，米色框已换成画面中的正文。静帧按实际条数叠加从同一场景渲染的芽，缺少 WebGL 或开启减弱动效时也可收起并重新点开。[免登录直达同一条歪理](https://potato-church-character-review-oqs0nrcrt-super-f41d.vercel.app/zh?preview=prologue&eye=51e10000-0000-4000-8000-000000000001)

390 px 实时与静态，以及 462 px 实时浏览器均返回 HTTP 200、零重定向。三次检查都确认页面有三个芽，圆点标记为零，正文区域背景透明、边线和投影为零。四条工程命令通过，共 151 项模块与数据库测试、51 项浏览器测试。本地中文和英文首屏压缩 JS 分别为 119,988 B 和 119,866 B，Three.js 与场景代码另计 143,695 B。实现提交为 `e5a90a311f2309b380a454db6cc65f3c9447e4ce`。[462 px 打开态](evidence/buds/opened-462-detail.jpg) · [390 px 静态打开态](evidence/buds/opened-390-static.jpg) · [线上核对](evidence/buds/preview-check.json) · [首屏测量](evidence/buds/local-route-js.json)

## 立体星球与对白

鼠标在星球上方移动，星球会慢慢转动，表面的凹陷和光线随角度变化。靠近一颗芽时，星球先稳住，芽从凹口探出来，叶子打开。点击后，少量细尘散开，歪理从画面的暗处出现。落地后，问题贴近各自的小土豆，神低头回应，再出现字幕。[中文免登录预览](https://potato-church-character-review-apfx3gve2-super-f41d.vercel.app/zh?preview=prologue) · [英文预览](https://potato-church-character-review-apfx3gve2-super-f41d.vercel.app/en?preview=prologue)

- [1280 px 交互与滚动实录](evidence/orbit/orbit-1280.webm)
- [星球](evidence/orbit/planet-1280.jpg) · [悬停时的芽](evidence/orbit/sprout-1280.jpg) · [展开后的歪理](evidence/orbit/theory-1280.jpg) · [落地对白](evidence/orbit/dialogue-1280.jpg)
- [390 px 触屏模拟中的歪理](evidence/orbit/theory-390.jpg)

## 表现与取舍

星球采用不规则 Three.js 网格，每个芽窝有实际凹陷。芽茎和弯曲叶片是独立的网格，随星球转动，投影位置用于鼠标和键盘命中。首帧直接从实时场景渲染成静帧。禁用 WebGL 或减弱动效时，访客可以用静帧上的标记打开同样的作品和地表问答。画面沿已通过的滚动时间线推进。

文字用透出的暗部和细线定位。歪理仍可展开、关闭或进入原作品，地面的问答和 AI 标识沿用现有内容。地表角色使用分层油画，小土豆各自倾身或弹起，神的点头集中在头部。

我最不满意的是拉近时叶片的颜色还比较均匀，枝叶形变有了，叶脉细节偏少。下一轮可以优先加一点叶脉和受光时的透叶颜色，保留靠近即停稳的交互节奏。390 px 是浏览器触屏模拟，手机真机帧率按现阶段安排暂缓。

## 工程核验

四条命令均通过。自 `codex/experience-prototype` 拉取后，运行 `npm ci && npm run dev`，打开 `/zh?preview=prologue`。实现提交为 `abf727e8fac8b6f59323e2202f9a05e0065be75b`。[审查分支](https://github.com/super1888/potato-church/tree/codex/experience-prototype)

| 命令 | 结果 |
| --- | --- |
| `npm run build` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 151 项通过 |
| `npm run test:browser` | 51 项通过 |

| 冷加载 | 中文首屏压缩 JS | 英文首屏压缩 JS | Three.js 与场景懒加载 |
| --- | ---: | ---: | ---: |
| 本地 | 119,973 B | 119,850 B | 143,695 B |
| Vercel | 121,769 B | 121,622 B | 148,422 B |

线上懒加载的 Three.js 两块共 141,999 B，场景分块 6,423 B。首屏上限维持 150,000 B。首屏数据由实际压缩外链脚本和 gzip 估算的内联脚本相加得出，首帧出现后才请求三维分块。新的静帧 119,194 B，材质纹理 287,246 B，均单列为图片。预览状态 Ready，线上中英文及 390 px 触屏模拟均免登录返回 HTTP 200。验证覆盖碰芽、展开、穿云、提问和页脚。[本地数据](evidence/orbit/local-route-js.json) · [线上数据](evidence/orbit/preview-check.json) · [部署详情](https://vercel.com/super-f41d/potato-church-character-review/8UmiMmgZ9AVKLxezMiSpzt3JQpWe)

## 材质与静帧

内置 ImageGen 用于生成供网格采样的皮肤颜色图。提示词指定「a square unlit seamless COLOR texture atlas」和「raw potato skin at macro scale」，保留蜜棕色、细小麻点、纸质起皮和长合的根痕，光线均匀并可平铺。星球体积、凹陷、芽叶和明暗在浏览器里计算。[表面纹理](../../public/art/prologue/russet-skin.webp) · [实时场景的预渲染首帧](../../public/art/prologue/orbital-still.webp)
