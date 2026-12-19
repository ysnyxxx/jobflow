/** Turns an unexpected server failure into a JSON error the Sync Center can show. */
export function serverError(err: unknown, context: string): Response {
  console.error(`${context}:`, err);
  const code = (err as { code?: unknown })?.code;
  const permission = code === 7 || code === 'permission-denied';
  return Response.json(
    {
      ok: false,
      error: permission
        ? 'The server cannot access Firestore. Give the Firebase service account the "Cloud Datastore User" role.'
        : `${context}. Check the server logs.`,
    },
    { status: 500 },
  );
}
