#!/usr/bin/env node

/**
 * Google Retail API Authentication Helper
 * Provides authenticated clients for Retail API operations
 */

const path = require('path');
const { ProductServiceClient, UserEventServiceClient, PredictionServiceClient } = require('@google-cloud/retail');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

// Configuration
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT_ID || 'iuh-content-and-ecom-systems';
const LOCATION = process.env.GOOGLE_RETAIL_LOCATION || 'global';
const CATALOG = process.env.GOOGLE_RETAIL_CATALOG || 'default_catalog';
const BRANCH = process.env.GOOGLE_RETAIL_BRANCH || '0';

// Resource paths
const PARENT = `projects/${PROJECT_ID}/locations/${LOCATION}/catalogs/${CATALOG}`;
const BRANCH_PATH = `${PARENT}/branches/${BRANCH}`;
const PLACEMENT = `${PARENT}/placements/default_search`;

// Client options using keyFilename (existing credentials file)
const clientOptions = {
  keyFilename: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  projectId: PROJECT_ID
};

// Lazy-loaded clients
let productClient = null;
let userEventClient = null;
let predictionClient = null;

function getProductClient() {
  if (!productClient) {
    productClient = new ProductServiceClient(clientOptions);
  }
  return productClient;
}

function getUserEventClient() {
  if (!userEventClient) {
    userEventClient = new UserEventServiceClient(clientOptions);
  }
  return userEventClient;
}

function getPredictionClient() {
  if (!predictionClient) {
    predictionClient = new PredictionServiceClient(clientOptions);
  }
  return predictionClient;
}

// Test connection
async function testConnection() {
  try {
    console.log('Testing Google Retail API connection...');
    console.log(`  Project: ${PROJECT_ID}`);
    console.log(`  Location: ${LOCATION}`);
    console.log(`  Catalog: ${CATALOG}`);
    console.log(`  Branch: ${BRANCH}`);
    console.log(`  Credentials: ${process.env.GOOGLE_APPLICATION_CREDENTIALS}`);

    const client = getProductClient();

    // Try to list products (will be empty initially)
    const [products] = await client.listProducts({
      parent: BRANCH_PATH,
      pageSize: 1
    });

    console.log(`\n✅ Connection successful!`);
    console.log(`  Products in catalog: ${products ? products.length : 0}`);
    return true;
  } catch (error) {
    console.error(`\n❌ Connection failed: ${error.message}`);
    if (error.code === 7) {
      console.log('\n💡 You may need to enable the Retail API:');
      console.log('   1. Go to: https://console.cloud.google.com/apis/library/retail.googleapis.com');
      console.log('   2. Click "Enable"');
      console.log('   3. Make sure your service account has "Retail Admin" role');
    }
    return false;
  }
}

module.exports = {
  PROJECT_ID,
  LOCATION,
  CATALOG,
  BRANCH,
  PARENT,
  BRANCH_PATH,
  PLACEMENT,
  getProductClient,
  getUserEventClient,
  getPredictionClient,
  testConnection,
  clientOptions
};

// Run test if called directly
if (require.main === module) {
  testConnection();
}
