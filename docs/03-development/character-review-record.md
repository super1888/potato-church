# 土豆剧团 · 第一阶段角色审查

2026-12-07 · 七位 2D 角色与同台预览 · 待负责人确认

负责人对首版的评审结论是不通过。原话如下。

> 每个页面是单独的，不连贯，不是动画效果转场；设计的形象太丑了，而且每个都很死板、都长一个样子；
> 我没有一点兴趣看，且很诡异。

「每滚一屏切换一个场景」与「程序生成的卡通化 3D 造型」停止用于新设计。这一步交付角色造型、表情、待机和点击反应。连续镜头先等角色通过，再只审「太空、俯冲、神破土、小土豆提问」这段。首版及做卡、翻面、存图、问答、十阶和静态降级的完整代码留在审查分支的基线里。

## 角色设定与自检

内置 ImageGen 先画七位同排的概念稿，再从概念稿手绘分层 SVG。正式设定图的五排使用和舞台相同的绘制代码，包含正面、开心、惊讶、得意和心虚。每位角色的待机和口头禅印在设定图底行。[概念稿](evidence/characters/concept-lineup.png) · [角色设定图](../../public/art/characters/model-sheet.png) · [纯黑剪影](../../public/art/characters/silhouettes.png)

| 角色 | 纯黑剪影识别点 | 预览中的待机和点按 |
| --- | --- | --- |
| 土豆之神 | 最宽的歪块茎、三叶冠、两边手掌与交叠的腿 | 芽冠被压低后弹起，叶须慢半拍。点按时歪身点头，一本正经地宣判。 |
| 薯条仔 | 一根折角直条、往两边跑的窄脚 | 左右脚错拍跺地，举起一只手催。点按时一抻一拧。 |
| 泥泥 | 最矮的宽底、只有一个旋上的软尖 | 两边慢慢摊开再收回。点按时先摊成扁饼，再把边缘收回来。 |
| 小不点 | 最小的圆团、一片嫩叶、两只短脚 | 擦脚时探头，像在等回答。点按时先蹲再跳。 |
| 红薯卧底 | 斜长弧身、钩形头、几缕根须 | 假胡子滑下时伸手扶。视线靠近会冒汗，点按时心虚后仰。 |
| 薯片姐 | 波浪片边、宽站姿、一手叉腰一手指 | 换脚时抖一下卷边。点按真的会转成近乎一条细线，再转回正面。 |
| 老芽 | 矮座上伸出五束长短不同的芽 | 眼镜随低头下滑，书页错拍翻过去。点按时低头查书再抬头。 |

| 避免诡异的规则 | 自检结果 |
| --- | --- |
| 圆点或椭圆眼，无虹膜、写实眼皮或半睁眼 | 逐张检查，共 35 个正面与表情。每图两个深色椭圆。小不点的眼睛各有一个底色高光，眼镜是老芽的道具。 |
| 嘴只用线或简单图形 | 微笑、直线或单个深色小椭圆。神的叶眉、须和嘴分层，图中无牙齿、嘴唇或额外口腔图形。 |
| 粗轮廓、平涂和一层阴影，每人最多四色 | 角色外轮廓统一 4.6 SVG 单位。程序扫描的七套配色均为四种，含描边和阴影。SVG 角色中无渐变、照片、滤镜。 |
| 表情也用整体形变和眉眼位置 | 检查了抬手、拉长、侧倾、压扁和缩身是否随表情变化。首稿最轻微的几组已增大姿势差异，并缩短神的叶须，露出交叠的腿。 |
| 去掉颜色后仍认得出七位 | 以同一套正面造型输出纯黑图，核对了冠、竖条、摊底、圆身、斜尖根、波浪片和多枝顶的差异。[色值及形状检查](evidence/characters/art-check.json) |
| 待机动作不同且不用同步晃动 | 桌面同场检查了晃芽冠、踩地、摊开、擦脚、扶胡子、抖卷边、翻书。七位的待机动画名称组合不同，阶段错开。 |

我最不满意**薯片姐的正面**。几道规整的纹路挨得太近，静止时像一块华夫饼，薄度主要靠侧转读出来。我打算加大一角的卷曲，删掉一道横纹，把边缘做出不规则的薄断面。下一轮先对照正面与侧转中途的剪影，再决定是否更新她的动势。

## 本地构建

代码版本 `7812ae9073611b5a448660432e9365d75dfc1d26`，包含上一轮完整原型的基线提交 `9917751`。在独立分支 `codex/experience-prototype` 上执行。审查者拉取此分支后用项目原有 `npm ci && npm run dev`，打开 `/zh/characters` 或 `/en/characters`。

| 命令 | 实测结果 |
| --- | --- |
| `npm run build` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 151 项通过，零跳过 |
| `npm run test:browser` | 43 项通过，零跳过 |

| 冷加载路径 | 中文首路由压缩 JS | 英文首路由压缩 JS | Three.js 分块 |
| --- | ---: | ---: | --- |
| 角色预览 | 116,731 B | 116,609 B | 角色页未发起 3D 请求 |
| 首版首页 | 118,168 B | 117,935 B | 懒加载 142,834 B |

150,000 B 门槛维持原值。Chrome 使用生产构建 `Ay0Y7eiWbBSSuu_lwJZ99` 冷加载，首路由含 gzip 估算的内联脚本。角色 SVG 直接出现在服务端 HTML 中。禁用 WebGL、减少动态效果时，静态造型和键盘发言都可用。桌面验证了七位同时可达、指针视线、暂停和恢复、每位键盘回应、表情轮换。首版首页的冷加载、静态降级和做卡取图也走了原有回归。[角色页测量](evidence/characters/character-route-js.json) · [首页回归测量](evidence/characters/homepage-route-js.json)

## 免登录预览

Vercel 的独立审查项目 `potato-church-character-review` 关闭了本项目的 Vercel 登录保护。Vercel 要求新项目先初始化，因此首次上传仅使用静态占位并跳过域名分配。角色代码的部署 `dpl_9AZsfMxALM5nZgzwkzvbbE5DyKyk` 状态为 Ready，目标为 Preview，读回的源提交是 `7812ae9073611b5a448660432e9365d75dfc1d26`。原项目的生产首页在发布前后响应正文 SHA-256 一致。[Vercel 部署详情](https://vercel.com/super-f41d/potato-church-character-review/9AZsfMxALM5nZgzwkzvbbE5DyKyk)

使用不带访问参数的链接，由无登录 Cookie 的请求直接读到 HTTP 200，零重定向。全新 Chrome 会话打开中英文，逐个触发角色回应，取回的两张 PNG 与分支文件逐字节一致。Vercel 实测首路由中文 118,442 B、英文 118,320 B。[角色预览](https://potato-church-character-review-l0pq1belb-super-f41d.vercel.app/zh/characters) · [线上测量](evidence/characters/preview-check.json) · [现场截图](evidence/characters/stage-1280.png)

Kaneo 当前可读项目不包含土豆神教。这轮采用分支、构建结果和预览作为交付记录。

<details>
<summary>内置 ImageGen 概念稿提示词</summary>

~~~text
Use case: illustration-story
Asset type: one front-view character-development sheet for an original Chinese children's cartoon called Potato Church. This is a shape-language sketch for subsequent hand-built SVG puppets.
Composition: very wide landscape storyboard page on plain warm ivory. Exactly seven separate full-body characters on a shared groundline with generous white space between them, all front or slight three-quarter view. No text. No panels, background motifs, speech bubbles, drop shadows, or surrounding objects. Only character designs. Vary heights and widths decisively; each must be obvious in solid black silhouette.
Art direction: playful ink-on-paper Saturday-morning cartoon with big graphic gestures and a little hand-made wobble. Thick smooth aubergine-brown outline, charming asymmetry, simple flat warm colors, one flat shadow shape. Max four solid colors per character including outline. Cute and confident in miniature. Zero 3D, realism, gloss, texture, gradients or anatomically realistic facial details. Eyes are solid dots or dark ovals with at most one pinprick, no eye whites, iris, realistic eyelids or half-open eyes. Want eyes, brow placement and body language to communicate. Mouths small curves or solid ovals with no teeth, lips or interior details.
Exact line-up in order, do not repeat a base body shape:
1. Potato God, largest. Broad irregular sideways russet potato with little lobes, a wobbly three-leaf green crown, leafy eyebrows and a wide leafy swept moustache-beard. Stubby crossed feet, serenely levitating; comic tiny serious dot eyes. Old enchanted monarch telling nonsense with conviction. Cozy not spooky.
2. Fry, the tallest skinny shape by proportion. ONE very thin crooked golden french-fry baton with uneven squared ends, little bend at the ankles, one wiry arm raised, split feet already in mid-hustle. Orange shade and a coral sweat mark. Chaotic but lovable.
3. Mash, ivory mashed potato, widest lowest puddle with a single soft-serve swoop, melting skirt and small baked-clay shadow, two tiny happy freckles. Patient eyes settled into the top.
4. Pip, very small near-circular baby new potato, two widely spaced large black oval eyes with a dot of reflected body color, tiny sprout nub, tiny feet, leaning forward as if asking another why. Orange and gentle mint.
5. Undercover sweet potato, a very long reddish plum spindle leaning diagonally, sharp drooping roots at one end and a bent button end, yellow fake moustache slightly peeling, comically worried stubborn dots and one cartoon sweat drop.
6. Chip, bold flat scalloped crinkle-cut potato crisp, curved asymmetric ridged fan outline, thin curled edge turned toward us, wide sassy stance with one hand at hip. Warm yellow, orange and deep brown. Eye dots, tilted brow, minimal sardonic smile.
7. Old Sprout, squat wrinkled tan trapezoid with five uneven branching green shoots that break the top silhouette. Simple round spectacles with dot eyes behind them, and a little open book gripped against the base silhouette. Studious rounded smile.
Silhouette and personality first, clean negative space. Render a complete one-image line-up, all seven subjects entirely in frame.
~~~

</details>
