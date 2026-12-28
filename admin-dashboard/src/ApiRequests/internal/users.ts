/** Internal API requests for Root account administration. */
import type { ChangeUserPhoneRequest, CreateUserRequest, ListUsersQuery, RoleListResponse,
  UpdateUserAccessRequest, UpdateUserRequest, UpdateUserStatusRequest, User, UserListResponse } from '../../Models/User';
import { requestApi } from './request';

const authorization = (token: string) => ({ Authorization: 'Bearer ' + token });
const userPath = (id: string) => '/users/' + encodeURIComponent(id);

async function read<T>(token: string, path: string, signal?: AbortSignal): Promise<T> {
  return (await requestApi(path, { headers: authorization(token), signal })).json();
}

async function write<T>(token: string, path: string, method: 'POST' | 'PATCH' | 'PUT', body: object): Promise<T> {
  return (await requestApi(path, {
    method, headers: { ...authorization(token), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).json();
}

export const getRoles = (token: string, signal?: AbortSignal) => read<RoleListResponse>(token, '/roles', signal);

export function listUsers(token: string, query: ListUsersQuery, signal?: AbortSignal) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return read<UserListResponse>(token, '/users?' + params.toString(), signal);
}

export const getUser = (token: string, id: string) => read<User>(token, userPath(id));
export const createUser = (token: string, body: CreateUserRequest) => write<User>(token, '/users', 'POST', body);
export const updateUser = (token: string, id: string, body: UpdateUserRequest) => write<User>(token, userPath(id), 'PATCH', body);
export const changeUserPhone = (token: string, id: string, body: ChangeUserPhoneRequest) =>
  write<User>(token, userPath(id) + '/phone', 'PATCH', body);
export const updateUserAccess = (token: string, id: string, body: UpdateUserAccessRequest) =>
  write<User>(token, userPath(id) + '/access', 'PUT', body);
export const updateUserStatus = (token: string, id: string, body: UpdateUserStatusRequest) =>
  write<User>(token, userPath(id) + '/status', 'PATCH', body);

export async function revokeUserSessions(token: string, id: string): Promise<void> {
  await requestApi(userPath(id) + '/revoke-sessions', { method: 'POST', headers: authorization(token) });
}
