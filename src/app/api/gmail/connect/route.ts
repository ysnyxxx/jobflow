import { startOAuth } from '@/lib/server/oauthStart';
import { serverError } from '@/lib/server/routeErrors';

/** Returns the Google consent URL for read-only Gmail access. */
export async function POST(request: Request) {
  try {
    return await startOAuth(request, 'gmail');
  } catch (err) {
    return serverError(err, 'Could not start the Gmail connection');
  }
}
