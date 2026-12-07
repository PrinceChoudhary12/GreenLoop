import { useEffect, useState } from 'react';

const apiBase = import.meta.env.VITE_API_BASE_URL || '';

interface Props {
  reportId: number;
  token: string | null;
  inline?: boolean;
  className?: string;
}

export function ReportPhoto({ reportId, token, inline = false, className }: Props) {
  const [opened, setOpened] = useState(false);
  const [photo, setPhoto] = useState<{ reportId: number; token: string; url: string | null }>();
  const requested = inline || opened;

  useEffect(() => {
    if (!requested || !token) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void (async () => {
      try {
        const response = await fetch(`${apiBase}/api/v1/reports/${reportId}/image`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Photo unavailable');
        const blob = await response.blob();
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type)) {
          throw new Error('Unsupported photo type');
        }
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setPhoto({ reportId, token, url: objectUrl });
      } catch {
        if (!controller.signal.aborted) setPhoto({ reportId, token, url: null });
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [reportId, requested, token]);

  if (!token) return <span role="status">Sign in to view the photo.</span>;
  if (!requested) {
    return <button type="button" className={className} onClick={() => setOpened(true)}>View photo</button>;
  }
  if (photo?.reportId !== reportId || photo.token !== token) {
    return <span role="status">Loading photo…</span>;
  }
  if (!photo.url) return <span role="status">Photo unavailable.</span>;
  return inline
    ? <img className={className} src={photo.url} alt="Waste photo submitted with report" />
    : <a className={className} href={photo.url} target="_blank" rel="noopener noreferrer">Open photo</a>;
}
