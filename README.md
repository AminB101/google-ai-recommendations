# Google AI Recommendations for Shopify

This project integrates Google Retail API (Recommendations AI) with Shopify.

## Components

1.  **API Endpoints (Vercel)**
    *   `/api/recommendations`: Fetches personalized recommendations.
    *   `/api/event`: Collects user behavior events.

2.  **Scripts**
    *   `scripts/sync-retail-catalog.js`: Syncs Shopify products to Google Retail Catalog.

## Setup

1.  Install dependencies: `npm install`
2.  Set environment variables:
    *   `GOOGLE_RETAIL_PROJECT_ID`
    *   `GOOGLE_RETAIL_LOCATION`
    *   `GOOGLE_RETAIL_CATALOG`
    *   `GOOGLE_RETAIL_CREDENTIALS` (JSON content)
