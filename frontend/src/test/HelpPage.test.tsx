import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { HelpPage } from '../pages/help/HelpPage';

function renderHelpPage() {
  return render(
    <MemoryRouter>
      <HelpPage />
    </MemoryRouter>
  );
}

describe('HelpPage', () => {
  it('filters FAQs using trimmed search input and keeps accordion controls associated', () => {
    renderHelpPage();

    const search = screen.getByRole('searchbox', { name: 'Search help topics' });
    fireEvent.change(search, { target: { value: '  pickups  ' } });

    const question = screen.getByRole('button', {
      name: /How do I request a pickup for recyclable materials/i,
    });
    expect(question).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: /How do I report a waste incident/i })).toBeNull();

    fireEvent.click(question);

    expect(question).toHaveAttribute('aria-expanded', 'true');
    const answer = screen.getByRole('region', {
      name: /How do I request a pickup for recyclable materials/i,
    });
    expect(question.getAttribute('aria-controls')).toBe(answer.id);
    expect(answer).toHaveTextContent('A collector is not automatically assigned');
  });

  it('accurately explains that notifications are periodically fetched, not real-time push', () => {
    renderHelpPage();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search help topics' }), {
      target: { value: 'notifications' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Where can I track updates on my submitted reports/i })
    );

    const answer = screen.getByRole('region', {
      name: /Where can I track updates on my submitted reports/i,
    });
    expect(answer).toHaveTextContent('about every 30 seconds');
    expect(answer).toHaveTextContent('not a push-based real-time feed');
  });

  it('shows an honest unavailable state instead of claiming an unsent support request was recorded', () => {
    renderHelpPage();

    const support = screen.getByRole('complementary', { name: 'Support requests' });
    expect(within(support).getByText(/Support ticket submission is not available/i)).toBeInTheDocument();
    expect(within(support).getByText(/cannot be sent, saved, or tracked/i)).toBeInTheDocument();
    expect(within(support).queryByRole('textbox')).toBeNull();
    expect(within(support).queryByRole('button', { name: /Submit Support Request/i })).toBeNull();
  });

  it('provides a clear empty state when no help articles match', () => {
    renderHelpPage();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search help topics' }), {
      target: { value: 'no matching topic' },
    });

    expect(screen.getByText(/No matching help articles found/i)).toBeInTheDocument();
  });
});
