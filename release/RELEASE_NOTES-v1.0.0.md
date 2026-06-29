# v1.0.0 - Initial Release

首个公开版本，提供基于 Chrome Manifest V3 的浏览器音乐音频捕获能力，适合用于音频捕获技术研究、扩展开发学习和合法授权范围内的个人备份。

## Highlights

- 自动识别当前播放曲目的标题、歌手、封面和来源平台。
- 捕获普通音频直链，支持 MP3、M4A、FLAC、OGG、WAV、AAC、WEBM、OPUS 等常见格式。
- 支持 MSE 分片流收集与重组。
- 检测 DRM/EME，并在无法直接捕获时提供标签页实时录制作为备选方案。
- 支持非 MP3 音频转码为 320 kbps MP3。
- 支持歌词捕获与 `.lrc` 导出，可保留双语歌词。
- 基于 Vue 3、Vite、TypeScript、CRXJS 和 Chrome Manifest V3 构建。

## Installation

1. 下载 `browser-audio-capture-v1.0.0.zip`。
2. 解压到本地目录。
3. 打开 `chrome://extensions/` 或 `edge://extensions/`。
4. 启用“开发者模式”。
5. 点击“加载已解压的扩展程序”，选择解压后的目录。

## Package

- Artifact: `browser-audio-capture-v1.0.0.zip`
- SHA256: `a3da6cd5e430b57d3e111a826b01de7111f8eceb77a4d0b807ab30afc05f8c7c`

## Notes

- 实际捕获效果取决于平台播放方式、浏览器权限、音频接口策略、DRM 状态和当前页面结构。
- DRM 保护内容无法直接下载，只能在合法授权范围内尝试实时录制。
- 本项目不提供、托管或分发任何音乐、歌词或其他受版权保护的内容。
