import type { Metadata } from 'next';
import Link from 'next/link';

import { getSnapshot } from '@/lib/share/snapshot-store';

interface SnapshotPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: SnapshotPageProps): Promise<Metadata> {
  const { id } = await params;
  const snapshot = await getSnapshot(id);

  if (!snapshot) {
    return {
      title: 'LAGOON — Snapshot Not Found',
      description: 'The requested LAGOON snapshot was not found or has expired.',
    };
  }

  const imageUrl = `/api/snapshot/image?id=${encodeURIComponent(id)}`;

  return {
    title: 'LAGOON — Global Intelligence Snapshot',
    description: snapshot.state.description,
    openGraph: {
      title: 'LAGOON — Global Intelligence Platform',
      description: snapshot.state.description,
      images: [{ url: imageUrl, width: 1200, height: 630, alt: 'LAGOON Intelligence Snapshot' }],
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: 'LAGOON',
      description: snapshot.state.description,
      images: [imageUrl],
    },
  };
}

export default async function SnapshotPage({ params }: SnapshotPageProps) {
  const { id } = await params;
  const snapshot = await getSnapshot(id);

  if (!snapshot) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-primary px-6 text-text-primary">
        <div className="panel max-w-xl p-6">
          <h1 className="data-font text-lg tracking-wider">SNAPSHOT NOT FOUND</h1>
          <p className="mt-3 text-sm text-text-secondary">This snapshot may have expired or the ID is invalid.</p>
          <Link href="/" className="mt-4 inline-block border border-emerald-500/40 px-3 py-2 text-xs uppercase tracking-wider text-emerald-300">
            Open Live →
          </Link>
        </div>
      </main>
    );
  }

  const state = snapshot.state;

  return (
    <main className="min-h-screen bg-bg-primary px-4 py-6 text-text-primary">
      <div className="mx-auto max-w-5xl">
        <div className="panel overflow-hidden">
          <img
            src={`/api/snapshot/image?id=${encodeURIComponent(id)}`}
            alt="LAGOON snapshot"
            className="block w-full"
          />
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="panel p-4">
            <div className="data-font text-xs uppercase tracking-[0.2em] text-emerald-300">LAGOON Snapshot</div>
            <p className="mt-2 text-sm text-text-secondary">{state.description}</p>
            <p className="mt-3 text-xs text-text-muted">Captured {state.timestamp}</p>
          </div>

          <div className="panel flex items-center gap-3 p-4">
            <div className="data-font text-xs uppercase tracking-wider text-text-secondary">
              CANARY
            </div>
            <div className="data-font text-sm text-text-primary">
              {state.canaryStatus.toUpperCase()} ({state.canaryScore}/27)
            </div>
            <Link href="/" className="ml-auto border border-emerald-500/40 px-3 py-2 text-xs uppercase tracking-wider text-emerald-300">
              Open Live →
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
