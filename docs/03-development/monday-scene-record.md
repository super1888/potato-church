# 《星期一的诞生》体验记录

2026-12-07 · 写实土豆之神的单镜头试片

这一镜试的是「一脸认真的搞怪」。开场沿用已确认的油画。观众点盘里的小土豆，土豆翻出浅黄色切面，落回盘中。土豆之神停一拍，低头看它，再用字幕说出「就叫它星期一吧。」重来按钮留在画外的字幕区。

- [中文免登录预览](https://potato-church-character-review-qwfjwq6mo-super-f41d.vercel.app/zh/monday) · [英文预览](https://potato-church-character-review-qwfjwq6mo-super-f41d.vercel.app/en/monday)
- [1280 px 实录](evidence/monday/monday-1280.webm) · [开场](evidence/monday/opening-1280.jpg) · [揭晓](evidence/monday/reveal-1280.jpg)
- 390 px 触屏模拟 · [开场](evidence/monday/opening-390.jpg) · [揭晓](evidence/monday/reveal-390.jpg)

## 实看结果

开场、翻面和点头都在同一张构图内。手、盘子和布景给动作提供了参照。翻面结束后，切面已经朝上，台词在神点头之后才出现。鼠标点画里的土豆可触发，键盘用 Tab 到达同一个按钮。翻面途中连续按键只播放一次，演完后原按钮保留焦点并可重来。

画面以 ImageGen 的批准稿为底，使用同构图的空盘和翻面稿制作局部图层。动画用 CSS 合成土豆滚动、落盘和神的点头。减弱动效时保留原画、翻面后的画面和台词，按一次即可看到结果。390 px 的竖屏会裁去两侧布景，盘子和神同框。

我最不满意的是神的点头幅度偏轻，第一眼容易只注意到切面和字幕。下一轮建议先画一张视线明确落到盘子的低头姿态，在相同的停顿里试一版，再决定是否把这种表演接进首页的连续镜头。390 px 的结果来自桌面浏览器模拟，手机真机帧率按目前安排暂缓。

## 构建和体积

审查者拉取 [codex/experience-prototype](https://github.com/super1888/potato-church/tree/codex/experience-prototype) 后，用项目原有的 `npm ci && npm run dev` 打开 `/zh/monday`。实现提交为 `d8580280c48c409c5aa04c3ffa8c228093d515b6`。本轮代码变更限于原型前端、画面素材和浏览器测试。

| 命令 | 实测 |
| --- | --- |
| `npm run build` | 通过 |
| `npm run typecheck` | 通过 |
| `npm test` | 151 项通过 |
| `npm run test:browser` | 46 项通过 |

| 冷加载 | 中文首屏压缩 JS | 英文首屏压缩 JS | Three.js |
| --- | ---: | ---: | --- |
| 本地试片 | 109,591 B | 109,490 B | 纯 CSS/DOM 场景 |
| Vercel 试片 | 111,039 B | 110,939 B | 纯 CSS/DOM 场景 |
| 本地原首页回归 | 118,176 B | 117,943 B | 142,834 B，首帧之后懒加载 |

预算为 150,000 B。数据来自新会话的 Chrome 资源计时，禁用网络缓存，内联 JS 按 gzip 估算。线上桌面首次共传输 208,662 B 的画面素材，390 px 模拟下为 109,018 B。[试片本地测量](evidence/monday/local-route-js.json) · [首页回归测量](evidence/monday/homepage-route-js.json)

## 线上验证

独立审查项目部署状态为 Ready，目标为 Preview，Vercel API 读回的源提交与实现提交一致。中英文分别在无登录 Cookie 的新会话直接返回 HTTP 200，零重定向。线上走查了中文鼠标翻面、英文键盘翻面与重来，以及 390 px 触屏减弱动效。录屏剪去开场画面出现前的浏览器空白。[部署详情](https://vercel.com/super-f41d/potato-church-character-review/7gfTPBh2oSFiScJGoh5sb5oqetTc) · [线上记录](evidence/monday/preview-check.json)
