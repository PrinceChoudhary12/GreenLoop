import type { MessageResponse, TokenResponse, User } from '../types/auth';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export class AuthSessionError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AuthSessionError';
    this.status = status;
  }
}

export const authService = {
  async register(payload: {
    name: string;
    email: string;
    password: string;
    password_confirm: string;
  }): Promise<TokenResponse> {
    const response = await fetch(`${API_BASE}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      const msg = data?.error?.message || 'Registration failed. Please try again.';
      throw new Error(msg);
    }
    return data as TokenResponse;
  },

  async registerCollector(payload: {
    name: string;
    email: string;
    password: string;
    password_confirm: string;
  }): Promise<MessageResponse> {
    const response = await fetch(`${API_BASE}/api/v1/auth/register/collector`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      const msg = data?.error?.message || 'Collector registration failed. Please try again.';
      throw new Error(msg);
    }
    return data as MessageResponse;
  },

  async login(email: string, password: string): Promise<TokenResponse> {
    const response = await fetch(`${API_BASE}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json();
    if (!response.ok) {
      const msg = data?.error?.message || 'Login failed. Please check your credentials.';
      throw new Error(msg);
    }
    return data as TokenResponse;
  },

  async getMe(token: string): Promise<User> {
    const response = await fetch(`${API_BASE}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new AuthSessionError('Session could not be verified.', response.status);
    }
    return response.json();
  },

  async updateProfile(token: string, payload: { name: string }): Promise<User> {
    const response = await fetch(`${API_BASE}/api/v1/auth/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      const msg =
        data?.error?.message ||
        data?.detail?.[0]?.msg ||
        'Profile update failed. Please try again.';
      throw new Error(msg);
    }
    return data as User;
  },

  async changePassword(
    token: string,
    payload: {
      current_password: string;
      new_password: string;
      new_password_confirm: string;
    },
  ): Promise<void> {
    const response = await fetch(`${API_BASE}/api/v1/auth/me/password`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      const msg =
        data?.error?.message ||
        data?.detail?.[0]?.msg ||
        'Password change failed. Please try again.';
      throw new Error(msg);
    }
  },
};
