<template>
  <div class="empty">
    <div class="empty__icon">
      <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="32" cy="32" r="28" stroke="currentColor" stroke-width="2" opacity="0.15"/>
        <path
          d="M24 44a6 6 0 1 0 0-12 6 6 0 0 0 0 12zm0 0V24l20-5v14"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path
          d="M44 33a6 6 0 1 0 0-12 6 6 0 0 0 0 12z"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </div>
    <p class="empty__title">暂未检测到音乐</p>
    <p class="empty__hint">
      请前往音乐平台播放一首歌曲，<br />
      捕获后会自动显示在这里
    </p>
    <ul class="empty__platforms">
      <li>🎵 汽水音乐</li>
      <li>🎵 网易云音乐</li>
      <li>🎵 QQ 音乐</li>
      <li>🎵 抖音</li>
    </ul>
  </div>
</template>

<style scoped>
.empty {
  padding: 24px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
}

.empty__icon {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: var(--surface2);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text3);
}

.empty__icon svg {
  width: 40px;
  height: 40px;
}

.empty__title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.empty__hint {
  font-size: 12px;
  color: var(--text2);
  line-height: 1.7;
}

.empty__platforms {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 4px;
}

.empty__platforms li {
  padding: 3px 10px;
  background: var(--surface2);
  border-radius: 20px;
  font-size: 11px;
  color: var(--text3);
  border: 1px solid var(--border);
}
</style>
