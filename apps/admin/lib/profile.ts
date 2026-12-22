import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { decodeProfile, PROFILE_COOKIE } from './session';

export async function requireProfile() {
  const profile = decodeProfile((await cookies()).get(PROFILE_COOKIE)?.value);
  if (!profile) redirect('/login');
  return profile;
}
