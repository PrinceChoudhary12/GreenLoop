import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { MapPage } from '../pages/map/MapPage';
import { AuthContext } from '../context/useAuth';
import { locationService } from '../services/locationService';
import type { User } from '../types/auth';
import type { MapDataResponse } from '../types/location';

const mockUser: User = {
  id: 1,
  name: 'Alex Citizen',
  email: 'alex@greenloop.local',
  role: 'CITIZEN',
  is_active: true,
  created_at: new Date().toISOString(),
};

const mockMapData: MapDataResponse = {
  points: [
    {
      id: 'report-10',
      point_type: 'report',
      entity_id: 10,
      title: 'Overflowing Plastic Bin',
      description: 'Bin near market center is full.',
      latitude: 37.7749,
      longitude: -122.4194,
      status: 'OPEN',
      updated_at: new Date().toISOString(),
      is_live: false,
      is_stale: false,
    },
    {
      id: 'pickup-5',
      point_type: 'pickup',
      entity_id: 5,
      title: 'Bulk Metal Pickup',
      description: 'Scheduled residential pickup.',
      latitude: 37.7833,
      longitude: -122.4167,
      status: 'SCHEDULED',
      updated_at: new Date().toISOString(),
      is_live: false,
      is_stale: false,
      is_approximate: true,
    },
    {
      id: 'collector-2',
      point_type: 'collector',
      entity_id: 2,
      title: 'Collector Marcus',
      description: 'Active truck on route B.',
      latitude: 37.775,
      longitude: -122.418,
      status: 'DISPATCHED',
      updated_at: new Date().toISOString(),
      is_live: true,
      is_stale: true,
    },
  ],
  total_points: 3,
  user_location: {
    user_id: 1,
    latitude: 37.7749,
    longitude: -122.4194,
    is_sharing_active: true,
    updated_at: new Date().toISOString(),
    is_stale: false,
  },
};

describe('MapPage Component', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders the schematic map with role-appropriate marker filters', async () => {
    vi.spyOn(locationService, 'fetchMapData').mockResolvedValue(mockMapData);

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Location & Facility Map')).toBeInTheDocument();
      expect(screen.getByText(/schematic SVG coordinate view, not a street map/i)).toBeInTheDocument();
      expect(screen.getByText('All (3)')).toBeInTheDocument();
      expect(screen.getByText('Reports (1)')).toBeInTheDocument();
      expect(screen.getByText('Pickups (1)')).toBeInTheDocument();
      expect(screen.getByText('Collectors (1)')).toBeInTheDocument();
    });
  });

  it('filters map markers when filter chips are clicked', async () => {
    vi.spyOn(locationService, 'fetchMapData').mockResolvedValue(mockMapData);

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('All (3)')).toBeInTheDocument();
    });

    const reportFilterBtn = screen.getByRole('button', { name: /Reports \(1\)/i });
    fireEvent.click(reportFilterBtn);

    expect(reportFilterBtn).toHaveClass('active');
  });

  it('toggles location sharing consent with server update', async () => {
    vi.spyOn(locationService, 'fetchMapData').mockResolvedValue(mockMapData);
    const toggleConsentSpy = vi.spyOn(locationService, 'toggleLocationConsent').mockResolvedValue({
      user_id: 1,
      latitude: null,
      longitude: null,
      is_sharing_active: false,
      updated_at: new Date().toISOString(),
      is_stale: false,
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Sharing Enabled')).toBeInTheDocument();
    });

    const consentBtn = screen.getByRole('button', { name: /Disable location sharing/i });
    await act(async () => {
      fireEvent.click(consentBtn);
    });

    expect(toggleConsentSpy).toHaveBeenCalledWith('fake-jwt', false);
    await waitFor(() => {
      expect(screen.getByText('Sharing Disabled')).toBeInTheDocument();
    });
  });

  it('displays error notice on network failure with retry button', async () => {
    const fetchSpy = vi
      .spyOn(locationService, 'fetchMapData')
      .mockRejectedValueOnce(new Error('Network error loading map'))
      .mockResolvedValueOnce(mockMapData);

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Unable to Load Map Data')).toBeInTheDocument();
      expect(screen.getByText('Network error loading map')).toBeInTheDocument();
    });

    const retryBtn = screen.getByRole('button', { name: /Try Again/i });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Location & Facility Map')).toBeInTheDocument();
    });
  });

  it('renders and filters a recycling center at valid zero-valued coordinates', async () => {
    const centerData: MapDataResponse = {
      points: [
        {
          id: 'center-1',
          point_type: 'center',
          entity_id: 1,
          title: 'Zero Meridian Center',
          description: '0 Origin Road',
          latitude: 0,
          longitude: 0,
          updated_at: new Date().toISOString(),
          is_live: false,
          is_stale: false,
        },
      ],
      total_points: 1,
      user_location: {
        user_id: 1,
        latitude: 0,
        longitude: 0,
        is_sharing_active: false,
        updated_at: new Date().toISOString(),
        is_stale: false,
      },
    };
    vi.spyOn(locationService, 'fetchMapData').mockResolvedValue(centerData);

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    const centerFilter = await screen.findByRole('button', { name: 'Centers (1)' });
    expect(screen.getByText('You')).toBeInTheDocument();
    fireEvent.click(centerFilter);
    const centerMarker = screen.getByRole('button', { name: 'Zero Meridian Center' });
    fireEvent.click(centerMarker);

    expect(screen.getByText('Coordinates: 0.0000, 0.0000')).toBeInTheDocument();
    expect(screen.getByText('Stored Location')).toBeInTheDocument();
    expect(centerFilter).toHaveAttribute('aria-pressed', 'true');
  });

  it('omits invalid map coordinates and reports how many markers were dropped', async () => {
    const invalidData: MapDataResponse = {
      points: [
        {
          id: 'invalid-center',
          point_type: 'center',
          entity_id: 2,
          title: 'Invalid Center',
          latitude: 91,
          longitude: 0,
          updated_at: new Date().toISOString(),
          is_live: false,
          is_stale: false,
        },
      ],
      total_points: 1,
      user_location: null,
    };
    vi.spyOn(locationService, 'fetchMapData').mockResolvedValue(invalidData);

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('1 map marker(s) with invalid coordinates were omitted.'))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invalid Center' })).toBeNull();
    expect(screen.getByText(/No markers match the selected filter/i)).toBeInTheDocument();
  });

  it('saves valid zero latitude/longitude from the explicit browser location request', async () => {
    const getCurrentPosition = vi.fn(
      (success: PositionCallback) =>
        success({
          coords: { latitude: 0, longitude: 0 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition),
    );
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition },
    });
    const fetched = vi
      .spyOn(locationService, 'fetchMapData')
      .mockResolvedValueOnce({ points: [], total_points: 0, user_location: null })
      .mockResolvedValueOnce({
        points: [],
        total_points: 0,
        user_location: {
          user_id: 1,
          latitude: 0,
          longitude: 0,
          is_sharing_active: true,
          updated_at: new Date().toISOString(),
          is_stale: false,
        },
      });
    const updateLocation = vi.spyOn(locationService, 'updateUserLocation').mockResolvedValue({
      user_id: 1,
      latitude: 0,
      longitude: 0,
      is_sharing_active: true,
      updated_at: new Date().toISOString(),
      is_stale: false,
    });

    render(
      <MemoryRouter>
        <AuthContext.Provider
          value={{
            user: mockUser,
            token: 'fake-jwt',
            isAuthenticated: true,
            isLoading: false,
            login: vi.fn(),
            logout: vi.fn(),
            updateUser: vi.fn(),
          }}
        >
          <MapPage />
        </AuthContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText('Location & Facility Map');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update My Location' }));
    });

    expect(getCurrentPosition).toHaveBeenCalledOnce();
    expect(updateLocation).toHaveBeenCalledWith('fake-jwt', 0, 0, true);
    expect(await screen.findByText('You')).toBeInTheDocument();
    expect(fetched).toHaveBeenCalledTimes(2);
  });
});
