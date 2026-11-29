const endpoints = [
  ['post', '/api/auth/register', 'Register a customer or provider', 'Auth', false],
  ['post', '/api/auth/login', 'Log in and receive a signed session token', 'Auth', false],
  ['post', '/api/auth/logout', 'Clear the session cookie', 'Auth', false],
  ['post', '/api/auth/session', 'Restore a cookie from a signed token', 'Auth', false],
  ['get', '/api/auth/me', 'Get the current user', 'Auth', true],
  ['get', '/api/health', 'Database healthcheck', 'System', false],
  ['get', '/api/banks', 'List seeded Nigerian banks', 'Catalogue', false],
  ['get', '/api/categories', 'List active service categories', 'Catalogue', false],
  ['get', '/api/reviews', 'List visible reviews', 'Catalogue', false],
  ['get', '/api/providers', 'Search providers', 'Catalogue', false],
  ['get', '/api/providers/{id}', 'Get a provider profile', 'Catalogue', false],
  ['get', '/api/providers/{id}/reviews', 'List visible reviews for a provider', 'Catalogue', false],
  ['get', '/api/dashboard', 'Load all data required for the workspace', 'Dashboard', true],
  ['post', '/api/support', 'Submit a support request', 'Support', false],
  ['patch', '/api/admin/support/{id}', 'Update a support request', 'Admin', true],
  ['post', '/api/quote-requests', 'Create a quote request', 'Quotes', true],
  ['delete', '/api/quote-requests/{id}', 'Cancel an open quote request', 'Quotes', true],
  ['post', '/api/quote-requests/{id}/quotes', 'Submit or update a provider quote', 'Quotes', true],
  ['post', '/api/quotes/{id}/accept', 'Accept a quote and hold payment in escrow', 'Quotes', true],
  ['post', '/api/bookings', 'Create a direct booking', 'Bookings', true],
  ['patch', '/api/bookings/{id}/status', 'Change booking status', 'Bookings', true],
  ['patch', '/api/bookings/{id}/reschedule', 'Suggest a new date and time', 'Bookings', true],
  ['post', '/api/bookings/{id}/dispute', 'Open a booking dispute', 'Bookings', true],
  ['post', '/api/bookings/{id}/pay-escrow', 'Hold a booking price in escrow', 'Bookings', true],
  ['post', '/api/bookings/{id}/confirm', 'Confirm completion and release escrow', 'Bookings', true],
  ['post', '/api/bookings/{id}/reviews', 'Review a completed booking', 'Bookings', true],
  ['post', '/api/jobs', 'Post a customer job request', 'Community', true],
  ['patch', '/api/jobs/{id}/close', 'Close a job request', 'Community', true],
  ['post', '/api/jobs/{id}/offers', 'Offer on a job', 'Community', true],
  ['post', '/api/job-offers/{id}/accept', 'Accept a job offer', 'Community', true],
  ['post', '/api/work-posts', 'Publish a completed-work post', 'Community', true],
  ['patch', '/api/work-posts/{id}/hide', 'Hide a completed-work post', 'Community', true],
  ['get', '/api/community', 'Load community board data', 'Community', true],
  ['get', '/api/public/community', 'Load the public job board and completed work', 'Community', false],
  ['get', '/api/social/engagement', 'List likes and comments for posts', 'Social', false],
  ['post', '/api/social/{postType}/{postId}/like', 'Toggle a like on a work or job post', 'Social', true],
  ['post', '/api/social/{postType}/{postId}/comments', 'Add a comment to a post', 'Social', true],
  ['delete', '/api/social/comments/{id}', 'Delete your comment', 'Social', true],
  ['get', '/api/chat/{threadId}', 'Get chat messages for a thread', 'Chat', true],
  ['post', '/api/chat/{threadId}', 'Send a chat message', 'Chat', true],
  ['patch', '/api/chat/{threadId}/status', 'Resolve or reopen a thread', 'Chat', true],
  ['post', '/api/chat/providers/{providerId}', 'Start a chat with a provider', 'Chat', true],
  ['post', '/api/chat/customers/{customerId}', 'Start a chat with a customer', 'Chat', true],
  ['post', '/api/chat/bookings/{bookingId}', 'Start a chat from a booking', 'Chat', true],
  ['post', '/api/chat/support', 'Start a customer care chat', 'Chat', true],
  ['get', '/api/wallet', 'Get the current wallet', 'Wallet', true],
  ['get', '/api/wallet/transactions', 'List wallet transactions', 'Wallet', true],
  ['get', '/api/wallet/escrows', 'List active escrows visible to the current user', 'Wallet', true],
  ['post', '/api/wallet/deposit', 'Deposit funds into the wallet', 'Wallet', true],
  ['get', '/api/wallet/paystack/callback', 'Paystack deposit browser callback', 'Wallet', false],
  ['post', '/api/paystack/webhook', 'Paystack webhook (raw HMAC-verified body)', 'Wallet', false],
  ['post', '/api/wallet/withdrawals', 'Request a wallet withdrawal', 'Wallet', true],
  ['get', '/api/admin/withdrawals', 'List pending and processing withdrawals', 'Admin', true],
  ['post', '/api/admin/withdrawals/{id}/approve', 'Approve or send a withdrawal', 'Admin', true],
  ['post', '/api/admin/withdrawals/{id}/reject', 'Reject a withdrawal and restore funds', 'Admin', true],
  ['post', '/api/admin/withdrawals/{id}/reconcile', 'Check the status of an in-progress Paystack payout', 'Admin', true],
  ['patch', '/api/profile', 'Update profile details', 'Profile', true],
  ['post', '/api/profile/password', 'Change password', 'Profile', true],
  ['post', '/api/verification/documents', 'Upload a verification document', 'Verification', true],
  ['get', '/api/verification/documents', 'List your verification documents', 'Verification', true],
  ['get', '/api/verification/documents/pending', 'List documents awaiting review', 'Verification', true],
  ['get', '/api/verification/document-types', 'List accepted document types', 'Verification', true],
  ['get', '/api/documents/{id}', 'Download a private verification document', 'Verification', true],
  ['post', '/api/admin/verification/documents/{id}/approve', 'Approve a verification document', 'Admin', true],
  ['post', '/api/admin/verification/documents/{id}/reject', 'Reject a verification document', 'Admin', true],
  ['post', '/api/admin/verification/documents/{id}/more-info', 'Request more information', 'Admin', true],
  ['patch', '/api/admin/providers/{id}/verification', 'Manually set a provider verification label', 'Admin', true],
  ['patch', '/api/admin/users/{id}/status', 'Suspend or reactivate a user', 'Admin', true],
  ['patch', '/api/admin/reviews/{id}/hide', 'Hide or restore a review', 'Admin', true],
  ['post', '/api/admin/categories', 'Create a service category', 'Admin', true],
  ['patch', '/api/admin/categories/{id}', 'Update a service category', 'Admin', true],
  ['patch', '/api/admin/categories/{id}/toggle', 'Activate or deactivate a category', 'Admin', true],
];

const paginationPaths = new Set([
  '/api/providers',
  '/api/reviews',
  '/api/providers/{id}/reviews',
  '/api/dashboard',
  '/api/community',
  '/api/public/community',
  '/api/chat/{threadId}',
  '/api/wallet/transactions',
  '/api/wallet/escrows',
  '/api/admin/withdrawals',
  '/api/verification/documents',
  '/api/verification/documents/pending',
]);

const largePagePaths = new Set([
  '/api/dashboard',
  '/api/chat/{threadId}',
  '/api/wallet/transactions',
  '/api/wallet/escrows',
  '/api/admin/withdrawals',
  '/api/verification/documents/pending',
]);

const paths = {};
for (const [method, route, summary, tag, auth] of endpoints) {
  const pathParams = [...route.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
  const queryParams = [];
  if (method === 'get' && paginationPaths.has(route)) {
    const defaultLimit = largePagePaths.has(route) ? 50 : 20;
    queryParams.push(
      {
        name: 'page',
        in: 'query',
        description: '1-based page number',
        schema: { type: 'integer', minimum: 1, default: 1 },
      },
      {
        name: 'limit',
        in: 'query',
        description: 'Items per page (maximum 100)',
        schema: { type: 'integer', minimum: 1, maximum: 100, default: defaultLimit },
      }
    );
  }
  if (route === '/api/providers') {
    queryParams.push(
      { name: 'category', in: 'query', schema: { type: 'string' } },
      { name: 'location', in: 'query', schema: { type: 'string' } },
      { name: 'availability', in: 'query', schema: { type: 'string', enum: ['all', 'yes', 'no'] } },
      { name: 'verified', in: 'query', schema: { type: 'string', enum: ['yes', 'no'] } }
    );
  }
  if (route === '/api/social/engagement') {
    queryParams.push(
      { name: 'postType', in: 'query', required: true, schema: { type: 'string', enum: ['job', 'work'] } },
      { name: 'postIds', in: 'query', required: true, description: 'Comma-separated post UUIDs (maximum 100)', schema: { type: 'string' } }
    );
  }
  const operation = {
    tags: [tag],
    summary,
    operationId: `${method}_${route.replace(/[^a-zA-Z0-9]+/g, '_')}`,
    responses: {
      200: { description: 'Successful response' },
      400: { description: 'Invalid request' },
      401: { description: 'Authentication required' },
      403: { description: 'Forbidden' },
      404: { description: 'Not found' },
      429: { description: 'Rate limit exceeded; retry after the rate limit window' },
      500: { description: 'Unexpected server error' },
    },
  };
  if (auth) {
    operation.security = [{ cookieAuth: [] }, { bearerAuth: [] }];
  }
  if (['post', 'patch', 'put'].includes(method)) {
    operation.requestBody = {
      required: false,
      content: {
        'application/json': { schema: { type: 'object', additionalProperties: true } },
        'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: true } },
        'multipart/form-data': { schema: { type: 'object', additionalProperties: true } },
      },
    };
  }
  if (pathParams.length || queryParams.length) {
    operation.parameters = [
      ...pathParams.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
      })),
      ...queryParams,
    ];
  }
  paths[route] = paths[route] || {};
  paths[route][method] = operation;
}

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'KUFIX API',
    version: '1.0.0',
    description:
      'Express REST API for KUFIX. Paginated list endpoints accept page and limit (maximum 100). Authenticated endpoints accept the kufix_session_v3 cookie or a signed bearer token. Requests are rate limited; 429 responses indicate the limit was exceeded.',
  },
  servers: [{ url: process.env.BACKEND_ORIGIN || 'http://localhost:4000' }],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'kufix_session_v3' },
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Signed session token returned by login/register' },
    },
  },
  paths,
};
