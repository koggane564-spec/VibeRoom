import type { Metadata } from 'next';
import { RoomClient } from '@/components/room/room-client';

export const metadata: Metadata = {
  title: 'Комната',
};

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomClient initialCode={code} />;
}
