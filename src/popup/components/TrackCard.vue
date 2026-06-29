<script setup lang="ts">
import type { TrackInfo } from '../../shared/types'

const props = defineProps<{
  track: TrackInfo
}>()
</script>

<template>
  <div class="track-card">
    <!-- Artwork -->
    <div class="track-card__art">
      <img
        v-if="track.artwork"
        :src="track.artwork"
        :alt="track.title"
        class="track-card__img"
        @error="($event.target as HTMLImageElement).style.display = 'none'"
      />
      <div v-else class="track-card__art-placeholder">
        <svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M18 36a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 0V17l18-4v12"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <path
            d="M36 25a5 5 0 1 0 0-10 5 5 0 0 0 0 10z"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </div>
    </div>

    <!-- Meta -->
    <div class="track-card__meta">
      <p class="track-card__title" :title="track.title">{{ track.title }}</p>
      <p class="track-card__artist" v-if="track.artist" :title="track.artist">
        {{ track.artist }}
      </p>
      <p class="track-card__album" v-if="track.album">{{ track.album }}</p>
      <span class="track-card__platform">
        <svg class="icon" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm.5 10.5v-5l4 2.5-4 2.5z"/>
        </svg>
        {{ track.platform }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.track-card {
  display: flex;
  gap: 14px;
  align-items: center;
  padding: 14px 16px;
  background: var(--surface2);
  border-radius: var(--radius);
  border: 1px solid var(--border);
}

.track-card__art {
  flex-shrink: 0;
  width: 68px;
  height: 68px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--surface);
}

.track-card__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.track-card__art-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text3);
}

.track-card__art-placeholder svg {
  width: 32px;
  height: 32px;
}

.track-card__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.track-card__title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.4;
}

.track-card__artist {
  font-size: 13px;
  color: var(--text2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-card__album {
  font-size: 12px;
  color: var(--text3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-card__platform {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  padding: 2px 8px;
  background: var(--accent-glow);
  color: var(--accent);
  border-radius: 20px;
  font-size: 11px;
  font-weight: 500;
  width: fit-content;
}
</style>
