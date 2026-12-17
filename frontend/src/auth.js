import { Amplify } from 'aws-amplify';
import { signIn, signOut, fetchAuthSession } from 'aws-amplify/auth';

const userPoolId = import.meta.env.VITE_USER_POOL_ID;
const userPoolClientId = import.meta.env.VITE_USER_POOL_CLIENT_ID;
export const configured = !!(userPoolId && userPoolClientId && import.meta.env.VITE_API_URL);
if (configured) {
  Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId } } });
}
export async function session() {
  if (!configured) return null;
  const { tokens } = await fetchAuthSession();
  const access = tokens?.accessToken;
  if (!access) return null;
  const groups = access.payload['cognito:groups'] || [];
  return { token: access.toString(), username: access.payload.username, role:
    groups.includes('owner') ? 'owner' : groups.includes('agent') ? 'agent' : 'none' };
}
export async function login(username, password) {
  const result = await signIn({ username, password });
  if (!result.isSignedIn) throw new Error('Sign-in challenge required. Ask the administrator to set a permanent password.');
  return session();
}
export { signOut };
