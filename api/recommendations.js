// vercel-backend/api/recommendations.js
// Vercel Serverless Function for Google Retail Recommendations AI
// Returns personalized product recommendations

const { PredictionServiceClient } = require('@google-cloud/retail');

// Configuration
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT_ID || 'iuh-content-and-ecom-systems';
const LOCATION = 'global';
const CATALOG = 'default_catalog';
const SHOPIFY_STORE = process.env.SHOPIFY_STORE_URL || 'innerunion.myshopify.com';
const SHOPIFY_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN;

// Placement IDs for different recommendation types
const PLACEMENTS = {
  'similar': `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}/placements/similar_items`,
  'recommended-for-you': `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}/placements/home_page_recommendations`,
  'frequently-bought-together': `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}/placements/cart_page_recommendations`,
  'recently-viewed': `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}/placements/recently_viewed`
};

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

// Create prediction client
function getPredictionClient() {
  const credentials = getCredentials();
  if (!credentials) {
    throw new Error('Missing GOOGLE_SERVICE_ACCOUNT_KEY');
  }

  return new PredictionServiceClient({
    credentials: {
      client_email: credentials.client_email,
      private_key: credentials.private_key
    },
    projectId: PROJECT_ID
  });
}

// Fetch product details from Shopify
async function fetchProductDetails(productIds) {
  if (!productIds || productIds.length === 0) return [];

  const idFilter = productIds.map(id => `id:${id}`).join(' OR ');

  const query = `
    query {
      products(first: ${productIds.length}, query: "${idFilter}") {
        edges {
          node {
            id
            title
            handle
            featuredImage {
              url
            }
            priceRange {
              minVariantPrice {
                amount
                currencyCode
              }
            }
            variants(first: 1) {
              edges {
                node {
                  id
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const response = await fetch(
      `https://${SHOPIFY_STORE}/admin/api/2024-01/graphql.json`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': SHOPIFY_TOKEN
        },
        body: JSON.stringify({ query })
      }
    );

    const data = await response.json();
    if (data.errors) {
      console.error('Shopify GraphQL errors:', data.errors);
      return [];
    }

    return data.data.products.edges.map(edge => {
      const product = edge.node;
      const numericId = product.id.replace('gid://shopify/Product/', '');
      return {
        id: numericId,
        title: product.title,
        handle: product.handle,
        url: `https://innerunionhome.com/products/${product.handle}`,
        image: product.featuredImage?.url || '',
        price: product.priceRange?.minVariantPrice?.amount || '0',
        currency: product.priceRange?.minVariantPrice?.currencyCode || 'EUR',
        variantId: product.variants?.edges[0]?.node?.id?.replace('gid://shopify/ProductVariant/', '') || ''
      };
    });
  } catch (error) {
    console.error('Error fetching Shopify products:', error);
    return [];
  }
}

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

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { type, productId, visitorId, limit } = req.query;

    if (!type) {
      return res.status(400).json({ error: 'Missing type parameter' });
    }

    if (!visitorId) {
      return res.status(400).json({ error: 'Missing visitorId parameter' });
    }

    const placement = PLACEMENTS[type];
    if (!placement) {
      return res.status(400).json({
        error: 'Invalid type. Allowed: similar, recommended-for-you, frequently-bought-together, recently-viewed'
      });
    }

    // For "similar" type, productId is required
    if (type === 'similar' && !productId) {
      return res.status(400).json({ error: 'productId required for similar recommendations' });
    }

    const client = getPredictionClient();

    // Build prediction request
    const request = {
      placement,
      userEvent: {
        eventType: 'detail-page-view',
        visitorId: visitorId,
        productDetails: productId ? [{
          product: { id: productId.toString() },
          quantity: 1
        }] : undefined
      },
      pageSize: parseInt(limit) || 8,
      filter: 'availability: ANY("IN_STOCK")'
    };

    // Call Retail API
    const [response] = await client.predict(request);

    // Extract product IDs from recommendations
    const recommendedProductIds = response.results?.map(result => {
      // Product ID format: projects/.../products/123
      const parts = result.id?.split('/') || [];
      return parts[parts.length - 1];
    }).filter(Boolean) || [];

    // Fetch full product details from Shopify
    const products = await fetchProductDetails(recommendedProductIds);

    // Return recommendations with Shopify product data
    return res.status(200).json({
      success: true,
      type,
      visitorId,
      productId: productId || null,
      recommendations: products,
      metadata: {
        totalResults: response.results?.length || 0,
        attributionToken: response.attributionToken || null
      }
    });

  } catch (error) {
    console.error('Recommendations error:', error);

    // Return fallback empty response (don't break the frontend)
    return res.status(200).json({
      success: false,
      error: error.message,
      recommendations: [],
      metadata: {
        totalResults: 0,
        fallback: true
      }
    });
  }
}
