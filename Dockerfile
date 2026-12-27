FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOST=0.0.0.0

WORKDIR /app

# python3 + pip → yt-dlp (TikTok, VK, Rutube, Twitch, X, Instagram, generic sites)
# ffmpeg → merging separate video/audio streams when a site requires it
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages -U yt-dlp

COPY package.json package-lock.json ./
# Next.js/Tailwind/TypeScript live in devDependencies and are required for `next build`.
RUN npm ci --include=dev

COPY . .
RUN npm run build

EXPOSE 3000

CMD ["npm", "run", "start"]
