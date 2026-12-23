# 静界 · AbyssMask V3

专为抗楼板低频脚步声（`50–80 Hz`）与夜间深睡打造的 **100% 纯代码物理建模同构声景 + VRChat 风格 Three.js 3D 睡眠舱 PWA**。

- **在线体验（GitHub Pages）**：https://puddingtower.github.io/abyssmask/
- **零外部采样音频**：纯代码物理声景引擎（Web Audio `AudioWorklet` + `OfflineExportWorker` 同核），无 `.m4a` 循环接缝
- **四阶段动态脱敏曲线**：入睡（S1）→ 午夜熟睡低谷（S2）→ 清晨平滑爬坡（S3）→ 抗脚步声低频护盾（S4）
- **四大 3D 睡眠舱**：深海潜艇舱 / 夜雨卧铺车厢 / 低轨太空舱 / 雨夜林间帐篷（支持遮光帘低通隔声联动 + OLED `0 nit` 纯黑省电层）
- **iPad / 手机离线安装**：在 Safari 中打开在线地址，点击「分享 → 添加到主屏幕」即可作为独立 PWA 全屏运行

## 本地开发

```bash
npm install
npm run dev
```

## 生产构建

```bash
npm run typecheck
npm run build
```
