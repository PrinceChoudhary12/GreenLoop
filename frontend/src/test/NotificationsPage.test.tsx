import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { NotificationsPage } from '../pages/notifications/NotificationsPage';
import { AuthContext } from '../context/useAuth';
import { notificationService } from '../services/notificationService';
import type { User } from '../types/auth';
import type { NotificationItem } from '../types/notification';

const mockCitizenUser: User = {
  id: 1,
  name: 'Jane Citizen',
  email: 'jane@greenloop.local',
  role: 'CITIZEN',
  is_active: true,
  created_at: new Date().toISOString(),
};

const mockNotifications: NotificationItem[] = [
  {
    id: 1,
    user_id: 1,
    actor_id: 2,
    type: 'REPORT_CLAIMED',
    title: 'Report Claimed',
    message: 'Collector Marcus has claimed your waste report #10.',
    entity_type: 'report',
    entity_id: 10,
    is_read: false,
    read_at: null,
    created_at: new Date().toISOString(),
  },
  {
    id: 2,
    user_id: 1,
    actor_id: 2,
    type: 'PICKUP_COMPLETED',
    title: 'Pickup Completed',
    message: 'Your waste pickup #5 has been completed.',
    entity_type: 'pickup',
    entity_id: 5,
    is_read: false,
    read_at: null,
    created_at: new Date().toISOString(),
  },
];

describe('NotificationsPage Component', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders notifications list with items and category filtering', async () => {
    vi.spyOn(notificationService, 'fetchNotifications').mockResolvedValue({
      items: mockNotifications,
      total: 2,
      unread_count: 2,
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Notifications Center')).toBeInTheDocument();
      expect(screen.getByText('Report Claimed')).toBeInTheDocument();
      expect(screen.getByText('Pickup Completed')).toBeInTheDocument();
    });

    // Test Pickups filter
    const pickupsTab = screen.getByRole('tab', { name: 'Pickups' });
    fireEvent.click(pickupsTab);

    expect(screen.getByText('Pickup Completed')).toBeInTheDocument();
    expect(screen.queryByText('Report Claimed')).not.toBeInTheDocument();
  });

  it('handles mark as read and mark all as read actions with feedback', async () => {
    vi.spyOn(notificationService, 'fetchNotifications').mockResolvedValue({
      items: mockNotifications,
      total: 2,
      unread_count: 2,
    });
    const markOneSpy = vi.spyOn(notificationService, 'markAsRead').mockResolvedValue({
      ...mockNotifications[0],
      is_read: true,
    });
    const markAllSpy = vi.spyOn(notificationService, 'markAllAsRead').mockResolvedValue({
      success: true,
      marked_count: 2,
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Report Claimed')).toBeInTheDocument();
    });

    const markReadButtons = screen.getAllByRole('button', { name: /mark as read/i });
    await act(async () => {
      fireEvent.click(markReadButtons[0]);
    });
    expect(markOneSpy).toHaveBeenCalledWith('fake-jwt', 1);

    const markAllBtn = screen.getByRole('button', { name: /mark all as read/i });
    await act(async () => {
      fireEvent.click(markAllBtn);
    });
    expect(markAllSpy).toHaveBeenCalledWith('fake-jwt');

    await waitFor(() => {
      expect(screen.getByText(/Marked 2 notifications as read/i)).toBeInTheDocument();
    });
  });

  it('handles error state and retry functionality', async () => {
    const fetchSpy = vi
      .spyOn(notificationService, 'fetchNotifications')
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        items: mockNotifications,
        total: 2,
        unread_count: 2,
      });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Network error')).toBeInTheDocument();
    });

    const retryBtn = screen.getByRole('button', { name: /retry/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Report Claimed')).toBeInTheDocument();
    });
  });

  it('shows an empty state when the user has no notifications', async () => {
    vi.spyOn(notificationService, 'fetchNotifications').mockResolvedValue({
      items: [],
      total: 0,
      unread_count: 0,
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    expect(await screen.findByText('No notifications found')).toBeInTheDocument();
    expect(screen.getByText(/You will see updates here/)).toBeInTheDocument();
  });

  it('loads additional notification pages when requested', async () => {
    const firstPage = Array.from({ length: 50 }, (_, index) => ({
      ...mockNotifications[0],
      id: 100 + index,
      title: `Notification ${index + 1}`,
    }));
    const fetchSpy = vi.spyOn(notificationService, 'fetchNotifications')
      .mockResolvedValueOnce({ items: firstPage, total: 51, unread_count: 51 })
      .mockResolvedValueOnce({
        items: [{ ...mockNotifications[0], id: 151, title: 'Notification 51' }],
        total: 51,
        unread_count: 51,
      });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    expect(await screen.findByText('Notification 50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more notifications' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenLastCalledWith('fake-jwt', false, 50, 50);
      expect(screen.getByText('Notification 51')).toBeInTheDocument();
    });
  });

  it('keeps an unread card unchanged and reports failure if marking it read fails', async () => {
    vi.spyOn(notificationService, 'fetchNotifications').mockResolvedValue({
      items: mockNotifications,
      total: 2,
      unread_count: 2,
    });
    vi.spyOn(notificationService, 'markAsRead').mockRejectedValue(new Error('Read update failed'));

    const { container } = render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockCitizenUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <NotificationsPage />
        </AuthContext.Provider>
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByText('Report Claimed'));
    expect(await screen.findByText('Read update failed')).toBeInTheDocument();
    expect(container.querySelectorAll('.notification-card.unread')).toHaveLength(2);
  });
});
