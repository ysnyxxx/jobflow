import { startOAuth } from '@/lib/server/oauthStart';
import { serverError } from '@/lib/server/routeErrors';

/** Returns the Google consent URL for adding interviews to Calendar. The Gmail connection is not changed. */
export async function POST(request: Request) {
  try {
    return await startOAuth(request, 'calendar');
  } catch (err) {
    return serverError(err, 'Could not start the Calendar connection');
  }
}
