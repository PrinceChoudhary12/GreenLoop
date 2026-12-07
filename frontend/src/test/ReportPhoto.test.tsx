import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReportPhoto } from '../components/media/ReportPhoto';

afterEach(() => vi.restoreAllMocks());

it('retrieves only the authorized report endpoint and releases the object URL', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
    'synthetic photo', { status: 200, headers: { 'Content-Type': 'image/png' } }
  ));
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic-photo');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const { unmount } = render(<ReportPhoto reportId={21} token="synthetic-token" />);
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'View photo' }));
  expect(await screen.findByRole('link', { name: 'Open photo' })).toHaveAttribute('href', 'blob:synthetic-photo');
  expect(fetchMock).toHaveBeenCalledWith('/api/v1/reports/21/image', expect.objectContaining({
    headers: { Authorization: 'Bearer synthetic-token' }, cache: 'no-store',
  }));
  expect(createUrl).toHaveBeenCalledTimes(1);
  unmount();
  expect(revokeUrl).toHaveBeenCalledWith('blob:synthetic-photo');
});

it('renders an unavailable state when the report photo cannot be retrieved', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }));
  render(<ReportPhoto reportId={21} token="synthetic-token" inline />);
  expect(await screen.findByText('Photo unavailable.')).toBeInTheDocument();
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
