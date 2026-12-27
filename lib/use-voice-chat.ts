'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSocket } from './socket-client';

interface Peer {
  pc: RTCPeerConnection;
  makingOffer: boolean;
}

export interface VoiceState {
  enabled: boolean;
  loading: boolean;
  error: string | null;
  remoteStreams: { id: string; stream: MediaStream }[];
  toggle: () => Promise<void>;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export function useVoiceChat(socket: AppSocket | null, selfId: string | null, voiceUsers: string[]): VoiceState {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<{ id: string; stream: MediaStream }[]>([]);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, Peer>>(new Map());
  const voiceUsersRef = useRef<string[]>(voiceUsers);
  voiceUsersRef.current = voiceUsers;

  const sendSignal = useCallback(
    (event: 'voice:offer' | 'voice:answer' | 'voice:ice', to: string, payload: any) => {
      socket?.emit(event, { to, ...payload });
    },
    [socket],
  );

  const closePeer = useCallback((id: string) => {
    const peer = peersRef.current.get(id);
    if (peer) {
      try {
        peer.pc.close();
      } catch {
        // ignore
      }
      peersRef.current.delete(id);
    }
    setRemoteStreams((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const createPeer = useCallback(
    (id: string): Peer => {
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const peer: Peer = { pc, makingOffer: false };
      peersRef.current.set(id, peer);

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendSignal('voice:ice', id, { candidate: event.candidate });
        }
      };

      pc.ontrack = (event) => {
        const stream = event.streams[0] || new MediaStream([event.track]);
        setRemoteStreams((prev) => {
          const without = prev.filter((item) => item.id !== id);
          return [...without, { id, stream }];
        });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeer(id);
        }
      };

      return peer;
    },
    [closePeer, sendSignal],
  );

  const makeOffer = useCallback(
    async (id: string) => {
      if (!socket || !selfId || id === selfId) return;
      const peer = createPeer(id);
      peer.makingOffer = true;
      try {
        const offer = await peer.pc.createOffer();
        await peer.pc.setLocalDescription(offer);
        sendSignal('voice:offer', id, { sdp: peer.pc.localDescription });
      } catch (err) {
        console.error('[voice] offer failed', err);
      } finally {
        peer.makingOffer = false;
      }
    },
    [createPeer, selfId, sendSignal, socket],
  );

  // Toggle microphone on/off.
  const toggle = useCallback(async () => {
    if (enabled) {
      // turn off
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
      for (const id of [...peersRef.current.keys()]) closePeer(id);
      socket?.emit('voice:leave', undefined);
      setEnabled(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localStreamRef.current = stream;
      setEnabled(true);
      socket?.emit('voice:join', undefined);
    } catch (err) {
      console.error('[voice] getUserMedia failed', err);
      setError('Не удалось получить доступ к микрофону.');
    } finally {
      setLoading(false);
    }
  }, [closePeer, enabled, socket]);

  // Signalling handlers.
  useEffect(() => {
    if (!socket) return;
    const onOffer = async (payload: { from: string; sdp: any }) => {
      if (!enabled || !localStreamRef.current) return;
      const id = payload.from;
      if (id === selfId) return;
      let peer = peersRef.current.get(id);
      if (!peer) peer = createPeer(id);
      try {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        sendSignal('voice:answer', id, { sdp: peer.pc.localDescription });
      } catch (err) {
        console.error('[voice] answer failed', err);
      }
    };
    const onAnswer = async (payload: { from: string; sdp: any }) => {
      const peer = peersRef.current.get(payload.from);
      if (!peer) return;
      try {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      } catch (err) {
        console.error('[voice] setRemoteDescription failed', err);
      }
    };
    const onIce = async (payload: { from: string; candidate: any }) => {
      const peer = peersRef.current.get(payload.from);
      if (!peer || !payload.candidate) return;
      try {
        await peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch (err) {
        console.error('[voice] addIceCandidate failed', err);
      }
    };
    const onPeers = (payload: { users: string[] }) => {
      if (!enabled) return;
      for (const id of payload.users) {
        if (id === selfId) continue;
        if (!peersRef.current.has(id)) {
          // Only the side with the smaller id initiates, to avoid glare.
          if (selfId && selfId < id) {
            void makeOffer(id);
          }
        }
      }
      // Drop peers that left.
      for (const id of [...peersRef.current.keys()]) {
        if (!payload.users.includes(id)) closePeer(id);
      }
    };

    socket.on('voice:offer', onOffer);
    socket.on('voice:answer', onAnswer);
    socket.on('voice:ice', onIce);
    socket.on('room:voice', onPeers);

    return () => {
      socket.off('voice:offer', onOffer);
      socket.off('voice:answer', onAnswer);
      socket.off('voice:ice', onIce);
      socket.off('room:voice', onPeers);
    };
  }, [closePeer, createPeer, enabled, makeOffer, selfId, sendSignal, socket]);

  // When voice is enabled and the list of voice users changes, connect to new ones.
  useEffect(() => {
    if (!enabled || !selfId) return;
    for (const id of voiceUsers) {
      if (id === selfId) continue;
      if (!peersRef.current.has(id) && selfId < id) {
        void makeOffer(id);
      }
    }
  }, [enabled, makeOffer, selfId, voiceUsers]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
      for (const id of [...peersRef.current.keys()]) closePeer(id);
    };
  }, [closePeer]);

  return { enabled, loading, error, remoteStreams, toggle };
}
