'use client';

import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from './types';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

/** One Socket.IO connection per browser tab, reused across page transitions. */
export function getSocket(): AppSocket {
  if (!socket) {
    socket = io({
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
      timeout: 15_000,
    });
  }
  return socket;
}

export function connectSocket(timeoutMs = 10_000): Promise<AppSocket> {
  const s = getSocket();
  if (s.connected) return Promise.resolve(s);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Не удалось подключиться к серверу. Проверьте интернет.'));
    }, timeoutMs);
    const onConnect = () => {
      cleanup();
      resolve(s);
    };
    const onError = () => {
      cleanup();
      reject(new Error('Сервер недоступен. Проверьте подключение и попробуйте снова.'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      s.off('connect', onConnect);
      s.off('connect_error', onError);
    };
    s.on('connect', onConnect);
    s.on('connect_error', onError);
    s.connect();
  });
}
