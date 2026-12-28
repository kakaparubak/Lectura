export type Student = { id: string; role: 'student' };
export type Account =
  | Student
  | { id: string; role: 'admin' }
  | { id: string; role: 'lecturer'; approved: boolean };

export type Guest = { id: string; role: 'guest'; sessionId: string };
export type Principal = Account | Guest;
export type Lecturer = Extract<Account, { role: 'lecturer' }> & { approved: true };

export interface SessionIdentity {
  subject(token: string): Promise<string | null>;
  account(id: string): Promise<Account | null>;
  register(id: string, role: 'student' | 'lecturer'): Promise<Account>;
  approve(adminId: string, lecturerId: string): Promise<Account | null>;
  guest(token: string): Promise<Guest | null>;
}

export const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
export const guestToken = /^lg_[a-f0-9]{64}$/;

export function bearer(request: Request): string | undefined {
  return request.headers.get('authorization')?.match(/^Bearer (\S{1,8192})$/i)?.[1];
}

export function approvedLecturer(actor: Principal): actor is Lecturer {
  return actor.role === 'lecturer' && actor.approved;
}
