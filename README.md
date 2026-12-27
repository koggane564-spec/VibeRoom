# VibeRoom — совместный просмотр видео по любой ссылке

Веб-приложение и Android-приложение (APK) для совместного просмотра видео: вставьте ссылку
(YouTube, TikTok, VK, Rutube, Twitch, Instagram, X, Vimeo, Dailymotion, прямой MP4/HLS и тысячи
других сайтов), получите комнату с кодом и смотрите видео синхронно с друзьями. Есть чат,
список участников, плейлисты и роль хоста.

- **APK для Android:** [VibeRoom.apk](VibeRoom.apk) (копия: `public/VibeRoom.apk`, кнопка «Android APK» на главной странице).
- **Веб-версия:** запускается локально или в Docker (см. ниже).
- Скриншоты: [лендинг](preview-landing.png), [комната](preview-room.png), [гость](preview-guest.png).

---

## Демо-адрес и APK

APK уже собран и подписан. В нём прописан адрес сервера по умолчанию:

```
https://episode-soldiers-immunology-drainage.trycloudflare.com
```

Это **временный** публичный HTTPS-адрес (Cloudflare quick tunnel) к демо-серверу в текущей
рабочей среде. Он работает, пока запущены сервер и туннель, и меняется после перезапуска
среды. Для постоянного адреса разверните сервер на Render или VPS (раздел «Деплой»).
Если адрес перестанет отвечать:

1. Разверните VibeRoom на своём сервере (Docker / Render / VPS — см. раздел «Деплой»).
2. Откройте приложение: на экране «Нет подключения» впишите свой адрес (например
   `https://vibe.example.com`) и нажмите «Подключиться». Пересобирать APK не нужно.
3. Либо пересоберите APK с новым адресом по умолчанию:
   `DEFAULT_SERVER_URL=https://vibe.example.com npm run apk`.

**Установка на Android:** Android 7.0+ (minSdk 24). Скопируйте `VibeRoom.apk` на телефон,
разрешите установку из неизвестных источников и установите. APK подписан самоподписанным
демо-ключом (схемы v2/v3) — для публикации в Google Play замените keystore.

При первом запуске приложение показывает экран приветствия с адресом сервера и кнопкой
«Начать просмотр». Дальше открывается веб-интерфейс VibeRoom в WebView: создание комнаты,
ссылка, чат, полноэкранное видео. Адрес сервера запоминается в настройках приложения.

> APK собран и проверен статически (подпись, манифест, ресурсы, dex). На реальном Android-устройстве
> или эмуляторе он **не запускался** — в среде сборки нет эмулятора.

---

## Быстрый старт (локально)

Нужны Node.js 20+ (проверено на Node 24), Python 3 с `pip` и `yt-dlp`.

```bash
# 1. Зависимости
npm install

# 2. yt-dlp (если ещё не установлен)
python3 -m pip install -U yt-dlp
# или бинарник: https://github.com/yt-dlp/yt-dlp/releases

# 3. Режим разработки
npm run dev
# → http://localhost:3000

# 4. Production-сборка
npm run build
npm run start
```

`ffmpeg` желателен (нужен yt-dlp для склейки раздельных видео-/аудиодорожек). Если `yt-dlp`
лежит не в `PATH`, задайте `YTDLP_PATH=/путь/к/yt-dlp`. Для платформ, требующих входа
(возрастные/приватные видео и т. п.), можно указать `YTDLP_COOKIES_FILE=/путь/cookies.txt`
(формат Netscape). При необходимости: `PORT=3000 HOST=0.0.0.0`.

Проверка API извлечения:

```bash
curl 'http://localhost:3000/api/extract?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ'
curl -X POST 'http://localhost:3000/api/extract' \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://rutube.ru/video/3eac3b4561676c17df9132a9a1e62e3e/"}'
# → {"ok":true,"video":{...}}  или  {"ok":false,"error":"...","code":"..."}
```

---

## Архитектура

```
Браузер / Android WebView
   │  HTTPS + WebSocket (Socket.IO)
   ▼
server.ts — один Node HTTP-сервер
   ├── Next.js 15 (App Router): UI, страницы, /api/*
   │      ├── /api/extract?url=...      → lib/server/extract.ts
   │      ├── /api/stream/[token]       → прокси видео / HLS
   │      └── /api/health               → health-check
   └── Socket.IO (/socket.io)
          └── lib/server/socket-handler.ts: комнаты, участники, чат, синхронизация
```

- **UI:** Next.js 15, React 19, TypeScript, Tailwind CSS, компоненты shadcn/ui, lucide-react,
  `react-player@2.16` для embeds, нативный `<video>` + `hls.js` для прямых потоков и HLS.
- **Сервер:** Next.js custom server (`server.ts`) + Socket.IO на том же порту; API routes
  работают в Node.js runtime. Общее состояние комнат и потоков — в памяти процесса
  (`globalThis`), без внешней БД.
- **Извлечение:** `lib/server/extract.ts` (нормализация ссылки, выбор платформы, выбор формата),
  `lib/server/ytdlp.ts` (запуск `yt-dlp` через `execFile`), `lib/server/store.ts` (кэш, токены
  потоков, подпись вложенных HLS-ссылок).
- **Клиент комнаты:** `components/room/room-client.tsx` (сессия, Socket.IO, действия),
  `components/room/player-stage.tsx` (плеер, синхронизация, контролы), `chat-panel.tsx`,
  `playlist-panel.tsx`, `video-loader.tsx`.
- **Android:** `android/` — WebView-обёртка без Gradle; сборка скриптом `build_apk.sh`.

---

## Как извлекаются видео

| Источник | Способ | Как играет |
|---|---|---|
| YouTube: `watch`, `youtu.be`, Shorts, embed | oEmbed (название/автор/превью) + официальный embed; плейлист — `yt-dlp --flat-playlist --playlist-end 50` | iframe-плеер YouTube через `react-player` |
| Vimeo, Dailymotion | oEmbed + embed | iframe-плеер |
| TikTok, Instagram, X/Twitter, VK, Rutube, Twitch VOD и клипы | `yt-dlp -J` (метаданные + прямой файл или HLS) | same-origin прокси `/api/stream/[token]`; HLS через `hls.js` |
| Twitch live | embed | iframe-плеер |
| Прямые файлы: `.mp4`, `.webm`, `.mov`, `.m3u8`, `.ts` и др. | проверка доступности Range-запросом (0–0) | `<video>` или `hls.js` через прокси |
| Любой другой сайт | `yt-dlp` (generic extractor) | прокси / HLS |
| Rutube, VK, TikTok, Instagram, X | если `yt-dlp` не смог, но видео не удалено — iframe-embed как запасной вариант | iframe |

Особенности:

- Ссылку можно вставлять как угодно: с `&amp;`, без `https://`, с хвостом текста, готовый
  `<iframe>`-код. Приватные/локальные адреса (`localhost`, `127.0.0.1`, `10.x`, `192.168.x`)
  запрещены.
- `yt-dlp` запускается с `--ignore-config -J --no-warnings --skip-download` и таймаутом; ошибки
  переводятся в понятные сообщения на русском («Видео удалено или недоступно», «Ссылка ведёт на
  страницу, а не на видео» и т. д.). Если видео не извлечь — пользователь видит причину.
- **Прокси `/api/stream/[token]`:** подставляет сохранённые `Referer`/`User-Agent`/`Cookie`
  (обход hotlink- и CORS-ограничений), поддерживает `Range` для перемотки, переписывает все URI
  в HLS-манифестах (master → variant → сегменты/ключи) на подписанные same-origin ссылки
  (HMAC-SHA256). Токен потока живёт 6 часов.
- Кэш результатов извлечения — 5 минут. Rate limit — 90 запросов в минуту на IP.
- Плейлист YouTube разворачивается до 50 роликов; переключение — по индексу.

---

## Комнаты и синхронизация

**Комната:** создаётся из интерфейса или через ссылку `/room/КОД` (код из 6 символов).
Создатель становится хостом. Ник хранится в `localStorage`, сессия — в `sessionStorage`
(перезагрузка страницы возвращает в комнату по токену). До 20 участников онлайн, до 120
сообщений чата в истории. Комната без участников удаляется через 2 минуты.

**Хост — источник истины.** Он управляет play/pause/перемоткой, загружает видео и переключает
плейлист. Для гостя контролы показываются, но заблокированы, а сервер дополнительно проверяет
права и отвечает `NOT_HOST` на попытки управления. Хост может передать роль другому участнику.
Если хост вышел, в течение 12 секунд роль передаётся следующему; при возврате по токену сессия
восстанавливается.

**Состояние воспроизведения** (`playing`, `position`, `revision`, `updatedAt`) хранится на
сервере и рассылается событием `room:playback` вместе с `serverTime`. Клиент вычисляет
смещение часов и целевую позицию `position + (now − updatedAt)` для играющего видео.

- Хост отправляет `player:play`, `player:pause`, `player:seek`; сервер обновляет состояние и
  рассылает его всем в комнате.
- **Коррекция расхождения:** гость раз в ~1 секунду сверяется с целевой позицией и перематывается,
  если расхождение больше **0.9 с** (прямой `<video>`) или **1.1 с** (embed). Хост сообщает
  серверу о расхождении больше **1.8 с**, чтобы не «уезжал» общий таймлайн.
- После загрузки/переключения видео хост и гости принудительно синхронизируются, если браузер
  разрешил автоплей. Если автоплей заблокирован — появляется оверлей «Нажмите, чтобы смотреть
  вместе» (для прямых видео и embed); клик снимает блокировку.
- Громкость и полноэкранный режим — локальные, не синхронизируются.
- Плейлист: когда видео заканчивается, хост сообщает `player:ended`, сервер включает следующий
  элемент; ведущий может переключить трек в любой момент (`playlist:go`).

**События Socket.IO (клиент → сервер):** `room:create`, `room:join`, `room:rejoin`, `room:leave`,
`video:load`, `playlist:go`, `player:play`, `player:pause`, `player:seek`, `player:ended`,
`player:reload`, `chat:send`. Ответы приходят в ack (`{ok:true,...}` или `{ok:false,error,code}`),
сервер рассылает `room:users`, `room:video`, `room:playback`, `room:chat`, `room:error`.

---

## Примеры ссылок (проверены извлекателем)

- YouTube: `https://www.youtube.com/watch?v=dQw4w9WgXcQ`, Shorts с тем же ID,
  плейлист `https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI` (50 роликов)
- Vimeo: `https://vimeo.com/76979871`
- Dailymotion: `https://www.dailymotion.com/video/x9vqjvo`
- TikTok: `https://www.tiktok.com/@scout2015/video/6718335390845095173`
- X: `https://x.com/Olympics/status/1873685005970669886`
- Instagram: `https://www.instagram.com/reel/DY2PcmxiBE2/`
- Rutube: `https://rutube.ru/video/3eac3b4561676c17df9132a9a1e62e3e/`
- VK: `https://vk.com/video-93049196_456239755?list=ln-cBjJ7S4jYYx3ADnmDT`,
  `https://vk.com/video-77521_162222515`
- Twitch: клип `https://twitch.tv/riotgames/clip/UgliestYawningWatermelonWOOP-UU344w2Xu3zVswdG`,
  VOD `https://twitch.tv/videos/2928653119`
- MP4: `https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4`
- HLS: `https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`

Некорректные ссылки (`not a link`, `https://example.com` без видео) возвращают понятную ошибку.

---

## Android APK: сборка и настройка

APK — лёгкая WebView-обёртка (~100 КБ) вокруг веб-приложения. Внутри:

- `android/AndroidManifest.xml` — пакет `app.viberoom.watch`, `minSdk 24`, `targetSdk 34`,
  разрешения `INTERNET` и `ACCESS_NETWORK_STATE`, `usesCleartextTraffic` (для своих http-серверов).
- `android/src/app/viberoom/watch/MainActivity.java` — WebView с JS, DOM Storage,
  `mediaPlaybackRequiresUserGesture=false` (автоплей), полноэкранное видео через
  `WebChromeClient.onShowCustomView`, разрешение защищённых медиа (Widevine), обработка
  ошибок сети/HTTP/SSL, кнопка «Назад», внешние ссылки открываются в браузере.
- `android/src/app/viberoom/watch/ServerConfig.java` — значение адреса сервера по умолчанию
  (в релизной сборке генерируется из `DEFAULT_SERVER_URL`).
- `android/res/layout/activity_main.xml` — экраны загрузки, первого запуска (выбор адреса сервера)
  и ошибки подключения (смена адреса), плюс контейнер для полноэкранного видео.
- `android/res/...` — стили, градиенты, иконки `mipmap-*`; `android/make_icon.py` рисует иконку.
- `android/build_apk.sh` — сборка без Gradle: `aapt2` → `javac` → `d8` → `zipalign` → `apksigner`.

**Что нужно для пересборки:** JDK 17+, Android SDK с `platforms/android-35` и
`build-tools/35.0.0`, `zip`, `python3` + `pillow` (только для иконки). Переменные:
`JAVA_HOME`, `ANDROID_SDK_ROOT` (или `ANDROID_HOME`).

```bash
export JAVA_HOME=/path/to/jdk
export ANDROID_SDK_ROOT=/path/to/Android/Sdk

# Адрес сервера, который будет вшит в APK как значение по умолчанию
DEFAULT_SERVER_URL=https://vibe.example.com npm run apk
# или напрямую:
DEFAULT_SERVER_URL=https://vibe.example.com bash android/build_apk.sh
```

Готовый файл: `public/VibeRoom.apk`. Скрипт сам проверяет подпись (`apksigner verify`).
Ключ создаётся при первой сборке: `android/viberoom-release.keystore`, alias `viberoom`,
пароль `viberoom`. Это **демо-ключ**; для публикации задайте свои
`KEYSTORE`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` и не публикуйте keystore в открытом доступе.
Перегенерировать иконку: `python3 android/make_icon.py`.

Проверка APK вручную:

```bash
apksigner verify --verbose public/VibeRoom.apk
aapt dump badging public/VibeRoom.apk | head
```

---

## Деплой: Docker, Render, публичный доступ

### Docker

```bash
docker build -t viberoom .
docker run --rm -p 3000:3000 viberoom
# → http://localhost:3000
```

Образ: `node:22-bookworm-slim` + `yt-dlp` + `ffmpeg`. Переменные окружения:

| Переменная | Назначение |
|---|---|
| `PORT` | порт сервера (по умолчанию 3000) |
| `HOST` | адрес прослушивания (по умолчанию `0.0.0.0`) |
| `YTDLP_PATH` | путь к бинарнику `yt-dlp`, если он не в `PATH` |
| `YTDLP_COOKIES_FILE` | путь к `cookies.txt` для платформ, требующих вход |

### Render

В репозитории есть `render.yaml` (Blueprint, Docker-рантайм, health-check `/api/health`).

1. Запушьте проект в GitHub.
2. В Render: **New → Blueprint**, выберите репозиторий (или **New → Web Service** с Dockerfile).
3. При необходимости добавьте `YTDLP_COOKIES_FILE` (секретный файл) в Environment.
4. После деплоя получите HTTPS-адрес вида `https://viberoom-xxxx.onrender.com`, впишите его
   в APK на экране ошибки/первого запуска или пересоберите APK с `DEFAULT_SERVER_URL`.

Комнаты и токены потоков хранятся в памяти одного процесса — запускайте **один экземпляр**
(без горизонтального масштабирования). После перезапуска сервера открытые комнаты пропадают.

### Быстрый публичный адрес для локального сервера

```bash
cloudflared tunnel --url http://localhost:3000
```

Cloudflare выдаст HTTPS-адрес `https://*.trycloudflare.com` с поддержкой WebSocket — он
подходит для APK и для приглашения друзей, пока запущен туннель. Для постоянной работы
используйте Docker/VPS/Render.

---

## Проверено и не проверено

**Проверено:**

- `npx tsc --noEmit` и `npm run build` проходят.
- Извлекатель: YouTube (видео, Shorts, плейлист из 50), Vimeo, Dailymotion, TikTok, X, Instagram,
  Rutube, VK (2 ссылки), Twitch (клип и VOD), прямой MP4, Mux HLS; понятные ошибки на
  `example.com` и `not a link`.
- HLS-прокси: master → variant → сегмент (Mux), манифест Rutube → сегмент `video/MP2T`.
- Socket.IO (два клиента, Node): создание/вход в комнату, список участников, чат, запрет гостю
  `video:load` и `player:play` (`NOT_HOST`), play/pause/seek, плейлист, передача хоста после
  выхода хоста, `ROOM_NOT_FOUND`.
- Браузер (Playwright): два пользователя, загрузка MP4, синхронизация play/pause/seek,
  чат в обе стороны, у гостя нет формы смены видео; ошибок страницы нет. Скриншоты:
  `preview-landing.png`, `preview-room.png`, `preview-guest.png`.
- Публичный туннель: главная (HTTP 200), `/VibeRoom.apk` (200, `application/vnd.android.package-archive`,
  байты совпадают с `public/VibeRoom.apk`), `/api/health`, Socket.IO handshake по WebSocket и
  создание комнаты через туннель.
- APK: сборка, `apksigner verify` (v2 и v3 — true), `aapt dump badging` (пакет
  `app.viberoom.watch`, label `VibeRoom`, minSdk 24, targetSdk 34), в архиве есть
  `classes.dex`, `AndroidManifest.xml`, `resources.arsc`, иконки всех плотностей.

**Не проверено:**

- Запуск APK на реальном Android-устройстве или эмуляторе (его нет в среде): установка,
  первый запуск, WebView, автоплей, полноэкранное видео, смена адреса сервера.
- Одновременное «живое» воспроизведение в двух видимых вкладках: облачный браузер ставит
  фоновые вкладки на паузу. Синхронизация паузы, перемотки и позиции проверена; оверлей
  автоплея для прямых видео исправлен, но в браузере после правки отдельно не перепроверялся.
- Воспроизведение YouTube/iframe-embed внутри Android WebView (может зависеть от версии
  WebView и DRM на устройстве).
- Постоянная работа демо-туннеля: адрес временный.

## Ограничения

- **DRM-защищённый контент** (Netflix, Kinopoisk, IVI, Premier, Disney+ и т. п.) не
  поддерживается: легально обойти DRM нельзя.
- YouTube может ограничивать отдельные IP облачных серверов («Подтвердите, что вы не робот»);
  для таких случаев помогает `YTDLP_COOKIES_FILE` или другой сервер. YouTube играет через
  официальный embed, поэтому его реклама и ограничения роликов сохраняются.
- TikTok/Instagram/VK/X периодически меняют защиту: часть роликов может требовать cookies или
  быть недоступной с конкретного IP. Для Rutube/VK/TikTok/Instagram/X предусмотрен iframe-fallback.
- Vimeo и Dailymotion намеренно играют через embed (их `yt-dlp` требует логин/impersonation).
- Прямые эфиры Twitch идут через embed и синхронизируются приблизительно (общего таймлайна у
  живого потока нет).
- Комнаты, чат, плейлисты и токены потоков — в памяти процесса: нет БД, истории между
  перезапусками и горизонтального масштабирования. Один экземпляр сервера.
- Лимиты: 20 участников в комнате, 120 сообщений истории чата, 2000 комнат, 50 роликов в
  плейлисте, 90 запросов извлечения в минуту на IP.
- Автоплей зависит от браузера: если он заблокирован, гостю нужно один раз нажать на оверлей.
- Android-приложение — WebView-шелл: для него нужен установленный системный Android System
  WebView (на Android 7+ обновляется через Play Store) и доступ в интернет.

---

## Структура проекта

```
server.ts                         HTTP-сервер Next.js + Socket.IO
app/
  page.tsx, room/[code]/page.tsx  лендинг и комната
  api/extract/route.ts            GET/POST извлечение ссылки
  api/stream/[token]/route.ts     прокси файлов и HLS
  api/health/route.ts             health-check
components/
  landing/landing-client.tsx      лендинг (создание/вход, кнопка APK)
  room/*                          комната, плеер, чат, участники, плейлист, приглашение
  ui/*                            shadcn/ui-компоненты
lib/
  types.ts, utils.ts, platforms.ts
  server/extract.ts               вся логика извлечения и форматов
  server/ytdlp.ts                 запуск yt-dlp и перевод ошибок
  server/store.ts                 комнаты/потоки/кэш, HMAC, HLS-rewrite
  server/socket-handler.ts        комнаты, хост, синхронизация, чат
  server/rate-limit.ts            rate limit
  socket-client.ts                singleton Socket.IO-клиента
android/                          Android-проект и build_apk.sh, make_icon.py
public/VibeRoom.apk               готовый APK (он же в корне)
Dockerfile, render.yaml           деплой
```
