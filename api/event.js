// vercel-backend/api/event.js
// Vercel Serverless Function for Google Retail Event Ingestion
// Receives user behavior events and forwards to Google Retail API

const { UserEventServiceClient } = require('@google-cloud/retail');

// Configuration
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT_ID || 'iuh-content-and-ecom-systems';
const LOCATION = 'global';
const CATALOG = 'default_catalog';
const PARENT = `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}`;

// Parse Google credentials from environment
function getCredentials() {
  const base64Key = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!base64Key) return null;

  try {
    let keyString = base64Key.trim();
    if (!keyString.startsWith('{')) {
      keyString = Buffer.from(keyString, 'base64').toString('utf8');
    }
    const parsed = JSON.parse(keyString);
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
    return parsed;
  } catch (e) {
    console.error('Failed to parse credentials:', e);
    return null;
  }
}

// Create user event client
let userEventClient = null;
function getUserEventClient() {
  if (!userEventClient) {
    const credentials = getCredentials();
    if (!credentials) {
      throw new Error('Missing GOOGLE_SERVICE_ACCOUNT_KEY');
    }

    userEventClient = new UserEventServiceClient({
      credentials: {
        client_email: credentials.client_email,
        private_key: credentials.private_key
      },
      projectId: PROJECT_ID
    });
  }
  return userEventClient;
}

// Validate event type
const VALID_EVENT_TYPES = [
  'detail-page-view',
  'add-to-cart',
  'purchase-complete',
  'home-page-view',
  'category-page-view',
  'search'
];

export default async function handler(req, res) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const event = req.body;

    // Validate required fields
    if (!event.eventType) {
      return res.status(400).json({ error: 'Missing eventType' });
    }

    if (!event.visitorId) {
      return res.status(400).json({ error: 'Missing visitorId' });
    }

    // Validate event type
    if (!VALID_EVENT_TYPES.includes(event.eventType)) {
      return res.status(400).json({
        error: `Invalid eventType. Allowed: ${VALID_EVENT_TYPES.join(', ')}`
      });
    }

    // Build user event for Google Retail API
    const userEvent = {
      eventType: event.eventType,
      visitorId: event.visitorId,
      sessionId: event.sessionId || undefined,
      eventTime: event.eventTime ? { seconds: Math.floor(new Date(event.eventTime).getTime() / 1000) } : undefined,
      userInfo: {
        visitorId: event.visitorId,
        userId: event.userInfo?.userId || undefined
      }
    };

    // Add event-specific data
    if (event.productDetails) {
      userEvent.productDetails = event.productDetails.map(pd => ({
        product: { id: pd.product?.id?.toString() },
        quantity: pd.quantity || 1
      }));
    }

    if (event.purchaseTransaction) {
      userEvent.purchaseTransaction = {
        id: event.purchaseTransaction.id?.toString(),
        revenue: event.purchaseTransaction.revenue,
        currencyCode: event.purchaseTransaction.currencyCode || 'EUR'
      };
    }

    if (event.cartId) {
      userEvent.cartId = event.cartId;
    }

    if (event.pageCategories) {
      userEvent.pageCategories = event.pageCategories;
    }

    if (event.searchQuery) {
      userEvent.searchQuery = event.searchQuery;
    }

    if (event.uri) {
      userEvent.uri = event.uri;
    }

    if (event.referrerUri) {
      userEvent.referrerUri = event.referrerUri;
    }

    // Send to Google Retail API
    const client = getUserEventClient();

    await client.writeUserEvent({
      parent: PARENT,
      userEvent
    });

    return res.status(200).json({
      success: true,
      eventType: event.eventType,
      visitorId: event.visitorId
    });

  } catch (error) {
    console.error('Event ingestion error:', error);

    // Don't fail the request - just log and return success
    // This prevents breaking the user experience
    return res.status(200).json({
      success: false,
      error: error.message,
      queued: true // Indicate event was received but not processed
    });
  }
}
