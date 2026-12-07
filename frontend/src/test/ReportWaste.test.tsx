import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReportWaste } from '../pages/citizen/ReportWaste';

vi.mock('../context/useAuth', () => ({
  useAuth: () => ({ token: 'test-token' }),
}));

describe('ReportWaste image upload', () => {
  it('rejects a file extension that does not match its MIME type', () => {
    render(
      <MemoryRouter>
        <ReportWaste />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText(/Click to upload or drag and drop/i);
    const file = new File(['image'], 'photo.jpg', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The file extension must match the image type.',
    );
    expect(screen.queryByAltText('Waste photo preview')).not.toBeInTheDocument();
  });

  it('rejects an empty image before submission', () => {
    render(
      <MemoryRouter>
        <ReportWaste />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText(/Click to upload or drag and drop/i);
    const file = new File([], 'empty.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(screen.getByRole('alert')).toHaveTextContent('The selected image is empty.');
  });

  it('rejects images larger than the client upload limit', () => {
    render(
      <MemoryRouter>
        <ReportWaste />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText(/Click to upload or drag and drop/i);
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(screen.getByRole('alert')).toHaveTextContent('Image must be smaller than 5 MB.');
  });
});
